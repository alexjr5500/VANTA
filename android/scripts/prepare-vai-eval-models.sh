#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")/.." && pwd)"
bash "$root/scripts/prepare-vai-lite.sh"
target="$root/app/build/generated/vai-assets/vai"
evaldir="$root/app/build/vai-eval-only"
mkdir -p "$evaldir"
fetch() {
  local file="$1" sha="$2" url="$3" cap="$4"
  if ! printf '%s  %s\n' "$sha" "$evaldir/$file" | sha256sum --check --status; then
    curl --fail --location --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 20 --max-time 600 --max-filesize "$cap" "$url" --output "$evaldir/$file.part"
    printf '%s  %s\n' "$sha" "$evaldir/$file.part" | sha256sum --check
    mv "$evaldir/$file.part" "$evaldir/$file"
  fi
  printf '%s  %s\n' "$sha" "$evaldir/$file" | sha256sum --check
}
trap 'rm -f -- "$evaldir/"*.part' EXIT
fetch SmolLM2-360M-Instruct-Q4_K_M.gguf 16c7f1667fea34bacad196a57b548effcb37614db4ab5677a20c8c7b823b9e63 https://huggingface.co/unsloth/SmolLM2-360M-Instruct-GGUF/resolve/7813ab8d8dda070dc45cb1aa5f4932cf4cb67bad/SmolLM2-360M-Instruct-Q4_K_M.gguf 280000000
fetch Qwen3-0.6B.Q4_K_M.gguf 58d4677f65651fa165b5e9a33a05300303ae3f605b0c7a797ba86005a5a68802 https://huggingface.co/QuantFactory/Qwen3-0.6B-GGUF/resolve/81496c52a327f2d003b5d6384b69a35cc59d4c01/Qwen3-0.6B.Q4_K_M.gguf 490000000
