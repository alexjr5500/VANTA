import { describe, expect, it } from 'vitest';
import { resolveLiveKitUrl } from './liveSignalingUrl';

describe('Live signaling selection', () => {
  it('uses server-issued signaling over stale build-time URL', () => {
    expect(resolveLiveKitUrl({ signalingUrl: 'wss://project-a.livekit.cloud', configuredUrl: 'wss://project-b.livekit.cloud', secure: true })).toBe('wss://project-a.livekit.cloud/');
  });
  it('allows explicit legacy backend fallback', () => {
    expect(resolveLiveKitUrl({ configuredUrl: 'wss://live.example.org', secure: true })).toBe('wss://live.example.org/');
  });
  it('does not guess a signaling port on a production preview', () => {
    expect(() => resolveLiveKitUrl({ hostname: 'app.vercel.app', secure: true })).toThrow('not configured');
  });
  it('rejects insecure and credential-bearing URLs on secure pages', () => {
    expect(() => resolveLiveKitUrl({ signalingUrl: 'ws://live.example.org', secure: true })).toThrow('Secure');
    expect(() => resolveLiveKitUrl({ signalingUrl: 'wss://user:pass@live.example.org', secure: true })).toThrow('Invalid');
  });
  it('keeps the local WSS development bridge', () => {
    expect(resolveLiveKitUrl({ development: true, hostname: 'localhost', secure: true })).toBe('wss://localhost:7443');
  });
});
