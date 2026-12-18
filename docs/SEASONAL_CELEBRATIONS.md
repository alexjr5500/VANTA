# VANTA Seasons & Celebrations — phases 1 and 2

This is a calendar celebration system, not season XP or passes. It uses the existing database-backed PlatformSetting table and the admin permission/2FA gate. No database migration, new third-party SDK, user location lookup, payment changes or automatic production activation.

## Admin
Open Admin → Platform → Seasons & Celebrations. Choose a template, edit the greeting and dates, set the optional comma-separated countries (English account country names or ISO two-letter codes), enable the row and the platform toggle, and save. Each window is explicit UTC, start inclusive/end exclusive. Confirm lunar/religious and regional dates before publishing; schedule next year's occurrences separately. Multiple events may overlap. Remove an event and save to delete it. Disable all now publishes the last saved configuration with the global switch off, discarding any unsaved edits. Concurrent edits return a conflict; reload before retrying. Admin changes are transactionally audited.

## User
Settings → Appearance → Seasons & Celebrations allows voluntary opt-in per account on that device. Discover → For You shows eligible scheduled greetings, with native share/copy. Home and Discover show a locally decorated, original VANTA mark while a celebration is active (the first schedule is selected if several overlap). The remaining events appear as individual Discover cards. Motifs use a single finite CSS entrance, never fullscreen particles, network artwork, or audio. Reduced-motion and high-contrast settings suppress effects; opting out removes cards and marks. No requests outside Home/Discover. No changes to the accent palette, verification badge, navigation, or gift economy. There is no faith or country inference. The server checks the existing account country when a region is specified. Users with missing country see global events only. Cards refresh while visible once per minute and clear on failure/offline/expiry; already-open cards may take up to the next successful refresh to reflect admin deactivation. No background polling when disabled.

## Acceptance before production
- Backend validation and scheduling tests; protected admin path rejects regular users/moderators and unverified admin sessions.
- Verify admin CRUD, validation and optimistic revision conflict using PostgreSQL; ensure audits persist atomically.
- Verify opt-in, opt-out, account switching, reduced motion, share/copy, no regional leakage, start/end and disabling on web and signed Android.
- Verify all seven accents and permanent gold verification badges are unchanged.
- Confirm calendars and approve activation separately.

CI includes the scheduling tests, an isolated PostgreSQL admin lifecycle/permission/concurrent-write/audit rollback test, and a real Next.js browser fixture (mocked local API) for mobile/desktop editing and opt-in/out, reduced motion, and seven accent token isolation. The fixture does not certify production or signed Android.

Later phases: optional individual festival preferences, account-wide preference sync, approved seasonal assets, richer animation packs, chat stickers/backgrounds, creator gift catalog, and greeting-card artwork. Do not activate seasonal financial items or publish religious dates without review.
