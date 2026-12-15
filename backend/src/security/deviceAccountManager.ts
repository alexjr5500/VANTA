/**
 * Server-only device roster coordinator. No HTTP routes are registered yet.
 * The transport must supply an HttpOnly first-party device credential, and
 * validate bearer credentials through the canonical authenticate middleware.
 * Never serialize roster secrets, inactive tokens or full user records in list.
 */
import { Prisma } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { prisma } from '../prisma';
import { config } from './config';
import { sessionManager } from './sessionManager';
import {
  assertRosterCapacity, createDeviceRosterSecret, DeviceAccountError,
  DEVICE_ROSTER_LIFETIME_MS, hashDeviceRosterSecret, isSwitchableSession,
} from './deviceAccountPolicy';

type Tx = Prisma.TransactionClient;
export type DeviceSessionProof = Readonly<{ userId: string; sessionId: string; accessToken: string }>;

const userSelect = {
  id: true, status: true, role: true, dateOfBirth: true, username: true, fullName: true,
} as const;
const includeSession = { user: { select: userSelect } } as const;

function serial<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  // Capacity checks, active pointer changes and session rotation are atomic.
  // Serialization failures surface as retryable conflicts to the future transport.
  return prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function authenticatedSession(tx: Tx, proof: DeviceSessionProof, now: Date) {
  const session = await tx.session.findUnique({ where: { id: proof.sessionId }, include: includeSession });
  if (!session || session.userId !== proof.userId || session.token !== proof.accessToken ||
      session.expiresAt <= now || !isSwitchableSession(session, now)) {
    throw new DeviceAccountError('UNAUTHORIZED');
  }
  return session;
}

async function authorizedRoster(tx: Tx, secret: string, proof: DeviceSessionProof, now: Date) {
  const source = await authenticatedSession(tx, proof, now);
  const roster = await tx.deviceAccountRoster.findUnique({
    where: { secretHash: hashDeviceRosterSecret(secret) },
    include: { memberships: true },
  });
  if (!roster || roster.expiresAt <= now || roster.activeSessionId !== source.id ||
      !roster.memberships.some(member => member.userId === source.userId && member.sessionId === source.id)) {
    throw new DeviceAccountError('UNAUTHORIZED');
  }
  return roster;
}

