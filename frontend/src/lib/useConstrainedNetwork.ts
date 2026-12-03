'use client';
import { useSyncExternalStore } from 'react';
import { isConstrainedNetwork, type NetworkHints } from './networkBudget';
type Connection = EventTarget & NetworkHints & {type?:string};
const listeners = new Set<() => void>();
let attached: Connection | undefined;
let nativeWifi:boolean|null=null;
let nativeTimer:number|undefined;
type NativeNetworkWindow=Window & {__VANTA_NATIVE_SETTINGS__?:{nonce:string};VantaNativeSettings?:{isWifiConnected?:(nonce:string)=>boolean}};
function refreshNativeWifi(){
  const w=window as NativeNetworkWindow;
  const nonce=w.__VANTA_NATIVE_SETTINGS__?.nonce,bridge=w.VantaNativeSettings;
  let next:boolean|null=null;
  try{if(nonce&&bridge?.isWifiConnected)next=bridge.isWifiConnected(nonce)===true;}catch{/* older APK */}
  if(next!==nativeWifi){nativeWifi=next;notify();}
}
function getConnection(): Connection | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { connection?: Connection }).connection;
}
const notify = () => { for (const listener of listeners) listener(); };
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    attached = getConnection();
    attached?.addEventListener('change', notify);
    window.addEventListener('vanta-native-settings-ready',refreshNativeWifi);
    window.addEventListener('focus',refreshNativeWifi);
    refreshNativeWifi();
    if(/VANTAAndroid/.test(navigator.userAgent))nativeTimer=window.setInterval(refreshNativeWifi,3000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { attached?.removeEventListener('change', notify); attached = undefined; window.removeEventListener('vanta-native-settings-ready',refreshNativeWifi);window.removeEventListener('focus',refreshNativeWifi);if(nativeTimer!==undefined)window.clearInterval(nativeTimer);nativeTimer=undefined;nativeWifi=null; }
  };
}
const snapshot = () => isConstrainedNetwork(getConnection());
const serverSnapshot = () => false;
export function useConstrainedNetwork(): boolean {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

/** Unknown connections are not treated as Wi-Fi. */
const wifiSnapshot=()=>nativeWifi??(getConnection()?.type==='wifi');
export function useConfirmedWifi():boolean{return useSyncExternalStore(subscribe,wifiSnapshot,serverSnapshot);}
