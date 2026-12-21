'use client';
import {useEffect,useState} from 'react';
export type NativeSettings={nonce:string;linkMode:'browser'|'custom_tab';pinSupported:boolean;version:string;versionCode:number};
type NativeBridge={clearHttpCache?:(nonce:string,id:string)=>void;clearHttpCacheWithScope?:(nonce:string,id:string,all:boolean,light:boolean)=>void;requestDeviceStorage?:(nonce:string,id:string)=>void;setGlobalSystemBars?:(nonce:string,active:boolean,light:boolean)=>void;setReelsSystemBars?:(nonce:string,active:boolean)=>void;setChatSystemBars?:(nonce:string,active:boolean,light:boolean)=>void;setShopSystemBars?:(nonce:string,active:boolean)=>void;setExternalLinkMode:(nonce:string,mode:'browser'|'custom_tab',id:string)=>void;requestChatWidget:(nonce:string,id:string)=>void};
type NativeWindow=Window & {__VANTA_NATIVE_SETTINGS__?:NativeSettings;VantaNativeSettings?:NativeBridge};
const nativeWindow=()=>window as NativeWindow;
export function useNativeSettings(){
  const [settings,setSettings]=useState<NativeSettings|null>(null);
  const [android,setAndroid]=useState(false);
  useEffect(()=>{
    const refresh=()=>{setSettings(nativeWindow().__VANTA_NATIVE_SETTINGS__||null);setAndroid(/VANTAAndroid/.test(navigator.userAgent));};
    refresh();window.addEventListener('vanta-native-settings-ready',refresh);
    return()=>window.removeEventListener('vanta-native-settings-ready',refresh);
  },[]);
  return {settings,android};
}
export function nativeSettingAction(action:'widget'|'browser'|'custom_tab'):Promise<boolean>{
  return new Promise(resolve=>{
    const w=nativeWindow(),settings=w.__VANTA_NATIVE_SETTINGS__,bridge=w.VantaNativeSettings;
    if(!settings?.nonce||!bridge){resolve(false);return;}
    const id=crypto.randomUUID();
    const finish=(ok:boolean)=>{window.clearTimeout(timeout);window.removeEventListener('vanta-native-settings-result',listener);resolve(ok);};
    const listener=(event:Event)=>{const detail=(event as CustomEvent).detail;if(detail?.requestId===id)finish(detail.ok===true);};
    const timeout=window.setTimeout(()=>finish(false),5000);
    window.addEventListener('vanta-native-settings-result',listener);
    try{if(action==='widget')bridge.requestChatWidget(settings.nonce,id);else bridge.setExternalLinkMode(settings.nonce,action,id);}catch{finish(false);}
  });
}

/** The native host owns the system-bar insets. Match its color only while the Shop is open. */
export function useShopSystemBars(open: boolean) {
  useEffect(() => {
    if (!open) return;
    const apply = (active: boolean) => {
      const w = nativeWindow();
      const nonce = w.__VANTA_NATIVE_SETTINGS__?.nonce;
      if (nonce) { try { w.VantaNativeSettings?.setShopSystemBars?.(nonce, active); } catch { /* Older APKs use their default system-bar colors. */ } }
    };
    const ready = () => apply(true);
    apply(true);
    window.addEventListener('vanta-native-settings-ready', ready);
    return () => { window.removeEventListener('vanta-native-settings-ready', ready); apply(false); };
  }, [open]);
}

/** Only an unobstructed direct conversation opts into native edge-to-edge. */
export function useChatSystemBars(open: boolean) {
  useEffect(() => {
    if (!open) return;
    const apply = (active: boolean) => {
      const w = nativeWindow();
      const nonce = w.__VANTA_NATIVE_SETTINGS__?.nonce;
      if (nonce) { try { w.VantaNativeSettings?.setChatSystemBars?.(nonce, active, document.documentElement.classList.contains('light')); } catch { /* Older APKs retain their native insets. */ } }
    };
    const ready = () => apply(true);
    let light = document.documentElement.classList.contains('light');
    const observer = new MutationObserver(() => {
      const next = document.documentElement.classList.contains('light');
      if (next !== light) { light = next; ready(); }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    apply(true);
    window.addEventListener('vanta-native-settings-ready', ready);
    return () => { observer.disconnect(); window.removeEventListener('vanta-native-settings-ready', ready); apply(false); };
  }, [open]);
}


/** The updated APK enables full-height video only after its web layout is ready. */
export function useReelsSystemBars(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const apply = (enabled: boolean) => {
      const w = nativeWindow();
      const nonce = w.__VANTA_NATIVE_SETTINGS__?.nonce;
      if (nonce) {
        try { w.VantaNativeSettings?.setReelsSystemBars?.(nonce, enabled); }
        catch { /* Browser and older APK retain their existing layout. */ }
      }
    };
    const ready = () => apply(true);
    apply(true);
    window.addEventListener('vanta-native-settings-ready', ready);
    return () => {
      window.removeEventListener('vanta-native-settings-ready', ready);
      apply(false);
    };
  }, [active]);
}


