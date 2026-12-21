import { Router, type Response } from 'express';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AuthRequest } from '../middleware/auth.middleware';
import { chatService } from '../services';
import { broadcastMessageEvent } from '../sockets/chat.socket';
import { getParamString } from '../utils/params';
import { getPrivateCloudinaryDownloadUrl, uploadStorageDir } from '../services/upload.service';
import { collectionKind, listChatPosts, MAX_SHARE_FILE_BYTES, prepareMessageShare, removeChatPost, saveChatPosts, shareDestinations, shareIds, shareMediaFile, validateForwardDestination } from '../services/message-share.service';

export const messageShareRoutes = Router();
const user = (req: AuthRequest) => req.user!.userId;
const queryString = (value: unknown) => typeof value === 'string' ? value.slice(0, 128) : '';
function fail(res: Response, error: unknown) {
  const message = error instanceof Error ? error.message : 'Could not complete this action';
  // Do not expose storage provider errors, signed URLs or database details.
  const known = /^(Select |Choose |One or more messages|Story and AI actions|This selection |This post |An attachment |Attachment unavailable|Invalid collection|Conversation not found|Only channel administrators|Members cannot|Messaging with this account|This account|Contact approval required)/.test(message);
  res.status(known ? 400 : 500).json({ error: known ? message : 'Could not complete this action' });
}

messageShareRoutes.use('/share', (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
messageShareRoutes.get('/share/destinations', async (req: AuthRequest, res) => {
  try { res.json(await shareDestinations(user(req), queryString(req.query.q), queryString(req.query.type), queryString(req.query.cursor) || undefined)); }
  catch (error) { fail(res, error); }
});
messageShareRoutes.post('/share/prepare', async (req: AuthRequest, res) => {
  try {
    const purpose = req.body?.purpose;
    if (!['forward', 'story', 'ai'].includes(purpose)) { res.status(400).json({ error: 'Invalid sharing action' }); return; }
    const posts = await prepareMessageShare(user(req), shareIds(req.body?.messageIds), purpose);
    if (purpose === 'forward') {
      const destination = req.body?.destinationId;
      if (typeof destination !== 'string' || !destination || destination.length > 128) { res.status(400).json({ error: 'Choose a destination' }); return; }
      await validateForwardDestination(user(req), destination, posts);
    }
    res.json({ posts });
  } catch (error) { fail(res, error); }
});

// Actual forward: derive the caption/type from the currently authorized
// source, then use the normal send pipeline to recheck destination membership,
// posting privileges, contact approval and ownership of the newly uploaded files.
messageShareRoutes.post('/share/send', async (req: AuthRequest, res) => {
  const destination = req.body?.destinationId;
  const sourceId = req.body?.messageId;
  const fileIds = req.body?.fileIds;
  if (typeof destination !== 'string' || !destination || destination.length > 128 ||
      typeof sourceId !== 'string' || !sourceId || sourceId.length > 128 ||
      !Array.isArray(fileIds) || fileIds.length > 10 || fileIds.some(id => typeof id !== 'string' || !id || id.length > 128) || new Set(fileIds).size !== fileIds.length) {
    res.status(400).json({ error: 'Invalid forwarding request' }); return;
  }
  try {
    const [post] = await prepareMessageShare(user(req), [sourceId], 'forward');
    if (fileIds.length !== post.media.length) { res.status(400).json({ error: 'All source attachments must be copied before sending' }); return; }
    const message = await chatService.sendMessage(destination, user(req), post.content, post.type, fileIds.map(fileId => ({ fileId })), undefined, undefined, undefined, true);
    // A notification/socket failure must not turn a committed send into a retry.
    await broadcastMessageEvent(destination, 'message:new', message).catch(() => {});
    await chatService.dispatchRecipientNotifications(message).catch(() => {});
    res.status(201).json({ data: message });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/^(Conversation not found|Only channel administrators|Members cannot|Messaging with this account|This account|Contact approval required|One or more attachments|Attachment already used)/.test(message)) {
      res.status(403).json({ error: message }); return;
    }
    fail(res, error);
  }
});

// Recheck source membership, deletion, moderation and retention on EVERY byte
// request. Never accept a URL, storage path or upload owner from the client.
messageShareRoutes.get('/share/media/:messageId/:fileId', async (req: AuthRequest, res) => {
  try {
    const purpose = req.query.purpose;
    if (purpose !== 'forward' && purpose !== 'story') { res.status(400).json({ error: 'Invalid sharing action' }); return; }
    const file = await shareMediaFile(user(req), getParamString(req.params.messageId), getParamString(req.params.fileId), purpose);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Disposition', 'attachment');
    res.set('Content-Type', file.mimeType || 'application/octet-stream');
    if (file.path!.startsWith('cloudinary:')) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 120_000);
      const abort = () => controller.abort();
      res.on('close', abort);
      try {
        const upstream = await fetch(getPrivateCloudinaryDownloadUrl(file.path!, file.filename), { signal: controller.signal, redirect: 'error' });
        if (!upstream.ok || !upstream.body) throw new Error('Attachment unavailable');
        let bytes = 0;
        const limit = new Transform({ transform(chunk, _encoding, done) {
          bytes += chunk.length;
          if (bytes > MAX_SHARE_FILE_BYTES) done(new Error('Attachment exceeds size limit'));
          else done(null, chunk);
        } });
        await pipeline(Readable.fromWeb(upstream.body as any), limit, res);
      } finally { clearTimeout(timer); res.removeListener('close', abort); }
      return;
    }
    const [root, source] = await Promise.all([realpath(uploadStorageDir), realpath(file.path!)]);
    if (!source.startsWith(root + path.sep) || (await stat(source)).size > MAX_SHARE_FILE_BYTES) throw new Error('Attachment unavailable');
    res.sendFile(source, error => { if (error && !res.headersSent) res.status(404).json({ error: 'Attachment unavailable' }); });
  } catch { if (!res.headersSent) res.status(404).json({ error: 'Attachment unavailable' }); else res.destroy(); }
});
messageShareRoutes.get('/share/collection', async (req: AuthRequest, res) => {
  try { res.json(await listChatPosts(user(req), collectionKind(req.query.kind), queryString(req.query.cursor) || undefined)); }
  catch (error) { fail(res, error); }
});
messageShareRoutes.post('/share/collection', async (req: AuthRequest, res) => {
  try { await saveChatPosts(user(req), shareIds(req.body?.messageIds), collectionKind(req.body?.kind)); res.json({ saved: true }); }
  catch (error) { fail(res, error); }
});
messageShareRoutes.delete('/share/collection/:messageId', async (req: AuthRequest, res) => {
  try { await removeChatPost(user(req), getParamString(req.params.messageId), collectionKind(req.query.kind)); res.json({ removed: true }); }
  catch (error) { fail(res, error); }
});
