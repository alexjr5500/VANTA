# VANTA UI/UX unification — phase 1

## Scope and baseline
The main branch at d9ceeaec0264d93a1c4382a0aedf8e819eb46512 contains 118 route page files. This is a targeted source audit of shared primitives and app shell, not a complete screen-by-screen visual audit. Retain the existing VANTA identity, accent preferences, light/dark themes, native fullscreen, routes and business behavior.

## Findings and changes
- Shared Button: semantic outline color, visible keyboard focus, tap feedback and current-color loading indicator.
- Input: stable React IDs, combined descriptive labels, accessible trailing action, decorative icons not interactive, semantic feedback colors.
- EmptyState: semantic primary and secondary text/surfaces.
- PageHeader: consistent 44px menu/back controls, theme-aware text and interaction feedback; preserve current routing and 56px height.
- SettingsToggle: 44px touch target with a 24px visual track, theme-aware focus and disabled state.
- Modal: unique accessible title and description IDs, themed text and 44px close control; preserve existing close and scrolling behavior.

## Follow-up work
1. Audit all route screens and custom controls (especially settings, Home, Explore, Chat, Channels, Reels, Live, Profile, Shop, creator and admin).
2. Inventory legacy GradientButton, custom menus, cards, inputs, dialogs and hard-coded colors; migrate only where behavior is preserved.
3. Verify navigation stacks, Android Back, settings return paths, message request acceptance, gallery gestures, and browser deep links.
4. Verify fullscreen safe areas, keyboard, scroll restoration and gesture conflicts across Android/iOS/web.
5. Unify loading, error, retry, empty, success and disabled states. Add appropriate screen-reader labels, modal focus management and reduced-motion handling.
6. Run automated checks and on-device tests in both themes and accent modes; test contrast, long translations and narrow screens.
7. Merge only after review and successful validation; generate a signed production APK through the existing release workflow, not a debug APK.

## Acceptance criteria
No new routes, payment changes or backend behavior changes in this phase. Shared interaction tests are source/SSR coverage, not proof of touch, keyboard, screen-reader or native device behavior. Device verification and a full visual audit remain required.
