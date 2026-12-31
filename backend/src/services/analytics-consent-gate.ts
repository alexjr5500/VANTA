// Socket telemetry had bypassed the consent checks in the REST tracking routes.
// Read the newest decision per event and fail closed, including when DB lookup fails.
export type ConsentCategory = 'analytics' | 'marketing';
export type ReadConsent = (category: ConsentCategory) => Promise<boolean>;
const MARKETING = new Set(['ad_view', 'ad_click', 'referral_click', 'ad.impression', 'ad.click', 'referral.click']);
const RESERVED = new Set(['gomine.account_created', 'gomine.apk_download_click', 'android.release.first_seen', 'android.release.version_seen']);

export async function authorizeSocketAnalytics(input: unknown, readConsent: ReadConsent): Promise<boolean> {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
    const event = (input as { eventType?: unknown }).eventType;
    if (typeof event !== 'string' || event.length < 1 || event.length > 120 || RESERVED.has(event)
        || JSON.stringify(input).length > 4096) return false;
    if (!await readConsent('analytics')) return false;
    if (MARKETING.has(event) && !await readConsent('marketing')) return false;
    return true;
  } catch {
    return false;
  }
}
