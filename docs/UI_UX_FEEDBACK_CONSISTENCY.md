# UI/UX unification — Phase 2: menus and feedback

Independent branch from main; no dependency on Phase 1. Changes are limited to shared frontend components, with no route, API, payment or authentication behavior changes.

- Mobile menu: theme-aware surfaces, active destination semantics, consistent touch targets and press/focus states.
- Legacy GradientButton: delegate to the existing Button component without changing the public props.
- Cards and loading skeletons: semantic theme tokens and reduced-motion-aware animation.
- Toasts: opaque theme surface, semantic borders, live feedback, labeled dismiss control, safe-area bottom inset and reduced-motion handling.
- Delete confirmations: theme surfaces, accessible description and busy state, larger buttons; preserve existing confirm/cancel/checkbox behavior.

Validation: SSR and source-contract regression tests. Manual verification still needed for Android/web both themes, accent settings, menu/back behavior, keyboard, toast placement near bottom navigation, destructive dialog behavior and accessibility. Do not merge until CI and review pass. Focus trapping, screen-reader announcements on actual devices, and screen-by-screen migration remain follow-up tasks.
