import type { Metadata } from 'next';
import { androidReleaseApi, parseAndroidRelease } from '@/lib/androidRelease';
import AndroidDownload from '@/components/landing/AndroidDownload';

export const metadata: Metadata = {
  title: 'Download VANTA for Android',
  description: 'Get the official VANTA Android app and installation instructions.',
};
export const revalidate = 300;

async function getRelease() {
  try {
    const response = await fetch(androidReleaseApi, {
      headers: { Accept: 'application/vnd.github+json' },
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    return parseAndroidRelease(await response.json());
  } catch { return null; }
}

export default async function DownloadPage() {
  return <AndroidDownload release={await getRelease()} />;
}
