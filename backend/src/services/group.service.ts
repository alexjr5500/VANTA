import { prisma } from "../prisma";
import { chatService } from "./chat.service";
import { auditLog } from "../security/auditLog";
import { mergeCommunitySettings } from "./community-settings";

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

export class GroupService {
  private async withConversationSettings(group: any) {
    if (!group?.conversationId) return { ...group, permissions: {} };
    const conversation = await prisma.conversation.findUnique({
      where: { id: group.conversationId },
      select: { permissions: true, visibility: true },
    });
    let permissions: Record<string, boolean> = {};
    try { permissions = conversation?.permissions ? JSON.parse(conversation.permissions) : {}; } catch { permissions = {}; }
    return { ...group, permissions, visibility: conversation?.visibility };
  }

  /** Enforce the invitee's privacy settings for every group-add path, including bulk creation. */
  private async assertCanInviteToGroup(targetUserId: string, requesterId: string): Promise<void> {
    const inviteSettings = await prisma.userSettings.findUnique({
      where: { userId: targetUserId },
      select: { groupInvites: true, privacyInvites: true },
    });
    const inviteModes = [inviteSettings?.groupInvites, inviteSettings?.privacyInvites]
      .filter(Boolean).map(value => String(value).toLowerCase());
    if (inviteModes.some(mode => mode === "nobody" || mode === "noone" || mode === "none")) {
      throw new Error("This user is not accepting group invitations");
    }
    if (inviteModes.some(mode => mode === "followers" || mode === "following")) {
      const requesterFollowsTarget = await prisma.follow.findUnique({
        where: { followerId_followingId: { followerId: requesterId, followingId: targetUserId } },
        select: { id: true },
      });
      if (!requesterFollowsTarget) {
        throw new Error("This user only accepts group invitations from their followers");
      }
    }
  }

