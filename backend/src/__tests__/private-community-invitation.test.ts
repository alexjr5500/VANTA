jest.mock('../prisma', () => ({ prisma: {
  $transaction: jest.fn(),
  group: { findUnique: jest.fn() },
  channel: { findUnique: jest.fn() },
  groupMember: { findUnique: jest.fn(), upsert: jest.fn() },
  channelMember: { findUnique: jest.fn(), upsert: jest.fn() },
  conversation: { findUnique: jest.fn() },
  user: { findUnique: jest.fn(), findFirst: jest.fn() },
  userSettings: { findUnique: jest.fn() },
  blockedUser: { findFirst: jest.fn() },
  follow: { findUnique: jest.fn() },
  participant: { upsert: jest.fn() },
  communityInvitation: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
} }));
jest.mock('../utils/app-origin', () => ({ requireAppOrigin: () => 'https://vanta.example' }));

import { createHash } from 'crypto';
import { prisma } from '../prisma';
import { issuePrivateInvite, previewPrivateInvite, acceptPrivateInvite, revokePrivateInvite } from '../services/community-invitation.service';

const db = prisma as any;
const token = 'a'.repeat(64);
const row = { id: 'entity', name: 'Private community', conversationId: 'conv', ownerId: 'owner', owner: { username: 'owner' }, _count: { members: 1, messages: 0 } };
const makeInvite = (kind: string, overrides = {}) => ({ id: 'invite', kind, entityId: 'entity', conversationId: 'conv', issuedById: 'owner', targetUserId: 'target', expiresAt: new Date(Date.now() + 3600000), acceptedAt: null, revokedAt: null, ...overrides });

describe.each(['group', 'channel'] as const)('private %s invitation', kind => {
  beforeEach(() => {
    jest.resetAllMocks();
    db.$transaction.mockImplementation((fn: any) => fn(db));
    db[kind].findUnique.mockResolvedValue(row);
    db[kind + 'Member'].findUnique.mockImplementation(({ where }: any) => Promise.resolve(Object.values(where)[0] && (Object.values(where)[0] as any).userId === 'owner' ? { id: 'owner-member' } : null));
    db.conversation.findUnique.mockResolvedValue({ visibility: 'PRIVATE', type: kind.toUpperCase() });
    db.user.findUnique.mockResolvedValue({ status: 'ACTIVE' });
    db.user.findFirst.mockResolvedValue({ id: 'target' });
    db.userSettings.findUnique.mockResolvedValue(null);
    db.blockedUser.findFirst.mockResolvedValue(null);
    db.communityInvitation.findUnique.mockResolvedValue(makeInvite(kind));
    db.communityInvitation.updateMany.mockResolvedValue({ count: 1 });
    db.communityInvitation.create.mockResolvedValue({ id: 'invite', expiresAt: new Date(Date.now() + 3600000) });
  });

  it('issues an opaque token but persists only its digest', async () => {
    const result = await issuePrivateInvite(kind, 'entity', 'owner', 'target', 1);
    const raw = result.shareUrl.split('/invite-')[1];
    expect(raw).toMatch(/^[a-f0-9]{64}$/);
    const data = db.communityInvitation.create.mock.calls[0][0].data;
    expect(data.tokenHash).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(data.targetUserId).toBe('target');
    expect(JSON.stringify(data)).not.toContain(raw);
    expect(db.communityInvitation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ targetUserId: 'target', acceptedAt: null }) }));
  });

  it('denies non-owners and invalid expiry durations', async () => {
    await expect(issuePrivateInvite(kind, 'entity', 'target', 'someone', 24)).rejects.toThrow('Invitation unavailable');
    await expect(issuePrivateInvite(kind, 'entity', 'owner', 'target', 999)).rejects.toThrow('Invitation unavailable');
    expect(db.communityInvitation.create).not.toHaveBeenCalled();
  });

  it('does not preview or admit a forwarded invitation', async () => {
    await expect(previewPrivateInvite(token, 'other')).rejects.toThrow('Invitation unavailable');
    await expect(acceptPrivateInvite(token, 'other')).rejects.toThrow('Invitation unavailable');
    expect(db.participant.upsert).not.toHaveBeenCalled();
  });

  it.each([{ revokedAt: new Date() }, { acceptedAt: new Date() }, { expiresAt: new Date(0) }])('rejects expired, revoked or consumed links: %j', async override => {
    db.communityInvitation.findUnique.mockResolvedValue(makeInvite(kind, override));
    await expect(acceptPrivateInvite(token, 'target')).rejects.toThrow('Invitation unavailable');
    expect(db.participant.upsert).not.toHaveBeenCalled();
  });

  it('rechecks privacy and owner authority before acceptance', async () => {
    db.userSettings.findUnique.mockResolvedValue({ privacyInvites: 'nobody' });
    await expect(acceptPrivateInvite(token, 'target')).rejects.toThrow('Invitation unavailable');
    db.userSettings.findUnique.mockResolvedValue(null);
    db[kind].findUnique.mockResolvedValue({ ...row, ownerId: 'new-owner' });
    await expect(acceptPrivateInvite(token, 'target')).rejects.toThrow('Invitation unavailable');
    expect(db.participant.upsert).not.toHaveBeenCalled();
  });

  it('hides conversation ID before joining and atomically claims the invite', async () => {
    const preview = await previewPrivateInvite(token, 'target');
    expect(preview).toMatchObject({ isPrivate: true, joined: false, conversationId: null });
    expect(await acceptPrivateInvite(token, 'target')).toEqual({ conversationId: 'conv' });
    expect(db.communityInvitation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ acceptedAt: null, revokedAt: null, expiresAt: { gt: expect.any(Date) } }) }));
    expect(db[kind + 'Member'].upsert).toHaveBeenCalledTimes(1);
    expect(db.participant.upsert).toHaveBeenCalledTimes(1);
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
  });

  it('rejects a lost acceptance race before writing membership', async () => {
    db.communityInvitation.updateMany.mockResolvedValue({ count: 0 });
    await expect(acceptPrivateInvite(token, 'target')).rejects.toThrow('Invitation unavailable');
    expect(db[kind + 'Member'].upsert).not.toHaveBeenCalled();
  });

  it('allows only the owner to revoke an unused invite for the same community', async () => {
    await expect(revokePrivateInvite(kind, 'entity', 'target', 'invite')).rejects.toThrow('Invitation unavailable');
    await expect(revokePrivateInvite(kind, 'entity', 'owner', 'invite')).resolves.toEqual({ success: true });
    expect(db.communityInvitation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'invite', entityId: 'entity', conversationId: 'conv', acceptedAt: null, revokedAt: null }) }));
  });
});
