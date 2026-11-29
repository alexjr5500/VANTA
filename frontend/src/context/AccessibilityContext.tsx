'use client';

// =============================================================================
// VANTA Accessibility Context (WCAG 2.1 AA)
// Provides accessibility features: high contrast, reduced motion, font scaling,
// screen reader announcements, focus management, keyboard navigation
// =============================================================================

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { MotionConfig } from 'framer-motion';
import { parseBooleanPreference, parseChoicePreference } from '@/lib/accessibilityPreferences';

type FontSize = 'small' | 'medium' | 'large' | 'extra-large';

interface AccessibilityContextType {
  // High contrast mode
  highContrast: boolean;
  toggleHighContrast: () => void;

  // Reduced motion
  reducedMotion: boolean;
  toggleReducedMotion: () => void;

  // Font size settings
  fontSize: FontSize;
  setFontSize: (size: FontSize) => void;
  fontSizeScale: number;

  // Focus indicators
  showFocusIndicators: boolean;

  // Screen reader live region announcements
  announce: (message: string, priority?: 'polite' | 'assertive') => void;

  // Skip to content
  skipToContentRef: React.RefObject<HTMLDivElement | null>;

  // Keyboard navigation
  keyboardMode: boolean;
  setKeyboardMode: (mode: boolean) => void;

  // Accessible media
  captionsEnabled: boolean;
  setCaptionsEnabled: (enabled: boolean) => void;
  captionSize: 'small' | 'medium' | 'large';
  setCaptionSize: (size: 'small' | 'medium' | 'large') => void;
}

const AccessibilityContext = createContext<AccessibilityContextType | null>(null);

const STORAGE_KEYS = {
  HIGH_CONTRAST: 'vanta-high-contrast',
  REDUCED_MOTION: 'vanta-reduced-motion',
  FONT_SIZE: 'vanta-font-size',
  CAPTIONS_ENABLED: 'vanta-captions-enabled',
  CAPTION_SIZE: 'vanta-caption-size',
};

const FONT_SIZE_SCALES: Record<FontSize, number> = {
  'small': 0.875,
  'medium': 1,
  'large': 1.125,
  'extra-large': 1.25,
};

