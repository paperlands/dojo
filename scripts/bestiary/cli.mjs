#!/usr/bin/env node
// bestiary/cli.mjs — the evolve pipeline entry (VECTORIZE → BAKE).
// usage:
//   node scripts/bestiary/cli.mjs all          # parametric keys + bake
//   node scripts/bestiary/cli.mjs keys [outDir]
//   node scripts/bestiary/cli.mjs bake [keysDir] [outJson]
//   node scripts/bestiary/cli.mjs vectorize [--iters N]   # DiffVG warm-start
//   node scripts/bestiary/cli.mjs all-diffvg [--iters N]  # vectorize + bake
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { spawnSync } from "node:child_process"
import { writeKeys } from "./keys.mjs"
import { bake } from "./bake.mjs"

const __dir = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dir, "../..")
const DEFAULT_KEYS = resolve(ROOT, "priv/static/papertiger")
const VENV_PY = resolve(__dir, ".venv/bin/python")
const VECTORIZE = resolve(__dir, "vectorize.py")

const [cmd = "all", ...rest] = process.argv.slice(2)

function runVectorize(extra = []) {
  const py = VENV_PY
  const r = spawnSync(py, [VECTORIZE, ...extra], { stdio: "inherit", cwd: ROOT })
  if (r.error) {
    console.error(r.error.message)
    console.error(`DiffVG venv missing? expected ${py}`)
    process.exit(1)
  }
  if (r.status !== 0) process.exit(r.status ?? 1)
}

if (cmd === "keys") {
  const out = resolve(rest[0] || DEFAULT_KEYS)
  writeKeys(out)
  console.log(`keys → ${out}`)
} else if (cmd === "bake") {
  const keysDir = resolve(rest[0] || DEFAULT_KEYS)
  const outJson = resolve(rest[1] || resolve(keysDir, "age-evolve.json"))
  const { units } = bake(keysDir, outJson)
  console.log(`bake → ${outJson} (${units.join(", ")})`)
} else if (cmd === "vectorize") {
  runVectorize(rest)
} else if (cmd === "all-diffvg") {
  // EXPERIMENTAL: free-point DiffVG on a few strokes crumples the seed into
  // scribbles against dense dreams (taste-failed [2026-07-17]). Prefer `all`
  // (parametric shared-topology) until VECTORIZE is re-spiked with a tighter
  // template / LIVE layer schedule. See specs/papertiger-evolve.org.
  console.warn("warn: all-diffvg is experimental — ship with `all` for tastemaking")
  runVectorize(rest)
  const { outJson, units } = bake(DEFAULT_KEYS, resolve(DEFAULT_KEYS, "age-evolve.json"))
  console.log(`bestiary all-diffvg → ${outJson.split("/").pop()} [${units.join(" · ")}]`)
} else if (cmd === "all") {
  // shippable default: Lever-1 authored shared topology (clean ensō ages)
  writeKeys(DEFAULT_KEYS)
  const { outJson, units } = bake(DEFAULT_KEYS, resolve(DEFAULT_KEYS, "age-evolve.json"))
  console.log(`bestiary all → keys + ${outJson.split("/").pop()} [${units.join(" · ")}]`)
} else {
  console.error("usage: cli.mjs all|keys|bake|vectorize|all-diffvg")
  process.exit(1)
}