export const deviceAccountManager = {
  async create(proof: DeviceSessionProof) {
    const secret = createDeviceRosterSecret();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + DEVICE_ROSTER_LIFETIME_MS);
    await serial(async tx => {
      const source = await authenticatedSession(tx, proof, now);
      if (await tx.deviceAccountMembership.findUnique({ where: { sessionId: source.id } })) {
        throw new DeviceAccountError('DUPLICATE');
      }
      await tx.deviceAccountRoster.create({
        data: {
          secretHash: hashDeviceRosterSecret(secret), activeSessionId: source.id, expiresAt,
          memberships: { create: { userId: source.userId, sessionId: source.id } },
        },
      });
    });
    // Only the future trusted cookie transport receives this secret.
    return { secret, expiresAt };
  },

  async enroll(secret: string, source: DeviceSessionProof, candidate: DeviceSessionProof) {
    return serial(async tx => {
      const now = new Date();
      const roster = await authorizedRoster(tx, secret, source, now);
      // The caller must prove BOTH distinct existing authenticated sessions;
      // a username or user ID alone cannot enroll a target account.
      const target = await authenticatedSession(tx, candidate, now);
      assertRosterCapacity(roster.memberships, target.userId);
      if (await tx.deviceAccountMembership.findUnique({ where: { sessionId: target.id } })) {
        throw new DeviceAccountError('DUPLICATE');
      }
      await tx.deviceAccountMembership.create({
        data: { rosterId: roster.id, userId: target.userId, sessionId: target.id },
      });
      return { id: target.userId, username: target.user.username, displayName: target.user.fullName };
    });
  },

  async list(secret: string, source: DeviceSessionProof) {
    return serial(async tx => {
      const now = new Date();
      const roster = await authorizedRoster(tx, secret, source, now);
      const members = await tx.deviceAccountMembership.findMany({
        where: { rosterId: roster.id }, orderBy: { createdAt: 'asc' },
        include: { session: { include: includeSession } },
      });
      return {
        activeId: source.userId,
        accounts: members.filter(member => member.session.userId === member.userId).map(member => ({
          id: member.userId, username: member.session.user.username,
          displayName: member.session.user.fullName,
          requiresSignIn: !isSwitchableSession(member.session, now),
        })),
      };
    });
  },

  async switchTo(secret: string, source: DeviceSessionProof, targetUserId: string) {
    return serial(async tx => {
      const now = new Date();
      const roster = await authorizedRoster(tx, secret, source, now);
      const membership = roster.memberships.find(member => member.userId === targetUserId);
      if (!membership || membership.sessionId === source.sessionId) throw new DeviceAccountError('UNAUTHORIZED');
      const target = await tx.session.findUnique({ where: { id: membership.sessionId }, include: includeSession });
      if (!target || target.userId !== membership.userId || !isSwitchableSession(target, now) || !target.refreshToken) {
        throw new DeviceAccountError('REAUTHENTICATE');
      }
      // The persisted refresh credential must still be cryptographically valid.
      let claims: unknown;
      try { claims = jwt.verify(target.refreshToken, config.jwt.refreshToken.secret()); }
      catch (error) {
        if (error instanceof jwt.JsonWebTokenError) throw new DeviceAccountError('REAUTHENTICATE');
        throw error;
      }
      if (!claims || typeof claims !== 'object' || !('type' in claims) ||
          claims.type !== 'refresh' || !('userId' in claims) || claims.userId !== target.userId ||
          !('sessionId' in claims) || claims.sessionId !== target.id) {
        throw new DeviceAccountError('REAUTHENTICATE');
      }
      const pair = sessionManager.generateTokenPair(target.userId, target.user.role, target.id);
      // Keep the original refresh deadline; switching cannot renew remember-me lifetime.
      const expiresAt = new Date(now.getTime() + pair.expiresIn * 1000);
      const rotated = await tx.session.updateMany({
        where: { id: target.id, userId: target.userId, token: target.token, refreshToken: target.refreshToken, refreshExpiresAt: { gt: now } },
        data: { token: pair.accessToken, refreshToken: pair.refreshToken, expiresAt, lastActiveAt: now },
      });
      if (rotated.count !== 1) throw new DeviceAccountError('CONFLICT');
      const moved = await tx.deviceAccountRoster.updateMany({
        where: { id: roster.id, activeSessionId: source.sessionId, expiresAt: { gt: now } },
        data: { activeSessionId: target.id },
      });
      if (moved.count !== 1) throw new DeviceAccountError('CONFLICT');
      return { userId: target.userId, token: pair.accessToken, refreshToken: pair.refreshToken, expiresIn: pair.expiresIn };
    });
  },

  async remove(secret: string, source: DeviceSessionProof, targetUserId: string) {
    return serial(async tx => {
      const roster = await authorizedRoster(tx, secret, source, new Date());
      const member = roster.memberships.find(item => item.userId === targetUserId);
      if (!member || member.sessionId === source.sessionId) throw new DeviceAccountError('UNAUTHORIZED');
      // Delete only the linked session. FK cascade removes its membership;
      // other sessions of that user and the account itself remain untouched.
      const revoked = await tx.session.deleteMany({ where: { id: member.sessionId, userId: member.userId } });
      if (revoked.count !== 1) throw new DeviceAccountError('CONFLICT');
    });
  },

  async cleanupExpired(now = new Date()) {
    return prisma.deviceAccountRoster.deleteMany({ where: { expiresAt: { lte: now } } });
  },
};
