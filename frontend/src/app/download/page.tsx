import type { Metadata } from 'next';
import { getAndroidRelease } from '@/lib/androidReleaseServer';
import AndroidDownload from '@/components/landing/AndroidDownload';

export const metadata: Metadata = {
  title: 'Download VANTA for Android',
  description: 'Get the official VANTA Android app and installation instructions.',
};
export const revalidate = 300;

export default async function DownloadPage() {
  return <AndroidDownload release={await getAndroidRelease()} />;
}
