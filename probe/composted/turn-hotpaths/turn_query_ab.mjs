// probe-status: composted
// probe-composted: readings kept in test/js/profile/turn_hotpaths.org
//
// Spent: it imports cue_ledger.js twice — once as shipped, once with a source
// transform injected through a data: URL — then asserts equal output and times
// both under identical fixtures. The "late" transform it compares against is the
// shipped body now, so the assert.ok(src.includes(late)) guard has nothing left
// to prove. The pattern itself is worth re-growing when the next A/B needs it.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const root = pathToFileURL(`${process.cwd()}/`)
const path = new URL('assets/js/turtling/cue_ledger.js', root)
const { SE3, AXIS_Z } = await import(new URL('assets/js/turtling/se3.js', root))
const current = await import(path)
const src = readFileSync(path, 'utf8').replace("'./se3.js'", JSON.stringify(new URL('./se3.js', path).href))
const late = `rawTurns.sort((a, b) => a.turn.seq - b.turn.seq)
    const turns = sampleOrdered(rawTurns, MAX_TURN_CANDIDATES)
        .map(materializeTurn)`
assert.ok(src.includes(late))
const control = src.replace(late, `const worldTurns = rawTurns.map(materializeTurn)
    worldTurns.sort((a, b) => a.seq - b.seq)
    const turns = sampleOrdered(worldTurns, MAX_TURN_CANDIDATES)`)
const eager = await import(`data:text/javascript;base64,${Buffer.from(control).toString('base64')}`)
const home = SE3.identity(), rotated = SE3.rotateLocal(home, AXIS_Z, -90)
function fixture(mod, frameCount, lineCount, turnsEach, identity = false) {
    const provenance = mod.createProvenanceTable()
    const selected = new Set(Array.from({ length: lineCount }, (_, i) => i + 1))
    const tags = [...selected].map(line => provenance.intern(0, line))
    const frames = Array.from({ length: frameCount }, (_, f) => {
        const ledger = mod.createCueLedger(provenance)
        for (let i = 0; i < turnsEach; i++) {
            for (let j = 0; j < tags.length; j++) ledger.recordTurn([i, j, 0], 'rt', [90], home.rotation, rotated.rotation, tags[j])
        }
        return { frame: identity ? home : SE3.translateLocal(rotated, f + 3, 5, 0), ledger }
    })
    return () => mod.querySubtreeCues(frames, { coveredLines: selected }, f => f, { includeSegments: false })
}
const results = {}
const cases = {
    spiral: [1, 1, 360],
    pile: [1, 1, 5200],
    subtree: [32, 1, 360],
    wideSelection: [1, 1024, 32],
    wideIdentity: [1, 1024, 32, true],
}
for (const [name, shape] of Object.entries(cases)) {
    const a = fixture(eager, ...shape), b = fixture(current, ...shape)
    assert.deepEqual(a(), b())
    const rows = { eager: [], late: [] }
    for (let r = 0; r < 12; r++) {
        global.gc?.()
        for (const [key, fn] of r % 2 ? [['eager',a],['late',b]] : [['late',b],['eager',a]]) {
            fn()
            for (let i = 0; i < 12; i++) {
                const start = performance.now()
                const n = fn().turns.length
                const ms = performance.now() - start
                assert.ok(n > 0)
                rows[key].push(ms)
            }
        }
    }
    const summary = Object.fromEntries(Object.entries(rows).map(([k,xs]) => {
        const sorted = xs.toSorted((l,r) => l-r)
        return [k, [0.5,0.95].map(p => +sorted[Math.floor(p*(sorted.length-1))].toFixed(3))]
    }))
    results[name] = { shape, results: a().turns.length, summary, rows }
    console.log(name, results[name].results, summary)
}
writeFileSync(process.argv[2] ?? '/tmp/dojo-turn-query-ab.json', JSON.stringify(results))