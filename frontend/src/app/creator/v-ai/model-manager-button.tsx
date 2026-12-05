'use client';
import { useEffect, useState } from 'react';

type LocalBridge = { postMessage: (message: string) => void };
const bridge = () => (window as Window & {VantaVAiModels?: LocalBridge}).VantaVAiModels;
export default function VAiModelManagerButton() {
  const [available,setAvailable] = useState(false);
  useEffect(() => {setAvailable(typeof bridge()?.postMessage === 'function');},[]);
  if (!available) return null;
  return <><button type="button" className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-medium text-console-gold" onClick={()=>bridge()?.postMessage('open-models')} aria-label="Manage on-device V-Ai models">Models</button><button type="button" className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-medium text-console-gold" onClick={()=>bridge()?.postMessage('open-offline-chat')} aria-label="Open internal offline V-Ai research chat">Offline</button></>;
}
