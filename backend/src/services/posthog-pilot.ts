import { createHmac, randomUUID } from 'node:crypto';

// The pilot deliberately accepts only a few non-sensitive surfaces. No arbitrary
// URL, free text, client identity, metadata, financial data or private activity
// can enter the third-party payload. Add events individually after review.
const PAGE_CATEGORY = new Map([
  ['/', 'home'], ['/home', 'home'], ['/discover', 'discover'], ['/reels', 'reels'],
]);
type Platform = 'web' | 'android';
type SafeEvent = { event: 'vanta.page_view' | 'vanta.app_open'; properties: { platform: Platform; surface?: string; $geoip_disable: true } };
type CaptureResult = 'disabled' | 'ineligible' | 'denied' | 'limited' | 'accepted' | 'failed';
type Environment = Record<string, string | undefined>;
type Settings = { token: string; host: string; key: string; testUsers: Set<string> };

export function readPostHogPilotSettings(env: Environment): Settings | null {
  // This is a QA pilot, not production enablement. The explicit test-account
  // allowlist is mandatory, even if the provider key is configured.
  if (env.VANTA_POSTHOG_ENABLED !== 'true' || env.VANTA_POSTHOG_MODE !== 'qa') return null;
  const token = env.VANTA_POSTHOG_PROJECT_TOKEN;
  const key = env.VANTA_POSTHOG_HMAC_KEY;
  const host = env.VANTA_POSTHOG_REGION === 'eu' ? 'https://eu.i.posthog.com'
    : env.VANTA_POSTHOG_REGION === 'us' ? 'https://us.i.posthog.com' : null;
  const testUsers = new Set((env.VANTA_POSTHOG_TEST_USER_IDS || '').split(',').map(id => id.trim()).filter(Boolean));
  if (!token || !/^phc_[A-Za-z0-9_-]{10,200}$/.test(token) || !key || !/^[a-f0-9]{64}$/i.test(key)
    || !host || testUsers.size < 1 || testUsers.size > 20 || [...testUsers].some(id => !/^[A-Za-z0-9_-]{1,128}$/.test(id))) return null;
  return { token, host, key, testUsers };
}

export function toSafeProductEvent(input: unknown, platform: Platform): SafeEvent | null {
  if (!input || typeof input !== 'object' || Array.isArray(input) || (platform !== 'web' && platform !== 'android')) return null;
  const raw = input as Record<string, unknown>;
  const properties = { platform, $geoip_disable: true as const };
  if (raw.eventType === 'app_open' || raw.eventType === 'app.open') {
    return { event: 'vanta.app_open', properties };
  }
  if (raw.eventType === 'page_view' || raw.eventType === 'page.visit') {
    const surface = typeof raw.path === 'string' ? PAGE_CATEGORY.get(raw.path) : undefined;
    if (surface) return { event: 'vanta.page_view', properties: { ...properties, surface } };
  }
  return null;
}

export class PostHogPilot {
  private inFlight = 0;
  private attempted = 0;
  private readonly maxAttempts: number;
  private readonly transport: typeof fetch;
  constructor(transport: typeof fetch = (...args) => fetch(...args), maxAttempts = 1000) {
    this.transport = transport;
    this.maxAttempts = maxAttempts;
  }

  async capture(input: unknown, userId: string | undefined, platform: Platform,
    hasCurrentConsent: () => Promise<boolean>, env: Environment = process.env): Promise<CaptureResult> {
    try {
      const config = readPostHogPilotSettings(env);
      if (!config) return 'disabled';
      const event = toSafeProductEvent(input, platform);
      if (!event || !userId || !config.testUsers.has(userId)) return 'ineligible';
      // Bounded, best-effort delivery: no unbounded queue, retry or replay.
      // This cap is per process lifetime; provider-wide free-tier/billing caps
      // are required before QA activation (restarts and replicas reset it).
      if (this.inFlight >= 2 || this.attempted >= this.maxAttempts) return 'limited';
      this.inFlight++;
      try {
        if (!await hasCurrentConsent()) return 'denied';
        // The kill switch may have changed while the fresh consent lookup ran.
        const current = readPostHogPilotSettings(env);
        if (!current || !current.testUsers.has(userId) || current.token !== config.token
            || current.host !== config.host || current.key !== config.key) return 'disabled';
        if (this.attempted >= this.maxAttempts) return 'limited';
        this.attempted++;
        const timestamp = new Date().toISOString();
        const uuid = randomUUID();
        const response = await this.transport(config.host + '/i/v1/analytics/events', {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(1500),
          headers: {
            Authorization: 'Bearer ' + config.token,
            'Content-Type': 'application/json',
            'User-Agent': 'vanta-posthog-pilot/1.0.0',
            'PostHog-Sdk-Info': 'vanta-posthog-pilot/1.0.0',
            'PostHog-Request-Id': randomUUID(),
            'PostHog-Attempt': '1',
            'PostHog-Request-Timestamp': timestamp,
          },
          body: JSON.stringify({ created_at: timestamp, batch: [{
            event: event.event,
            uuid,
            distinct_id: 'qa_' + createHmac('sha256', Buffer.from(config.key, 'hex')).update('vanta:posthog:qa:' + userId).digest('hex'),
            timestamp,
            options: { process_person_profile: false },
            properties: event.properties,
          }] }),
        });
        if (response.status !== 200) return 'failed';
        const body = await response.json() as { results?: Record<string, { result?: string }> };
        const result = body?.results?.[uuid]?.result;
        return result === 'ok' || result === 'warning' ? 'accepted' : 'failed';
      } finally {
        this.inFlight--;
      }
    } catch {
      // No provider bodies, credentials, user IDs or errors in logs.
      return 'failed';
    }
  }
}

export const postHogPilot = new PostHogPilot();
