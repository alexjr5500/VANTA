# Phase 5 — screen-by-screen UX consistency

Targeted source review and changes across representative screens, not an exhaustive visual or device audit of every route. Independent from PRs #342–345. Preserve product behavior and the existing dark media experience.

| Area | Changes |
| --- | --- |
| Home / Discover | Shared error and empty feedback, named busy states, search feedback and retry affordance |
| Reels / Stories | Meaningful Reels failure copy, loading and error semantics |
| Chat / Groups / Channels | Shared inbox load/error/refresh feedback (group/channel conversations live in Chat); no changes to sending or membership |
| Communities / Spaces | Invite loading/failure announcements and live-audience settings feedback |
| Live | Loading/error/empty states, clearer descriptions, retry and Go Live targets |
| Profile / Settings | Named loading states, content alerts, settings search contrast and clear target |
| Shop / Wallet / Gifts | Balance and Gift Store loading/failure announcements and retry; wallet and gifts aliases retained; no transaction changes |
| Homes / Bookmarks | Filter-preserving retry target, named saved-post search, loading/error contrast |
| Notifications / Search | Busy/error state and retry, Explore header back path instead of Discover-only drawer; search styling |
| Creator Studio | Named busy overview |
| Admin / Compliance | Accessible selected controls, status/error messages and busy feedback; no authorization changes |

## Remaining work
- Full route-by-route visual and functional audit (including secondary settings, group/channel conversation actions, live viewer and creation, standalone reel, property detail, creator subpages, admin subpages).
- Explore has static category/trend content; replacing or removing that legacy content requires separate product scope, not this UI pass.
- Validate actual device touch/keyboard/screen-reader behavior, both themes and accents, translations, media layout, all mutations and payment sandbox flows.
- Review overlaps with earlier PRs, resolve without dropping existing fixes, and run fresh frontend CI. Do not merge solely on source-contract tests. No production APK or deployment in this phase.
