#!/usr/bin/env bash
# Generate the street-screen clips with Wan2.2 TI2V-5B (https://github.com/Wan-Video/Wan2.2, Apache-2.0).
# Run on a Linux box with an NVIDIA GPU (24 GB, e.g. RTX 4090, is enough with the offload flags; roughly
# 9 minutes per 5-second clip there). Not on a Mac. Then copy raw/ back and run tools/video/make_loops.sh.
#
#   bash tools/video/generate.sh [prompts.json] [outdir]
set -euo pipefail
PROMPTS=${1:-tools/video/prompts.json}
OUT=${2:-tools/video/raw}
WAN=${WAN_DIR:-$HOME/Wan2.2}
CKPT=${WAN_CKPT:-$WAN/Wan2.2-TI2V-5B}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd); PROMPTS=$(cd "$(dirname "$PROMPTS")" && pwd)/$(basename "$PROMPTS")

if [ ! -d "$WAN" ]; then
  git clone https://github.com/Wan-Video/Wan2.2.git "$WAN"
  (cd "$WAN" && pip install -r requirements.txt)
fi
if [ ! -d "$CKPT" ]; then
  pip install "huggingface_hub[cli]"
  huggingface-cli download Wan-AI/Wan2.2-TI2V-5B --local-dir "$CKPT"
fi

cd "$WAN"
python3 -c 'import json,sys; [print(e["name"], "1" if e.get("tall") else "0", e["prompt"], sep="\t") for e in json.load(open(sys.argv[1]))]' "$PROMPTS" |
while IFS=$'\t' read -r name tall prompt; do
  [ -f "$OUT/$name.mp4" ] && { echo "skip $name"; continue; }
  size="1280*704"; [ "$tall" = "1" ] && size="704*1280"
  echo "== $name ($size)"
  python generate.py --task ti2v-5B --size "$size" --ckpt_dir "$CKPT" \
    --offload_model True --convert_model_dtype --t5_cpu --base_seed 42 \
    --prompt "$prompt" --save_file "$OUT/$name.mp4"
done
echo "done: $OUT"
