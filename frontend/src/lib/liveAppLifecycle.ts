'use client';

/** Native Android reports onStop/onStart; older APKs fall back to document
 * visibility. Permission prompts that merely pause the activity are not a
 * native stop. Duplicate browser/native signals are coalesced. */
export function subscribeLiveAppLifecycle(onBackground: () => void, onForeground: () => void) {
  if (typeof window === 'undefined') return () => {};
  const android = navigator.userAgent.includes('VANTAAndroid');
  let background = false;
  let nativeState: boolean | undefined;
  let timer: number | undefined;
  const clear = () => { if (timer !== undefined) window.clearTimeout(timer); timer = undefined; };
  const change = (next: boolean) => {
    if (next === background) return;
    background = next;
    if (next) onBackground(); else onForeground();
  };
  const native = (event: Event) => {
    const state = (event as CustomEvent<{ foreground?: boolean }>).detail?.foreground;
    if (typeof state !== 'boolean') return;
    clear();
    nativeState = state;
    change(!state);
  };
  const visibility = () => {
    if (!android || nativeState !== undefined) return;
    clear();
    if (document.hidden) timer = window.setTimeout(() => { if (document.hidden) change(true); }, 1500);
    else change(false);
  };
  window.addEventListener('vanta-native-app-lifecycle', native);
  document.addEventListener('visibilitychange', visibility);
  visibility();
  return () => {
    clear();
    window.removeEventListener('vanta-native-app-lifecycle', native);
    document.removeEventListener('visibilitychange', visibility);
  };
}
