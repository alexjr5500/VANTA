import { test } from '@jest/globals';
import assert from 'node:assert/strict';
import { PostHogPilot, readPostHogPilotSettings, toSafeProductEvent } from '../services/posthog-pilot';
import { authorizeSocketAnalytics } from '../services/analytics-consent-gate';

const config = () => ({
  VANTA_POSTHOG_ENABLED: 'true',
  VANTA_POSTHOG_MODE: 'qa',
  VANTA_POSTHOG_REGION: 'eu',
  VANTA_POSTHOG_PROJECT_TOKEN: 'phc_test_placeholder_only',
  VANTA_POSTHOG_HMAC_KEY: 'a'.repeat(64),
  VANTA_POSTHOG_TEST_USER_IDS: 'synthetic-qa',
});
const page = { eventType: 'page_view', path: '/discover' };
const yes = async () => true;
function recorder(result = 'ok') {
  const calls: { url: string; headers: Record<string, string>; body: any; redirect: unknown }[] = [];
  const fake: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(url), headers: init?.headers as Record<string, string>, body, redirect: init?.redirect });
    return new Response(JSON.stringify({ results: { [body.batch[0].uuid]: { result } } }), { status: 200 });
  };
  return { calls, fake };
}

test('disabled or invalid configuration fails closed', async () => {
  const { calls, fake } = recorder();
  const p = new PostHogPilot(fake);
  for (const env of [{}, { ...config(), VANTA_POSTHOG_ENABLED: 'false' },
    { ...config(), VANTA_POSTHOG_MODE: 'production' }, { ...config(), VANTA_POSTHOG_TEST_USER_IDS: '' },
    { ...config(), VANTA_POSTHOG_HMAC_KEY: 'short' }, { ...config(), VANTA_POSTHOG_REGION: 'https://example.com' },
    { ...config(), VANTA_POSTHOG_PROJECT_TOKEN: 'phx_wrong_key' }]) {
    assert.equal(await p.capture(page, 'synthetic-qa', 'web', yes, env), 'disabled');
  }
  assert.equal(calls.length, 0);
  assert.equal(readPostHogPilotSettings(config())?.host, 'https://eu.i.posthog.com');
});

test('unknown, private and financial events cannot be mirrored', async () => {
  const { calls, fake } = recorder();
  const p = new PostHogPilot(fake);
  for (const input of [null, [], { eventType: 'message_send' }, { eventType: 'coin_purchase' },
    { eventType: 'call.start' }, { eventType: 'search_query' }, { eventType: 'page_view', path: '/chat/secret' },
    { eventType: 'page_view', path: '/reels?token=secret' }, { eventType: 'page_view', path: 'https://vanta.app/discover' },
    { eventType: 'page_view', path: '__proto__' }, { eventType: 'page_view', path: '/admin' }]) {
    assert.equal(await p.capture(input, 'synthetic-qa', 'android', yes, config()), 'ineligible');
  }
  assert.equal(calls.length, 0);
});

test('aliases normalize to one event and known route categories only', () => {
  assert.deepEqual(toSafeProductEvent({ eventType: 'page.visit', path: '/reels' }, 'android'),
    { event: 'vanta.page_view', properties: { platform: 'android', surface: 'reels', $geoip_disable: true } });
  assert.deepEqual(toSafeProductEvent({ eventType: 'app.open' }, 'web'),
    { event: 'vanta.app_open', properties: { platform: 'web', $geoip_disable: true } });
});

test('requires allowlisted verified identity and a fresh consent lookup', async () => {
  const { calls, fake } = recorder();
  const p = new PostHogPilot(fake);
  assert.equal(await p.capture(page, undefined, 'web', yes, config()), 'ineligible');
  assert.equal(await p.capture({ ...page, userId: 'synthetic-qa' }, 'other', 'web', yes, config()), 'ineligible');
  assert.equal(await p.capture(page, 'synthetic-qa', 'web', async () => false, config()), 'denied');
  assert.equal(await p.capture(page, 'synthetic-qa', 'web', async () => { throw Error('DB unavailable'); }, config()), 'failed');
  assert.equal(calls.length, 0);
});

