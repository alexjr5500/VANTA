import { prisma } from '../prisma';
import { parseKlipyReference } from './klipy';
import { messageIsVisible, retentionCutoff } from './chat-retention';
import { assertDirectMessageAllowed } from './chat.service';
import { assertChatContactApproved } from './chat-contact.service';

export type SharePurpose = 'forward' | 'story' | 'ai';
export type CollectionKind = 'BOOKMARK' | 'SAVED';
const MAX_MESSAGES = 10;
export const MAX_SHARE_FILE_BYTES = 50 * 1024 * 1024;
const MAX_SHARE_BYTES = 100 * 1024 * 1024;
const supportedTypes = new Set(['TEXT', 'IMAGE', 'VIDEO', 'AUDIO', 'FILE']);

export function shareIds(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_MESSAGES ||
      value.some(id => typeof id !== 'string' || !id.length || id.length > 128) || new Set(value).size !== value.length) {
    throw new Error('Select between 1 and 10 distinct messages');
  }
  return value as string[];
}
export function collectionKind(value: unknown): CollectionKind {
  if (value === 'BOOKMARK' || value === 'SAVED') return value;
  throw new Error('Invalid collection');
}
const selection = (userId: string) => ({
  conversation: { include: { participants: { where: { userId }, select: { userId: true } } } },
  hiddenBy: { where: { userId }, select: { userId: true } },
  attachments: true,
} as const);

function readable(message: any, userId: string) {
  return !!message?.conversation?.participants?.length &&
    messageIsVisible(message, userId, retentionCutoff(message.conversation.permissions));
}

export async function loadShareMessages(userId: string, ids: string[]) {
  const messages = await prisma.message.findMany({ where: { id: { in: ids } }, include: selection(userId) });
  const byId = new Map(messages.map(message => [message.id, message]));
  const ordered = ids.map(id => byId.get(id));
  if (ordered.some(message => !readable(message, userId))) throw new Error('One or more messages are unavailable or unauthorized');
  // A user cannot combine unrelated chats into one selection.
  const result = ordered as typeof messages;
  if (new Set(result.map(message => message.conversationId)).size !== 1) throw new Error('Select messages from one conversation');
  return result;
}

export async function prepareMessageShare(userId: string, ids: string[], purpose: SharePurpose) {
  const messages = await loadShareMessages(userId, ids);
  if (purpose === 'story' || purpose === 'ai') {
    if (messages.some(message => message.conversation.type !== 'CHANNEL' || message.conversation.visibility !== 'PUBLIC')) {
      throw new Error('Story and AI actions are available only for public channel posts');
    }
  }
  if (purpose === 'story' && messages.length !== 1) throw new Error('Choose one public channel post for your story');
  if (messages.some(message => message.type === 'KLIPY' ? purpose !== 'forward' || !parseKlipyReference(message.content) || message.attachments.length !== 0 : !supportedTypes.has(message.type) || (message.type !== 'TEXT' && !message.attachments.length))) throw new Error('This selection contains message types or legacy attachments that cannot be shared');
  const files = purpose === 'ai' ? [] : await prisma.uploadedFile.findMany({
    where: { category: 'message', recordType: 'Message', recordId: { in: ids }, deletedAt: null },
    select: { id: true, recordId: true, url: true, originalName: true, mimeType: true, fileType: true, size: true },
  });
  let total = 0;
  const posts = messages.map(message => {
    const media = purpose === 'ai' ? [] : message.attachments.map(attachment => {
      const file = files.find(item => item.recordId === message.id && item.url === attachment.url);
      if (!file || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_SHARE_FILE_BYTES) {
        throw new Error('An attachment is unavailable or exceeds the 50 MB forwarding limit');
      }
      if (/^vanta-klipy-(gif|sticker)-[0-9]+\.gif$/i.test(file.originalName)) throw new Error('Legacy KLIPY media cannot be copied or forwarded');
      total += file.size;
      return { id: file.id, name: file.originalName, type: file.fileType, mimeType: file.mimeType, size: file.size };
    });
    if (purpose !== 'ai' && (media.length > 10 || (!message.content.trim() && !media.length))) throw new Error('This post cannot be shared');
    if (purpose === 'story' && (media.length > 1 || media.some(file => !['IMAGE', 'VIDEO'].includes(file.type)))) {
      throw new Error('Choose a text post or a post with one photo or video for your story');
    }
    return { id: message.id, conversationId: message.conversationId, source: message.conversation.name || 'VANTA channel', content: message.content, type: message.type, media };
  });
  if (total > MAX_SHARE_BYTES) throw new Error('Choose fewer attachments (100 MB per selection)');
  if (purpose === 'ai' && !posts.some(post => post.content.trim())) throw new Error('Select a public post containing text');
  return posts;
}

