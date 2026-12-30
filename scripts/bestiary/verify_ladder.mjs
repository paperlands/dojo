// verify_ladder.mjs — sample a baked evolve table through the ACTUAL runtime
// organ (assets/js/tiger/evolve.js) and emit frame SVGs, so we see exactly what
// /tiger?evolve would render. Proves the chain is clean (no slosh, no collapse).
//
// usage: node scripts/bestiary/verify_ladder.mjs <table.json> <from> <to> <outDir> [frames]
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { plan, at } from "../../assets/js/tiger/evolve.js"

const [tableFile, from, to, outDir, framesArg] = process.argv.slice(2)
const frames = +(framesArg || 9)
const table = JSON.parse(readFileSync(resolve(tableFile), "utf8"))
const p = plan(table, from, to)
console.log(`plan(${from} → ${to}): kind=${p.kind}` + (p.units ? ` units=${Object.keys(p.units).join(",")} segs=${p.units.ring.waypoints.length}` : ""))
if (p.kind !== "evolve") process.exit(2)

for (let i = 0; i < frames; i++) {
  const t = i / (frames - 1)
  const s = at(p, t, { mode: "linear" })
  const d = s.groups.ring.d
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150" width="300" height="300"><rect width="150" height="150" fill="white"/><path d="${d}" fill="none" stroke="#ee9230" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  writeFileSync(resolve(outDir, `v${i}.svg`), svg)
}
console.log(`rendered ${frames} frames → ${outDir}`)
