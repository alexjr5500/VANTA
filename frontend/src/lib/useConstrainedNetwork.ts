'use client';
import { useSyncExternalStore } from 'react';
import { isConstrainedNetwork, type NetworkHints } from './networkBudget';
type Connection = EventTarget & NetworkHints & {type?:string};
const listeners = new Set<() => void>();
let attached: Connection | undefined;
function getConnection(): Connection | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { connection?: Connection }).connection;
}
const notify = () => { for (const listener of listeners) listener(); };
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    attached = getConnection();
    attached?.addEventListener('change', notify);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { attached?.removeEventListener('change', notify); attached = undefined; }
  };
}
const snapshot = () => isConstrainedNetwork(getConnection());
const serverSnapshot = () => false;
export function useConstrainedNetwork(): boolean {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

/** Unknown connections are not treated as Wi-Fi. */
const wifiSnapshot=()=>getConnection()?.type==='wifi';
export function useConfirmedWifi():boolean{return useSyncExternalStore(subscribe,wifiSnapshot,serverSnapshot);}