export async function validateForwardDestination(userId: string, destinationId: string, posts: Awaited<ReturnType<typeof prepareMessageShare>>) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: destinationId },
    include: { participants: { select: { userId: true, role: true } } },
  });
  const member = conversation?.participants.find(item => item.userId === userId);
  if (!conversation || !member) throw new Error('Conversation not found or unauthorized');
  const privileged = ['OWNER', 'ADMIN', 'MODERATOR'].includes(member.role);
  let permissions: Record<string, unknown> = {};
  try { permissions = JSON.parse(conversation.permissions || '{}') || {}; } catch { /* default */ }
  if (conversation.type === 'CHANNEL' && posts.some(post => post.type === 'KLIPY')) throw new Error('KLIPY expressions are only supported in chats');
  if (conversation.type === 'CHANNEL' && !privileged && permissions.postMessages !== true) throw new Error('Only channel administrators can publish posts');
  if (conversation.type === 'GROUP' && !privileged) {
    if (permissions.sendMessages === false) throw new Error('Members cannot send messages in this group');
    if (permissions.sendMedia === false && posts.some(post => post.media.length > 0 || post.type === 'KLIPY')) throw new Error('Members cannot send media in this group');
    if (permissions.sendLinks === false && posts.some(post => /\b(?:https?:\/\/|www\.)\S+/i.test(post.content))) throw new Error('Members cannot send links in this group');
  }
  if (!conversation.isGroup && !['GROUP','CHANNEL'].includes(conversation.type)) {
    const peer = conversation.participants.find(item => item.userId !== userId);
    if (peer) {
      await assertDirectMessageAllowed(userId, peer.userId);
      await assertChatContactApproved(userId, peer.userId, destinationId);
    }
  }
}

export async function shareMediaFile(userId: string, messageId: string, fileId: string, purpose: 'forward' | 'story') {
  const [post] = await prepareMessageShare(userId, [messageId], purpose);
  if (!post.media.some(file => file.id === fileId)) throw new Error('Attachment unavailable');
  const file = await prisma.uploadedFile.findFirst({
    where: { id: fileId, recordId: messageId, recordType: 'Message', category: 'message', deletedAt: null },
  });
  if (!file?.path || file.size > MAX_SHARE_FILE_BYTES) throw new Error('Attachment unavailable');
  return file;
}

export async function shareDestinations(userId: string, query: string, type: string, cursor?: string) {
  const typeFilter = ['DIRECT', 'GROUP', 'CHANNEL'].includes(type) ? type : undefined;
  const search = query.trim().slice(0, 80).replace(/^@/, '');
  const rows = await prisma.conversation.findMany({
    where: {
      participants: { some: { userId } },
      ...(typeFilter ? { type: typeFilter } : {}),
      ...(search ? { OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { handle: { contains: search, mode: 'insensitive' } },
        { participants: { some: { userId: { not: userId }, user: { OR: [
          { username: { contains: search, mode: 'insensitive' } },
          { fullName: { contains: search, mode: 'insensitive' } },
        ] } } } },
      ] } : {}),
    },
    include: { participants: { select: { userId: true, role: true, user: { select: { username: true, fullName: true, avatar: true } } } } },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    take: 41,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const items = rows.slice(0, 40).flatMap(row => {
    const role = row.participants.find(member => member.userId === userId)?.role;
    const privileged = ['OWNER', 'ADMIN', 'MODERATOR'].includes(role || '');
    let permissions: Record<string, unknown> = {};
    try { permissions = JSON.parse(row.permissions || '{}') || {}; } catch { /* default */ }
    if (row.type === 'CHANNEL' && !privileged && permissions.postMessages !== true) return [];
    if (row.type === 'GROUP' && !privileged && permissions.sendMessages === false) return [];
    const peer = row.type === 'DIRECT' ? row.participants.find(member => member.userId !== userId)?.user : undefined;
    return [{ id: row.id, type: row.type, name: row.name || peer?.fullName || peer?.username || 'Conversation', username: peer?.username, avatar: peer?.avatar || row.avatar }];
  });
  return { items, nextCursor: rows.length > 40 ? rows[39].id : null };
}

export async function saveChatPosts(userId: string, ids: string[], kind: CollectionKind) {
  await loadShareMessages(userId, ids);
  await prisma.savedChatPost.createMany({ data: ids.map(messageId => ({ userId, messageId, kind })), skipDuplicates: true });
}
export async function removeChatPost(userId: string, messageId: string, kind: CollectionKind) {
  await prisma.savedChatPost.deleteMany({ where: { userId, messageId, kind } });
}
export async function listChatPosts(userId: string, kind: CollectionKind, cursor?: string) {
  const rows = await prisma.savedChatPost.findMany({
    where: { userId, kind },
    include: { message: { include: selection(userId) } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 41,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  return {
    items: rows.slice(0, 40).filter(row => readable(row.message, userId)).map(row => ({
      messageId: row.messageId, conversationId: row.message.conversationId,
      source: row.message.conversation.name || 'Conversation',
      content: supportedTypes.has(row.message.type) ? row.message.content : row.message.type + ' message', attachmentCount: row.message.attachments.length, createdAt: row.createdAt,
    })),
    nextCursor: rows.length > 40 ? rows[39].id : null,
  };
}