test('sends only fixed properties and a keyed QA pseudonym; no person profile or geo IP', async () => {
  const { calls, fake } = recorder();
  const p = new PostHogPilot(fake);
  const raw = { ...page, userId: 'spoof', sessionId: 'private-session', ipAddress: '192.0.2.1', userAgent: 'private-agent',
    metadata: { email: 'private@example.org', message: 'private-content' }, value: 12345, targetId: 'private-content-id' };
  assert.equal(await p.capture(raw, 'synthetic-qa', 'web', yes, config()), 'accepted');
  assert.equal(await p.capture(raw, 'synthetic-qa', 'android', yes, config()), 'accepted');
  const [{ body, url, headers, redirect }, second] = calls;
  assert.equal(url, 'https://eu.i.posthog.com/i/v1/analytics/events');
  assert.equal(redirect, 'error');
  assert.equal(headers.Authorization, 'Bearer phc_test_placeholder_only');
  assert.equal(headers['PostHog-Attempt'], '1');
  assert.deepEqual(body.batch[0].properties, { platform: 'web', surface: 'discover', $geoip_disable: true });
  assert.equal(body.batch[0].options.process_person_profile, false);
  assert.match(body.batch[0].distinct_id, /^qa_[a-f0-9]{64}$/);
  assert.equal(second.body.batch[0].distinct_id, body.batch[0].distinct_id);
  assert.notEqual(second.body.batch[0].uuid, body.batch[0].uuid);
  for (const forbidden of ['synthetic-qa', 'spoof', 'private-session', '192.0.2.1', 'private-agent', 'private@example.org', 'private-content']) {
    assert.equal(JSON.stringify(body).includes(forbidden), false);
  }
});

test('kill switch rechecked after consent; provider failures are contained; attempt cap is enforced', async () => {
  const { calls, fake } = recorder('drop');
  const p = new PostHogPilot(fake, 1);
  const env = config();
  assert.equal(await p.capture(page, 'synthetic-qa', 'web', async () => { env.VANTA_POSTHOG_ENABLED = 'false'; return true; }, env), 'disabled');
  assert.equal(calls.length, 0);
  assert.equal(await p.capture(page, 'synthetic-qa', 'web', yes, config()), 'failed');
  assert.equal(await p.capture(page, 'synthetic-qa', 'web', yes, config()), 'limited');
  assert.equal(calls.length, 1);
  const offline = new PostHogPilot(async () => { throw Error('provider unavailable'); });
  assert.equal(await offline.capture(page, 'synthetic-qa', 'web', yes, config()), 'failed');
});

test('only two concurrent sends and no overflow queue', async () => {
  const { calls, fake } = recorder();
  const p = new PostHogPilot(fake);
  let release!: (value: boolean) => void;
  const wait = new Promise<boolean>(resolve => { release = resolve; });
  const first = p.capture(page, 'synthetic-qa', 'web', () => wait, config());
  const second = p.capture(page, 'synthetic-qa', 'web', () => wait, config());
  assert.equal(await p.capture(page, 'synthetic-qa', 'web', yes, config()), 'limited');
  release(true);
  assert.deepEqual(await Promise.all([first, second]), ['accepted', 'accepted']);
  assert.equal(calls.length, 2);
});

test('socket consent check rejects absent, withdrawn, failed and marketing-only consent', async () => {
  assert.equal(await authorizeSocketAnalytics(page, yes), true);
  assert.equal(await authorizeSocketAnalytics(page, async () => false), false);
  assert.equal(await authorizeSocketAnalytics(page, async () => { throw Error('unavailable'); }), false);
  const marketing = { eventType: 'ad_view' };
  assert.equal(await authorizeSocketAnalytics(marketing, async type => type === 'analytics'), false);
  assert.equal(await authorizeSocketAnalytics(marketing, yes), true);
  for (const input of [null, [], {}, { eventType: '' }, { eventType: 'android.release.first_seen' },
    { eventType: 'gomine.account_created' }, { eventType: 'page_view', metadata: 'x'.repeat(4096) }]) {
    assert.equal(await authorizeSocketAnalytics(input, yes), false);
  }
});
