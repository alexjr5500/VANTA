import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareNativePushHandoff, finishNativePushHandoff, resumeNativePushHandoff, stageNativePushRegistration, completeNativePushRegistration, cancelStagedNativePushRegistration, NATIVE_HANDOFF_PENDING } from './nativePushHandoff';
import { apiDelete } from './apiClient';
import { registerDevice } from './pushApi';
vi.mock('./apiClient', () => ({apiDelete: vi.fn()}));
vi.mock('./pushApi', () => ({registerDevice: vi.fn()}));
describe('native push handoff orchestration', () => {
  const old = 'old-synthetic-fcm-token-123', fresh = 'new-synthetic-fcm-token-456';
  let order: string[], data: Map<string,string>, win: EventTarget & Record<string,any>;
  beforeEach(() => {
    vi.clearAllMocks(); order=[]; data=new Map();
    vi.stubGlobal('localStorage',{getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)});
    win=Object.assign(new EventTarget(), {__VANTA_NATIVE_SETTINGS__:{nonce:'fixture'}, __VANTA_NATIVE_PUSH_STATE__:{ownerAwarePush:true,ownerSafeDelivery:true,token:old,permission:'granted'}});
    const ack=(name:string,id:string,ok=true)=>win.dispatchEvent(new CustomEvent(name,{detail:{requestId:id,ok}}));
    win.VantaNativeSettings={
      setPushOwnerFence: (_nonce:string,owner:string|null,id:string)=>{order.push('fence:'+owner);ack('vanta-native-push-owner-result',id);},
      rotateFencedPushToken: (_nonce:string,id:string)=>{order.push('rotate');win.__VANTA_NATIVE_PUSH_STATE__.token=fresh;ack('vanta-native-push-rotation-result',id);}
    };
    vi.stubGlobal('window',win);
    vi.mocked(apiDelete).mockImplementation(async()=>{order.push('unregister');return {success:true,removed:true};});
    vi.mocked(registerDevice).mockImplementation(async()=>{order.push('register');return {id:'device-b',isActive:true,platform:'android',provider:'fcm',lastSeenAt:'',createdAt:'',updatedAt:''};});
  });
  afterEach(()=>vi.unstubAllGlobals());
  it('closes the fence, unregisters and rotates before registering and opening for the new owner',async()=>{
    const token=await prepareNativePushHandoff('access-a');
    expect(token).toBe(fresh);
    await finishNativePushHandoff('bob','access-b',token);
    expect(order).toEqual(['fence:null','unregister','rotate','register','fence:bob']);
    expect(registerDevice).toHaveBeenCalledWith(fresh,expect.objectContaining({appVersion:'android-owner-v1'}),'access-b');
    expect(data.has(NATIVE_HANDOFF_PENDING)).toBe(false);
  });
  it('can register while verifying the target but does not open its notification fence early',async()=>{
    const token=await prepareNativePushHandoff('access-a');
    const registered=await stageNativePushRegistration('bob','access-b',token);
    expect(order).toEqual(['fence:null','unregister','rotate','register']);
    expect(data.get(NATIVE_HANDOFF_PENDING)).toMatch(/^ready:/);
    await completeNativePushRegistration('bob',token,registered);
    expect(order.at(-1)).toBe('fence:bob');
  });
  it('can cancel staged registration when target verification fails',async()=>{
    const token=await prepareNativePushHandoff('access-a');
    await stageNativePushRegistration('bob','access-b',token);
    await cancelStagedNativePushRegistration('access-b',token);
    expect(order).toEqual(['fence:null','unregister','rotate','register','unregister']);
    expect(order).not.toContain('fence:bob');
  });
  it('refuses older APKs without the pre-display receiver safeguard',async()=>{
    delete win.__VANTA_NATIVE_PUSH_STATE__.ownerSafeDelivery;
    await expect(prepareNativePushHandoff('access-a')).rejects.toThrow();
    expect(order).toEqual([]);
  });
  it('keeps the fence closed when old registration cannot be removed',async()=>{
    vi.mocked(apiDelete).mockResolvedValueOnce({success:false});
    await expect(prepareNativePushHandoff('access-a')).rejects.toThrow();
    expect(order).toEqual(['fence:null']);
    expect(data.get(NATIVE_HANDOFF_PENDING)).toBe('1');
  });
  it('rejects recovery with a different token after confirmed rotation',async()=>{
    await prepareNativePushHandoff('access-a');
    win.__VANTA_NATIVE_PUSH_STATE__.token='unexpected-synthetic-token-789';
    await expect(resumeNativePushHandoff('bob','access-b')).rejects.toThrow();
    expect(order).not.toContain('fence:bob');
  });
  it('resumes a confirmed rotation without rotating again',async()=>{
    await prepareNativePushHandoff('access-a');
    await resumeNativePushHandoff('bob','access-b');
    expect(order).toEqual(['fence:null','unregister','rotate','register','fence:bob']);
  });
  it('does not open the fence if target registration fails',async()=>{
    const token=await prepareNativePushHandoff('access-a');
    vi.mocked(registerDevice).mockResolvedValueOnce(null);
    await expect(finishNativePushHandoff('bob','access-b',token)).rejects.toThrow();
    expect(order).not.toContain('fence:bob');
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fresh))), b => b.toString(16).padStart(2,'0')).join('');
    expect(data.get(NATIVE_HANDOFF_PENDING)).toBe('ready:'+digest);
  });
});
