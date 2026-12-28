#!/usr/bin/env bash
# Downloads the speech engine and Persian model from TinyASR (https://github.com/dkaraush/tinyasr)
# into vendor/, pinned to one commit and checked by SHA-256. Files that already exist are kept.
set -euo pipefail
cd "$(dirname "$0")"

BASE=https://raw.githubusercontent.com/dkaraush/tinyasr/39021c5372df3d311c9968583c60331e03ab097b

while read -r sum path; do
  target="vendor/$path"
  if [ -f "$target" ]; then
    echo "exists      $target"
    continue
  fi
  echo "downloading $target"
  mkdir -p "$(dirname "$target")"
  curl -fL --retry 3 -o "$target.part" "$BASE/$path"
  echo "$sum  $target.part" | sha256sum --check --quiet
  mv "$target.part" "$target"
done <<'LIST'
ed6e450e398b54a6d4623009594462b55dc7c5877a68630feaeb83892aff1929 web/index.html
feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7 web/tinyasr.wasm
02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d web/tinyasr-relaxed.wasm
aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514 models/fa.tzf.gz
4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13 models/silero_vad.onnx.gz
LIST
echo "done"
