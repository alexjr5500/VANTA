import { cloudRevocationCutoff, isLiveKitCloudHost } from '../services/livekit.service';

describe('LiveKit Cloud revocation policy', () => {
  test('recognizes only direct HTTPS Cloud project endpoints', () => {
    expect(isLiveKitCloudHost('https://isolated-test.livekit.cloud')).toBe(true);
    for (const url of ['http://isolated-test.livekit.cloud','http://127.0.0.1:7880','https://example.test','https://livekit.cloud.evil.test','https://isolated-test.livekit.cloud/path','https://user@isolated-test.livekit.cloud','https://isolated-test.livekit.cloud:8443']) {
      expect(isLiveKitCloudHost(url)).toBe(false);
    }
  });
  test('strict cutoff is later than every token issued in the current second', () => {
    expect(cloudRevocationCutoff(1700000000000)).toBe(1700000001n);
    expect(cloudRevocationCutoff(1700000000999)).toBe(1700000001n);
  });
});
