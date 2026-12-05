import { prisma } from '../prisma';

// Aggregate only: no identity document content, URLs, credentials or user IDs.
// These categories are deliberately NOT passed to destructive workers.
// A completed account deletion does not itself prove safe video/HLS erasure.
export async function reviewRestrictedRetention(now = new Date()) {
  if (!Number.isFinite(now.getTime())) throw new Error('Invalid retention review clock');
  const [verificationFiles, expiredPropertyVerifications, videos, deletedAccountVideos, deletedAccountDerivativeVideos] = await Promise.all([
    prisma.uploadedFile.count({ where: { category: 'verification', deletedAt: null } }),
    prisma.propertyVerification.count({ where: { expiresAt: { lte: now }, proofDocumentIds: { not: null } } }),
    prisma.uploadedFile.count({ where: { fileType: 'VIDEO', deletedAt: null } }),
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) AS count FROM "UploadedFile" f
      JOIN "User" u ON u.id=f."userId" AND u.status='DELETED'
      JOIN "AccountDeactivation" d ON d."userId"=u.id AND d.status='DELETED' AND d."permanentlyDeletedAt" IS NOT NULL
      WHERE f."fileType"='VIDEO' AND f."deletedAt" IS NULL
    `,
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*) AS count FROM "UploadedFile" f
      JOIN "User" u ON u.id=f."userId" AND u.status='DELETED'
      JOIN "AccountDeactivation" d ON d."userId"=u.id AND d.status='DELETED' AND d."permanentlyDeletedAt" IS NOT NULL
      WHERE f."fileType"='VIDEO' AND f."deletedAt" IS NULL
      AND (f."optimizedUrl" IS NOT NULL OR f."thumbnailUrl" IS NOT NULL OR f."hlsUrl" IS NOT NULL)
    `,
  ]);
  return {
    identity: { verificationFiles, expiredPropertyVerifications, deletionAuthorized: false as const, reason: 'approved_identity_retention_and_hold_release_required' },
    video: { videos, deletedAccountVideos: Number(deletedAccountVideos[0]?.count ?? 0n), deletedAccountDerivativeVideos: Number(deletedAccountDerivativeVideos[0]?.count ?? 0n), deletionAuthorized: false as const, reason: 'verified_reference_hold_and_provider_derivative_erasure_required' },
  };
}
