// Native sharing for explicit user actions. The existing Android
// bridge acknowledges that the chooser opened, not that a recipient was chosen.
type NativeShareWindow = Window & {
  VantaNative?: { shareText: (text: string, nonce: string, requestId: string) => void };
  __VANTA_NATIVE_SHARE_NONCE?: string;
};

async function tryNativeShare(payload: string): Promise<boolean> {
  const host = window as NativeShareWindow;
  const bridge = host.VantaNative;
  const nonce = host.__VANTA_NATIVE_SHARE_NONCE;
  if (typeof bridge?.shareText === 'function' && nonce) {
    const requestId = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `share-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    await new Promise<void>((resolve, reject) => {
      let timeout: number | undefined;
      const finish = (error?: Error) => {
        if (timeout !== undefined) host.clearTimeout(timeout);
        host.removeEventListener('vanta-native-share-result', onResult);
        if (error) reject(error); else resolve();
      };
      const onResult = (event: Event) => {
        const detail = (event as CustomEvent<{ requestId: string; ok: boolean }>).detail;
        if (detail?.requestId !== requestId) return;
        finish(detail.ok ? undefined : new Error('Android could not open the share sheet'));
      };
      host.addEventListener('vanta-native-share-result', onResult);
      timeout = host.setTimeout(() => finish(new Error('Share sheet timed out')), 15000);
      try { bridge.shareText(payload, nonce, requestId); }
      catch { finish(new Error('Android could not open the share sheet')); }
    });
    return true;
  }
  return false;
}

export async function openVantaTextShare(text: string): Promise<void> {
  if (!text.trim() || text.length > 4096) throw new Error('Invalid sharing text');
  if (await tryNativeShare(text)) return;
  if (typeof navigator.share === 'function') {
    await navigator.share({ title: 'VANTA', text });
    return;
  }
  throw new Error('Device sharing is unavailable. Use Copy UID instead.');
}

export async function openHomeProfilePostShare(url: string, caption?: string): Promise<void> {
  // Android limits bridge payloads to 4096 UTF-16 code units. Keep the URL.
  const text = caption?.trim().slice(0, Math.max(0, 4095 - url.length));
  const payload = text ? text + '\n' + url : url;
  if (await tryNativeShare(payload)) return;
  if (typeof navigator.share === 'function') {
    await navigator.share({ title: 'VANTA', text: caption || undefined, url });
    return;
  }
  // Never silently copy when the user asked to open the device share sheet.
  throw new Error('Device sharing is unavailable. Use Copy link instead.');
}
