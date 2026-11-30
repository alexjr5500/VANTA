import { describe, expect, it, vi } from 'vitest';
import { createMediaSession } from './mediaSession';
import type { MediaConnectionTransport, MediaJoinCredential, MediaProviderId } from './mediaTransport';
const live: MediaJoinCredential = {provider:'livekit',endpoint:'wss://test.invalid',room:'test-room',token:'synthetic'};
const agora: MediaJoinCredential = {provider:'agora',appId:'test',channel:'test-room',uid:1,role:'viewer',token:'synthetic'};
function port(provider:MediaProviderId) {
  return {provider,join:vi.fn(async (_:MediaJoinCredential)=>{}),leave:vi.fn(async()=>{})} satisfies MediaConnectionTransport;
}
describe('provider-independent session lifecycle',()=>{
  it('uses only the server-selected adapter and requires explicit leave before switching',async()=>{
    const l=port('livekit'),a=port('agora');
    const session=createMediaSession({livekit:()=>l,agora:()=>a});
    await session.join(live);
    expect(session.state).toBe('joined');
    expect(session.provider).toBe('livekit');
    await expect(session.join(agora)).rejects.toThrow('Explicit leave');
    expect(a.join).not.toHaveBeenCalled();
    await session.leave();
    expect(session.state).toBe('idle');
    expect(session.provider).toBeUndefined();
    await session.join(agora);
    expect(a.join).toHaveBeenCalledWith(agora);
    expect(session.provider).toBe('agora');
  });
  it('rejects disabled or mismatched adapters without joining',async()=>{
    const a=port('agora');
    const s=createMediaSession({livekit:()=>a});
    await expect(s.join(agora)).rejects.toThrow('not enabled');
    await expect(s.join(live)).rejects.toThrow('mismatch');
    expect(a.join).not.toHaveBeenCalled();
    expect(s.state).toBe('idle');
  });
  it('serializes concurrent transitions and cleans failed joins without fallback',async()=>{
    const l=port('livekit'),a=port('agora');
    l.join.mockRejectedValueOnce(Error('join failed'));
    const s=createMediaSession({livekit:()=>l,agora:()=>a});
    await expect(s.join(live)).rejects.toThrow('join failed');
    expect(l.leave).toHaveBeenCalledTimes(1);
    expect(a.join).not.toHaveBeenCalled();
    const first=s.join(live), second=s.join(agora);
    await first;
    await expect(second).rejects.toThrow('Explicit leave');
    await s.leave();
  });
  it('blocks reuse permanently after uncertain cleanup',async()=>{
    const l=port('livekit'),a=port('agora');
    l.leave.mockRejectedValueOnce(Error('network'));
    const s=createMediaSession({livekit:()=>l,agora:()=>a});
    await s.join(live);
    await expect(s.leave()).rejects.toThrow('discard');
    expect(s.state).toBe('broken');
    await expect(s.join(agora)).rejects.toThrow('Explicit leave');
    await expect(s.leave()).rejects.toThrow('discard');
    expect(a.join).not.toHaveBeenCalled();
  });
});
