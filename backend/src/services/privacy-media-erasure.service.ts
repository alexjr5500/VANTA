import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { uploadService } from './upload.service';

type Candidate = { id: string; filename: string; path: string; category: string };
const BATCH = 10;

// Only accounts with an explicit completed deletion record qualify. Do not
// infer that legacy soft-deleted accounts are approved for physical erasure.
// Hold the file lock while deleting its storage; retain metadata on failure.
export async function nextPrivacyImage(tx: Prisma.TransactionClient, skipped: string[]) {
  const shared = process.env.VANTA_PRIVACY_MEDIA_SHARED_STORAGE === 'true';
  const rows = await tx.$queryRaw<Candidate[]>`
    SELECT f.id, f.filename, f.path, f.category
    FROM "UploadedFile" f
    JOIN "User" u ON u.id=f."userId" AND u.status='DELETED'
    JOIN "AccountDeactivation" d ON d."userId"=u.id AND d.status='DELETED' AND d."permanentlyDeletedAt" IS NOT NULL
    WHERE f."deletedAt" IS NULL AND f."fileType"='IMAGE'
      AND f.category IN ('avatar','banner','profile-media','post-image','story')
      AND f.path IS NOT NULL AND (f.path LIKE 'cloudinary:image:vanta/%' OR ${shared})
      AND f."moderationOriginalPath" IS NULL AND f."moderationOriginalUrl" IS NULL
      AND f."optimizedUrl" IS NULL AND f."thumbnailUrl" IS NULL AND f."hlsUrl" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "UploadedFile" o WHERE o.id<>f.id AND (o.path=f.path OR o.url=f.url OR o.filename=f.filename OR o."moderationOriginalPath"=f.path OR o."moderationOriginalUrl"=f.url OR o."optimizedUrl"=f.url OR o."thumbnailUrl"=f.url))
      AND NOT EXISTS (SELECT 1 FROM "User" a WHERE a.avatar=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Profile" p WHERE p."avatarUrl"=f.url OR p."bannerUrl"=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Photo" p WHERE p.url=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Post" p WHERE p."mediaUrl"=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Video" v WHERE v."videoUrl"=f.url OR v."thumbnailUrl"=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Story" s WHERE s."mediaUrl"=f.url)
      AND NOT EXISTS (SELECT 1 FROM "CommunityPost" p WHERE p."mediaUrl"=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Group" g WHERE g.avatar=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Channel" c WHERE c.avatar=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Community" c WHERE c.avatar=f.url OR c."bannerUrl"=f.url)
      AND NOT EXISTS (SELECT 1 FROM "LiveStream" l WHERE l."thumbnailUrl"=f.url OR l."recordingUrl"=f.url OR l."playbackUrl"=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Attachment" a WHERE a.url=f.url)
      AND NOT EXISTS (SELECT 1 FROM "Message" m WHERE m."storyReplyMediaUrl"=f.url)
      AND NOT EXISTS (SELECT 1 FROM "PropertyMedia" p WHERE p."uploadedFileId"=f.id)
      AND NOT EXISTS (SELECT 1 FROM "ModerationQueue" q WHERE q."targetId" IN (f.id,f."recordId",u.id) OR q."targetUserId"=u.id OR position(f.url in coalesce(q."evidenceUrls",''))>0)
      AND NOT EXISTS (SELECT 1 FROM "ModerationRemoval" r WHERE r."targetId" IN (f.id,f."recordId",u.id))
      AND NOT EXISTS (SELECT 1 FROM "CopyrightClaim" c WHERE c."infringingUserId"=u.id OR c."infringingContentId" IN (f.id,f."recordId") OR c."infringingUrl"=f.url OR c."originalWorkUrl"=f.url)
      AND NOT EXISTS (SELECT 1 FROM "ChildSafetyFlag" c WHERE c."userId"=u.id)
      AND NOT EXISTS (SELECT 1 FROM "Report" r WHERE r."targetId"=u.id)
      AND f.id NOT IN (${Prisma.join(skipped.length ? skipped : [''])})
    ORDER BY f."updatedAt", f.id LIMIT 1 FOR UPDATE OF f SKIP LOCKED
  `;
  return rows[0];
}

export async function sweepDeletedAccountImages(now = new Date()) {
  let erased = 0, failed = 0;
  const skipped: string[] = [];
  for (let i = 0; i < BATCH; i++) {
    const context: { file?: Candidate } = {};
    try {
      const done = await prisma.$transaction(async tx => {
        const file = await nextPrivacyImage(tx, skipped);
        if (!file) return false;
        context.file = file;
        await uploadService.purgeDeletedAccountImage(file);
        const updated = await tx.uploadedFile.updateMany({
          where: { id: file.id, deletedAt: null, path: file.path },
          data: { deletedAt: now },
        });
        if (updated.count !== 1) throw new Error('Media metadata changed');
        return true;
      }, { timeout: 40000, maxWait: 5000 });
      if (!done) break;
      erased++;
    } catch (error) {
      const file = context.file;
      if (!file) throw error;
      failed++; skipped.push(file.id);
      // Never mark failed storage as erased; rotate failed rows for next sweep.
      await prisma.uploadedFile.updateMany({ where: { id: file.id, deletedAt: null }, data: { updatedAt: now } }).catch(() => undefined);
    }
  }
  return { erased, failed };
}
