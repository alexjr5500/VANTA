import { unsubscribeAndUnregister } from './pushClient';

export const WEB_PUSH_MANAGED = 'vanta_web_push_managed';
export const WEB_PUSH_OWNER = 'vanta_web_push_owner';
export const WEB_PUSH_HANDOFF_READY = 'vanta_web_push_handoff_ready';

let acknowledgedWorker: ServiceWorker | null = null;
export async function setWebPushFence(owner: string | null): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const existing = await navigator.serviceWorker.getRegistration('/');
  const registration = existing ?? await navigator.serviceWorker.register('/vanta-sw.js');
  if (!acknowledgedWorker || registration.active !== acknowledgedWorker) await registration.update();
  const active = (await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Service worker unavailable')), 15000))
  ])).active;
  if (!active) throw new Error('Service worker unavailable');
  await new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => { channel.port1.close(); reject(new Error('Notification fence unconfirmed')); }, 15000);
    channel.port1.onmessage = event => {
      clearTimeout(timer); channel.port1.close();
      if (event.data?.ok === true) { acknowledgedWorker = active; resolve(); }
      else reject(new Error('Notification fence rejected'));
    };
    active.postMessage({type:'vanta-set-notification-owner', owner}, [channel.port2]);
  });
}
export async function prepareWebPushHandoff(sourceToken: string): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  localStorage.setItem(WEB_PUSH_MANAGED, '1');
  localStorage.removeItem(WEB_PUSH_OWNER);
  localStorage.removeItem(WEB_PUSH_HANDOFF_READY);
  await setWebPushFence(null);
  if (!await unsubscribeAndUnregister(sourceToken)) throw new Error('Old browser subscription not removed');
  const registrations = await navigator.serviceWorker.getRegistrations();
  for (const registration of registrations) {
    if (await registration.pushManager?.getSubscription()) throw new Error('Browser subscription still active');
  }
  localStorage.setItem(WEB_PUSH_HANDOFF_READY, '1');
}
export async function finishWebPushHandoff(owner: string): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  if (localStorage.getItem(WEB_PUSH_MANAGED) !== '1' || (localStorage.getItem(WEB_PUSH_HANDOFF_READY) !== '1' && localStorage.getItem(WEB_PUSH_OWNER) !== owner)) throw new Error('Missing confirmed browser handoff');
  // PushContext creates a fresh subscription after the verified session loads.
  await setWebPushFence(owner);
  localStorage.setItem(WEB_PUSH_OWNER, owner);
  localStorage.removeItem(WEB_PUSH_HANDOFF_READY);
}
