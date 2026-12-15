/**
 * Session Manager security tests — refresh-token rotation and reuse detection.
 *
 * Requirement (Phase 1): refresh tokens must rotate, and reuse of a
 * rotated-out token must be detectable and fail closed.
 */
import { sessionManager } from '../security/sessionManager';
import { prisma } from '../prisma';
import { auditLog } from '../security/auditLog';
import jwt from 'jsonwebtoken';
import { describe, expect, test, jest, beforeEach } from '@jest/globals';

jest.mock('../prisma', () => ({
  prisma: {
    session: {
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
  },
}));

jest.mock('../security/config', () => ({
  config: {
    jwt: {
      accessToken: { secret: () => 'test-access-secret', expiresIn: '15m' },
      refreshToken: { secret: () => 'test-refresh-secret', expiresIn: '7d' },
      rememberMe: { expiresIn: '30d' },
    },
    session: { maxSessionsPerUser: 10, cleanupInterval: 3600000 },
  },
}));

jest.mock('../security/auditLog', () => ({
  auditLog: {
    log: jest.fn().mockResolvedValue({}),
  },
}));

jest.mock('jsonwebtoken', () => ({
  sign: jest.fn().mockReturnValue('rotated-jwt-token'),
  verify: jest.fn(),
}));

jest.mock('../security/crypto', () => ({
  CryptoUtils: { generateSecureToken: jest.fn().mockReturnValue('token') },
}));

beforeEach(() => {
  jest.clearAllMocks();
  (jwt.verify as jest.Mock).mockResolvedValue({});
  (prisma.session.update as jest.Mock).mockResolvedValue({ id: 'sess1' });
  (prisma.session.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
});

describe('SessionManager.refreshTokens', () => {
  test('rejects a parked device account refresh without rotating or deleting its session', async () => {
    (jwt.verify as jest.Mock).mockReturnValue({ userId: 'user1', sessionId: 'sess1', type: 'refresh' });
    (prisma.session.findFirst as jest.Mock).mockResolvedValue({
      id: 'sess1', userId: 'user1', deviceAccountParked: true,
      refreshToken: 'old-refresh-token', refreshExpiresAt: new Date(Date.now() + 60_000),
      user: { role: 'USER', status: 'ACTIVE' },
    });
    await expect(sessionManager.refreshTokens('old-refresh-token')).rejects.toThrow('Session inactive');
    expect(prisma.session.updateMany).not.toHaveBeenCalled();
    expect(prisma.session.deleteMany).not.toHaveBeenCalled();
  });
  test('every issued JWT has a unique identifier, including same-second rotation', () => {
    sessionManager.generateAccessToken('user1', 'USER', 'sess1');
    sessionManager.generateAccessToken('user1', 'USER', 'sess1');
    sessionManager.generateRefreshToken('user1', 'sess1');
    sessionManager.generateRefreshToken('user1', 'sess1');
    const ids = (jwt.sign as jest.Mock).mock.calls.map((call: any[]) => call[2].jwtid);
    expect(ids.every((id: unknown) => typeof id === 'string')).toBe(true);
    expect(new Set(ids).size).toBe(4);
  });

  test('database failure is not a definitive refresh-token rejection', async () => {
    (jwt.verify as jest.Mock).mockReturnValue({ userId: 'user1', sessionId: 'sess1', type: 'refresh' });
    (prisma.session.findFirst as jest.Mock).mockRejectedValueOnce(new Error('database unavailable'));
    await expect(sessionManager.refreshTokens('current-token')).rejects.toThrow('database unavailable');
    expect(prisma.session.deleteMany).not.toHaveBeenCalled();
  });

  test('rotates both tokens and persists the new pair', async () => {
    (jwt.verify as jest.Mock).mockReturnValue({
      userId: 'user1',
      sessionId: 'sess1',
      type: 'refresh',
    });
    (prisma.session.findFirst as jest.Mock).mockResolvedValue({
      id: 'sess1',
      userId: 'user1',
      refreshToken: 'old-refresh-token',
      refreshExpiresAt: new Date(Date.now() + 60_000),
      user: { role: 'USER', status: 'ACTIVE' },
    });

    const result = await sessionManager.refreshTokens('old-refresh-token');

    expect(result.accessToken).toBeDefined();
    expect(result.refreshToken).toBeDefined();
    // Rotation is an atomic compare-and-swap on the old refresh token.
    const updateCall = (prisma.session.updateMany as jest.Mock).mock.calls[0];
    expect(updateCall[0]).toEqual(expect.objectContaining({
      where: { id: 'sess1', userId: 'user1', refreshToken: 'old-refresh-token', deviceAccountParked: false },
    }));
    expect(updateCall[0].data.token).toBe('rotated-jwt-token');
    expect(updateCall[0].data.refreshToken).toBe('rotated-jwt-token');
  });

  test('rejects a concurrent refresh replay and revokes the session after a lost rotation race', async () => {
    (jwt.verify as jest.Mock).mockReturnValue({
      userId: 'user1',
      sessionId: 'sess1',
      type: 'refresh',
    });
    (prisma.session.findFirst as jest.Mock).mockResolvedValue({
      id: 'sess1',
      userId: 'user1',
      refreshToken: 'old-refresh-token',
      refreshExpiresAt: new Date(Date.now() + 60_000),
      user: { role: 'USER', status: 'ACTIVE' },
    });
    (prisma.session.updateMany as jest.Mock).mockResolvedValue({ count: 0 });
    (prisma.session.deleteMany as jest.Mock).mockResolvedValue({ count: 1 });

    await expect(sessionManager.refreshTokens('old-refresh-token')).rejects.toThrow('Invalid refresh token');
    expect(prisma.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sess1', userId: 'user1', refreshToken: 'old-refresh-token', deviceAccountParked: false },
    }));
    expect(prisma.session.deleteMany).toHaveBeenCalledWith({ where: { id: 'sess1', userId: 'user1', deviceAccountParked: false } });
  });

  test('detects reuse of a rotated-out refresh token and severs the session', async () => {
    (jwt.verify as jest.Mock).mockReturnValue({
      userId: 'user1',
      sessionId: 'sess1',
      type: 'refresh',
    });
    // The rotated-out token no longer matches any live session row.
    (prisma.session.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.session.deleteMany as jest.Mock).mockResolvedValue({ count: 1 });

    await expect(sessionManager.refreshTokens('stolen-rotated-token')).rejects.toThrow('Invalid refresh token');

    // Revoke the entire session so any outstanding access token is invalid too.
    expect(prisma.session.deleteMany).toHaveBeenCalledWith({
      where: { id: 'sess1', userId: 'user1' },
    });
    // And the theft is audited.
    const auditCalls = (auditLog.log as jest.Mock).mock.calls;
    expect(auditCalls.some((c: any[]) => c[0].action === 'REFRESH_TOKEN_REUSE_DETECTED')).toBe(true);
  });

  test('rejects a wrong token type', async () => {
    (jwt.verify as jest.Mock).mockReturnValue({ userId: 'user1', type: 'access' });
    await expect(sessionManager.refreshTokens('access-token')).rejects.toThrow('Invalid refresh token');
    expect(prisma.session.findFirst).not.toHaveBeenCalled();
  });
});