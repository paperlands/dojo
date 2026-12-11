// bestiary/bake_frames.mjs — CEL bake (the sound-traces path).
//
// The unfolding-ladder morph is broken on raster outlines, but the TRACES are
// sound (each carved frame is a complete one-line drawing). So the metamorphosis
// is CEL ANIMATION: the runtime flipbooks through the frames (Takahata
// inbetweens), no geometry tween. This bundles the sound house SVGs into a cel
// table the runtime frame-player dresses and swaps:
//   { kind:"cel", order:[keys], frames:[{key, svg}] }
//
// usage: node scripts/bestiary/bake_frames.mjs <outJson> <key1>=<svg1> ...
import { readFileSync, writeFileSync } from "node:fs"

const args = process.argv.slice(2)
const outJson = args[0]
const pairs = args.slice(1).map((a) => {
  const i = a.indexOf("=")
  return { key: a.slice(0, i), file: a.slice(i + 1) }
})
if (!outJson || pairs.length < 2) {
  console.error("usage: bake_frames.mjs <outJson> <key1>=<svg1> ...")
  process.exit(1)
}

const frames = pairs.map(({ key, file }) => {
  // collapse whitespace; the house SVG already renders correctly (fill+stroke ink)
  const svg = readFileSync(file, "utf8").replace(/\s+/g, " ").trim()
  if (!/<svg[\s>]/.test(svg)) throw new Error("not an svg: " + file)
  return { key, svg }
})

const table = { kind: "cel", order: frames.map((f) => f.key), frames }
if (/"ms"\s*:|"duration"\s*:|"delay"\s*:/.test(JSON.stringify(table))) throw new Error("cel table must be time-free")
writeFileSync(outJson, JSON.stringify(table))
console.log(`cel bake → ${outJson}`)
console.log(`  ${frames.length} frames: ${table.order.join(" → ")}`)
