import { createHash, randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { requireAppOrigin } from '../utils/app-origin';
import { BADGE_USER_SELECT, enrichPublicUser } from './public-verification';

type Kind = 'group' | 'channel';
type Tx = Prisma.TransactionClient;
const unavailable = () => new Error('Invitation unavailable');
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const validToken = (token: unknown): token is string => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);

async function entity(db: Tx, kind: Kind, id: string) {
  const include = { owner: { select: { id: true, username: true, verified: true, ...BADGE_USER_SELECT } }, _count: { select: { members: true, messages: true } } } as const;
  return kind === 'group' ? db.group.findUnique({ where: { id }, include }) : db.channel.findUnique({ where: { id }, include });
}
async function member(db: Tx, kind: Kind, id: string, userId: string) {
  return kind === 'group'
    ? db.groupMember.findUnique({ where: { groupId_userId: { groupId: id, userId } } })
    : db.channelMember.findUnique({ where: { channelId_userId: { channelId: id, userId } } });
}
async function ownedPrivate(db: Tx, kind: Kind, id: string, ownerId: string) {
  const row = await entity(db, kind, id);
  if (!row || row.ownerId !== ownerId || !row.conversationId || !await member(db, kind, id, ownerId)) throw unavailable();
  const conversation = await db.conversation.findUnique({ where: { id: row.conversationId }, select: { visibility: true, type: true } });
  if (conversation?.visibility !== 'PRIVATE' || conversation.type !== kind.toUpperCase()) throw unavailable();
  return { row, conversationId: row.conversationId };
}

async function checkRecipient(db: Tx, kind: Kind, issuer: string, recipient: string) {
  const [target, owner, settings, blocked] = await Promise.all([
    db.user.findUnique({ where: { id: recipient }, select: { status: true } }),
    db.user.findUnique({ where: { id: issuer }, select: { status: true } }),
    db.userSettings.findUnique({ where: { userId: recipient }, select: { groupInvites: true, communityInvites: true, privacyInvites: true } }),
    db.blockedUser.findFirst({ where: { OR: [{ userId: issuer, targetId: recipient }, { userId: recipient, targetId: issuer }] }, select: { id: true } }),
  ]);
  if (target?.status !== 'ACTIVE' || owner?.status !== 'ACTIVE' || blocked || issuer === recipient) throw unavailable();
  const modes = [kind === 'group' ? settings?.groupInvites : settings?.communityInvites, settings?.privacyInvites].filter(Boolean).map(v => String(v).toLowerCase());
  if (modes.some(v => ['nobody', 'noone', 'none'].includes(v))) throw unavailable();
  if (modes.some(v => ['followers', 'following'].includes(v))) {
    // Mirror the existing group and channel invite privacy rules.
    const followerId = kind === 'group' ? issuer : recipient;
    const followingId = kind === 'group' ? recipient : issuer;
    if (!await db.follow.findUnique({ where: { followerId_followingId: { followerId, followingId } }, select: { id: true } })) throw unavailable();
  }
}

const serializable = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } as const;
export async function issuePrivateInvite(kind: Kind, id: string, issuer: string, username: unknown, hours: unknown) {
  if (typeof username !== 'string' || !/^[A-Za-z0-9_-]{3,30}$/.test(username) || typeof hours !== 'number' || ![1, 24, 72, 168].includes(hours)) throw unavailable();
  const token = randomBytes(32).toString('hex');
  const shareUrl = new URL('/communities/invite-' + token, requireAppOrigin()).href;
  return prisma.$transaction(async db => {
    const { conversationId } = await ownedPrivate(db, kind, id, issuer);
    const target = await db.user.findFirst({ where: { username: { equals: username, mode: 'insensitive' }, status: 'ACTIVE' }, select: { id: true } });
    if (!target || await member(db, kind, id, target.id)) throw unavailable();
    await checkRecipient(db, kind, issuer, target.id);
    const now = new Date();
    // Replace outstanding invitations for this recipient; do not retain raw tokens.
    await db.communityInvitation.updateMany({ where: { conversationId, targetUserId: target.id, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } });
    const invitation = await db.communityInvitation.create({ data: { tokenHash: hash(token), kind, entityId: id, conversationId, issuedById: issuer, targetUserId: target.id, expiresAt: new Date(now.getTime() + hours * 3600000) }, select: { id: true, expiresAt: true } });
    return { ...invitation, shareUrl };
  }, serializable);
}

export async function listPrivateInvites(kind: Kind, id: string, issuer: string) {
  const { conversationId } = await ownedPrivate(prisma, kind, id, issuer);
  return prisma.communityInvitation.findMany({ where: { conversationId, kind, entityId: id }, select: { id: true, expiresAt: true, revokedAt: true, acceptedAt: true, createdAt: true, targetUser: { select: { username: true } } }, orderBy: { createdAt: 'desc' }, take: 100 });
}

export async function revokePrivateInvite(kind: Kind, id: string, issuer: string, invitationId: string) {
  return prisma.$transaction(async db => {
    const { conversationId } = await ownedPrivate(db, kind, id, issuer);
    const result = await db.communityInvitation.updateMany({ where: { id: invitationId, conversationId, kind, entityId: id, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!result.count) throw unavailable();
    return { success: true };
  }, serializable);
}

async function eligible(db: Tx, token: unknown, viewer: string) {
  if (!validToken(token)) throw unavailable();
  const invite = await db.communityInvitation.findUnique({ where: { tokenHash: hash(token) } });
  if (!invite || invite.targetUserId !== viewer || invite.revokedAt || invite.acceptedAt || invite.expiresAt <= new Date() || (invite.kind !== 'group' && invite.kind !== 'channel')) throw unavailable();
  const kind = invite.kind as Kind;
  const { row, conversationId } = await ownedPrivate(db, kind, invite.entityId, invite.issuedById);
  if (conversationId !== invite.conversationId) throw unavailable();
  await checkRecipient(db, kind, invite.issuedById, viewer);
  return { invite, kind, row, conversationId };
}

export async function previewPrivateInvite(token: unknown, viewer: string) {
  return prisma.$transaction(async db => {
    const { invite, kind, row, conversationId } = await eligible(db, token, viewer);
    const joined = Boolean(await member(db, kind, row.id, viewer));
    return { id: row.id, kind, name: row.name, description: row.description, avatar: row.avatar, owner: enrichPublicUser(row.owner), joined, isPrivate: true, conversationId: joined ? conversationId : null, expiresAt: invite.expiresAt, _count: { members: row._count.members, posts: row._count.messages } };
  }, serializable);
}

export async function acceptPrivateInvite(token: unknown, viewer: string) {
  return prisma.$transaction(async db => {
    const { invite, kind, row, conversationId } = await eligible(db, token, viewer);
    const now = new Date();
    const claim = await db.communityInvitation.updateMany({ where: { id: invite.id, targetUserId: viewer, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }, data: { acceptedAt: now } });
    if (claim.count !== 1) throw unavailable();
    if (kind === 'group') await db.groupMember.upsert({ where: { groupId_userId: { groupId: row.id, userId: viewer } }, create: { groupId: row.id, userId: viewer }, update: {} });
    else await db.channelMember.upsert({ where: { channelId_userId: { channelId: row.id, userId: viewer } }, create: { channelId: row.id, userId: viewer }, update: {} });
    await db.participant.upsert({ where: { userId_conversationId: { userId: viewer, conversationId } }, create: { userId: viewer, conversationId }, update: {} });
    return { conversationId };
  }, serializable);
}
