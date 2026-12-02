# VANTA launch compliance gate

Status: **OPEN — NOT APPROVED FOR LAUNCH**. This is an engineering checklist, not a legal certification. A source-code finding is not a passing production test. Record evidence against the exact release commit and signed production Android build. Preserve VANTA's existing palette and product functionality.

| # | Control | Initial evidence / remaining acceptance gate |
|---|---|---|
| 1 | Privacy policy | Existing /privacy; verify actual collection, purposes, recipients, retention, international transfers, rights and verified legal controller identity. Reconcile with Play Data safety disclosure. |
| 2 | Terms of service | Existing /terms; confirm legal operator, governing law and mandatory consumer protections, paid products and versioned acceptance. Legal review required. |
| 3 | Refund policy | Phase 1 adds /refund-policy; owner and counsel must approve provider/product-specific eligibility, timelines, support and mandatory regional rights. Confirm links before payment and test sandbox cases. |
| 4 | Cookie policy | Phase 1 adds /cookie-policy; inventory all cookies, local storage and SDKs, providers, purposes, retention and links. Validate against network/storage traces. |
| 5 | Cookie consent banner | Existing AnalyticsWrapper; Phase 1 extends public entry routes and offers reopening for signed-out users. Test fresh sessions, accept, reject, revoke, login/logout, account switching, storage disabled, direct links and cross-tab behavior. Check granular choices for anonymous users and consent versioning. |
| 6 | Form consents | Existing unchecked registration terms checkbox; separate policy acknowledgment from optional consent. Verify backend registration and OAuth enforcement, policy version recording, no prechecked options, and withdrawal. |
| 7 | Data minimization | Inventory fields and permissions with purposes, lawful basis, necessity, retention and deletion. Inspect logs for credentials, private content, identifiers and optional analytics. Remove unnecessary collection. |
| 8 | Third-party SDKs | Inventory web/Android/backend SDKs, including Vercel Analytics, Speed Insights and GoMine, payment, push, identity and media integrations. Verify versions, permissions, actual transfers, subprocessors, contractual safeguards and applicable consent. Test GoMine isolation and registration attribution. |
| 9 | Dark patterns | Review registration, consent, subscriptions, cancellation, purchases and account deletion. Equal accept/reject prominence; no forced optional consent, misleading buttons, obstructive cancellation or deceptive scarcity. |
| 10 | No hidden fees | Verify checkout, coin purchases, gifts, subscriptions, withdrawal and provider fees, taxes, totals, currency, exchange rates and renewal terms against backend amounts before confirmation. Do not enable an unapproved payment rail. |
| 11 | No fake reviews | Inspect landing pages, store listings, campaign requirements and testimonials; never require positive reviews as a reward condition or misrepresent compensated feedback. Preserve evidence for legitimate claims. |
| 12 | No unsupported claims | Review all public, store and in-app marketing claims (especially encryption, security, earnings, availability and user numbers). Remove or substantiate claims before publishing. |
| 13 | Alt text | Audit meaningful images for descriptions, decorative imagery for empty alt, icon-only actions for accessible names; manual screen-reader review. |
| 14 | Contrast | Target WCAG 2.2 AA: 4.5:1 normal text, 3:1 large text and applicable UI components; check existing palette in actual rendered states. No palette replacement. |
| 15 | Keyboard navigation | Manual Tab/Shift+Tab/Enter/Space/Escape, visible focus, accessible names and modal focus/return. Verify Android accessibility and touch targets. |
| 16 | Business details | Owner must supply verified registered legal operator, business address, registration details as applicable, support and privacy contact. Never fabricate. Update public policies and store disclosures. |
| 17 | Age eligibility | Existing minimum account age 18; preserve policy rather than introduce child accounts. Verify backend DOB checks, OAuth, existing accounts, restricted sessions and sockets. Escalate suspected underage accounts and assess any child data obligations with counsel. |
| 18 | Unsubscribe | Audit promotional email paths and vendors; verify opt-in, functional unsubscribe link, suppression and separation from essential service/security mail. No marketing campaign until verified. |
| 19 | Image licenses | Inventory stock assets, fonts, icons, media and store graphics with source, license and attribution. Replace unverifiable assets or obtain permissions. |
| 20 | Data deletion | Existing account settings, Privacy Center and deletion endpoints; verify end-to-end authorization, scheduling, recovery, final erasure, storage/backup retention and lawful exceptions. Provide accessible web deletion request path for Play listing and test without installing app. |

## Release evidence

- [ ] Engineering: CI, regression tests, security and dependency checks.
- [ ] Privacy: data inventory, consent network traces, SDK inventory and retention schedule.
- [ ] Finance: actual displayed totals, payment and refund sandbox verification, approved terms and provider settings.
- [ ] Accessibility: automated scans and manual keyboard/screen-reader results, including physical Android testing.
- [ ] Content: evidence for public claims, stock asset licensing and authentic reviews.
- [ ] Operator: verified business identity, complaint contacts, marketing suppression and deletion process.
- [ ] Legal: jurisdiction-specific counsel review (Nigeria Data Protection Act and applicable destination-market obligations).
- [ ] Store: Google Play user data/account deletion requirements, Data safety form, billing and store listing match the release.
- [ ] Production: approved PR merged; web deployment verified and signed production APK tested.

Do not mark any control verified merely because its page or endpoint exists. Document exceptions and owner approval; unresolved mandatory controls block release.
