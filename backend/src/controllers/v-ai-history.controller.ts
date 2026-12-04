import type { Response } from 'express';
import type { AuthRequest } from '../middleware/auth.middleware';
import { prisma } from '../prisma';
import { authorizeVAi } from './v-ai.controller';
import { permittedChat } from '../ai/v-ai-provider';
import { automaticTitle, expiry, HISTORY_LIMIT, historyEnabled, lockActiveOwner, MEMORY_LIMIT, ownedConversation, validateTranscript } from '../ai/v-ai-history';

const summary = { id:true, title:true, archived:true, revision:true, createdAt:true, updatedAt:true, expiresAt:true } as const;
const detail = { ...summary, messages: { orderBy: { position: 'asc' as const }, select: { role:true, content:true, status:true } } };
type Handler = (req: AuthRequest, res: Response, userId: string) => Promise<void>;
function handle(fn: Handler, write = false) {
  return async (req: AuthRequest, res: Response): Promise<void> => {
    res.setHeader('Cache-Control','private, no-store');
    const userId = req.user?.userId;
    if (!userId) { res.status(401).json({error:'Authentication required'}); return; }
    try {
      // Owners can read, export and erase already-saved data even after losing
      // Creator Studio eligibility or the rollout flag. New writes fail closed.
      if (write) {
        if (!historyEnabled()) { res.status(404).json({error:'V-Ai history disabled'}); return; }
        if (!await authorizeVAi(req,res)) return;
        if (!await permittedChat(userId)) { res.status(403).json({error:'Enable AI features in Privacy Center first'}); return; }
      }
      await fn(req,res,userId);
    } catch { res.status(503).json({error:'V-Ai data operation unavailable'}); }
  };
}
const conflict = (res:Response) => res.status(409).json({error:'Chat changed or is no longer available. Reload before editing.'});
export const listVAiChats = handle(async (req,res,userId) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0,120).replace(/[\\%_]/g, c => '\\' + c) : '';
  const conversations = await prisma.vAiConversation.findMany({
    where: { ...ownedConversation(userId), archived: req.query.archived === 'true',
      ...(q ? { OR:[{ title:{contains:q,mode:'insensitive' as const} }, {messages:{some:{content:{contains:q,mode:'insensitive' as const}}}}] } : {}) },
    orderBy:[{updatedAt:'desc'},{id:'desc'}], take:HISTORY_LIMIT, select:summary,
  });
  res.json({conversations});
});
export const getVAiChat = handle(async(req,res,userId) => {
  const conversation = await prisma.vAiConversation.findFirst({where:ownedConversation(userId,req.params.id),select:detail});
  if (!conversation) { res.status(404).json({error:'Chat not found'}); return; }
  res.json(conversation);
});
export const createVAiChat = handle(async(req,res,userId) => {
  const created = await prisma.$transaction(async tx => {
    if (!await lockActiveOwner(tx,userId)) return null;
    await tx.vAiConversation.deleteMany({where:{userId,expiresAt:{lte:new Date()}}});
    if (await tx.vAiConversation.count({where:{userId}}) >= HISTORY_LIMIT) return null;
    return tx.vAiConversation.create({data:{userId,expiresAt:expiry()},select:detail});
  });
  if (!created) { res.status(409).json({error:'Chat limit reached or account unavailable. Delete an old chat.'}); return; }
  res.status(201).json(created);
},true);
export const saveVAiChat = handle(async(req,res,userId) => {
  const messages = validateTranscript(req.body?.messages);
  const revision = req.body?.revision;
  if (!messages || !Number.isSafeInteger(revision) || revision < 0) { res.status(400).json({error:'Invalid conversation'}); return; }
  const saved = await prisma.$transaction(async tx => {
    if (!await lockActiveOwner(tx,userId)) return null;
    const where = {...ownedConversation(userId,req.params.id),revision,archived:false};
    const existing = await tx.vAiConversation.findFirst({where,select:{id:true,customTitle:true}});
    if (!existing) return null;
    const changed = await tx.vAiConversation.updateMany({where,data:{revision:{increment:1},expiresAt:expiry(),...(!existing.customTitle?{title:automaticTitle(messages)}:{})}});
    if (changed.count !== 1) return null;
    await tx.vAiMessage.deleteMany({where:{conversationId:existing.id}});
    if (messages.length) await tx.vAiMessage.createMany({data:messages.map((m,position)=>({...m,position,conversationId:existing.id}))});
    return tx.vAiConversation.findFirst({where:ownedConversation(userId,existing.id),select:detail});
  });
  if (!saved) { conflict(res); return; }
  res.json(saved);
},true);
export const updateVAiChat = handle(async(req,res,userId) => {
  const {revision,title,archived} = req.body || {};
  if (!Number.isSafeInteger(revision)||revision<0 ||
      (title!==undefined && (typeof title!=='string'||!title.trim()||title.length>80)) ||
      (archived!==undefined && typeof archived!=='boolean') ||
      (title===undefined&&archived===undefined)) {res.status(400).json({error:'Invalid chat update'});return;}
  const updated = await prisma.$transaction(async tx => {
    if (!await lockActiveOwner(tx,userId)) return null;
    const changed = await tx.vAiConversation.updateMany({where:{...ownedConversation(userId,req.params.id),revision},
      data:{revision:{increment:1},...(title!==undefined?{title:title.trim(),customTitle:true}:{}),...(archived!==undefined?{archived}:{})}});
    return changed.count===1?tx.vAiConversation.findFirst({where:ownedConversation(userId,req.params.id),select:detail}):null;
  });
  if (!updated) { conflict(res); return; }
  res.json(updated);
},true);
export const deleteVAiChat = handle(async(req,res,userId) => {
  const result = await prisma.vAiConversation.deleteMany({where:{userId,id:req.params.id}});
  if (!result.count) {res.status(404).json({error:'Chat not found'});return;}
  res.status(204).end();
});
export const clearVAiChats = handle(async(_req,res,userId) => {
  const cleared = await prisma.$transaction(async tx => {
    if (!await lockActiveOwner(tx,userId)) return false;
    await tx.vAiConversation.deleteMany({where:{userId}});
    return true;
  });
  if (!cleared) {res.status(403).json({error:'Account unavailable'});return;}
  res.status(204).end();
});
export const getVAiMemory = handle(async(_req,res,userId) => {
  const [preference,notes] = await Promise.all([
    prisma.vAiMemoryPreference.findUnique({where:{userId}}),
    prisma.vAiMemoryNote.findMany({where:{userId,expiresAt:{gt:new Date()}},orderBy:{createdAt:'asc'},take:MEMORY_LIMIT,select:{id:true,content:true,expiresAt:true}}),
  ]);
  res.json({enabled:preference?.enabled===true,notes});
});
export const setVAiMemory = handle(async(req,res,userId) => {
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') {res.status(400).json({error:'Invalid preference'});return;}
  if (enabled) {
    if (!historyEnabled()) {res.status(404).json({error:'V-Ai history disabled'});return;}
    if (!await authorizeVAi(req,res)) return;
    if (!await permittedChat(userId)) {res.status(403).json({error:'AI consent required'});return;}
  }
  const updated = await prisma.$transaction(async tx => {
    if (!await lockActiveOwner(tx,userId)) return false;
    await tx.vAiMemoryPreference.upsert({where:{userId},create:{userId,enabled},update:{enabled}});
    if (!enabled) await tx.vAiMemoryNote.deleteMany({where:{userId}});
    return true;
  });
  if (!updated) {res.status(403).json({error:'Account unavailable'});return;}
  res.json({enabled});
});
export const addVAiMemory = handle(async(req,res,userId) => {
  const content = req.body?.content;
  if (typeof content!=='string'||!content.trim()||content.length>500) {res.status(400).json({error:'Memory must be 1–500 characters'});return;}
  const note = await prisma.$transaction(async tx => {
    if (!await lockActiveOwner(tx,userId)) return null;
    const preference = await tx.vAiMemoryPreference.findUnique({where:{userId}});
    if (!preference?.enabled) return null;
    await tx.vAiMemoryNote.deleteMany({where:{userId,expiresAt:{lte:new Date()}}});
    if (await tx.vAiMemoryNote.count({where:{userId}})>=MEMORY_LIMIT) return null;
    return tx.vAiMemoryNote.create({data:{userId,content:content.trim(),expiresAt:expiry()},select:{id:true,content:true,expiresAt:true}});
  });
  if (!note) {res.status(409).json({error:'Enable memory or remove an old memory first'});return;}
  res.status(201).json(note);
},true);
export const deleteVAiMemory = handle(async(req,res,userId) => {
  const result = await prisma.vAiMemoryNote.deleteMany({where:{id:req.params.id,userId}});
  if (!result.count) {res.status(404).json({error:'Memory not found'});return;}
  res.status(204).end();
});
