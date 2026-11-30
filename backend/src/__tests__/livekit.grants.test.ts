import jwt from 'jsonwebtoken';
import { TrackSource } from '@livekit/protocol';
import { LiveKitService } from '../services/livekit.service';

describe('LiveKit signed access grants (no external service)', () => {
  const service = new LiveKitService();
  const secret = 'synthetic-ci-only-livekit-signing-key';
  const room = 'synthetic-room';
  const oldKey = process.env.LIVEKIT_API_KEY;
  const oldSecret = process.env.LIVEKIT_API_SECRET;
  beforeEach(() => {
    process.env.LIVEKIT_API_KEY = 'synthetic-ci-key';
    process.env.LIVEKIT_API_SECRET = secret;
  });
  afterEach(() => {
    if (oldKey === undefined) delete process.env.LIVEKIT_API_KEY;
    else process.env.LIVEKIT_API_KEY = oldKey;
    if (oldSecret === undefined) delete process.env.LIVEKIT_API_SECRET;
    else process.env.LIVEKIT_API_SECRET = oldSecret;
  });
  function verified(token: string, identity: string) {
    const claims = jwt.verify(token, secret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    expect(claims.sub).toBe(identity);
    expect(claims.iss).toBe('synthetic-ci-key');
    expect(claims.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(claims.exp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 300);
    expect(claims.video).toMatchObject({ roomJoin: true, room, canSubscribe: true });
    expect(claims.video.roomAdmin).not.toBe(true);
    return claims.video;
  }
  test('viewer can subscribe but cannot publish tracks', async () => {
    expect(verified(await service.generateViewerToken(room, 'viewer', 'viewer'), 'viewer').canPublish).toBe(false);
  });
  test('host can publish only with its assigned room credential', async () => {
    expect(verified(await service.generateHostToken(room, 'host', 'host'), 'host').canPublish).toBe(true);
  });
  test('approved guest publication is limited to camera and microphone', async () => {
    const grant = verified(await service.generateGuestToken(room, 'guest', 'guest'), 'guest');
    expect(grant.canPublish).toBe(true);
    // SDK serializes source enums to protocol names; normalize both forms.
    const sources = grant.canPublishSources.map((s: string | number) => typeof s === 'number' ? TrackSource[s].toLowerCase() : s.toLowerCase());
    expect(sources.sort()).toEqual(['camera', 'microphone']);
  });
});
