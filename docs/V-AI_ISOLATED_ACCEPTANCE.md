# Isolated V-Ai acceptance
Use a dedicated test deployment of the PR branch with a disposable PostgreSQL database, synthetic authenticated creator account and explicit AI consent. Never reuse production credentials, production database or real customer prompts. Do not switch the shared staging backend branch. Create a dedicated OpenAI project and restricted API key with access to Responses and Moderations. Set the key directly as a sealed backend environment variable; never commit it, put it in browser configuration or send it in chat.

Suggested bounded test settings (verify model availability and current rates first):
```
VAI_ENABLED=true
VAI_INFERENCE_ENABLED=true
VAI_OPENAI_MODEL=gpt-6.2-sol
VAI_DAILY_REQUEST_CAP=5
VAI_DAILY_BUDGET_MICROS=1000000
VAI_MAX_INPUT_USD_PER_MILLION=2
VAI_MAX_OUTPUT_USD_PER_MILLION=10
```
Use rates at least as high as all enabled models and service tiers. 1,000,000 micros = $1 estimated reservation budget. Keep optional reasoning model unset initially. Provider billing alerts and project rate limits are separate controls; estimates are not a provider-enforced spending ceiling. Reservations are not automatically refunded, including cancellation, failure, blocked requests and unknown usage. Failed/blocked usage remains reserved. Configure a new test database to avoid legacy records lacking reservation amounts.

Acceptance: first check both flags disabled, denied authentication/membership/consent, then enable only isolated environment. Send a harmless synthetic prompt and confirm delta events followed by explicit done. Verify regeneration creates a new reservation, stop interrupts the stream, quota blocks without generation, failed moderation blocks generation or unreleased output, and missing config fails closed. Verify real PostgreSQL concurrency, actual token counts against provider records, no prompt/response logging and no production effects. Disable flags and revoke test key when complete. Streaming moderation uses cumulative text checks before release of batches, but cannot recall previously released text. Short responses may arrive in one batch; do not claim token-by-token display. Test results must distinguish mocks from live provider calls.
