import { createHash } from 'crypto';
import { prisma } from '../prisma';

export const ANDROID_FIRST_SEEN = 'android.release.first_seen';
export const ANDROID_VERSION_SEEN = 'android.release.version_seen';
export function isReservedAndroidEvent(value: string) {
  return value === ANDROID_FIRST_SEEN || value === ANDROID_VERSION_SEEN;
}
export function parseAndroidLaunch(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (Object.keys(data).length !== 2 ||
      typeof data.installation !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(data.installation) ||
      typeof data.versionCode !== 'number' || !Number.isSafeInteger(data.versionCode) ||
      data.versionCode < 1 || data.versionCode > 2100000000) return null;
  return { installation: data.installation, versionCode: data.versionCode };
}
export function androidLaunchRows(input: NonNullable<ReturnType<typeof parseAndroidLaunch>>, userId?: string) {
  const hash = createHash('sha256').update('vanta-android-observed:' + input.installation).digest('hex');
  const shared = { platform: 'android', deviceType: 'mobile', source: 'native_webview', targetId: String(input.versionCode), userId };
  return [
    { ...shared, id: 'android_first_' + hash, eventType: ANDROID_FIRST_SEEN },
    { ...shared, id: 'android_version_' + hash + '_' + input.versionCode, eventType: ANDROID_VERSION_SEEN },
  ];
}
export async function recordAndroidLaunch(input: NonNullable<ReturnType<typeof parseAndroidLaunch>>, userId?: string) {
  // Atomic insertion; duplicate retries and concurrent sessions cannot count twice.
  await prisma.analyticsEvent.createMany({ data: androidLaunchRows(input, userId), skipDuplicates: true });
}
export async function androidLaunchSummary(now = new Date()) {
  const createdAt = { gte: new Date(now.getTime() - 30 * 86400000), lte: now };
  const shared = { createdAt, source: 'native_webview', platform: 'android' };
  const [firstSeen, versionSeen, versions] = await Promise.all([
    prisma.analyticsEvent.count({ where: { ...shared, eventType: ANDROID_FIRST_SEEN } }),
    prisma.analyticsEvent.count({ where: { ...shared, eventType: ANDROID_VERSION_SEEN } }),
    prisma.analyticsEvent.groupBy({ by: ['targetId'], where: { ...shared, eventType: ANDROID_VERSION_SEEN },
      _count: { _all: true }, orderBy: { _count: { targetId: 'desc' } }, take: 20 }),
  ]);
  return { firstSeen, versionSeen, days: 30, versions: versions.map(v => ({ versionCode: v.targetId, count: v._count._all })) };
}
