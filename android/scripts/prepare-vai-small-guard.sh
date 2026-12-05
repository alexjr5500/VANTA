#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${1:?supply scratch directory}"
root="$1"
mkdir -p "$root/onnx"
base=https://huggingface.co/Horizon-Labs/content-safety-guard-small/resolve/1d4b2132d47a9f8f05b59310ef825403a44f5a43
fetch() {
  local file="$1" sha="$2" max="$3"
  curl --fail --location --proto '=https' --proto-redir '=https' --max-filesize "$max" --connect-timeout 20 --max-time 600 --retry 2 "$base/$file" -o "$root/$file.part"
  printf '%s  %s\n' "$sha" "$root/$file.part" | sha256sum --check
  mv "$root/$file.part" "$root/$file"
}
fetch onnx/model_quantized.onnx 6f809f6975a76be2a660032868268cd41e6c0f6e13ad794a18d63279ba9070ec 280000000
fetch tokenizer.json aebee76d0312011b0d73b08a255d4d11d25c83e9639324870c7b916ea102e13e 40000000
