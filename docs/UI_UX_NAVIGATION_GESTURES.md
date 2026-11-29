# UI/UX Phase 3 — navigation and gestures

Targeted changes to the existing app shell and native Android bridge. No new navigation framework, route changes, payment changes or backend changes.

- Android Back: serialize asynchronous WebView queries, reject stale callbacks after route/origin changes, release a stalled request after 1.5 seconds without navigating behind a possible overlay.
- Overlay Back: respect Chat capture-phase handling, include alert dialogs, exclude hidden/inert overlays, prefer explicit close controls, respect busy and disabled states. DOM order remains the fallback; complex cross-portal stacking needs manual validation.
- Bottom navigation: avoid hiding from first restored scroll, tiny scroll changes, modal/foreign scroll regions and nested panels within standard scrolling pages; prevent keyboard focus on hidden links. Preserve persistent settings/creator navigation and existing media exceptions.
- Transitions: respect reduced-motion preferences on existing bottom navigation animation; no new route animations.
- Scroll: bounded per-account in-memory pathname offsets for browser Back/Forward on standard shell-owned pages, retain settings-specific saved offsets, reset ordinary forward navigation. Page-owned immersive scroll, query-specific positions and async-content restoration are not covered.

## Validation gates
Run frontend lint/tests/build and Android compile check. Verify Android gesture and three-button Back, fast repeated Back, Chat subviews, nested modals and busy confirmation, menu dismissal, all five tabs, settings return paths, history scroll, fullscreen media and reduced motion on a real device. Predictive Back preview, full focus management, page-owned feed scroll restoration and exhaustive screen tests remain follow-up work. Do not merge before CI and review.