  async createGroup(ownerId: string, name: string, description?: string, memberIds?: string[], avatar?: string, autoDeleteSeconds?: number) {
    const requestedMemberIds = [...new Set((memberIds || []).filter(id => typeof id === "string" && id !== ownerId))];
    if (requestedMemberIds.length) {
      const followerRows = await prisma.follow.findMany({ where: { followerId: { in: requestedMemberIds }, followingId: ownerId }, select: { followerId: true } });
      const allowedFollowers = new Set(followerRows.map(row => row.followerId));
      if (requestedMemberIds.some(id => !allowedFollowers.has(id))) throw new Error("Groups can only be created with people who follow you on VANTA");
    }
    await Promise.all(requestedMemberIds.map(userId => this.assertCanInviteToGroup(userId, ownerId)));
    const retention = Number(autoDeleteSeconds || 0);
    if (!Number.isInteger(retention) || retention < 0 || retention > 31536000) throw new Error("Invalid group auto-delete duration");
    const allMemberIds = [ownerId, ...requestedMemberIds];
    const uniqueMemberIds = [...new Set(allMemberIds)];

    const group = await prisma.group.create({
      data: {
        name,
        description,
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
      type: "GROUP", avatar, description, createdById: ownerId,
      permissions: retention > 0 ? { autoDeleteSeconds: retention } : {},
    });
    await prisma.group.update({ where: { id: group.id }, data: { conversationId: conversation.id } });

    return {
      ...group,
      conversationId: conversation.id,
      conversation,
    };
  }

  async getMyGroups(userId: string) {
    return prisma.group.findMany({
      where: { members: { some: { userId } } },
      include: {
        owner: { select: { id: true, username: true, avatar: true } },
        members: {
          include: { user: { select: { id: true, username: true, avatar: true } } },
        },
        _count: { select: { members: true, messages: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  async getGroupById(id: string, requesterId?: string) {
    const group = await prisma.group.findUnique({
      where: { id },
      include: {
        owner: { select: { id: true, username: true, avatar: true } },
        members: {
          include: { user: { select: { id: true, username: true, avatar: true } } },
        },
        _count: { select: { members: true, messages: true } },
      },
    });
    if (group && requesterId && !group.members.some(member => member.userId === requesterId)) throw new Error("Not a member of this group");
    return group ? this.withConversationSettings(group) : null;
  }

  async updateGroup(
    groupId: string,
    requesterId: string,
    data: {
      name?: string;
      description?: string;
      avatar?: string | null;
      memberIds?: string[];
      memberRoles?: Record<string, string>;
      permissions?: Record<string, unknown>;
    }
  ) {
    const group: any = await prisma.group.findUnique({
      where: { id: groupId },
      include: { members: true },
    });
    if (!group) throw new Error("Group not found");

    const requester = group.members.find((m: any) => m.userId === requesterId);
    if (!requester) throw new Error("Not a member of this group");
    const isPrivileged = requester.role === "ADMIN" || group.ownerId === requesterId;
    if (!isPrivileged) {
      // A regular member can only touch the group when the matching server-side
      // permission is explicitly enabled. This is the backend enforcement of the
      // "Members" permission toggles shown in Group settings: hiding the button
      // in the UI is never enough on its own.
      const permissions = group.conversationId
        ? parsePermissions((await prisma.conversation.findUnique({
            where: { id: group.conversationId },
            select: { permissions: true },
          }))?.permissions)
        : {};
      const canEditInfo = permissions.changeGroupInfo === true;
      const canAddMembers = permissions.addMembers === true;

      if (data.memberRoles || data.permissions) {
        throw new Error("Only group administrators can manage roles or permissions");
      }
      if (data.memberIds) {
        if (!canAddMembers) throw new Error("You do not have permission to add members to this group");
        // Members may add, but never remove, other members.
        const currentIds = group.members.map((m: any) => m.userId);
        const anyRemoval = currentIds.some((id: string) => !data.memberIds.includes(id));
        if (anyRemoval) throw new Error("Members can add people but cannot remove them");
      }
      if ((data.name !== undefined || data.description !== undefined || data.avatar !== undefined) && !canEditInfo) {
        throw new Error("You do not have permission to edit this group's information");
      }
    }

    if (data.name !== undefined && (!data.name.trim() || data.name.trim().length > 60)) {
      throw new Error("Group name must be between 1 and 60 characters");
    }
    const safeName = data.name?.trim() || group.name;
    const safeDescription = data.description !== undefined ? (data.description?.trim() || null) : group.description;
    const safeAvatar = data.avatar !== undefined ? data.avatar : group.avatar;

    // Validate memberRoles (only ADMIN/MEMBER allowed, must be existing members)
    const safeRoles: Record<string, string> = {};
    if (data.memberRoles) {
      if (requesterId !== group.ownerId) throw new Error("Only the group owner can manage administrators");
      for (const [userId, role] of Object.entries(data.memberRoles)) {
        if (userId === group.ownerId) continue; // Owner role is immutable
        if (!group.members.some((m: any) => m.userId === userId)) {
          throw new Error("Cannot change role for a user who is not a member");
        }
        if (!["ADMIN", "MEMBER"].includes(role)) throw new Error(`Invalid role: ${role}`);
        safeRoles[userId] = role;
      }
    }

    const updated = await prisma.group.update({
      where: { id: groupId },
      data: {
        name: safeName,
        description: safeDescription,
        avatar: safeAvatar,
      },
      include: {
        owner: { select: { id: true, username: true, avatar: true } },
        members: {
          include: { user: { select: { id: true, username: true, avatar: true } } },
        },
        _count: { select: { members: true, messages: true } },
      },
    });

    // Sync conversation metadata
    if (group.conversationId) {
      await prisma.conversation.update({
        where: { id: group.conversationId },
        data: {
          name: safeName,
          description: safeDescription,
          avatar: safeAvatar,
        },
      });
    }

    // Handle member additions / removals
    const requestedMemberIds = data.memberIds;
    if (requestedMemberIds) {
      const normalizedMemberIds = [...new Set([...requestedMemberIds, group.ownerId])];
      const currentIds = group.members.map((m: any) => m.userId);
      const toAdd = normalizedMemberIds.filter((id: string) => !currentIds.includes(id));
      const toRemove = currentIds.filter((id: string) => !normalizedMemberIds.includes(id) && id !== group.ownerId);
      if (requesterId !== group.ownerId && toRemove.some((id: string) => group.members.some((member: any) => member.userId === id && member.role === "ADMIN"))) {
        throw new Error("Only the group owner can remove administrators");
      }

      const activeUsers = await prisma.user.count({ where: { id: { in: normalizedMemberIds }, status: "ACTIVE" } });
      if (activeUsers !== normalizedMemberIds.length) throw new Error("One or more members do not exist");

      if (toAdd.length) {
        // A member-add action is an invitation too: honor each invitee's
        // privacy preference, regardless of whether the caller is an admin.
        await Promise.all(toAdd.map(userId => this.assertCanInviteToGroup(userId, requesterId)));
        const inviteFollows = await prisma.follow.findMany({
          where: { followerId: { in: toAdd }, followingId: requesterId },
          select: { followerId: true },
        });
        const allowedInvitees = new Set(inviteFollows.map(row => row.followerId));
        if (toAdd.some(userId => !allowedInvitees.has(userId))) {
          throw new Error("Groups can only add people who follow the inviter on VANTA");
        }
        await prisma.groupMember.createMany({
          data: toAdd.map((userId: string) => ({ groupId, userId })),
        });
        if (group.conversationId) {
          await prisma.participant.createMany({
            data: toAdd.map((userId: string) => ({ userId, conversationId: group.conversationId })),
          });
        }
      }
      if (toRemove.length) {
        await prisma.groupMember.deleteMany({ where: { groupId, userId: { in: toRemove } } });
        if (group.conversationId) {
          await prisma.participant.deleteMany({
            where: { conversationId: group.conversationId, userId: { in: toRemove } },
          });
        }
      }
    }

    if (data.permissions !== undefined) {
      const allowedPermissionKeys = ["sendMessages", "sendMedia", "sendLinks", "addMembers", "pinMessages", "changeGroupInfo"];
      if (group.conversationId) {
        const current = await prisma.conversation.findUnique({ where: { id: group.conversationId }, select: { permissions: true } });
        await prisma.conversation.update({ where: { id: group.conversationId }, data: { permissions: mergeCommunitySettings(current?.permissions, data.permissions, allowedPermissionKeys) } });
      }
    }

    // Apply role updates
    const roleUpdates = Object.entries(safeRoles);
    for (const [userId, role] of roleUpdates) {
      await prisma.groupMember.updateMany({ where: { groupId, userId }, data: { role } });
      if (group.conversationId) {
        await prisma.participant.updateMany({
          where: { conversationId: group.conversationId, userId },
          data: { role },
        });
      }
    }

    // Re-fetch when membership changed so response reflects all mutations
    if (data.memberIds || roleUpdates.length) {
      const refreshed = await prisma.group.findUnique({
        where: { id: groupId },
        include: {
          owner: { select: { id: true, username: true, avatar: true } },
          members: {
            include: { user: { select: { id: true, username: true, avatar: true } } },
          },
          _count: { select: { members: true, messages: true } },
        },
      });
      if (refreshed) return this.withConversationSettings({ ...refreshed, conversationId: group.conversationId });
    }

    return this.withConversationSettings({ ...updated, conversationId: group.conversationId });
  }

  async addMember(groupId: string, userId: string, requesterId: string) {
    const group: any = await prisma.group.findUnique({ where: { id: groupId } });
    if (!group) throw new Error("Group not found");

    // Admins can always add members; regular members may only add people when
    // the owner enabled the "Add members" permission (backend-enforced).
    const requester = await prisma.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: requesterId } },
    });
    if (!requester) throw new Error("Unauthorized");
    const entitled = requester.role === "ADMIN" || group.ownerId === requesterId;
    if (!entitled) {
      const conversation = group.conversationId
        ? await prisma.conversation.findUnique({ where: { id: group.conversationId }, select: { permissions: true } })
        : null;
      if (parsePermissions(conversation?.permissions).addMembers !== true) throw new Error("Unauthorized");
    }

    const existing = await prisma.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (existing) throw new Error("Already a member");

    // Group additions are invitations, so the target's privacy preference is
    // checked even when the requester is an owner or administrator.
    await this.assertCanInviteToGroup(userId, requesterId);

    return prisma.$transaction(async tx => {
      const added = await tx.groupMember.create({
        data: { groupId, userId },
        include: { user: { select: { id: true, username: true, avatar: true } } },
      });
      if (group.conversationId) await tx.participant.upsert({ where: { userId_conversationId: { userId, conversationId: group.conversationId } }, create: { userId, conversationId: group.conversationId }, update: {} });
      return added;
    });
  }

  /**
   * Self-join a PUBLIC group. Private groups are rejected, mirroring the
   * channel self-join flow so public Groups can be discovered and joined from
   * the Communities discovery directory.
   */
  async joinGroup(groupId: string, userId: string) {
    const group: any = await prisma.group.findUnique({ where: { id: groupId } });
    if (!group) throw new Error("Group not found");
    if (group.conversationId) {
      const conversation = await prisma.conversation.findUnique({
        where: { id: group.conversationId },
        select: { visibility: true },
      });
      if (conversation?.visibility === "PRIVATE") throw new Error("This group is private");
    }
    const existing = await prisma.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId } },
    });
    if (existing) return existing;

