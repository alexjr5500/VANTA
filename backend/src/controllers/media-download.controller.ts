import type { Response } from 'express';
import { v2 as cloudinary } from 'cloudinary';
import type { AuthRequest } from '../middleware/auth.middleware';
import { prisma } from '../prisma';
import { hideSensitiveForViewer, sensitiveFilter } from '../services/sensitive-content.service';

export async function downloadPreference(req: AuthRequest, res: Response) {
  const userId = req.user?.userId;
  if (!userId) { res.sendStatus(401); return; }
  res.set('Cache-Control', 'private, no-store');
  try {
    const select = { allowVideoDownloads: true };
    if (req.method === 'GET') {
      res.json(await prisma.userSettings.findUnique({ where: { userId }, select }) ?? { allowVideoDownloads: true });
      return;
    }
    const allowed = req.body?.allowVideoDownloads;
    if (typeof allowed !== 'boolean') { res.sendStatus(400); return; }
    res.json(await prisma.userSettings.upsert({
      where: { userId }, create: { userId, allowVideoDownloads: allowed },
      update: { allowVideoDownloads: allowed }, select,
    }));
  } catch { res.status(503).json({ message: 'Download preferences unavailable' }); }
}

// Only transform uploads linked to the requested publication. Never accept
// an arbitrary URL, public ID, creator handle or transformation from a client.
export async function prepareDownload(req: AuthRequest, res: Response) {
  const viewer = req.user?.userId;
  if (!viewer) { res.sendStatus(401); return; }
  res.set('Cache-Control', 'private, no-store');
  const { kind, id } = req.params;
  if (!['post', 'reel'].includes(kind)) { res.sendStatus(400); return; }
  try {
    const where = { id, moderationRemovedAt: null, ...sensitiveFilter(await hideSensitiveForViewer(viewer)) };
    const reel = kind === 'reel';
    const owner = { select: { id: true, username: true, status: true, userSettings: { select: {
      allowVideoDownloads: true, accountType: true, privacyProfile: true,
    } } } };
    const video = reel ? await prisma.video.findFirst({ where: { ...where, publishStatus: 'PUBLISHED' },
      select: { creator: owner, videoUrl: true } }) : null;
    const post = reel ? null : await prisma.post.findFirst({ where, select: { author: owner, mediaUrl: true } });
    const creator = video?.creator ?? post?.author;
    if (!creator || creator.status !== 'ACTIVE') { res.sendStatus(404); return; }
    const blocked = creator.id !== viewer && await prisma.blockedUser.findFirst({
      where: { OR: [{ userId: viewer, targetId: creator.id }, { userId: creator.id, targetId: viewer }] },
      select: { id: true },
    });
    if (blocked) { res.sendStatus(404); return; }
    const prefs = creator.userSettings;
    if (creator.id !== viewer && (prefs?.allowVideoDownloads === false ||
        (prefs && (!['PUBLIC','CREATOR'].includes(prefs.accountType) || prefs.privacyProfile !== 'public')))) {
      res.status(403).json({ message: 'This creator does not allow downloads' }); return;
    }
    const file = await prisma.uploadedFile.findFirst({
      where: { userId: creator.id, recordType: reel ? 'Video' : 'Post', recordId: id,
        fileType: 'VIDEO', deletedAt: null, ...(video?.videoUrl ? { url: video.videoUrl } : {}) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { path: true, url: true },
    });
    const source = file?.url ?? video?.videoUrl ?? post?.mediaUrl;
    if (!source) { res.sendStatus(404); return; }
    const handle = creator.username.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 30);
    const publicId = file?.path?.startsWith('cloudinary:video:') ? file.path.slice('cloudinary:video:'.length) : '';
    const prepared = publicId && process.env.CLOUDINARY_API_SECRET && process.env.CLOUDINARY_CLOUD_NAME
      ? cloudinary.url(publicId, {
          secure: true, sign_url: true, resource_type: 'video', format: 'mp4',
          cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_secret: process.env.CLOUDINARY_API_SECRET,
          transformation: [
            { crop: 'limit', width: 1080, height: 1920, video_codec: 'h264' },
            { overlay: { font_family: 'Arial', font_size: 28, font_weight: 'bold', text: 'VANTA @' + handle },
              color: 'white', effect: 'shadow' },
            { flags: 'layer_apply', gravity: 'south_east', x: 18, y: 32 },
          ],
        }) : null;
    res.json({ prepared, source, handle });
  } catch { res.status(503).json({ message: 'Could not prepare download' }); }
}
