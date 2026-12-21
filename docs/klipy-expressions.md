# KLIPY expression catalog (initial integration)

Disabled by default. Do not set KLIPY_ENABLED=true until commercial pricing,
ad-free operation, attribution requirements, privacy/child-safety review and
permission to store selected GIFs in VANTA private message attachments are approved.
Existing bundled media and previously delivered messages continue to work with
the feature disabled. KLIPY_API_KEY is backend-only; never copy it to public
variables or logs. The initial shared catalog budget is 90 requests/hour (adjust
KLIPY_REQUESTS_PER_HOUR only after approved production quota); each authenticated
user is limited to 12 requests/minute per endpoint. Limits fail closed.

The provider receives a keyed pseudonym and search term, not account IDs.
Previews load from static.klipy.com without a referrer (provider can see client
IP); selections use a short-lived account-bound media grant and existing
private attachment upload. No provider ads are rendered. The provider's high
content filter is enforced server-side. Original pack management and local
recents remain unchanged. Remote favourites, remote recents, original 800
sticker target and custom creation are future phases.

QA before activation: verify real test credentials, GIF search/trending and
sticker search/trending with signed-in test account, all theme variants,
content filtering, provider outage fallback, rate limits, private attachment
access, animation fidelity, Android WebView and old messages; verify approved
attribution and privacy disclosures. Do not expose a production test endpoint.
