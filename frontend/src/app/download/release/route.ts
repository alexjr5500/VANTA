import { getAndroidRelease } from '@/lib/androidReleaseServer';
export const revalidate = 300;
export async function GET() {
  const release = await getAndroidRelease();
  return Response.json({ versionCode: release?.versionCode ?? null }, {
    headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=60' },
  });
}
