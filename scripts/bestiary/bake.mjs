// bestiary/bake.mjs — BAKE stage (specs/papertiger-evolve.org id:evolve-pipeline §2).
//
// Reads the shared-topology age SVGs and emits a time-free evolve table:
//   priv/static/papertiger/age-evolve.json
// POINTS + LENGTHS ONLY, no milliseconds (guardrail 1 / four-seats wound).
// Per named stroke a SEGMENT LIST of waypoints {key, pts, len [, opacity]}.
//
// usage: node scripts/bestiary/bake.mjs [keysDir] [outJson]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { ORDER, lengthOf, parseAgeSvg } from "./lib.mjs"

const __dir = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dir, "../..")
const KEYS = resolve(process.argv[2] || resolve(ROOT, "priv/static/papertiger"))
const OUT = resolve(process.argv[3] || resolve(KEYS, "age-evolve.json"))

/** Collect morph-units: body path ids (ring, face) + soul (eye). */
function unitsFromSvg(text, key) {
  const groups = parseAgeSvg(text)
  if (!groups.body || !groups.soul) {
    throw new Error(`${key}: need body + soul groups`)
  }
  const units = {}
  for (const p of groups.body.paths) {
    if (!p.id) throw new Error(`${key}: body path missing id`)
    units[p.id] = {
      key,
      pts: p.pts,
      len: +lengthOf(p.pts, p.closed).toFixed(2),
      ...(p.opacity !== undefined ? { opacity: p.opacity } : {}),
    }
  }
  // soul: geometry held, opacity from the group (fused fade)
  const eye = groups.soul.paths[0]
  if (!eye) throw new Error(`${key}: soul has no path`)
  units.soul = {
    key,
    pts: eye.pts,
    len: +lengthOf(eye.pts, true).toFixed(2),
    opacity: groups.soul.opacity,
  }
  return units
}

export function bake(keysDir = KEYS, outJson = OUT) {
  const byAge = {}
  for (const age of ORDER) {
    const file = resolve(keysDir, `${age}_age.svg`)
    byAge[age] = unitsFromSvg(readFileSync(file, "utf8"), age)
  }
  // unit names from cub (shared topology — all ages must match)
  const unitNames = Object.keys(byAge.cub)
  for (const age of ORDER.slice(1)) {
    const names = Object.keys(byAge[age])
    if (names.length !== unitNames.length || unitNames.some((n, i) => names[i] !== n && !names.includes(n))) {
      // still require same set
      const a = new Set(names), b = new Set(unitNames)
      for (const n of b) if (!a.has(n)) throw new Error(`${age} missing unit ${n}`)
      for (const n of a) if (!b.has(n)) throw new Error(`${age} extra unit ${n}`)
    }
    for (const n of unitNames) {
      if (byAge[age][n].pts.length !== byAge.cub[n].pts.length) {
        throw new Error(`${age}/${n}: point count ${byAge[age][n].pts.length} ≠ cub ${byAge.cub[n].pts.length}`)
      }
    }
  }

  const groups = {}
  for (const name of unitNames) {
    groups[name] = ORDER.map((age) => {
      const u = byAge[age][name]
      const row = { key: age, pts: u.pts, len: u.len }
      if (u.opacity !== undefined) row.opacity = u.opacity
      return row
    })
  }

  const table = { order: ORDER.slice(), groups }
  // hard assert: no millisecond fields
  const raw = JSON.stringify(table)
  if (/"ms"\s*:|"duration"\s*:|"delay"\s*:/.test(raw)) {
    throw new Error("evolve table must be time-free (no ms/duration/delay)")
  }

  mkdirSync(dirname(outJson), { recursive: true })
  writeFileSync(outJson, JSON.stringify(table))
  return { table, outJson, units: unitNames }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isMain) {
  const { outJson, units } = bake()
  console.log(`bestiary bake → ${outJson}`)
  console.log(`  units: ${units.join(" · ")} · ages: ${ORDER.join(" → ")}`)
}
