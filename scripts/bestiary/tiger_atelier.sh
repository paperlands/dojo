#!/usr/bin/env bash
# tiger_atelier.sh — the papertiger atelier's scripted stages (canon:
# specs/papertiger-atelier.org). Two verbs:
#
#   seed [out.png]                 render the style anchor Grok Imagine is
#                                  tamed with (default /tmp/papertiger-seed.png)
#   carve <in.png> <stance> [--invert] [--threshold N%]
#                                  trace a culled dream into a house SVG at
#                                  priv/static/papertiger/<stance>.svg
#                                  (--invert for cards born from the black field)
#
# Needs: rsvg-convert, imagemagick, potrace, node.
set -euo pipefail
cd "$(dirname "$0")/../.."

cmd=${1:-}
case "$cmd" in
  seed)
    out=${2:-/tmp/papertiger-seed.png}
    rsvg-convert -w 1024 -h 1024 --background-color=white \
      priv/static/papertiger/resting.svg > "$out"
    echo "seed → $out (attach to every generation)"
    ;;
  carve)
    in=${2:?usage: tiger_atelier.sh carve <in.png> <stance> [--invert] [--threshold N%]}
    stance=${3:?usage: tiger_atelier.sh carve <in.png> <stance> [--invert] [--threshold N%]}
    shift 3
    negate=()
    threshold="78%"
    while [ $# -gt 0 ]; do
      case "$1" in
        --invert) negate=(-negate); shift ;;
        --threshold) threshold=$2; shift 2 ;;
        *) echo "unknown flag: $1" >&2; exit 1 ;;
      esac
    done
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    magick "$in" -colorspace Gray "${negate[@]}" -resize 1024x1024 \
      -threshold "$threshold" "$tmp/bw.pbm"
    potrace -s --flat -o "$tmp/trace.svg" "$tmp/bw.pbm"
    eyes=()
    if [ ${#negate[@]} -eq 0 ]; then
      # the soul's ink: only truly dark marks (the eyes) survive this pass;
      # the warm hue (~63% gray) stays white. Skipped for black-field cards.
      magick "$in" -colorspace Gray -resize 1024x1024 \
        -threshold 35% "$tmp/dark.pbm"
      potrace -s --flat -o "$tmp/dark.svg" "$tmp/dark.pbm"
      eyes=(--eyes "$tmp/dark.svg")
    fi
    node scripts/bestiary/tiger_normalize.mjs "$tmp/trace.svg" \
      "priv/static/papertiger/$stance.svg" "${eyes[@]}"
    ;;
  *)
    echo "usage: tiger_atelier.sh seed [out.png] | carve <in.png> <stance> [--invert] [--threshold N%]" >&2
    exit 1
    ;;
esac
