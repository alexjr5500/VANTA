import { resolveLiveSignalingUrl } from '../services/live-signaling-url';

describe('Live signaling URL from token issuer', () => {
  test('uses authoritative cloud project rather than stale frontend setting', () => {
    expect(resolveLiveSignalingUrl('https://project-a.livekit.cloud', 'wss://project-b.livekit.cloud')).toBe('wss://project-a.livekit.cloud/');
  });
  test('preserves explicit self-hosted public bridge', () => {
    expect(resolveLiveSignalingUrl('http://localhost:7880', 'wss://live.example.org:7443')).toBe('wss://live.example.org:7443/');
  });
  test('does not expose credentials or guess internal HTTP endpoint', () => {
    expect(resolveLiveSignalingUrl('http://localhost:7880')).toBeUndefined();
    expect(resolveLiveSignalingUrl('http://localhost:7880', 'wss://user:pass@live.example.org')).toBeUndefined();
  });
});
