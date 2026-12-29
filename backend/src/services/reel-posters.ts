import { prisma } from "../prisma";

type CurrentReel = { id: string; creatorId: string; videoUrl: string | null; thumbnailUrl: string | null };
type LinkedPoster = { recordId: string | null; userId: string; url: string; thumbnailUrl: string | null };

/** Preserve explicit posters, and only recover the poster of the current
 * published upload — not a replaced file or another creator's media. */
export function mapCurrentReelPosters(reels: readonly CurrentReel[], files: readonly LinkedPoster[]): Map<string, string> {
  const current = new Map(reels.filter(reel => reel.videoUrl && !reel.thumbnailUrl).map(reel => [reel.id, reel]));
  const posters = new Map<string, string>();
  for (const file of files) {
    if (!file.recordId || !file.thumbnailUrl || posters.has(file.recordId)) continue;
    const reel = current.get(file.recordId);
    if (reel && reel.creatorId === file.userId && reel.videoUrl === file.url) posters.set(reel.id, file.thumbnailUrl);
  }
  return posters;
}

export async function recoverReelPosters(reels: readonly CurrentReel[]): Promise<Map<string, string>> {
  const missing = reels.filter(reel => reel.videoUrl && !reel.thumbnailUrl);
  if (!missing.length) return new Map();
  // One page-scoped lookup; a derivative lookup failure must not block playback.
  try {
    const files = await prisma.uploadedFile.findMany({
      where: {
        recordType: "Video", recordId: { in: missing.map(reel => reel.id) },
        userId: { in: missing.map(reel => reel.creatorId) },
        url: { in: missing.map(reel => reel.videoUrl!) },
        category: "reel", fileType: "VIDEO", deletedAt: null, thumbnailUrl: { not: null },
      },
      select: { recordId: true, userId: true, url: true, thumbnailUrl: true },
      orderBy: { createdAt: "desc" },
    });
    return mapCurrentReelPosters(missing, files);
  } catch {
    return new Map();
  }
}
