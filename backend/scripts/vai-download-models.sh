#!/usr/bin/env bash
set -euo pipefail
umask 077
# Development only; never launches or provisions cloud services.
dir=${VAI_MODEL_DIR:-"$HOME/.local/share/vai-models"}
mkdir -p "$dir"
download() {
  local file="$1" sha="$2" url="$3"
  if [[ ! -f "$dir/$file" ]]; then
    curl --fail --location --proto '=https' --proto-redir '=https' --retry 3 --output "$dir/$file.part" "$url"
    printf '%s  %s\n' "$sha" "$dir/$file.part" | sha256sum --check --status
    mv "$dir/$file.part" "$dir/$file"
  fi
  printf '%s  %s\n' "$sha" "$dir/$file" | sha256sum --check
}
download Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf 2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf
download qwen3guard-gen-0.6b-q8_0.gguf bfdf6de36c89f3f2e2f8c71c3db3945495ed8fbeee1691f36031c73b23c9abc7 https://huggingface.co/thulpar/qwen3guard-0.6b-gguf/resolve/main/qwen3guard-gen-0.6b-q8_0.gguf
