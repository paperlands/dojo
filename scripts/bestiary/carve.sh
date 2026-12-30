#!/usr/bin/env bash
# carve.sh — end-to-end atelier carve of the ages/intent rack for tastemaking.
# Dreams → potrace → house SVGs → contact sheet.
#
# usage: bash scripts/bestiary/carve.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

DREAMS=priv/papertiger/dreams/anima
OUT=priv/static/papertiger
SHEET=$OUT/_carve
mkdir -p "$SHEET"

echo "== carve cub =="
bash scripts/bestiary/tiger_atelier.sh carve "$DREAMS/cub.png" cub --threshold 72%

echo "== carve scout (line-art) =="
bash scripts/bestiary/tiger_atelier.sh carve "$DREAMS/scout-white.png" scout --threshold 80%

echo "== carve elder (open ensō) =="
bash scripts/bestiary/tiger_atelier.sh carve "$DREAMS/age-elder-v2.png" elder --threshold 75%
bash scripts/bestiary/tiger_atelier.sh carve "$DREAMS/age-elder-v2.png" elder_enso --threshold 75%

echo "== carve intent (rasterized hand SVG) =="
rsvg-convert -w 1024 -h 1024 --background-color=white \
  "$OUT/intent.svg" -o /tmp/intent-raster.png
bash scripts/bestiary/tiger_atelier.sh carve /tmp/intent-raster.png intent_carved --threshold 70%

echo "== contact sheet =="
for s in cub scout elder intent_carved intent; do
  rsvg-convert -w 280 -b '#faf6ee' "$OUT/${s}.svg" -o "$SHEET/${s}.png" 2>/dev/null \
    || rsvg-convert -w 280 "$OUT/${s}.svg" -o "$SHEET/${s}.png"
  rsvg-convert -w 280 -b '#0a0a0a' "$OUT/${s}.svg" -o "$SHEET/${s}_night.png" 2>/dev/null || true
done
magick montage "$SHEET"/{cub,scout,elder,intent_carved,intent}.png \
  -tile 5x1 -geometry +8+8 -background '#faf6ee' "$SHEET/rack.png"
magick montage "$SHEET"/{cub,scout,elder,intent_carved}_night.png \
  -tile 4x1 -geometry +8+8 -background '#0a0a0a' "$SHEET/rack_night.png"

echo "== morph strips (honest: mid may collapse without shared topology) =="
tmp=$(mktemp -d)
node scripts/bestiary/tiger_morph.mjs "$OUT/cub.svg" "$OUT/scout.svg" "$tmp/cs" --frames 10 --top 8 --stroke
node scripts/bestiary/tiger_morph.mjs "$OUT/scout.svg" "$OUT/elder.svg" "$tmp/se" --frames 10 --top 8 --stroke
node scripts/bestiary/tiger_morph.mjs "$OUT/elder.svg" "$OUT/intent_carved.svg" "$tmp/ei" --frames 10 --top 8 --stroke
for d in cs se ei; do
  for f in "$tmp/$d"/f*.svg; do rsvg-convert -w 90 -b '#0a0a0a' "$f" -o "${f%.svg}.png"; done
done
magick montage "$tmp"/cs/f*.png "$tmp"/se/f*.png "$tmp"/ei/f*.png \
  -tile x1 -geometry +1+1 -background '#0a0a0a' "$SHEET/crossing_strip.png"
rm -rf "$tmp"

echo
echo "carved rack:"
for s in cub scout elder intent_carved; do
  n=$(grep -c '<path' "$OUT/$s.svg" || true)
  echo "  $s.svg  paths=$n"
done
echo
echo "taste stills:  $SHEET/rack.png  ·  $SHEET/rack_night.png"
echo "morph strip:   $SHEET/crossing_strip.png  (mid-frames may collapse — RETHREAD is the seat)"
echo "seat:          /tiger?evolve=carve"
echo "night ground:  /tiger?evolve=carve&ground=night"
