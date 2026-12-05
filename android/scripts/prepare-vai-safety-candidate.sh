#!/usr/bin/env bash
set -euo pipefail
umask 077
dir="$1"
mkdir -p "$dir"
base=https://huggingface.co/onnx-community/content-safety-guard-small-ONNX/resolve/74e953e4b14199e152899135cb176a0998135baf
fetch() {
  curl --fail --location --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 300 --max-filesize "$4" "$base/$1" --output "$dir/$2"
  printf '%s  %s\n' "$3" "$dir/$2" | sha256sum --check
}
fetch onnx/model_int8.onnx model.onnx 156b2b60eb1606d4f3c25913bb4dfc234b0be9b7bb85f29365cf29729f3ce2aa 150000000
fetch tokenizer.json tokenizer.json aebee76d0312011b0d73b08a255d4d11d25c83e9639324870c7b916ea102e13e 36000000

# Metadata comes from the same immutable model revision; validate label map
# and classification task before interpreting any score. Research only.
curl --fail --location --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 60 --max-filesize 100000 "$base/config.json" --output "$dir/config.json"
python3 - "$dir/config.json" <<'PY'
import json,sys
c=json.load(open(sys.argv[1]))
labels=c.get("id2label",{})
assert len(labels)==16 and "unsafe" in labels.values(), labels
print("Pinned classifier label map:", labels)
PY

# Diagnostic reference: same revision, unquantized ONNX. Evaluation only.
# Never copy this model or tokenizer into Android assets.
mkdir -p "$dir/reference"
fetch onnx/model.onnx reference/model.onnx 6de65550122a73493f5c3b5befcce95fd990ac63e05727d72dba7793502a4bf9 570000000
cp "$dir/config.json" "$dir/reference/config.json"
ln "$dir/tokenizer.json" "$dir/reference/tokenizer.json"

# Publisher's embedding-only quantization is distinct from the broken
# generic INT8 conversion above. Pin weights using upstream SHA256SUMS.
mkdir -p "$dir/publisher"
publisher=https://huggingface.co/Horizon-Labs/content-safety-guard-small/resolve/1d4b2132d47a9f8f05b59310ef825403a44f5a43
curl --fail --location --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 300 --max-filesize 280000000 "$publisher/onnx/model_quantized.onnx" --output "$dir/publisher/model.onnx"
printf '%s  %s\n' 6f809f6975a76be2a660032868268cd41e6c0f6e13ad794a18d63279ba9070ec "$dir/publisher/model.onnx" | sha256sum --check
curl --fail --location --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 60 --max-filesize 100000 "$publisher/config.json" --output "$dir/publisher/config.json"
printf '%s  %s\n' b6003777477878aeae3870fee393bd04155f201e0c195f650de31ed6d13fb29f "$dir/publisher/config.json" | sha256sum --check
ln "$dir/tokenizer.json" "$dir/publisher/tokenizer.json"
