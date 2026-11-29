import { prisma } from '../prisma';
import { retentionCutoff, visibleMessageWhere } from './chat-retention';
import { readCommunitySettings } from './community-settings';

async function channelContext(conversationId: string, userId: string) {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { type: true, permissions: true, participants: { where: { userId }, select: { role: true } } },
  });
  if (conversation?.type !== 'CHANNEL' || !conversation.participants.length) throw new Error('Channel not found or unauthorized');
  return { permissions: conversation.permissions, role: conversation.participants[0].role };
}
async function postContext(messageId: string, userId: string) {
  const post = await prisma.message.findUnique({ where: { id: messageId }, select: { conversationId: true } });
  if (!post) throw new Error('Post not found or unauthorized');
  const ctx = await channelContext(post.conversationId, userId);
  const visible = await prisma.message.findFirst({ where: { id: messageId, ...visibleMessageWhere(userId, retentionCutoff(ctx.permissions)) }, select: { id: true } });
  if (!visible) throw new Error('Post not found or unauthorized');
  return ctx;
}
const commentSelect = { id: true, messageId: true, userId: true, content: true, createdAt: true, user: { select: { id: true, username: true, avatar: true } } } as const;
export async function recordViews(conversationId: string, userId: string, input: unknown) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 50 || input.some(id => typeof id !== 'string' || !id || id.length > 128)) throw new Error('Provide 1–50 valid post IDs');
  const ids = [...new Set(input as string[])];
  const ctx = await channelContext(conversationId, userId);
  const visible = await prisma.message.findMany({ where: { id: { in: ids }, conversationId, ...visibleMessageWhere(userId, retentionCutoff(ctx.permissions)) }, select: { id: true } });
  if (visible.length) await prisma.channelPostView.createMany({ data: visible.map(post => ({ messageId: post.id, userId })), skipDuplicates: true });
  const counts = await prisma.channelPostView.groupBy({ by: ['messageId'], where: { messageId: { in: visible.map(post => post.id) } }, _count: { _all: true } });
  return Object.fromEntries(counts.map(row => [row.messageId, row._count._all]));
}
export async function listComments(messageId: string, userId: string, cursor?: string) {
  const ctx = await postContext(messageId, userId);
  if (readCommunitySettings(ctx.permissions).channelCommentsEnabled !== true) throw new Error('Comments are disabled');
  const items = await prisma.channelPostComment.findMany({ where: { messageId }, select: commentSelect, orderBy: [{createdAt:'desc'},{id:'desc'}], take: 31, ...(cursor ? {cursor:{id:cursor},skip:1} : {}) });
  const comments = items.slice(0,30);
  return { comments, nextCursor: items.length > 30 ? comments[comments.length-1].id : null, count: await prisma.channelPostComment.count({where:{messageId}}) };
}
export async function addComment(messageId: string, userId: string, input: unknown) {
  const ctx = await postContext(messageId, userId);
  if (readCommunitySettings(ctx.permissions).channelCommentsEnabled !== true) throw new Error('Comments are disabled');
  const content = typeof input === 'string' ? input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,'').trim() : '';
  if (!content || content.length > 1000) throw new Error('Comments must contain 1–1000 characters');
  return prisma.channelPostComment.create({data:{messageId,userId,content},select:commentSelect});
}
export async function removeComment(messageId: string, commentId: string, userId: string) {
  const ctx = await postContext(messageId, userId);
  const comment = await prisma.channelPostComment.findFirst({where:{id:commentId,messageId},select:{userId:true}});
  const permitted = ctx.role === 'OWNER' || (['ADMIN','MODERATOR'].includes(ctx.role) && readCommunitySettings(ctx.permissions).deleteMessages !== false);
  if (!comment || (comment.userId !== userId && !permitted)) throw new Error('Comment not found or unauthorized');
  await prisma.channelPostComment.deleteMany({where:{id:commentId,messageId}});
  return {count:await prisma.channelPostComment.count({where:{messageId}})};
}
