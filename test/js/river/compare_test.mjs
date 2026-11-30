// Compare fold: two branches meet at a named base, and nothing else is inferred.
import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { compare } from "../../../assets/js/river/compare.js"
import { PRESENT } from "../../../assets/js/river/mode.js"
import { name, write } from "../../../assets/js/keep/entry.js"

const ROOT = "r".repeat(64)
const WORK = "w".repeat(64)

function snap(tag, { work = WORK, t = 100, prev } = {}) {
    const body = { source_id: name(tag), diagnostics: [], buffer_id: null, title: tag }
    if (prev !== undefined) body.prev = prev
    return write("snap", body, { root: ROOT, target: work, ts: { t, n: 0 } })
}

describe("compare: the fork is the core head's parent when the peer holds it", () => {
    const base = snap("base", { t: 1 })
    const mine = snap("mine", { t: 2, prev: name(base) })
    const theirs = snap("theirs", { t: 3, prev: name(base) })

    test("a core head whose prev the peer also holds becomes the fork", () => {
        const folded = compare(
            { versions: [mine], held: [] },
            { versions: [mine, theirs, base] },
            { coreHeadBase: name(base), currentBase: null },
        )

        assert.equal(folded.fork, name(base))
        assert.equal(folded.columns[0].key, `base:${name(base)}`)
        assert.equal(folded.columns[0].trunk, true)
        assert.equal(folded.columns[0].meet, true)
        assert.equal(folded.headKey, `base:${name(base)}`)
        assert.deepEqual(
            { core: folded.heads.core, peer: folded.heads.peer },
            { core: name(mine), peer: name(mine) },
        )
    })

    test("the base column is cut from both branches, and is not repeated as a slot", () => {
        const folded = compare(
            { versions: [mine], held: [] },
            { versions: [theirs, base] },
            { coreHeadBase: name(base) },
        )

        const ids = folded.columns.flatMap((c) => [c.sky, c.water]).filter(Boolean).map(name)
        assert.equal(ids.filter((id) => id === name(base)).length, 1)
        assert.deepEqual(ids.slice(1), [name(mine), name(theirs)])
    })

    test("lanes carry the two branches by reg name", () => {
        const folded = compare(
            { versions: [mine], held: [] },
            { versions: [theirs] },
            {},
        )

        assert.deepEqual([...folded.lanes.core], [name(mine)])
        assert.deepEqual([...folded.lanes.peer], [name(theirs)])
    })
})

describe("compare: base refusal is explicit", () => {
    const context = name(snap("context", { t: 1 }))
    const mine = snap("mine", { t: 2, prev: context })

    test("a core head the peer does not hold is not a fork", () => {
        const folded = compare(
            { versions: [mine], held: [] },
            { versions: [snap("theirs", { t: 3 })] },
            { coreHeadBase: name(mine), currentBase: null, contextBase: context },
        )

        assert.equal(folded.fork, null)
        assert.equal(folded.headKey, folded.columns[0]?.key ?? PRESENT)
        assert.equal(folded.columns.some((c) => c.trunk), false)
    })

    test("the context base stands in only when it equals the core base", () => {
        const agreed = compare(
            { versions: [mine], held: [] },
            { versions: [snap("context", { t: 1 })] },
            { coreHeadBase: null, currentBase: context, contextBase: context },
        )
        assert.equal(agreed.fork, context)

        const contested = compare(
            { versions: [mine], held: [] },
            { versions: [snap("context", { t: 1 })] },
            { coreHeadBase: null, currentBase: name(mine), contextBase: context },
        )
        assert.equal(contested.fork, null)
    })

    test("no core head and no current base leaves the branches unjoined", () => {
        const folded = compare({ versions: [mine], held: [] }, { versions: [] }, {})
        assert.equal(folded.fork, null)
        assert.equal(folded.hasMirror, false)
        assert.equal(folded.heads.peer, null)
    })
})

describe("compare: local vs shared is the core's own evidence", () => {
    const first = snap("first", { t: 1 })
    const second = snap("second", { t: 2 })

    test("held ids are kept, everything else on either branch is shared", () => {
        const stale = name(snap("stale", { t: 0 }))
        const folded = compare(
            { versions: [second, first], held: [first, stale] },
            { versions: [first] },
            {},
        )

        assert.deepEqual([...folded.keptLocal], [name(first)])
        assert.equal(folded.sharedIds.has(name(second)), true)
        assert.equal(folded.sharedIds.has(name(first)), false)
        assert.equal(folded.newestId, name(second))
        assert.equal(folded.settling, false)
        assert.equal(folded.siblingHead, null)
    })

    test("an empty compare still has a present column and a head key", () => {
        const folded = compare({}, {}, {})
        assert.deepEqual(folded.columns, [])
        assert.equal(folded.headKey, PRESENT)
        assert.equal(folded.newestId, null)
        assert.deepEqual({ core: folded.heads.core, peer: folded.heads.peer }, { core: null, peer: null })
    })
})