/** Native opt-in applies to every VANTA route, including the unauthenticated
 * shell. Old APKs and ordinary browsers have no global bridge and are unchanged. */
export function useGlobalSystemBars() {
  useEffect(() => {
    const root = document.documentElement;
    const apply = (active: boolean) => {
      const w = nativeWindow();
      const nonce = w.__VANTA_NATIVE_SETTINGS__?.nonce;
      if (nonce) {
        try { w.VantaNativeSettings?.setGlobalSystemBars?.(nonce, active, root.classList.contains('light')); }
        catch { /* Keep the old host layout when the bridge is absent. */ }
      }
    };
    const ready = () => apply(true);
    let light = root.classList.contains('light');
    const observer = new MutationObserver(() => {
      const next = root.classList.contains('light');
      if (next !== light) { light = next; ready(); }
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    apply(true);
    window.addEventListener('vanta-native-settings-ready', ready);
    return () => {
      observer.disconnect();
      window.removeEventListener('vanta-native-settings-ready', ready);
      apply(false);
    };
  }, []);
}

export type DeviceStorageStats={total:number;available:number;appCacheBytes?:number};
export function nativeDeviceStorage():Promise<DeviceStorageStats|null>{
  return new Promise(resolve=>{
    const w=nativeWindow(),nonce=w.__VANTA_NATIVE_SETTINGS__?.nonce,bridge=w.VantaNativeSettings;
    if(!nonce||!bridge?.requestDeviceStorage){resolve(null);return;}
    const id=crypto.randomUUID();
    const finish=(value:DeviceStorageStats|null)=>{window.clearTimeout(timeout);window.removeEventListener('vanta-device-storage',listener);resolve(value);};
    const listener=(event:Event)=>{const d=(event as CustomEvent).detail;if(d?.requestId!==id)return;finish(Number.isSafeInteger(d.total)&&Number.isSafeInteger(d.available)&&d.total>0&&d.available>=0&&d.available<=d.total?{total:d.total,available:d.available,appCacheBytes:Number.isSafeInteger(d.appCacheBytes)&&d.appCacheBytes>=0?d.appCacheBytes:undefined}:null);};
    const timeout=window.setTimeout(()=>finish(null),3000);
    window.addEventListener('vanta-device-storage',listener);
    try{bridge.requestDeviceStorage(nonce,id);}catch{finish(null);}
  });
}

export function supportsNativeHttpCache():boolean{
  if(typeof window==='undefined')return false;
  const w=nativeWindow();
  return Boolean(w.__VANTA_NATIVE_SETTINGS__?.nonce&&w.VantaNativeSettings?.clearHttpCache);
}
export function supportsScopedNativeHttpCache():boolean{
  if(typeof window==='undefined')return false;
  const w=nativeWindow();
  return Boolean(w.__VANTA_NATIVE_SETTINGS__?.nonce&&w.VantaNativeSettings?.clearHttpCacheWithScope);
}
export function clearNativeHttpCache(all=false):Promise<boolean>{
  return new Promise(resolve=>{
    const w=nativeWindow(),nonce=w.__VANTA_NATIVE_SETTINGS__?.nonce,bridge=w.VantaNativeSettings;
    if(!nonce||(!bridge?.clearHttpCache&&!bridge?.clearHttpCacheWithScope)){resolve(false);return;}
    const id=crypto.randomUUID();
    const finish=(ok:boolean)=>{window.clearTimeout(timeout);window.removeEventListener('vanta-http-cache-result',listener);resolve(ok);};
    const listener=(event:Event)=>{const d=(event as CustomEvent).detail;if(d?.requestId===id)finish(d.ok===true);};
    const timeout=window.setTimeout(()=>finish(false),120000);
    window.addEventListener('vanta-http-cache-result',listener);
    try{
      if(bridge.clearHttpCacheWithScope)bridge.clearHttpCacheWithScope(nonce,id,all,document.documentElement.classList.contains('light'));
      else bridge.clearHttpCache?.(nonce,id);
    }catch{finish(false);}
  });
}
