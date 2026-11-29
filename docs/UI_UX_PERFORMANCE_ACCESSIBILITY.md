# Phase 6 — performance and accessibility

Independent targeted change from main; not a performance benchmark or WCAG conformance certification. No change to media URLs, resolution, video transcoding, payment or backend logic.

## Implemented
- Route warmup is skipped for Save-Data and slow-2G/2G/3G; recheck immediately before prefetch. Retain existing startup deferral of editors and native user-gesture file pickers.
- Shared network subscription; Reels reduces adjacent media/pagination on constrained networks without changing requested quality. Compact post feeds avoid speculative video preload/autoplay on those networks; manual playback remains.
- Update decorative progress directly instead of React state on every video timeupdate; rely on playback events for state; catch rejected play requests; keyboard-operable video.
- Memoize Avatar, stable menu dismiss callback and creation/accessibility context values; lazy avatar loading and asynchronous decoding of post/property/live images.
- Honor saved accessibility preferences after storage hydration; system contrast/motion changes remain live when no explicit override is set. Validate stored choices, fix skip link, separate polite/assertive announcements and cancel obsolete clear timers.
- Shared Framer Motion preference and CSS reduced-motion/high-contrast tokens for ordinary chrome; visible focus in high-contrast mode; existing root font scaling retained.

## Release gates
Run frontend CI; benchmark baseline vs merged candidate on a low-end Android device and throttled web connection. Measure cold/warm startup, LCP, INP, dropped frames, peak memory, network bytes and energy over a repeatable feed/reel session. Validate TalkBack/VoiceOver, keyboard-only controls, 200% zoom, contrast, font clipping, focus, reduced motion, touch sizes, manual/autoplay video, native picker, and translations. Existing app-specific animation overrides, fixed-pixel text, screen-level touch targets and media-specific colors require further audit. No quantified improvement or compliance claim without results; native iOS not present. Do not merge until prior PR conflicts are reconciled and checks pass.
