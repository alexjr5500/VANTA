# VANTA Seasons & Celebrations — phases 1–3

This is a calendar celebration system, not season XP or passes. It uses the existing database-backed PlatformSetting table and the admin permission/2FA gate. No database migration, new third-party SDK, user location lookup, payment changes or automatic production activation.

## Admin
Open Admin → Platform → Seasons & Celebrations. Choose a template, edit the greeting and dates, set the optional comma-separated countries (English account country names or ISO two-letter codes), enable the row and the platform toggle, and save. Each window is explicit UTC, start inclusive/end exclusive. Confirm lunar/religious and regional dates before publishing; schedule next year's occurrences separately. Multiple events may overlap. Remove an event and save to delete it. Disable all now publishes the last saved configuration with the global switch off, discarding any unsaved edits. Concurrent edits return a conflict; reload before retrying. Admin changes are transactionally audited.

## User
Seasons & Celebrations is enabled by default for authenticated users with an unset preference. Settings → Appearance → Seasons & Celebrations lets users turn it off or back on at any time, per account on that device. An explicit off is stored as `off` and survives reloads and account switches; existing `on` values remain enabled. The legacy implementation deleted the key on opt-out, so legacy unset values (including prior opt-outs without a record) cannot be distinguished and use the new enabled default. Storage errors and unrecognized stored values fail closed. Discover → For You shows eligible scheduled greetings, with native share/copy. Home and Discover show a locally decorated, original VANTA mark while a celebration is active (the first schedule is selected if several overlap). The remaining events appear as individual Discover cards. The Christmas card uses a locally hosted, optimized photographic banner, finite decorative snowfall, links to Discover, and a greeting composer that pre-fills text for manual publication. Discover also supports native sharing/copying and Christmas search. The local own-Story and own-Profile avatar frames never signal religious affiliation or change another user’s profile. Reduced-motion and high-contrast settings suppress effects; opting out removes cards, frames and marks. Active-event requests are limited to Home, Discover and the viewer’s own profile. No changes to the accent palette, verification badge, navigation, or gift economy. There is no faith or country inference. The server checks the existing account country when a region is specified. Users with missing country see global events only. Cards refresh while visible once per minute and clear on failure/offline/expiry; already-open cards may take up to the next successful refresh to reflect admin deactivation. No background polling when disabled.

## Acceptance before production
- Backend validation and scheduling tests; protected admin path rejects regular users/moderators and unverified admin sessions.
- Verify admin CRUD, validation and optimistic revision conflict using PostgreSQL; ensure audits persist atomically.
- Verify default-on, explicit opt-out, re-enable, account switching, reduced motion, share/copy, no regional leakage, start/end and disabling on web and signed Android.
- Verify all seven accents and permanent gold verification badges are unchanged.
- Confirm calendars and approve activation separately.

CI includes the scheduling tests, an isolated PostgreSQL admin lifecycle/permission/concurrent-write/audit rollback test, and a real Next.js browser fixture (mocked local API) for mobile/desktop editing and default-on / opt-out / re-enable, reduced motion, and seven accent token isolation. The fixture does not certify production or signed Android.

Later phases: optional individual festival preferences, account-wide preference sync, additional approved seasonal artworks, shareable image greeting cards, chat stickers/backgrounds and creator gift catalog. Do not activate seasonal financial items or publish religious dates without review.

## Social publication timestamps and media previews

The shared public-post timestamp uses Now/seconds/minutes/hours up to 24 hours, then a fixed local calendar date, including the year for publications from a different calendar year. Post detail retains the full publication date. Bookmarks retain the original post date separately from their save date. No stored dates, feed ordering, moderation or financial records are changed.

Post-video Cloudinary upload posters are saved on public UploadedFile rows and serialized by feed, detail, profile, repost and bookmark endpoints. Legacy unsigned public Cloudinary videos can derive a bounded first-frame thumbnail without writing to storage. Existing creator-supplied posters take precedence. Unavailable/invalid thumbnails fall back to a neutral video treatment; actual playback continues using the original source. Private/signed sources are not transformed. Verify legacy local files and real production Cloudinary sources in staging, plus mobile WebView playback with autoplay/data saving on and off.
