// tiger_normalize.mjs — the CARVE stage's last pass (canon:
// specs/papertiger-atelier.org, id:atelier-pipeline). Takes potrace's SVG
// and emits a house body: viewBox 0 0 150 150, ink #ee9230, every shape
// under one <g> so the performer can breathe it whole. Reports path count
// and ink size — a body of few long paths dash-draws beautifully; one of
// many crumbs will not (id:atelier-tensions).
//
// The traced shapes ARE the brush strokes (potrace traces the dark marks;
// interiors arrive as holes) — so they wear the ink color as fill, keeping
// the dream's felt-tip weight legible at 120px. The thin same-color stroke
// exists for the performer's dash-draw to ride.
//
// --eyes <dark.svg>: a second trace holding only the truly dark marks —
// the soul's ink (id:atelier-cub). Its shapes layer on top in ink-black.
//
// usage: node scripts/bestiary/tiger_normalize.mjs <potrace.svg> <out.svg> [--eyes <dark.svg>]
import { readFileSync, writeFileSync } from "node:fs"

const INK = "#ee9230"
const SOUL = "#1a1a1a"
const BOX = 150
const HOUSE_STROKE_WIDTH = 0.78 // at viewBox-150 scale, matching resting.svg

const args = process.argv.slice(2)
const eyesAt = args.indexOf("--eyes")
const eyesSrc = eyesAt >= 0 ? args[eyesAt + 1] : null
const [src, out] = eyesAt >= 0 ? args.filter((_, i) => i !== eyesAt && i !== eyesAt + 1) : args
if (!src || !out) {
    console.error("usage: node scripts/bestiary/tiger_normalize.mjs <potrace.svg> <out.svg> [--eyes <dark.svg>]")
    process.exit(1)
}

function parseTrace(file) {
    const text = readFileSync(file, "utf8")
    const viewBox = text.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)
    if (!viewBox) throw new Error(`no viewBox in ${file}`)
    const inner = text.match(/<g transform="([^"]+)"/)?.[1] ?? ""
    const innerScale = Math.abs(Number(inner.match(/scale\(([-\d.]+)/)?.[1] ?? 1))
    const paths = [...text.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1])
    return { w: Number(viewBox[1]), h: Number(viewBox[2]), inner, innerScale, paths }
}

const body = parseTrace(src)
if (body.paths.length === 0) throw new Error("no paths traced — threshold ate the tiger?")
const eyes = eyesSrc ? parseTrace(eyesSrc) : null

const fit = BOX / Math.max(body.w, body.h)
const strokeWidth = HOUSE_STROKE_WIDTH / (fit * body.innerScale)
const shapes = (paths) => paths.map((d) => `    <path d="${d}"/>`).join("\n")

const soul =
    eyes && eyes.paths.length > 0
        ? `\n  <g transform="scale(${(BOX / Math.max(eyes.w, eyes.h)).toFixed(6)}) ${eyes.inner}"
     fill="${SOUL}" stroke="none" id="soul">
${shapes(eyes.paths)}
  </g>`
        : ""

const svg = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BOX} ${BOX}" width="${BOX}" height="${BOX}">
  <g transform="scale(${fit.toFixed(6)}) ${body.inner}"
     fill="${INK}" stroke="${INK}" stroke-width="${strokeWidth.toFixed(3)}"
     stroke-linecap="round" stroke-linejoin="round" id="body">
${shapes(body.paths)}
  </g>${soul}
</svg>
`

writeFileSync(out, svg)

const ink = body.paths.reduce((n, d) => n + d.length, 0)
console.log(`carved → ${out}`)
console.log(
    `  paths: ${body.paths.length} · ink: ${(ink / 1024).toFixed(1)}k chars` +
        (eyes && eyes.paths.length > 0 ? ` · soul: ${eyes.paths.length} dark marks` : "") +
        (body.paths.length > 6 ? "  ⚠ many crumbs — dash-draw will stutter (id:atelier-tensions)" : ""),
)
