#!/usr/bin/env bash
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")/.." && pwd)"
target="$root/app/build/generated/vai-assets/vai"
mkdir -p "$target"
file=SmolLM2-135M-Instruct-Q4_K_M.gguf
sha=2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d
url=https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/c6f2d396a5faa22c9722908d47e8da81a5d8cebc/SmolLM2-135M-Instruct-Q4_K_M.gguf
if ! printf '%s  %s\n' "$sha" "$target/$file" | sha256sum --check --status; then
  trap 'rm -f -- "$target/$file.part"' EXIT
  curl --fail --location --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 20 --max-time 300 --max-filesize 110000000 "$url" --output "$target/$file.part"
  printf '%s  %s\n' "$sha" "$target/$file.part" | sha256sum --check
  mv "$target/$file.part" "$target/$file"
fi
printf '%s  %s\n' "$sha" "$target/$file" | sha256sum --check
printf '%s\n' 'SmolLM2-135M-Instruct: HuggingFaceTB, Apache-2.0; GGUF quantization: bartowski, Q4_K_M.' 'Model source: https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct' 'Quantization source: https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/tree/c6f2d396a5faa22c9722908d47e8da81a5d8cebc' > "$target/NOTICE.txt"