export function AccessibilityProvider({ children }: { children: React.ReactNode }) {
  const [highContrastPreference, setHighContrastPreference] = useState<boolean | null>(null);
  const [motionPreference, setMotionPreference] = useState<boolean | null>(null);
  const [systemContrast, setSystemContrast] = useState(false);
  const [systemMotion, setSystemMotion] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const highContrast = highContrastPreference ?? systemContrast;
  const reducedMotion = motionPreference ?? systemMotion;
  const [fontSize, setFontSizeState] = useState<FontSize>('medium');
  const [showFocusIndicators, setShowFocusIndicators] = useState(false);
  const [keyboardMode, setKeyboardMode] = useState(false);
  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const [captionSize, setCaptionSize] = useState<'small' | 'medium' | 'large'>('medium');
  
  const skipToContentRef = useRef<HTMLDivElement | null>(null);
  const announcementTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [announcePriority, setAnnouncePriority] = useState<'polite' | 'assertive'>('polite');

  // Read storage before any persistence effects can write default values.
  useEffect(() => {
    try {
      setHighContrastPreference(parseBooleanPreference(localStorage.getItem(STORAGE_KEYS.HIGH_CONTRAST)));
      setMotionPreference(parseBooleanPreference(localStorage.getItem(STORAGE_KEYS.REDUCED_MOTION)));
      setFontSizeState(parseChoicePreference(localStorage.getItem(STORAGE_KEYS.FONT_SIZE), ['small', 'medium', 'large', 'extra-large'] as const, 'medium'));
      setCaptionsEnabled(parseBooleanPreference(localStorage.getItem(STORAGE_KEYS.CAPTIONS_ENABLED)) ?? true);
      setCaptionSize(parseChoicePreference(localStorage.getItem(STORAGE_KEYS.CAPTION_SIZE), ['small', 'medium', 'large'] as const, 'medium'));
    } catch { /* storage unavailable */ }
    setHydrated(true);
  }, []);

  // System preferences remain live when the user has not set an override.
  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const contrast = window.matchMedia('(prefers-contrast: more)');
    const sync = () => { setSystemMotion(motion.matches); setSystemContrast(contrast.matches); };
    sync();
    motion.addEventListener?.('change', sync);
    contrast.addEventListener?.('change', sync);
    return () => {
      motion.removeEventListener?.('change', sync);
      contrast.removeEventListener?.('change', sync);
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    document.documentElement.classList.toggle('high-contrast', highContrast);
    document.documentElement.classList.toggle('reduced-motion', reducedMotion);
    document.documentElement.style.fontSize = `${FONT_SIZE_SCALES[fontSize] * 100}%`;
  }, [hydrated, highContrast, reducedMotion, fontSize]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (highContrastPreference !== null) localStorage.setItem(STORAGE_KEYS.HIGH_CONTRAST, String(highContrastPreference));
      if (motionPreference !== null) localStorage.setItem(STORAGE_KEYS.REDUCED_MOTION, String(motionPreference));
      localStorage.setItem(STORAGE_KEYS.FONT_SIZE, fontSize);
      localStorage.setItem(STORAGE_KEYS.CAPTIONS_ENABLED, String(captionsEnabled));
      localStorage.setItem(STORAGE_KEYS.CAPTION_SIZE, captionSize);
    } catch { /* storage unavailable */ }
  }, [hydrated, highContrastPreference, motionPreference, fontSize, captionsEnabled, captionSize]);

  // Keyboard navigation detection
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Tab') {
        setKeyboardMode(true);
        setShowFocusIndicators(true);
        document.documentElement.classList.add('keyboard-nav');
      }
    }

    function handleMouseDown() {
      setKeyboardMode(false);
      setShowFocusIndicators(false);
      document.documentElement.classList.remove('keyboard-nav');
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerdown', handleMouseDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerdown', handleMouseDown);
    };
  }, []);

  const toggleHighContrast = useCallback(() => {
    setHighContrastPreference(prev => !(prev ?? systemContrast));
  }, [systemContrast]);

  const toggleReducedMotion = useCallback(() => {
    setMotionPreference(prev => !(prev ?? systemMotion));
  }, [systemMotion]);

  const setFontSize = useCallback((size: FontSize) => {
    setFontSizeState(size);
  }, []);

  const announce = useCallback((message: string, priority: 'polite' | 'assertive' = 'polite') => {
    setAnnouncement(message);
    setAnnouncePriority(priority);
    if (announcementTimer.current !== null) clearTimeout(announcementTimer.current);
    announcementTimer.current = setTimeout(() => { setAnnouncement(''); announcementTimer.current = null; }, 3000);
  }, []);

  useEffect(() => () => { if (announcementTimer.current !== null) clearTimeout(announcementTimer.current); }, []);
  const fontSizeScale = FONT_SIZE_SCALES[fontSize];

  const value = useMemo<AccessibilityContextType>(() => ({
    highContrast,
    toggleHighContrast,
    reducedMotion,
    toggleReducedMotion,
    fontSize,
    setFontSize,
    fontSizeScale,
    showFocusIndicators,
    skipToContentRef,
    announce,
    keyboardMode,
    setKeyboardMode,
    captionsEnabled,
    setCaptionsEnabled,
    captionSize,
    setCaptionSize,
  }), [highContrast, toggleHighContrast, reducedMotion, toggleReducedMotion, fontSize, setFontSize, fontSizeScale, showFocusIndicators, announce, keyboardMode, captionsEnabled, captionSize]);

  return (
    <AccessibilityContext.Provider value={value}>
      {/* Skip to content link - first focusable element */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[9999] focus:px-4 focus:py-2 focus:bg-[var(--gold)] focus:text-black focus:rounded-lg focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-[var(--gold)]"
        onClick={(e) => {
          const target = skipToContentRef.current ?? document.getElementById('main-content');
          if (target) { e.preventDefault(); target.focus(); }
        }}
        aria-label="Skip to main content"
      >
        Skip to main content
      </a>

      {/* Screen reader live region */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">{announcePriority === 'polite' ? announcement : ''}</div>
      <div role="alert" aria-atomic="true" className="sr-only">{announcePriority === 'assertive' ? announcement : ''}</div>

      <MotionConfig reducedMotion={hydrated ? (reducedMotion ? 'always' : 'never') : 'user'}>{children}</MotionConfig>
    </AccessibilityContext.Provider>
  );
}

export function useAccessibility(): AccessibilityContextType {
  const context = useContext(AccessibilityContext);
  if (!context) {
    throw new Error('useAccessibility must be used within an AccessibilityProvider');
  }
  return context;
}

export { AccessibilityContext };
export type { FontSize };