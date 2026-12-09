import { prisma } from "../prisma";
import { chatService } from "./chat.service";
import { AppError, conflict } from "../utils/api-error";
import { auditLog } from "../security/auditLog";
import { mergeCommunitySettings } from "./community-settings";
import type { ChannelTransferProof } from "./channel-transfer-auth";

/** Parses the JSON permission blob stored on the linked Conversation. */
function parsePermissions(value: string | null | undefined): Record<string, boolean> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export class ChannelService {
  /** Enforce invitee privacy for subscribers added by an owner/admin. */
  private async assertCanInviteToChannel(targetUserId: string, requesterId: string): Promise<void> {
    const settings = await prisma.userSettings.findUnique({
      where: { userId: targetUserId },
      select: { communityInvites: true, privacyInvites: true },
    });
    const modes = [settings?.communityInvites, settings?.privacyInvites]
      .filter(Boolean).map(value => String(value).toLowerCase());
    if (modes.some(mode => ["nobody", "noone", "none"].includes(mode))) {
      throw new Error("This user is not accepting community invitations");
    }
    if (modes.some(mode => mode === "followers" || mode === "following")) {
      const followsInviter = await prisma.follow.findUnique({
        where: { followerId_followingId: { followerId: targetUserId, followingId: requesterId } },
        select: { id: true },
      });
      if (!followsInviter) {
        throw new Error("This user only accepts community invitations from accounts they follow");
      }
    }
  }

  private async withConversationSettings(channel: any) {
    if (!channel?.conversationId) return { ...channel, handle: null, visibility: "PUBLIC", permissions: {} };
    const conversation = await prisma.conversation.findUnique({ where: { id: channel.conversationId }, select: { handle: true, visibility: true, permissions: true } });
    let permissions: Record<string, boolean> = {};
    try { permissions = conversation?.permissions ? JSON.parse(conversation.permissions) : {}; } catch { permissions = {}; }
    return { ...channel, handle: conversation?.handle, visibility: conversation?.visibility || "PUBLIC", permissions };
  }

  async createChannel(ownerId: string, name: string, description?: string, category?: string, memberIds?: string[], avatar?: string, handle?: string, visibility: string = "PUBLIC") {
    const existing = await prisma.channel.findUnique({ where: { name } });
    if (existing) throw conflict("NAME_ALREADY_EXISTS", "That channel name is already in use. Please choose another one.");

    // The @handle doubles as a unique public identifier (mirrors usernames).
    // Surface a clear conflict instead of letting the unique constraint leak.
    if (handle && handle.trim()) {
      const normalizedHandle = handle.trim().toLowerCase();
      const handleOwner = await prisma.conversation.findFirst({
        where: { handle: { equals: normalizedHandle, mode: "insensitive" } },
        select: { id: true },
      });
      if (handleOwner) throw conflict("USERNAME_ALREADY_EXISTS", "That username is already in use. Please choose another one.");
    }

    const allMemberIds = [ownerId, ...(memberIds?.filter(id => id !== ownerId) || [])];
    const uniqueMemberIds = [...new Set(allMemberIds)];
    await Promise.all(uniqueMemberIds.filter(id => id !== ownerId).map(userId => this.assertCanInviteToChannel(userId, ownerId)));

    const channel = await prisma.channel.create({
      data: {
        name,
        description,
        category,
        avatar,
        ownerId,
        members: {
          create: uniqueMemberIds.map(userId => ({
            userId,
            role: userId === ownerId ? "ADMIN" : "MEMBER",
          })),
        },
      },
      include: {
        owner: { select: { id: true, username: true, avatar: true } },
        members: {
          include: { user: { select: { id: true, username: true, avatar: true } } },
        },
        _count: { select: { members: true, messages: true } },
      },
    });

    const conversation = await chatService.createConversation(uniqueMemberIds, name, true, {
      type: "CHANNEL", avatar, description, handle, visibility, createdById: ownerId,
    });
    await prisma.channel.update({ where: { id: channel.id }, data: { conversationId: conversation.id } });

    return {
      ...channel,
      conversationId: conversation.id,
      conversation,
    };
  }

  async getChannels(cursor?: string, limit: number = 20, requesterId?: string) {
    // Public discovery must NEVER surface private channels. The access rule is
    // enforced here by joining the linked Conversation and keeping only the
    // discoverable (non-PRIVATE) ones — mirroring the Discover feed.
    const channels = await prisma.channel.findMany({
      orderBy: { createdAt: "desc" },
      take: limit * 3 + 2,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        conversation: { select: { visibility: true, id: true } },
        owner: { select: { id: true, username: true, avatar: true } },
        _count: { select: { members: true, messages: true } },
      },
    });
    const publicChannels = channels.filter(channel => channel.conversation?.visibility !== "PRIVATE");
    const page = publicChannels.slice(0, limit + 1);
    const nextCursor = page.length > limit ? page.pop()?.id : undefined;
    const items = page.map(channel => {
      const { conversation: conversationRef, ...rest } = channel;
      return { ...rest, conversationId: conversationRef?.id ?? undefined, visibility: conversationRef?.visibility || "PUBLIC" };
    });
    return { items, nextCursor };
  }

  async getChannelById(id: string, requesterId?: string) {
    const channel = await prisma.channel.findUnique({
      where: { id },
      include: {
        owner: { select: { id: true, username: true, avatar: true } },
        members: {
          include: { user: { select: { id: true, username: true, avatar: true } } },
        },
        _count: { select: { members: true, messages: true } },
      },
    });
    if (channel && requesterId && !channel.members.some(member => member.userId === requesterId)) throw new Error("Not a member of this channel");
    return channel ? this.withConversationSettings(channel) : null;
  }

  async updateChannel(
    channelId: string,
    requesterId: string,
    data: {
      name?: string;
      description?: string;
      avatar?: string | null;
      category?: string;
      visibility?: string;
      handle?: string;
      memberIds?: string[];
      memberRoles?: Record<string, string>;
      permissions?: Record<string, unknown>;
    }
  ) {
    const channel: any = await prisma.channel.findUnique({
      where: { id: channelId },
      include: { members: true },
    });
    if (!channel) throw new Error("Channel not found");

    const requester = channel.members.find((m: any) => m.userId === requesterId);
    if (!requester || (channel.ownerId !== requesterId && !["OWNER", "ADMIN"].includes(requester.role))) {
      throw new AppError(403, "FORBIDDEN", "Only channel administrators can edit this channel");
    }

    if (data.permissions !== undefined && requesterId !== channel.ownerId) {
      throw new Error("Only the channel owner can change channel permissions");
    }

    // Backend enforcement of the channel permission toggles. A non-owner may
    // edit channel info / subscribers only while the owner granted it.
    const channelPermissions = channel.conversationId
      ? parsePermissions((await prisma.conversation.findUnique({
          where: { id: channel.conversationId },
          select: { permissions: true },
        }))?.permissions)
      : {};
    if (requesterId !== channel.ownerId) {
      const infoChanges = data.name !== undefined
        || data.description !== undefined
        || data.avatar !== undefined
        || data.category !== undefined
        || data.visibility !== undefined
        || data.handle !== undefined;
      if (infoChanges && channelPermissions.manageChannelInfo === false) {
        throw new Error("Only the channel owner can manage channel information");
      }
      if (data.memberIds && channelPermissions.manageSubscribers === false) {
        throw new Error("Only the channel owner can manage subscribers");
      }
    }

    if (data.name !== undefined && (!data.name.trim() || data.name.trim().length > 60)) {
      throw new Error("Channel name must be between 1 and 60 characters");
    }
    const safeName = data.name?.trim() || channel.name;
    const safeDescription = data.description !== undefined ? (data.description?.trim() || null) : channel.description;
    const safeAvatar = data.avatar !== undefined ? data.avatar : channel.avatar;
    const safeCategory = data.category !== undefined ? (data.category?.trim() || null) : channel.category;
    const conversationSettings = channel.conversationId
      ? await prisma.conversation.findUnique({ where: { id: channel.conversationId }, select: { visibility: true, permissions: true } })
      : null;
    const currentVisibility = conversationSettings?.visibility || "PUBLIC";
    const safeVisibility = data.visibility !== undefined ? (["PUBLIC", "PRIVATE"].includes(data.visibility) ? data.visibility : currentVisibility) : currentVisibility;
    const safeHandle = data.handle !== undefined ? (data.handle.trim().replace(/^@/, "") || null) : undefined;

    const safeRoles: Record<string, string> = {};
    if (data.memberRoles) {
      if (requesterId !== channel.ownerId) throw new Error("Only the channel owner can manage administrators");
      for (const [userId, role] of Object.entries(data.memberRoles)) {
        if (userId === channel.ownerId) continue;
        if (!channel.members.some((member: any) => member.userId === userId)) throw new Error("Cannot change role for a user who is not a member");
        if (!["ADMIN", "MODERATOR", "MEMBER"].includes(role)) throw new Error(`Invalid role: ${role}`);
        safeRoles[userId] = role;
      }
    }
    const requestedMemberIds = data.memberIds ? [...new Set([...data.memberIds, channel.ownerId])] : undefined;
    if (requestedMemberIds) {
      const currentIds = channel.members.map((member: any) => member.userId);
      const toAdd = requestedMemberIds.filter(id => !currentIds.includes(id));
      await Promise.all(toAdd.map(userId => this.assertCanInviteToChannel(userId, requesterId)));
      const activeUsers = await prisma.user.count({ where: { id: { in: requestedMemberIds }, status: "ACTIVE" } });
      if (activeUsers !== requestedMemberIds.length) throw new Error("One or more members do not exist");
      const currentPrivilegedIds = channel.members.filter((member: any) => ["ADMIN", "MODERATOR"].includes(member.role)).map((member: any) => member.userId);
      const removingPrivileged = currentPrivilegedIds.some((id: string) => !requestedMemberIds.includes(id));
      if (requesterId !== channel.ownerId && removingPrivileged) throw new Error("Only the channel owner can remove administrators");
    }

    await prisma.$transaction(async tx => {
      await tx.channel.update({ where: { id: channelId }, data: { name: safeName, description: safeDescription, avatar: safeAvatar, category: safeCategory } });
      if (channel.conversationId) await tx.conversation.update({ where: { id: channel.conversationId }, data: { name: safeName, description: safeDescription, avatar: safeAvatar, visibility: safeVisibility, ...(safeHandle !== undefined ? { handle: safeHandle } : {}), ...(data.permissions !== undefined ? { permissions: mergeCommunitySettings(conversationSettings?.permissions, data.permissions, ["postMessages", "editMessages", "deleteMessages", "manageChannelInfo", "manageSubscribers"]) } : {}) } });
      if (requestedMemberIds) {
        const currentIds = channel.members.map((member: any) => member.userId);
        const toAdd = requestedMemberIds.filter(id => !currentIds.includes(id));
        const toRemove = currentIds.filter((id: string) => !requestedMemberIds.includes(id) && id !== channel.ownerId);
        if (toAdd.length) {
          await tx.channelMember.createMany({ data: toAdd.map(userId => ({ channelId, userId })) });
          if (channel.conversationId) await tx.participant.createMany({ data: toAdd.map(userId => ({ conversationId: channel.conversationId, userId })) });
        }
        if (toRemove.length) {
          await tx.channelMember.deleteMany({ where: { channelId, userId: { in: toRemove } } });
          if (channel.conversationId) await tx.participant.deleteMany({ where: { conversationId: channel.conversationId, userId: { in: toRemove } } });
        }
      }
      for (const [userId, role] of Object.entries(safeRoles)) {
        await tx.channelMember.updateMany({ where: { channelId, userId }, data: { role } });
        if (channel.conversationId) await tx.participant.updateMany({ where: { conversationId: channel.conversationId, userId }, data: { role } });
      }
    });
    const updated = await this.getChannelById(channelId);
    return { ...updated, conversationId: channel.conversationId, visibility: safeVisibility };
  }

  async joinChannel(channelId: string, userId: string) {
    const channel: any = await prisma.channel.findUnique({ where: { id: channelId } });
    if (!channel) throw new Error("Channel not found");
    if (channel.conversationId) {
      const conversation = await prisma.conversation.findUnique({ where: { id: channel.conversationId }, select: { visibility: true } });
      if (conversation?.visibility === "PRIVATE") throw new Error("This channel is private");
    }
    const existing = await prisma.channelMember.findUnique({
      where: { channelId_userId: { channelId, userId } },
    });
    if (existing) return existing;

    return prisma.$transaction(async tx => {
      const joined = await tx.channelMember.create({
        data: { channelId, userId },
        include: { user: { select: { id: true, username: true, avatar: true } } },
      });
      if (channel.conversationId) await tx.participant.upsert({ where: { userId_conversationId: { userId, conversationId: channel.conversationId } }, create: { userId, conversationId: channel.conversationId }, update: {} });
      return joined;
    });
  }

  async leaveChannel(channelId: string, userId: string) {
    const channel: any = await prisma.channel.findUnique({ where: { id: channelId } });
    if (!channel) throw new Error("Channel not found");
    if (channel.ownerId === userId) throw new Error("The channel owner cannot leave the channel");
    await prisma.$transaction(async tx => {
      await tx.channelMember.deleteMany({ where: { channelId, userId } });
      if (channel.conversationId) await tx.participant.deleteMany({ where: { conversationId: channel.conversationId, userId } });
    });
    return { success: true };
  }

  private async ensureConversation(channelId: string) {
    const channel = await prisma.channel.findUnique({ where: { id: channelId }, include: { members: true } });
    if (!channel) throw new Error("Channel not found");
    let conversationId = channel.conversationId;
    if (!conversationId) {
      const conversation = await chatService.createConversation(channel.members.map(member => member.userId), channel.name, true, {
        type: "CHANNEL", avatar: channel.avatar || undefined, description: channel.description || undefined,
        visibility: "PUBLIC", createdById: channel.ownerId,
      });
      conversationId = conversation.id;
      await prisma.channel.update({ where: { id: channelId }, data: { conversationId } });
    }
    // Migrate legacy posts once into the shared timeline.
    await prisma.$transaction(async tx => {
      const legacy = await tx.channelMessage.findMany({ where: { channelId }, select: { authorId: true, content: true, createdAt: true } });
      if (legacy.length) {
        await tx.message.createMany({ data: legacy.map(message => ({ conversationId: conversationId!, senderId: message.authorId, content: message.content, createdAt: message.createdAt })) });
        await tx.channelMessage.deleteMany({ where: { channelId } });
      }
    });
    return conversationId;
  }

  async sendMessage(channelId: string, authorId: string, content: string) {
    const member = await prisma.channelMember.findUnique({ where: { channelId_userId: { channelId, userId: authorId } } });
    if (!member) throw new Error("Not a member of this channel");
    const conversationId = await this.ensureConversation(channelId);
    return chatService.sendMessage(conversationId, authorId, content);
  }

  async getMessages(channelId: string, requesterId?: string, cursor?: string, limit: number = 50, readOnly = false) {
    if (!requesterId) throw new Error("Please sign in to continue");
    const member = await prisma.channelMember.findUnique({ where: { channelId_userId: { channelId, userId: requesterId } }, select: { id: true } });
    if (!member) throw new Error("Not a member of this channel");
    const conversationId = readOnly ? (await prisma.channel.findUnique({ where: { id: channelId }, select: { conversationId: true } }))?.conversationId : await this.ensureConversation(channelId);
    if (!conversationId) throw new Error('No existing conversation');
    return chatService.getMessages(conversationId, requesterId, limit, cursor);
  }

  /**
   * Transfer channel ownership to another member.
   *
   * Atomic, single-transaction ownership change:
   *   - `Channel.ownerId` moves to the target member
   *   - the new owner's member/participant role becomes OWNER
   *   - the previous owner drops to ADMIN (still privileged, no longer owner)
   *
   * Only the current owner may transfer, and only to an existing member. The
   * change is persisted, audited, and the caller broadcasts a realtime refresh.
   */
  async transferOwnership(channelId: string, requesterId: string, targetUserId: string, proof: ChannelTransferProof) {
    const normalizedTarget = typeof targetUserId === "string" ? targetUserId.trim() : "";
    if (!normalizedTarget) throw new Error("Please choose a member to transfer ownership to.");
    if (normalizedTarget === requesterId) throw new Error("You are already the owner of this channel");

    const channel: any = await prisma.channel.findUnique({
      where: { id: channelId },
      include: { members: true },
    });
    if (!channel) throw new Error("Channel not found");
    if (channel.ownerId !== requesterId) throw new Error("Only the channel owner can transfer ownership");

    const target = channel.members.find((m: any) => m.userId === normalizedTarget);
    if (!target) throw new Error("The selected member is no longer part of this channel");

    await prisma.$transaction(async tx => {
      if (!proof?.sessionId || !proof.passwordHash || !proof.twoFactorSecret) throw new AppError(403, "FORBIDDEN", "Fresh identity verification is required.");
      const account = await tx.user.updateMany({ where: { id: requesterId, passwordHash: proof.passwordHash, twoFactorEnabled: true, twoFactorSecret: proof.twoFactorSecret, status: "ACTIVE", OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }] }, data: { twoFactorEnabled: true } });
      const session = await tx.session.findFirst({ where: { id: proof.sessionId, userId: requesterId, expiresAt: { gt: new Date() } }, select: { id: true } });
      if (account.count !== 1 || !session) throw new AppError(403, "FORBIDDEN", "Account security or session changed. Verify your identity again.");
      // Compare-and-swap prevents a stale owner from overwriting a completed
      // concurrent transfer. Require both memberships to still exist; any
      // failed update aborts the transaction rather than splitting ownership.
      const changed = await tx.channel.updateMany({ where: { id: channelId, ownerId: requesterId }, data: { ownerId: normalizedTarget } });
      if (changed.count !== 1) throw new Error("Only the current channel owner can transfer ownership");
      const targetRole = await tx.channelMember.updateMany({ where: { channelId, userId: normalizedTarget }, data: { role: "OWNER" } });
      const previousRole = await tx.channelMember.updateMany({ where: { channelId, userId: requesterId }, data: { role: "ADMIN" } });
      if (targetRole.count !== 1 || previousRole.count !== 1) throw new Error("Channel membership changed; please refresh before transferring ownership");
      if (channel.conversationId) {
        const targetParticipant = await tx.participant.updateMany({ where: { conversationId: channel.conversationId, userId: normalizedTarget }, data: { role: "OWNER" } });
        const previousParticipant = await tx.participant.updateMany({ where: { conversationId: channel.conversationId, userId: requesterId }, data: { role: "ADMIN" } });
        if (targetParticipant.count !== 1 || previousParticipant.count !== 1) throw new Error("Channel membership changed; please refresh before transferring ownership");
      }
    });

    auditLog.log({
      userId: requesterId,
      action: "CHANNEL_OWNERSHIP_TRANSFERRED",
      metadata: { channelId, channelName: channel.name, from: requesterId, to: normalizedTarget, conversationId: channel.conversationId },
      severity: "WARNING",
    }).catch(() => undefined);

    const updated = await this.getChannelById(channelId);
    return updated;
  }

  async deleteChannel(id: string, userId: string) {
    const channel = await prisma.channel.findUnique({ where: { id } });
    if (!channel) throw new Error("Channel not found");
    if (channel.ownerId !== userId) throw new Error("Unauthorized");

    await prisma.channel.delete({ where: { id } });
    return { success: true };
  }
}

export const channelService = new ChannelService();