import 'server-only';
import { androidReleaseApi, parseAndroidRelease } from './androidRelease';

export async function getAndroidRelease() {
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
