import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.middleware';
import { getParamString } from '../utils/params';
import { recordViews, listComments, addComment, removeComment } from '../services/channel-engagement.service';
function fail(res: Response, error: unknown) {
  const message = error instanceof Error ? error.message : 'Request failed';
  res.status(message.includes('unauthorized') ? 403 : 400).json({error:message});
}
export async function recordChannelViews(req: AuthRequest,res: Response) {
  if (!req.user?.userId) {res.status(401).json({error:'Unauthorized'});return;}
  try {res.json({counts:await recordViews(getParamString(req.params.conversationId),req.user.userId,req.body?.messageIds)});} catch(error){fail(res,error);}
}
export async function listChannelComments(req: AuthRequest,res: Response) {
  if (!req.user?.userId) {res.status(401).json({error:'Unauthorized'});return;}
  try {res.json(await listComments(getParamString(req.params.messageId),req.user.userId,typeof req.query.cursor==='string'?req.query.cursor:undefined));} catch(error){fail(res,error);}
}
export async function createChannelComment(req: AuthRequest,res: Response) {
  if (!req.user?.userId) {res.status(401).json({error:'Unauthorized'});return;}
  try {res.status(201).json({comment:await addComment(getParamString(req.params.messageId),req.user.userId,req.body?.content)});} catch(error){fail(res,error);}
}
export async function deleteChannelComment(req: AuthRequest,res: Response) {
  if (!req.user?.userId) {res.status(401).json({error:'Unauthorized'});return;}
  try {res.json(await removeComment(getParamString(req.params.messageId),getParamString(req.params.commentId),req.user.userId));} catch(error){fail(res,error);}
}
