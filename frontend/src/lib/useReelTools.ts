import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { useAuth } from '@/context/AuthContext';
import { library, remember, signal } from './mediaLibrary';

export function useReelTools(id: string, creator: string, active: boolean, getVideo: () => HTMLVideoElement | null) {
  const { user } = useAuth();
  const account = user?.id || '';
  const path = '/reels/' + id;
  const initial = useRef(0);
  const [zoom, setZoom] = useState(1);
  const lastSave = useRef(0);
  const elapsed = useRef(0);
  const previous = useRef(0);
  const latest = useRef(getVideo);
  latest.current = getVideo;
  useEffect(() => {
    if (!active || !id) return;
    const element = latest.current();
    elapsed.current = previous.current = lastSave.current = 0;
    return () => {
      if (elapsed.current > 0) {
        signal(account, path, creator, elapsed.current >= 6 ? 1 : elapsed.current < 2 ? -1 : 0, elapsed.current >= 2);
        if (element && elapsed.current >= 2) remember(account, 'watched', path, element.currentTime);
      }
    };
  }, [active, account, path, id, creator]);
  const distance = (event: TouchEvent) => Math.hypot(event.touches[0].clientX-event.touches[1].clientX,event.touches[0].clientY-event.touches[1].clientY);
  return {
    zoom,
    pinch: {
      onTouchStart: (e: TouchEvent) => { if (e.touches.length === 2) initial.current = distance(e); },
      onTouchMove: (e: TouchEvent) => { if (e.touches.length === 2 && initial.current) setZoom(Math.min(4,Math.max(1,distance(e)/initial.current))); },
      onTouchEnd: () => { initial.current = 0; setZoom(1); },
      onTouchCancel: () => { initial.current = 0; setZoom(1); },
    },
    restore(video: HTMLVideoElement) {
      const url = new URL(location.href);
      const time = url.pathname === path && url.searchParams.has('t') ? Number(url.searchParams.get('t')) :
        library(account).watched.find(row => row.path === path)?.position;
      if (time && time > 0 && time < video.duration - .5) video.currentTime = time;
    },
    tick(video: HTMLVideoElement) {
      if (!active || document.hidden || video.paused || video.seeking) return;
      const now = performance.now();
      if (previous.current) elapsed.current += Math.min(1,(now-previous.current)/1000);
      previous.current = now;
      if (elapsed.current >= 2 && now-lastSave.current > 5000) {
        remember(account,'watched',path,video.currentTime);
        lastSave.current = now;
      }
    },
  };
}