    return prisma.$transaction(async tx => {
      const joined = await tx.groupMember.create({
        data: { groupId, userId },
        include: { user: { select: { id: true, username: true, avatar: true } } },
      });
      if (group.conversationId) await tx.participant.upsert({ where: { userId_conversationId: { userId, conversationId: group.conversationId } }, create: { userId, conversationId: group.conversationId }, update: {} });
      return joined;
    });
  }

  async removeMember(groupId: string, userId: string, requesterId: string) {
    const group: any = await prisma.group.findUnique({ where: { id: groupId } });
    if (!group) throw new Error("Group not found");
    if (userId === group.ownerId) throw new Error("The group owner cannot leave or be removed");
    if (userId === requesterId) {
      // User leaving themselves
      await prisma.$transaction(async tx => {
        await tx.groupMember.deleteMany({ where: { groupId, userId } });
        if (group.conversationId) await tx.participant.deleteMany({ where: { conversationId: group.conversationId, userId } });
      });
      return { success: true };
    }

    const requester = await prisma.groupMember.findUnique({
      where: { groupId_userId: { groupId, userId: requesterId } },
    });
    if (!requester || (requester.role !== "ADMIN" && group.ownerId !== requesterId)) throw new Error("Unauthorized");
    const target = await prisma.groupMember.findUnique({ where: { groupId_userId: { groupId, userId } } });
    if (target?.role === "ADMIN" && requesterId !== group.ownerId) throw new Error("Only the group owner can remove administrators");

    await prisma.$transaction(async tx => {
      await tx.groupMember.deleteMany({ where: { groupId, userId } });
      if (group.conversationId) await tx.participant.deleteMany({ where: { conversationId: group.conversationId, userId } });
    });
    return { success: true };
  }

  private async ensureConversation(groupId: string) {
    const group = await prisma.group.findUnique({ where: { id: groupId }, include: { members: true } });
    if (!group) throw new Error("Group not found");
    let conversationId = group.conversationId;
    if (!conversationId) {
      const conversation = await chatService.createConversation(group.members.map(member => member.userId), group.name, true, {
        type: "GROUP", avatar: group.avatar || undefined, description: group.description || undefined, createdById: group.ownerId,
      });
      conversationId = conversation.id;
      await prisma.group.update({ where: { id: groupId }, data: { conversationId } });
    }
    // Move any legacy posts once, preserving their original authors and times.
    await prisma.$transaction(async tx => {
      const legacy = await tx.groupMessage.findMany({ where: { groupId }, select: { authorId: true, content: true, createdAt: true } });
      if (legacy.length) {
        await tx.message.createMany({ data: legacy.map(message => ({ conversationId: conversationId!, senderId: message.authorId, content: message.content, createdAt: message.createdAt })) });
        await tx.groupMessage.deleteMany({ where: { groupId } });
      }
    });
    return conversationId;
  }

  async sendMessage(groupId: string, authorId: string, content: string) {
    const member = await prisma.groupMember.findUnique({ where: { groupId_userId: { groupId, userId: authorId } } });
    if (!member) throw new Error("Not a member of this group");
    const conversationId = await this.ensureConversation(groupId);
    // Shared chat persistence enforces group permissions and keeps sockets,
    // attachments, replies, reads, and history consistent with the main inbox.
    return chatService.sendMessage(conversationId, authorId, content);
  }

  async getMessages(groupId: string, requesterId?: string, cursor?: string, limit: number = 50, readOnly = false) {
    if (!requesterId) throw new Error("Please sign in to continue");
    const member = await prisma.groupMember.findUnique({ where: { groupId_userId: { groupId, userId: requesterId } }, select: { id: true } });
    if (!member) throw new Error("Not a member of this group");
    const conversationId = readOnly ? (await prisma.group.findUnique({ where: { id: groupId }, select: { conversationId: true } }))?.conversationId : await this.ensureConversation(groupId);
    if (!conversationId) throw new Error('No existing conversation');
    return chatService.getMessages(conversationId, requesterId, limit, cursor);
  }

  /**
   * Transfer group ownership to another member.
   *
   * Runs inside ONE database transaction so the group can never end up with two
   * owners (or zero) when an update fails halfway:
   *   - `Group.ownerId` moves to the target member
   *   - the new owner's member role becomes ADMIN and their conversation
   *     participant role becomes OWNER (mirroring how the original owner was
   *     created); the previous owner keeps ADMIN on both
   *   - every participant's conversation participant row stays consistent
   *
   * Only the current owner may transfer, and only to an existing member. The
   * change is persisted, audited, and the caller broadcasts a realtime refresh.
   */
  async transferOwnership(groupId: string, requesterId: string, targetUserId: string) {
    const normalizedTarget = typeof targetUserId === "string" ? targetUserId.trim() : "";
    if (!normalizedTarget) throw new Error("Please choose a member to transfer ownership to.");
    if (normalizedTarget === requesterId) throw new Error("You are already the owner of this group");

    const group: any = await prisma.group.findUnique({
      where: { id: groupId },
      include: { members: true },
    });
    if (!group) throw new Error("Group not found");
    if (group.ownerId !== requesterId) throw new Error("Only the group owner can transfer ownership");

    const target = group.members.find((m: any) => m.userId === normalizedTarget);
    if (!target) throw new Error("The selected member is no longer part of this group");

    const updated = await prisma.$transaction(async tx => {
      await tx.group.update({ where: { id: groupId }, data: { ownerId: normalizedTarget } });
      // New owner receives owner privileges; previous owner keeps an ADMIN seat
      // so they stay involved without retaining owner powers.
      await tx.groupMember.updateMany({ where: { groupId, userId: normalizedTarget }, data: { role: "ADMIN" } });
      await tx.groupMember.updateMany({ where: { groupId, userId: requesterId }, data: { role: "ADMIN" } });
      if (group.conversationId) {
        // The new owner takes the OWNER participant role (the role the original
        // owner held from creation) so `currentRole` reflects ownership in every
        // client; the previous owner drops to an ADMIN seat.
        await tx.participant.updateMany({ where: { conversationId: group.conversationId, userId: normalizedTarget }, data: { role: "OWNER" } });
        await tx.participant.updateMany({ where: { conversationId: group.conversationId, userId: requesterId }, data: { role: "ADMIN" } });
      }
      return tx.group.findUnique({
        where: { id: groupId },
        include: {
          owner: { select: { id: true, username: true, avatar: true } },
          members: { include: { user: { select: { id: true, username: true, avatar: true } } } },
          _count: { select: { members: true, messages: true } },
        },
      });
    });
    if (!updated) throw new Error("Group not found");

    auditLog.log({
      userId: requesterId,
      action: "GROUP_OWNERSHIP_TRANSFERRED",
      metadata: { groupId, groupName: group.name, from: requesterId, to: normalizedTarget, conversationId: group.conversationId },
      severity: "WARNING",
    }).catch(() => undefined);

    return this.withConversationSettings({ ...updated, conversationId: group.conversationId });
  }

  async deleteGroup(id: string, userId: string) {
    const group = await prisma.group.findUnique({ where: { id } });
    if (!group) throw new Error("Group not found");
    if (group.ownerId !== userId) throw new Error("Unauthorized");

    await prisma.group.delete({ where: { id } });
    return { success: true };
  }
}

export const groupService = new GroupService();