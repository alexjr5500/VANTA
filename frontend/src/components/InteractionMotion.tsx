'use client';

import { useEffect } from 'react';
import { installInteractionMotion } from '@/lib/interactionMotion';

/** One shared interaction layer for web and Android WebView. */
export default function InteractionMotion() {
  useEffect(() => installInteractionMotion(document), []);
  return null;
}
