#!/usr/bin/env bash
set -euo pipefail
umask 077
# Use a reviewed, locally installed llama-server binary; verify its exact hash.
: "${VAI_LLAMA_SERVER:?Set absolute path to reviewed llama-server}"
: "${VAI_LLAMA_SHA256:?Set reviewed binary SHA-256}"
: "${VAI_LOCAL_ENGINE_TOKEN:?Set a random 32+ character token}"
[[ "$VAI_LLAMA_SERVER" = /* && -x "$VAI_LLAMA_SERVER" ]]
[[ "$VAI_LLAMA_SHA256" =~ ^[a-f0-9]{64}$ ]]
[[ "$VAI_LOCAL_ENGINE_TOKEN" =~ ^[a-zA-Z0-9_-]{32,}$ ]]
printf '%s  %s\n' "$VAI_LLAMA_SHA256" "$VAI_LLAMA_SERVER" | sha256sum --check --status
dir=${VAI_MODEL_DIR:-"$HOME/.local/share/vai-models"}
chat="$dir/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf"
guard="$dir/qwen3guard-gen-0.6b-q8_0.gguf"
printf '%s  %s\n' 2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e "$chat" bfdf6de36c89f3f2e2f8c71c3db3945495ed8fbeee1691f36031c73b23c9abc7 "$guard" | sha256sum --check --status
keyfile=$(mktemp)
chat_pid= guard_pid=
cleanup(){ [[ -z "$chat_pid" ]] || kill "$chat_pid" 2>/dev/null || true; [[ -z "$guard_pid" ]] || kill "$guard_pid" 2>/dev/null || true; wait || true; rm -f "$keyfile"; }
trap cleanup EXIT
trap 'exit 130' INT TERM
printf '%s\n' "$VAI_LOCAL_ENGINE_TOKEN" > "$keyfile"
unset VAI_LOCAL_ENGINE_TOKEN OPENAI_API_KEY GROQ_API_KEY HF_TOKEN
common=(--host 127.0.0.1 --api-key-file "$keyfile" --offline --log-disable --no-cache-prompt --no-slots --no-webui --parallel 1 --ctx-size 32768 --timeout 120)
"$VAI_LLAMA_SERVER" "${common[@]}" --model "$chat" --alias vai-qwen-chat --port 8080 & chat_pid=$!
"$VAI_LLAMA_SERVER" "${common[@]}" --model "$guard" --alias vai-qwen-guard --port 8081 & guard_pid=$!
printf '%s\n' 'Local model processes started. Run acceptance tests before enabling V-Ai.'
wait -n "$chat_pid" "$guard_pid"
