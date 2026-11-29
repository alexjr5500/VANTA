# UI/UX Phase 4 — fullscreen and keyboard consistency

Targeted implementation on an independent branch from main. Reuse the existing viewport tracker and Android edge-to-edge bridge, not a new fullscreen framework.

- Android status/navigation bar appearance: central mode priority (Reels dark media scrim, Chat theme, global theme); recompute on mode entry/exit and theme changes. Existing native inset ownership and trusted bridge checks remain unchanged.
- Shared geometry: visual viewport height, top offset and actual remaining bottom overlap; avoid double-counting native adjustResize, pinch zoom, and non-editable controls. Coalesce viewport events and retain overlap during keyboard dismissal.
- Chat: consume shared geometry rather than duplicate resize listeners, keep near-bottom anchoring and cancel queued frames on unmount.
- Comments: visible-top positioning for full-height dialog, keyboard-safe reel sheet and composer safe area.
- Shared modal: visual-top positioning, bounded height, scrollable content and nonshrinking controls.
- Native system insets still belong to the existing native host; no new orientation, immersive-mode, permission or payment behavior.

## Validation
Pure viewport geometry tests plus existing frontend and Android CI. Manually test Android gesture/three-button navigation, Android 15+, older APK fallback, dark/light theme transitions between Chat/Reels and standard pages, short viewports, keyboard open/close, emoji keyboards, send/edit/comment, nested sheets, modal footer, iOS Safari and installed PWA, desktop zoom, and browser address-bar changes. Native iOS application is not present in this repository; iOS support here is web/PWA only. Real-device verification, floating keyboards, individual custom sheets and broader screen-by-screen changes are not complete. No production release until checks and device review pass.
