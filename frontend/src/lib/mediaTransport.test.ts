import { describe, expect, it, vi } from 'vitest';
import { createLiveKitTransport } from './mediaTransport';

describe('provider-independent connection contract', () => {
  it('delegates only matching server-issued credentials and closes the connection', async () => {
    const room = {connect:vi.fn(async()=>{}),disconnect:vi.fn(async()=>{})};
    const transport = createLiveKitTransport(room);
    expect(transport.provider).toBe('livekit');
    await transport.join({provider:'livekit', endpoint:'wss://test.example', token:'synthetic', room:'test-room'});
    expect(room.connect).toHaveBeenCalledExactlyOnceWith('wss://test.example','synthetic');
    await transport.leave();
    expect(room.disconnect).toHaveBeenCalledTimes(1);
  });
  it('rejects other providers and incomplete credentials without a network call', async () => {
    const room = {connect:vi.fn(async()=>{}),disconnect:vi.fn()};
    const transport = createLiveKitTransport(room);
    await expect(transport.join({provider:'agora',appId:'test',channel:'room',uid:1,token:'synthetic',role:'viewer'})).rejects.toThrow('provider mismatch');
    await expect(transport.join({provider:'livekit',endpoint:'',token:'synthetic',room:'room'})).rejects.toThrow('Incomplete');
    expect(room.connect).not.toHaveBeenCalled();
  });
  it('propagates connection failure rather than silently falling back', async () => {
    const failure = Error('denied');
    const room = {connect:vi.fn(async()=>{throw failure}),disconnect:vi.fn()};
    await expect(createLiveKitTransport(room).join({provider:'livekit',endpoint:'wss://test.example',token:'synthetic',room:'room'})).rejects.toBe(failure);
    expect(room.connect).toHaveBeenCalledTimes(1);
  });
});
