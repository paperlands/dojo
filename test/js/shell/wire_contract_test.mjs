import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

import WIRE from "../../../priv/shell/wire.json" with { type: "json" }
import { OUTER_SHELL_KEYS, outerShellPayload } from "../../../assets/js/hooks/shell/outer-shell-payload.js"
import { KEEP_EVENT } from "../../../assets/js/keep/wire.js"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..")
const read = (rel) => readFileSync(join(ROOT, rel), "utf8")
const EVENTS = WIRE.events

const SURFACE_FILES = [
    "assets/js/hooks/shell/inner.js",
    "assets/js/hooks/shell/outer.js",
    "assets/js/hooks/shell/river.js",
    "assets/js/hooks/shell/weave.js",
]

const PUSH_FILES = [
    "assets/js/hooks/shell/inner.js",
    "assets/js/hooks/shell/outer.js",
    "assets/js/hooks/shell/river.js",
    "assets/js/hooks/shell/weave.js",
    "assets/js/hooks/disciplewindow.js",
    "assets/js/hooks/nerve.js",
    "assets/js/nerve/hud.js",
]

const DISPATCH_FILES = [
    "assets/js/hooks/shell/outer.js",
    "assets/js/hooks/shell/weave.js",
    "assets/js/nerve/hud.js",
    "assets/js/terminal/tabber.js",
]

function declaredSurfaceEvents(src) {
    const match = src.match(/events:\s*\[([\s\S]*?)\]/)
    if (!match) return []
    return [...match[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1])
}

describe("priv/shell/wire.json — JS side of the Shell boundary", () => {
    test("every surface event registered by inner/outer/river/weave is declared s->c, hybrid, or dom", () => {
        let total = 0
        for (const rel of SURFACE_FILES) {
            for (const name of declaredSurfaceEvents(read(rel))) {
                total++
                const spec = EVENTS[name]
                assert.ok(spec, `${rel} registers undeclared event "${name}"`)
                assert.ok(
                    spec.dir === "s->c" || spec.dir === "hybrid" || spec.dir === "dom",
                    `${rel} "${name}" has dir=${spec.dir}`,
                )
            }
        }
        assert.ok(total > 0)
    })

    test("every client->server pushEvent / safePush in Shell hooks is declared c->s", () => {
        const seen = new Set()
        for (const rel of PUSH_FILES) {
            const src = read(rel)
            for (const m of src.matchAll(/(?:safePush\([^,]+|pushEvent)\(\s*["']([^"']+)["']/g)) {
                const name = m[1]
                seen.add(name)
                const spec = EVENTS[name]
                assert.ok(spec, `${rel} pushes undeclared event "${name}"`)
                assert.equal(spec.dir, "c->s", `${rel} pushes "${name}" with dir=${spec.dir}`)
            }
        }
        assert.equal(EVENTS[KEEP_EVENT]?.dir, "c->s")
        assert.ok(seen.size > 0)
    })

    test("every local dispatchPhx / phx: custom event is declared dom or hybrid", () => {
        for (const rel of DISPATCH_FILES) {
            const src = read(rel)
            for (const m of src.matchAll(/dispatchPhx\(\s*["']([^"']+)["']/g)) {
                const name = m[1]
                const spec = EVENTS[name]
                assert.ok(spec, `${rel} dispatches undeclared phx event "${name}"`)
                assert.ok(
                    spec.dir === "dom" || spec.dir === "hybrid",
                    `${rel} dispatches "${name}" with dir=${spec.dir}`,
                )
            }
            for (const m of src.matchAll(/dispatch\(\s*['"]phx:([^'"]+)['"]/g)) {
                const name = m[1]
                const spec = EVENTS[name]
                assert.ok(spec, `${rel} dispatches undeclared phx:${name}`)
                assert.ok(
                    spec.dir === "dom" || spec.dir === "hybrid",
                    `${rel} dispatches phx:${name} with dir=${spec.dir}`,
                )
            }
        }
    })

    test("OUTER_SHELL_KEYS and outerShellPayload match wire.json seeOuterShell.keys", () => {
        assert.deepEqual([...OUTER_SHELL_KEYS], WIRE.events.seeOuterShell.keys)
        assert.deepEqual(
            Object.keys(outerShellPayload()).sort(),
            [...WIRE.events.seeOuterShell.keys].sort(),
        )
    })

    test("nerve/hud.js navigates code forks and peer refs locally (offline-first, never dead-lettered)", () => {
        const src = read("assets/js/nerve/hud.js")
        assert.match(src, /dispatchPhx\("forkBuffer"/)
        assert.match(src, /dispatchPhx\("outerSelect"/)
        assert.doesNotMatch(src, /pushEvent\("forkBuffer"/)
        assert.doesNotMatch(src, /pushEvent\("seeTurtle"/)
    })
})
