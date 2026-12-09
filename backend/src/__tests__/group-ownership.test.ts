jest.mock('../prisma', () => ({ prisma: {
  group: { findUnique: jest.fn(), update: jest.fn() },
  groupMember: { findUnique: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
  participant: { updateMany: jest.fn(), findUnique: jest.fn(), upsert: jest.fn() },
  conversation: { findUnique: jest.fn(), update: jest.fn() },
  groupMessage: { findMany: jest.fn() },
  userSettings: { findUnique: jest.fn() },
  follow: { findUnique: jest.fn() },
  $transaction: jest.fn(),
} }));
jest.mock('../security/auditLog', () => ({ auditLog: { log: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('../services/chat.service', () => ({ chatService: { getMessages: jest.fn(), sendMessage: jest.fn() } }));

import { prisma } from '../prisma';
import { GroupService } from '../services/group.service';
import { chatService } from '../services/chat.service';

const db = prisma as jest.Mocked<typeof prisma>;
const service = new GroupService();

const makeGroup = (overrides: any = {}) => ({
  id: 'group-1',
  name: 'Test Group',
  description: 'desc',
  ownerId: 'owner-1',
  conversationId: 'conversation-1',
  members: [
    { userId: 'owner-1', role: 'ADMIN' },
    { userId: 'member-1', role: 'MEMBER' },
  ],
  ...overrides,
});

describe('GroupService ownership transfer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (db.$transaction as jest.Mock).mockImplementation((callback: any) => callback(db));
    (db.conversation.findUnique as jest.Mock).mockResolvedValue({ permissions: null });
  });

  it('transfers ownership atomically and promotes the new owner', async () => {
    (db.group.findUnique as jest.Mock)
      .mockResolvedValueOnce(makeGroup())
      .mockResolvedValueOnce(makeGroup({ ownerId: 'member-1' }));
    (db.group.update as jest.Mock).mockResolvedValue({});
    (db.groupMember.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    (db.participant.updateMany as jest.Mock).mockResolvedValue({ count: 1 });

    const result = await service.transferOwnership('group-1', 'owner-1', 'member-1');

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.group.update).toHaveBeenCalledWith({
      where: { id: 'group-1' },
      data: { ownerId: 'member-1' },
    });
    expect(db.groupMember.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { groupId: 'group-1', userId: 'member-1' }, data: { role: 'ADMIN' } })
    );
    expect(result.ownerId).toBe('member-1');
  });

  it('rejects a non-owner who tries to transfer ownership', async () => {
    (db.group.findUnique as jest.Mock).mockResolvedValue(makeGroup());
    await expect(service.transferOwnership('group-1', 'member-1', 'owner-1')).rejects.toThrow(
      'Only the group owner can transfer ownership'
    );
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('rejects transferring to a user who is not a member', async () => {
    (db.group.findUnique as jest.Mock).mockResolvedValue(makeGroup());
    await expect(service.transferOwnership('group-1', 'owner-1', 'outsider-1')).rejects.toThrow(
      'The selected member is no longer part of this group'
    );
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('rejects transferring to yourself', async () => {
    (db.group.findUnique as jest.Mock).mockResolvedValue(makeGroup());
    await expect(service.transferOwnership('group-1', 'owner-1', 'owner-1')).rejects.toThrow(
      'You are already the owner of this group'
    );
  });
});

describe('GroupService member permissions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (db.$transaction as jest.Mock).mockImplementation((callback: any) => callback(db));
    (db.conversation.findUnique as jest.Mock).mockResolvedValue({ permissions: '{}' });
  });

  it('allows a member to add people only when addMembers is enabled', async () => {
    // Permission ON: member may add.
    (db.group.findUnique as jest.Mock).mockResolvedValue(makeGroup());
    (db.conversation.findUnique as jest.Mock).mockResolvedValue({ permissions: '{"addMembers":true}' });
    (db.groupMember.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'req', role: 'MEMBER', userId: 'member-1' })
      .mockResolvedValueOnce(null); // target not already a member
    (db.groupMember.create as jest.Mock).mockResolvedValue({ id: 'added', groupId: 'group-1', userId: 'newbie' });
    (db.participant.upsert as jest.Mock).mockResolvedValue({});
    const added = await service.addMember('group-1', 'newbie', 'member-1');
    expect(added.id).toBe('added');

    // Permission OFF: member is rejected at the backend, even if the UI hid it.
    jest.clearAllMocks();
    (db.conversation.findUnique as jest.Mock).mockResolvedValue({ permissions: '{}' });
    (db.group.findUnique as jest.Mock).mockResolvedValue(makeGroup());
    (db.groupMember.findUnique as jest.Mock).mockResolvedValueOnce({ id: 'req', role: 'MEMBER', userId: 'member-1' });
    await expect(service.addMember('group-1', 'newbie', 'member-1')).rejects.toThrow('Unauthorized');
    expect(db.groupMember.create).not.toHaveBeenCalled();
  });

  it('rejects group invitations when the invitee only accepts invitations from their followers', async () => {
    (db.group.findUnique as jest.Mock).mockResolvedValue({ id: 'group-1', ownerId: 'owner-1', conversationId: 'conversation-1' });
    (db.groupMember.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'req', role: 'ADMIN', userId: 'owner-1' })
      .mockResolvedValueOnce(null);
    (db.userSettings.findUnique as jest.Mock).mockResolvedValue({ groupInvites: 'followers', privacyInvites: 'everyone' });
    (db.follow.findUnique as jest.Mock).mockResolvedValue(null);

    await expect(service.addMember('group-1', 'invitee-1', 'owner-1')).rejects.toThrow(
      'This user only accepts group invitations from their followers'
    );
    expect(db.follow.findUnique).toHaveBeenCalledWith({
      where: { followerId_followingId: { followerId: 'owner-1', followingId: 'invitee-1' } },
      select: { id: true },
    });
    expect(db.groupMember.create).not.toHaveBeenCalled();
  });

  it("allows a group invitation from one of the invitee's followers", async () => {
    (db.group.findUnique as jest.Mock).mockResolvedValue({ id: 'group-1', ownerId: 'owner-1', conversationId: 'conversation-1' });
    (db.groupMember.findUnique as jest.Mock)
      .mockResolvedValueOnce({ id: 'req', role: 'ADMIN', userId: 'owner-1' })
      .mockResolvedValueOnce(null);
    (db.userSettings.findUnique as jest.Mock).mockResolvedValue({ groupInvites: 'followers', privacyInvites: 'everyone' });
    (db.follow.findUnique as jest.Mock).mockResolvedValue({ id: 'follow-1' });
    (db.groupMember.create as jest.Mock).mockResolvedValue({ id: 'added', groupId: 'group-1', userId: 'invitee-1' });
    (db.participant.upsert as jest.Mock).mockResolvedValue({});

    await expect(service.addMember('group-1', 'invitee-1', 'owner-1')).resolves.toMatchObject({ id: 'added' });
    expect(db.groupMember.create).toHaveBeenCalled();
  });

  it.each([
    { name: 'Hacked Name' },
    { description: 'Changed' },
    { avatar: null },
    { memberIds: ['owner-1', 'member-1', 'newbie'] },
    { memberRoles: { 'member-1': 'ADMIN' } },
    { permissions: { changeGroupInfo: true } },
  ])('denies member management updates even with legacy grants: %j', async (data) => {
    (db.group.findUnique as jest.Mock).mockResolvedValue(makeGroup());
    (db.conversation.findUnique as jest.Mock).mockResolvedValue({ permissions: '{"changeGroupInfo":true,"addMembers":true}' });
    await expect(service.updateGroup('group-1', 'member-1', data))
      .rejects.toMatchObject({ statusCode: 403, message: 'Only group administrators can edit this group' });
    expect(db.group.update).not.toHaveBeenCalled();
    expect(db.conversation.update).not.toHaveBeenCalled();
  });

  it('allows an administrator to edit group information', async () => {
    (db.group.findUnique as jest.Mock).mockResolvedValue(makeGroup({members: [{userId:'owner-1',role:'ADMIN'},{userId:'admin-1',role:'ADMIN'}]}));
    (db.group.update as jest.Mock).mockResolvedValue({ id: 'group-1', name: 'Edited' });
    const result = await service.updateGroup('group-1', 'admin-1', { name: 'Edited' });
    expect(result.name).toBe('Edited');
  });
});

describe('GroupService message access', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (db.$transaction as jest.Mock).mockImplementation((callback: any) => callback(db));
    (db.group.findUnique as jest.Mock).mockResolvedValue(makeGroup());
    (db.groupMessage.findMany as jest.Mock).mockResolvedValue([]);
    (chatService.getMessages as jest.Mock).mockResolvedValue({ items: [] });
  });

  it('rejects reading messages for non-members', async () => {
    (db.groupMember.findUnique as jest.Mock).mockResolvedValue(null);
    await expect(service.getMessages('group-1', 'outsider-1')).rejects.toThrow(
      'Not a member of this group'
    );
    expect(db.groupMessage.findMany).not.toHaveBeenCalled();
  });

  it('allows members to read messages', async () => {
    (db.groupMember.findUnique as jest.Mock).mockResolvedValue({ id: 'gm' });
    (db.groupMessage.findMany as jest.Mock).mockResolvedValue([]);
    const result = await service.getMessages('group-1', 'member-1', undefined, 20);
    expect(result.items).toEqual([]);
    expect(chatService.getMessages).toHaveBeenCalledWith('conversation-1', 'member-1', 20, undefined);
  });
});