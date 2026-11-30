import { describe, expect, it, vi } from 'vitest';
import { createAgoraPrototype } from './agoraPrototype';
import type { MediaJoinCredential, MediaRole } from './mediaTransport';

const credential = (role:MediaRole='viewer'):MediaJoinCredential => ({provider:'agora',appId:'test-app',channel:'isolated-test',uid:123,token:'synthetic-token',role});
function setup(){
  const port={
    setClientRole:vi.fn(async (_role:'host'|'audience')=>{}),
    join:vi.fn(async (_app:string,_channel:string,_token:string,uid:string|number)=>uid),
    leave:vi.fn(async()=>{}),
    publish:vi.fn(async (_tracks:string[])=>{}),
    unpublish:vi.fn(async (_tracks:string[])=>{}),
    remoteUsers:[{uid:456,hasAudio:true,hasVideo:false}],
    subscribe:vi.fn(async (_uid:string|number,_kind:'audio'|'video')=>'remote-track')
  };
  return {port,adapter:createAgoraPrototype(port)};
}
describe('isolated Agora prototype (mock SDK boundary only)',()=>{
  it('joins audience without publishing and permits available remote subscription',async()=>{
    const {port,adapter}=setup();
    await adapter.join(credential());
    expect(port.setClientRole).toHaveBeenCalledWith('audience');
    expect(port.join).toHaveBeenCalledWith('test-app','isolated-test','synthetic-token',123);
    await expect(adapter.publish([{source:'camera',track:'cam'}])).rejects.toThrow('Viewer');
    expect(port.publish).not.toHaveBeenCalled();
    expect(await adapter.subscribe(456,'audio')).toBe('remote-track');
    await expect(adapter.subscribe(456,'video')).rejects.toThrow('unavailable');
    await adapter.leave();
    await expect(adapter.subscribe(456,'audio')).rejects.toThrow('not joined');
  });
  it('allows a guest camera and microphone but not screen or role changes in place',async()=>{
    const {port,adapter}=setup();
    await adapter.join(credential('guest'));
    expect(port.setClientRole).toHaveBeenCalledWith('host');
    await expect(adapter.publish([{source:'screen',track:'screen'}])).rejects.toThrow('Guest');
    await adapter.publish([{source:'camera',track:'cam'},{source:'microphone',track:'mic'}]);
    expect(port.publish).toHaveBeenCalledWith(['cam','mic']);
    await expect(adapter.join(credential('host'))).rejects.toThrow('Explicit leave');
    await adapter.unpublish(['camera']);
    expect(port.unpublish).toHaveBeenCalledWith(['cam']);
    await adapter.leave();
    await adapter.join(credential('viewer'));
    expect(port.setClientRole).toHaveBeenLastCalledWith('audience');
  });
  it('requires a host to unpublish camera before screen sharing',async()=>{
    const {adapter}=setup();await adapter.join(credential('host'));
    await adapter.publish([{source:'camera',track:'cam'}]);
    await expect(adapter.publish([{source:'screen',track:'screen'}])).rejects.toThrow('Unpublish');
    await adapter.unpublish(['camera']);
    await adapter.publish([{source:'screen',track:'screen'}]);
  });
  it('rejects other provider, tokenless or invalid identity before any SDK call',async()=>{
    const {port,adapter}=setup();
    await expect(adapter.join({provider:'livekit',endpoint:'wss://test',token:'synthetic',room:'room'})).rejects.toThrow('mismatch');
    await expect(adapter.join({...credential(),token:''})).rejects.toThrow('Incomplete');
    await expect(adapter.join({provider:'agora',appId:'a',channel:'c',token:'t',uid:0,role:'viewer'})).rejects.toThrow('Incomplete');
    expect(port.join).not.toHaveBeenCalled();expect(port.setClientRole).not.toHaveBeenCalled();
  });
  it('cleans up failed joins and rejects provider-assigned identity mismatch',async()=>{
    const {port,adapter}=setup();port.join.mockResolvedValueOnce(999);
    await expect(adapter.join(credential())).rejects.toThrow('identity mismatch');
    expect(port.leave).toHaveBeenCalledTimes(1);
    await adapter.join(credential());
  });
  it('serializes joins and leaves and blocks reuse after failed cleanup',async()=>{
    const {port,adapter}=setup();
    const first=adapter.join(credential());const second=adapter.join(credential('host'));
    await first;await expect(second).rejects.toThrow('Explicit leave');
    port.leave.mockRejectedValueOnce(Error('network'));
    await expect(adapter.leave()).rejects.toThrow('discard');
    await expect(adapter.join(credential())).rejects.toThrow('Explicit leave');
  });
  it('cleans up partial publication failures',async()=>{
    const {port,adapter}=setup();await adapter.join(credential('host'));
    port.publish.mockRejectedValueOnce(Error('denied'));
    await expect(adapter.publish([{source:'camera',track:'cam'}])).rejects.toThrow('denied');
    expect(port.leave).toHaveBeenCalledTimes(1);
    await expect(adapter.publish([{source:'camera',track:'cam'}])).rejects.toThrow('not joined');
  });
});
