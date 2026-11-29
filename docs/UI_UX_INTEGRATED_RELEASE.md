# VANTA UX integrated release candidate

Base main: d9ceeaec0264d93a1c4382a0aedf8e819eb46512

Source PRs: #342, #343, #344, #345, #346, #347. The integrated tree retains every changed file, reuses unchanged source blobs, combines disjoint changes against the common base in AppLayout, Modal, MainActivity, Chat and Reels, and preserves both CSS additions. The shared Vitest test-only TSX transform addresses JSX parsing failures in phases 1 and 2; component SSR assertions are retained.

## Release gate
- Require all fresh integrated PR checks, including frontend production build, Android compile, backend security, payment safeguards and disposable-key signing checks. No production signing from PR CI.
- No payment service, payment config, provider credentials, backend, deployment settings or feature flags are changed by this candidate.
- Before approval, review actual production payment flags separately; repository defaults do not prove runtime state. Do not initiate real payments.
- Device checks remain required for Android back, keyboard, all primary tabs, feed/media, screen reader, reduced motion, font scaling, dark/light contrast and slow network. Individual PR checks do not prove integration behavior.
- Merge only with explicit approval and green checks. Then verify the deployment revision and dispatch existing Android production release workflow on main; verify the signed release APK/AAB, not the debug or disposable-key artifact.

This is a targeted implementation, not a complete screen-by-screen visual audit or benchmark.
