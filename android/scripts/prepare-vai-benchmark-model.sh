#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")/.." && pwd)"
target="$root/app/build/generated/vai-assets/vai"
mkdir -p "$target"
case "${1:-}" in
  lite) bash "$root/scripts/prepare-vai-lite.sh"; exit 0 ;;
  standard)
    file=SmolLM2-360M-Instruct-Q4_K_M.gguf
    sha=16c7f1667fea34bacad196a57b548effcb37614db4ab5677a20c8c7b823b9e63
    url=https://huggingface.co/unsloth/SmolLM2-360M-Instruct-GGUF/resolve/7813ab8d8dda070dc45cb1aa5f4932cf4cb67bad/SmolLM2-360M-Instruct-Q4_K_M.gguf
    max=280000000 ;;
  advanced)
    file=Qwen3-0.6B.Q4_K_M.gguf
    sha=58d4677f65651fa165b5e9a33a05300303ae3f605b0c7a797ba86005a5a68802
    url=https://huggingface.co/QuantFactory/Qwen3-0.6B-GGUF/resolve/81496c52a327f2d003b5d6384b69a35cc59d4c01/Qwen3-0.6B.Q4_K_M.gguf
    max=490000000 ;;
  *) exit 2 ;;
esac
# Optional models are downloaded into the isolated host benchmark workspace only.
if ! printf '%s  %s\n' "$sha" "$target/$file" | sha256sum --check --status; then
  trap 'rm -f -- "$target/$file.part"' EXIT
  curl --fail --location --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 600 --max-filesize "$max" --retry 2 "$url" -o "$target/$file.part"
  printf '%s  %s\n' "$sha" "$target/$file.part" | sha256sum --check
  mv "$target/$file.part" "$target/$file"
fi
