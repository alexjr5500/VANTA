# Frontend continuity and regional reachability

Primary: https://vanta-nu.vercel.app
Secondary: https://vanta-frontend-production-26cc360d.up.railway.app
API: https://vanta-production-7f6d.up.railway.app

Railway hosts the same frontend from main independently of Vercel. The public
Railway domain is attached to the existing service, not a second database.
The exact origin is allowed in API CORS; do not allow wildcard Railway hosts.
Cross-origin storage is separate: users may need to sign in again. Never move
tokens via URL or copy session storage between origins. Verify email/password,
API preflight, media, sockets, OAuth return URLs, notifications, checkout and
privacy routes before announcing full parity. OAuth/provider redirect registrations
may need independent configuration. Review/remove unused privileged frontend
service variables separately; do not print or copy secrets.

Android: retry the primary site after a main-frame network/HTTP/TLS failure
or 25-second navigation timeout; only the explicit backup website button opens
the fixed Railway URL in a separate browser. No privileged WebView trust
expansion, no silent token transfer, no TLS bypass, no automatic POST retry.
QA builds cannot open the production backup through this control. This change
requires a new signed production APK; existing APKs do not receive native changes.

Regional workflow performs read-only HTTPS GETs against the login pages and
API liveness from Nigeria, South Africa, UK, US, India and Singapore, hourly.
It reports failed probes separately from missing probes or provider errors.
Review GitHub Actions results and enable workflow failure notifications; an
optional GLOBALPING_TOKEN secret improves rate allowance. No user credentials,
sensitive endpoints, raw response bodies, or production keys are sent to probes.
A single community probe does not represent all ISPs; confirm regional outages
with independent probes and affected users. Scheduled runs may be delayed.
This monitors reachability only, not authenticated journeys or database readiness.

Custom domain: owner must identify a domain actually controlled by VANTA.
Reserve a dedicated backup subdomain (e.g. backup.<owned-domain>), attach it to
Railway, add the exact DNS records Railway supplies, verify HTTPS and ownership,
then add the exact origin to CORS and test provider callbacks before updating
the Android fallback URL. Keep the existing Vercel alias and Railway address
until acceptance. Do not assume ownership of vanta.app from SEO metadata.

Acceptance: test primary and secondary login on Wi-Fi/mobile data in Nigeria
without VPN; test invalid credentials and a synthetic authorized account;
verify primary down / backup up and both down; ensure subresource failure
does not replace a working page; verify SSL failure remains fail-closed;
test retry, rotation, Back, renderer loss, and interrupted actions on signed APK.
No automatic DNS failover or deployment rollback in this change.
