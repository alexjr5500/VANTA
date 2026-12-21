'use client';

import { useEffect, useState } from 'react';
import { formatPostTimestamp, fullPostTimestamp, nextPostTimestampDelay, postTimestampISO } from '@/lib/postTimestamp';

type Props = {
  value?: string | number | Date | null;
  className?: string;
  prefix?: string;
  full?: boolean;
};

/** Semantic publication time shared across social surfaces, never a saved/repost time. */
export default function PostTimestamp({ value, className, prefix = '', full = false }: Props) {
  const [snapshot, setSnapshot] = useState<{ value: Props['value']; full: boolean; label: string; title: string } | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      const title = fullPostTimestamp(value);
      setSnapshot({ value, full, title, label: full ? title : formatPostTimestamp(value, now) });
      if (!full && !document.hidden) {
        const delay = nextPostTimestampDelay(value, now);
        if (delay !== null) timer = window.setTimeout(update, delay);
      }
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', update); };
  }, [value, full]);

  if (!snapshot || snapshot.value !== value || snapshot.full !== full || !snapshot.label) return null;
  return <time className={className} dateTime={postTimestampISO(value)} title={snapshot.title}>{prefix}{snapshot.label}</time>;
}
