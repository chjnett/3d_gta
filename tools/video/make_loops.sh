#!/usr/bin/env bash
# Turn raw clips (tools/video/raw/*.mp4 from generate.sh, or any clips you made) into small seamless loops for
# the in-game screens, and write the manifest the game reads (src/public/videos/screens/manifest.json).
# The last second crossfades into the first, so the loop has no jump. Wide clips → 512×288, tall → 288×512
# (a name ending in -tall, or taller than wide, marks a tall clip). VP9 WebM, no audio, ~0.5–1.5 MB each.
#
#   bash tools/video/make_loops.sh [rawdir]
set -euo pipefail
RAW=${1:-tools/video/raw}
DST=src/public/videos/screens
mkdir -p "$DST"
entries=()
for f in "$RAW"/*.mp4 "$RAW"/*.mov "$RAW"/*.webm; do
  [ -f "$f" ] || continue
  name=$(basename "${f%.*}")
  read -r w h < <(ffprobe -v error -select_streams v:0 -show_entries stream=width,height -of csv=p=0 "$f" | tr ',' ' ')
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f")
  tall=0; { [[ "$name" == *-tall ]] || [ "$h" -gt "$w" ]; } && tall=1
  scale="scale=512:288,setsar=1"; [ "$tall" = 1 ] && scale="scale=288:512,setsar=1"
  fade=1; off=$(awk -v d="$dur" -v f="$fade" 'BEGIN { printf "%.3f", d - 2 * f }')
  echo "== $name ${w}x${h} ${dur}s tall=$tall"
  ffmpeg -v error -y -i "$f" -filter_complex \
    "[0:v]fps=24,split[a][b];[a]trim=start=$fade,setpts=PTS-STARTPTS[main];[b]trim=end=$fade,setpts=PTS-STARTPTS[head];[main][head]xfade=transition=fade:duration=$fade:offset=$off,$scale,format=yuv420p[v]" \
    -map "[v]" -an -c:v libvpx-vp9 -b:v 700k -row-mt 1 -deadline good "$DST/$name.webm"
  if [ "$tall" = 1 ]; then entries+=("{ \"file\": \"$name.webm\", \"tall\": true }"); else entries+=("\"$name.webm\""); fi
done
[ ${#entries[@]} -gt 0 ] || { echo "no clips in $RAW"; exit 1; }
( IFS=,; echo "[${entries[*]}]" ) | python3 -m json.tool > "$DST/manifest.json"
echo "wrote $DST/manifest.json (${#entries[@]} clips)"; ls -lh "$DST"
