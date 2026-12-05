# V-Ai independent inference — phase 1
This is an opt-in text-only adapter, not a deployed model. It accepts the llama.cpp OpenAI-compatible chat completions protocol; the name of the protocol does not imply an OpenAI service call. No external paid fallback is permitted. See https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md.

## Runtime and rollout
- Choose a commercially permitted GGUF chat model (candidate Qwen3-4B quantized) and a separate, suitable safety classifier. Pin model and runtime versions and SHA-256 hashes, review licenses and verify classifier behavior before approval.
- Use existing owned hardware where feasible, with two private authenticated llama.cpp servers. For isolated local testing bind to 127.0.0.1:8080 and 127.0.0.1:8081; on Railway the approved service names are v-ai-inference and v-ai-safety with the same respective ports. Do not expose public model endpoints. Use a random shared bearer secret, never commit it. Disable prompt logging, persistent prompt caches and unnecessary tools. Deploying new Railway services consumes billed compute and requires separate cost approval.
- Start with VAI_LOCAL_SAFETY_APPROVED=false. Configure VAI_LOCAL_CHAT_URL, VAI_LOCAL_SAFETY_URL, VAI_LOCAL_CHAT_MODEL, VAI_LOCAL_SAFETY_MODEL, VAI_LOCAL_ENGINE_TOKEN. The model aliases must match the runtime configuration. A real safety evaluation and capacity test must precede approval. A valid native guard label alone is not proof of moderation quality.
- Set VAI_PROVIDER=selfhosted only after the engines pass acceptance. Preserve VAI_ENABLED, VAI_INFERENCE_ENABLED, canonical consent and kill switches. Voice, document extraction, research, live and image generation are intentionally disabled in this mode, including direct backend routes; no implicit cloud calls. The current chat UI is preserved with session-only history.
- Existing DB request accounting and the per-user daily cap remain active for resource protection. VAI_DAILY_REQUEST_CAP is operator-controlled, not limited to Groq's 20. Existing budget/rate variables are positive accounting estimates in this mode, not a provider invoice or hard compute-cost guarantee. Benchmark CPU/RAM, concurrency, model context, peak queue and timeouts; establish hardware-specific admission and capacity before release.
- Verify normal prompts, multilingual replies, follow-ups, input/output safety rejection, prompt injection, malformed responses, server failure, cancellation, consent withdrawal and no external network egress. No output is released until full response moderation succeeds. Confirm no secrets or prompts appear in logs. Confirm no paid OpenAI or Groq call even during outages.
- Android on-device inference, persistent history/memory UX, independent voice and other tools are subsequent work. Do not present phase 1 as unlimited or offline AI.

Rollback: leave the self-hosted flag disabled or restore the prior explicitly selected provider. Never auto-switch to a provider during an outage.

## Phase 2: reproducible local model candidate
The selected chat weights are Qwen3-4B-Instruct-2507 Q4_K_M (2.5 GB) and safety weights are Qwen3Guard-Gen-0.6B Q8_0 (805 MB), third-party GGUF conversions. Their SHA-256 digests are fixed in the scripts; verify upstream licenses, provenance and runtime compatibility before use. Sources: https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF and https://huggingface.co/thulpar/qwen3guard-0.6b-gguf . The guard adapter now implements the documented native safety protocol (https://huggingface.co/Qwen/Qwen3Guard-Gen-0.6B), fails closed on controversial or malformed labels, and checks response safety with the input context.

On an owned Linux host with adequate RAM and disk, install a reviewed llama-server release from https://github.com/ggml-org/llama.cpp/releases and verify its binary digest independently. Then from the repository root:
```bash
bash backend/scripts/vai-download-models.sh
export VAI_LLAMA_SERVER=/absolute/path/to/llama-server
export VAI_LLAMA_SHA256=<reviewed-64-character-sha256>
export VAI_LOCAL_ENGINE_TOKEN=$(openssl rand -hex 32)
bash backend/scripts/vai-start-local.sh
```
In a separate trusted terminal with the same secret set, run `node backend/scripts/vai-local-smoke.mjs`. Use synthetic inputs only; do not set production variables. Set local backend model aliases to vai-qwen-chat and vai-qwen-guard. Start with a low concurrency and verify timeout behavior and memory usage. No third-party inference API is invoked by these scripts; model downloads require internet but runtime uses local files. A single smoke test is not full safety validation. A successful launch or smoke test does not authorize production activation. 
