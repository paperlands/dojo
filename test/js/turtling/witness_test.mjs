import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
    encounterIndex, hasDistinctTimes, instantSlice, stepEncounter, visitIndexAtTime,
    collectSightingSwatches, createWitnessCollector, formatSightingLabel, nearestSighting,
    sightingEpoch, sightingsAtLine, summarizeLine, witnessCapped, witnessClosed, witnessUnfinished,
} from '../../../assets/js/turtling/witness.js'
import { asKind, kindOf } from '../../../assets/js/turtling/mafs/tower.js'

const raw = (extra = {}) => ({
    line: 1, endLine: 1, nodeType: 'Call', nodeValue: 'fw', frameName: 'core',
    callDepth: 0, callStack: ['core'], loopPath: [], stmtTag: 7, penDown: true,
    position: [0, 0, 0], endPosition: [10, 0, 0], displaced: false,
    scope: { __depth__: 0, n: 10 }, ...extra,
})
const collect = (...events) => {
    const witness = createWitnessCollector()
    for (const event of events) witness.observe(event)
    return witness.seal()
}

test('the clock returns original visit ordinals across gaps, ties and out-of-order events', () => {
    const rows = Object.freeze([500, 0, NaN, 500, 250, Infinity].map(atMs => Object.freeze({ atMs })))
    assert.equal(encounterIndex(rows, -1), -1)
    assert.equal(encounterIndex(rows, 0), 1)
    assert.equal(encounterIndex(rows, 499), 4)
    assert.equal(encounterIndex(rows, 500), 3)
    assert.equal(encounterIndex(rows, 505, rows[0]), 0)
    assert.equal(encounterIndex(rows, 505, rows[4]), 3)
    assert.equal(encounterIndex(rows, Infinity), -1)
    assert.equal(visitIndexAtTime(rows, 500), 3)
    const sameTime = Object.freeze([rows[0], rows[3]])
    assert.equal(hasDistinctTimes(sameTime), false)
    assert.equal(visitIndexAtTime(sameTime, 500), -1)
    assert.equal(encounterIndex(sameTime, 500), 1)
})

test('instantSlice and stepEncounter walk causal (atMs, seq) order inside zero-dt instants', () => {
    const rows = Object.freeze([
        Object.freeze({ atMs: 500, seq: 12 }),
        Object.freeze({ atMs: 0, seq: 2 }),
        Object.freeze({ atMs: 500, seq: 9 }),
        Object.freeze({ atMs: 500, seq: 15 }),
        Object.freeze({ atMs: 1000, seq: 20 }),
    ])
    // Sorted (atMs, seq) order is: [1@0(seq2), 2@500(seq9), 0@500(seq12), 3@500(seq15), 4@1000(seq20)]
    assert.equal(instantSlice(rows, 1), null, 'singleton instant returns null')
    assert.deepEqual(instantSlice(rows, 2), { pos: 0, size: 3, first: 1, last: 3 })
    assert.deepEqual(instantSlice(rows, 0), { pos: 1, size: 3, first: 1, last: 3 })
    assert.deepEqual(instantSlice(rows, 3), { pos: 2, size: 3, first: 1, last: 3 })
    assert.deepEqual(stepEncounter(rows, 1, 1), { index: 2, atMs: 500, sameInstant: false })
    assert.deepEqual(stepEncounter(rows, 2, 1), { index: 0, atMs: 500, sameInstant: true })
    assert.deepEqual(stepEncounter(rows, 0, 1), { index: 3, atMs: 500, sameInstant: true })
    assert.deepEqual(stepEncounter(rows, 3, 1), { index: 4, atMs: 1000, sameInstant: false })
    assert.equal(stepEncounter(rows, 4, 1), null)
    assert.deepEqual(stepEncounter(rows, 4, -1), { index: 3, atMs: 500, sameInstant: false })
    assert.deepEqual(stepEncounter(rows, 3, -1), { index: 0, atMs: 500, sameInstant: true })
    assert.deepEqual(stepEncounter(rows, 0, -1), { index: 2, atMs: 500, sameInstant: true })
    assert.deepEqual(stepEncounter(rows, 2, -1), { index: 1, atMs: 0, sameInstant: false })
    assert.equal(stepEncounter(rows, 1, -1), null)
})

test('only sealed visits reuse a clock and a warm lookup does not scan the recording', () => {
    let reads = 0
    const visits = Object.freeze(Array.from({ length: 4096 }, (_, index) =>
        Object.freeze({ get atMs() { reads++; return index * 500 } })))
    assert.equal(hasDistinctTimes(visits), true)
    reads = 0
    assert.equal(visitIndexAtTime(visits, 1234567), 2469)
    assert.ok(reads <= 14, `read ${reads} times`)
    const mutable = Object.freeze([{ atMs: 0 }, { atMs: 1 }])
    assert.equal(encounterIndex(mutable, 1), 1)
    mutable[0].atMs = 2
    assert.equal(encounterIndex(mutable, 2), 0)
})
test('witness.js imports only its own tree, so it cannot reach a host', () => {
    const src = readFileSync(new URL('../../../assets/js/turtling/witness.js', import.meta.url), 'utf8')
    const specifiers = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map(match => match[1])
    assert.ok(specifiers.length >= 3, 'the module really has imports to check')
    for (const specifier of specifiers) assert.match(specifier, /^\.\/[a-z0-9_.-]+\.js$/, specifier)
})

test('consecutive equal poses share snapshots, not the mutable inputs or the occurrence', () => {
    const collector = createWitnessCollector()
    const position = [3, 4, 5]
    const rotation = { w: 2, x: 0, y: 0, z: 0 }
    const entry = raw({ position, rotation, endPosition: position, endRotation: rotation })
    collector.observe(entry)
    collector.observe(entry)
    position[0] = 7
    rotation.x = 2
    collector.observe(entry)
    const [a, b, c] = collector.seal().sightings
    assert.notEqual(a, b)
    assert.equal(a.endPosition, b.position)
    assert.equal(a.endRotation, b.rotation)
    assert.deepEqual(a.position, [3, 4, 5])
    assert.equal(a.rotation.w, 1)
    assert.equal(c.position[0], 7)
    assert.notEqual(c.rotation, a.rotation)
})

test('a sighting is frozen, carries both positions, and draws only when it travelled', () => {
    const witness = collect(raw())
    const [sighting] = witness.sightings
    assert.equal(sighting.drew, true)
    assert.deepEqual(sighting.endPosition, [10, 0, 0])
    assert.ok(Object.isFrozen(witness) && Object.isFrozen(witness.sightings) && Object.isFrozen(sighting) && Object.isFrozen(sighting.position))
    assert.equal(witness.truncated, false)
    assert.equal(witness.dropped, 0)
})

test('a displaced grab never fabricates a segment', () => {
    const witness = collect(raw({ displaced: true, endPosition: [99, 0, 0] }))
    const [sighting] = witness.sightings
    assert.equal(sighting.displaced, true)
    assert.equal(sighting.drew, false)
    assert.equal(sighting.endPosition, null, 'a displaced tick has no honest end position')
    const { epoch } = sightingEpoch(sighting)
    assert.ok(typeof epoch.sample === 'function')
    assert.deepEqual([...epoch.sample(0).position], [0, 0, 0])
})

test('a pen-up move records travel without claiming ink', () => {
    const [sighting] = collect(raw({ penDown: false })).sightings
    assert.equal(sighting.penDown, false)
    assert.equal(sighting.drew, false, 'jmp travelled but drew nothing')
    assert.deepEqual(sighting.endPosition, [10, 0, 0])
})

test('scope is sanitised: no __depth__ leak, no aliasing, beings named not held', () => {
    const shared = [3, 4]
    const being = { id: 12, name: 'A', transform: {}, children: new Map() }
    const scope = { __depth__: 2, n: 10, dims: shared, ok: true, label: 'x', being, typed: new Float64Array(3), fn: () => 1, weird: new Map() }
    const [sighting] = collect(raw({ scope })).sightings
    assert.equal('__depth__' in sighting.vars, false, 'the depth magic key must never leak into the surface')
    assert.deepEqual(sighting.vars.dims, [3, 4])
    shared.push(5)
    assert.deepEqual(sighting.vars.dims, [3, 4], 'the snapshot owns its arrays, not the live ones')
    assert.deepEqual(sighting.vars.being, { kind: 'being', name: 'A' })
    assert.equal('typed' in sighting.vars, false)
    assert.equal('fn' in sighting.vars, false)
    assert.equal('weird' in sighting.vars, false)
    assert.equal(sighting.vars.n, 10)
    assert.equal(sighting.vars.ok, true)
    assert.equal(sighting.vars.label, 'x')
})

test('negative zero is canonical so two equal values hash equal', () => {
    const [sighting] = collect(raw({ scope: { z: -0 } })).sightings
    assert.ok(Object.is(sighting.vars.z, 0))
})

test('trajectories key on the whole call stack, so recursion depths never interleave', () => {
    const witness = collect(
        raw({ line: 3, callStack: ['core', 'deep'], callDepth: 2, scope: { n: 5 } }),
        raw({ line: 3, callStack: ['core', 'deep', 'deep'], callDepth: 3, scope: { n: 4 } }),
        raw({ line: 3, callStack: ['core', 'deep'], callDepth: 2, scope: { n: 3 } }),
    )
    const summary = summarizeLine(witness, 3)
    assert.equal(summary.visits, 3)
    assert.equal(summary.minDepth, 2)
    assert.equal(summary.maxDepth, 3)
    const shallow = summary.trajectories.find(t => t.callStack.length === 2)
    const deep = summary.trajectories.find(t => t.callStack.length === 3)
    assert.deepEqual(shallow.values, [5, 3], 'the same name at one depth is one trajectory')
    assert.deepEqual(deep.values, [4], 'a deeper frame is its own trajectory, not folded in')
    assert.equal(shallow.constant, false)
    assert.equal(shallow.monotonic, true)
    assert.equal(deep.constant, true)
})

test('an untouched line has no summary, and a multi-line statement answers for its range', () => {
    const witness = collect(raw({ line: 4, endLine: 6 }))
    assert.equal(summarizeLine(witness, 9), null)
    assert.equal(sightingsAtLine(witness, 5).length, 1, 'a statement is addressable anywhere inside its span')
    assert.equal(sightingsAtLine(witness, 3).length, 0)
})

test('nearestSighting returns every geometric tie, because repetition is genuinely ambiguous', () => {
    const witness = collect(
        raw({ line: 2, loopPath: [[2, 0]], position: [0, 0, 0], endPosition: [10, 0, 0] }),
        raw({ line: 2, loopPath: [[2, 1]], position: [0, 0, 0], endPosition: [10, 0, 0] }),
    )
    const near = nearestSighting(witness, [5, 1, 0])
    assert.equal(near.matches.length, 2, 'two visits to the same segment must both be offered')
    assert.ok(Math.abs(near.distance - 1) < 1e-9)
    assert.equal(nearestSighting(witness, [5, 1, 0], { line: 7 }), null)
    assert.equal(nearestSighting(witness, [50, 0, 0], { maxDist: 5 }), null)
    assert.equal(nearestSighting(witness, [0, 0]), null, 'a malformed point is not a query')
})

test('a displaced sighting is measured to its point, not to an invented segment', () => {
    const witness = collect(raw({ displaced: true, endPosition: [99, 0, 0] }))
    const near = nearestSighting(witness, [0, 0, 5])
    assert.ok(Math.abs(near.distance - 5) < 1e-9)
})

test('only an admitted full sighting asks for the scope, and keeps no live reader', () => {
    const current = { n: 42 }
    let calls = 0
    const readScope = () => { calls++; return current }
    const recorder = createWitnessCollector({ lines: [2], maxSightings: 1 })
    const readings = createWitnessCollector({ readingsOnly: true })
    for (const line of [1, 2, 2]) {
        recorder.observe(raw({ line, readScope }))
        readings.observe(raw({ line, readScope }))
    }
    current.n = 9
    const { sightings, filtered, dropped } = recorder.seal()
    assert.deepEqual([calls, filtered, dropped], [1, 1, 1])
    assert.deepEqual(sightings[0].vars, { n: 42 })
    assert.ok(!('readScope' in sightings[0]))
    assert.equal(readings.seal().sightings.length, 3)
})

test('the cap drops honestly rather than silently', () => {
    const witness = createWitnessCollector({ maxSightings: 2 })
    for (let i = 0; i < 4; i++) witness.observe(raw({ seq: i }))
    const sealed = witness.seal()
    assert.equal(sealed.sightings.length, 2)
    assert.equal(sealed.dropped, 2)
    assert.equal(sealed.truncated, true)
})

test('capture truncation, filtering and an unfinished execution are three distinct facts', () => {
    const finished = { truncated: false, filtered: 0, experiment: { extent: 'finished' } }
    const capped = { truncated: true, filtered: 0, experiment: { extent: 'finished' } }
    const filtered = { truncated: false, filtered: 2, experiment: { extent: 'finished' } }
    const bounded = { truncated: false, filtered: 0, experiment: { extent: 'bounded' } }
    assert.equal(witnessUnfinished(finished), false)
    assert.equal(witnessClosed(finished), true)
    assert.equal(witnessCapped(finished), false)
    assert.equal(witnessClosed(capped), false)
    assert.equal(witnessCapped(capped), true)
    assert.equal(witnessClosed(filtered), false)
    assert.equal(witnessCapped(filtered), false)
    assert.equal(witnessUnfinished(bounded), true)
    assert.equal(witnessClosed(bounded), false)
    assert.equal(witnessCapped(bounded), true)
})

test('a line filter keeps only what was asked for', () => {
    const witness = createWitnessCollector({ lines: [3] })
    witness.observe(raw({ line: 1 }))
    witness.observe(raw({ line: 3 }))
    assert.deepEqual(witness.seal().sightings.map(s => s.line), [3])
})

test('the basis digest travels with the witness so a value never loses its basis', () => {
    const witness = createWitnessCollector({ basisDigest: 'digest-A' })
    witness.observe(raw())
    assert.equal(witness.seal().basisDigest, 'digest-A')
})

test('the label is honest: depth only when real, loop iteration, and sorted bindings', () => {
    const [flat] = collect(raw({ callDepth: 0, scope: { b: 2, a: 1 } })).sightings
    assert.equal(formatSightingLabel(flat), 'a = 1, b = 2')
    const [nested] = collect(raw({ callDepth: 2, loopPath: [[4, 3]], scope: { size: [1, 2] } })).sightings
    assert.equal(formatSightingLabel(nested), 'depth 2 · loop 4 · iter 3 · size = [1, 2]')
})

test('bindings dropped for depth or unsupported shape are reported honestly via omittedVars without conflating sighting truncation', () => {
    const sealed = collect(raw({ scope: { __depth__: 1, deep: [[[[[1]]]]] } }))
    assert.equal(sealed.truncated, false, 'omitted bindings are not sighting-cap truncation')
    assert.equal(sealed.dropped, 0)
    assert.equal(sealed.omittedVars, 1)
    const [sighting] = sealed.sightings
    assert.deepEqual(sighting.vars, {})
    assert.deepEqual(sighting.omittedVars, ['deep'])
    assert.ok(Object.isFrozen(sighting.omittedVars))

    const mixed = collect(raw({ scope: { __depth__: 0, ok: 42, fn: () => 1, bag: new Map() } }))
    assert.equal(mixed.omittedVars, 2)
    assert.deepEqual(mixed.sightings[0].vars, { ok: 42 })
    assert.deepEqual(mixed.sightings[0].omittedVars, ['bag', 'fn'], '__depth__ is never reported as an omitted user binding')
})

test('freezeValue preserves non-enumerable semantic kinds and collectSightingSwatches extracts live color bindings', () => {
    const pt = asKind([10, 20, 0], 'point')
    const ink = asKind([249, 112, 102, 0.75], 'color')
    const plain = [1, 2, 3]
    const [sighting] = collect(raw({
        scope: { pt, ink, plain, dusk: '#b969a5', n: 50, text: 'hello' },
    })).sightings

    assert.equal(kindOf(sighting.vars.pt), 'point')
    assert.equal(kindOf(sighting.vars.ink), 'color')
    assert.equal(kindOf(sighting.vars.plain), 'vector')
    assert.equal(Object.keys(sighting.vars.pt).includes('kind'), false)
    assert.ok(Object.isFrozen(sighting.vars.pt))

    const swatches = collectSightingSwatches(sighting)
    assert.deepEqual(swatches, [
        { name: 'dusk', css: '#b969a5', hex: '#b969a5', special: null },
        { name: 'ink', css: 'rgba(249, 112, 102, 0.75)', hex: '#f97066', special: null },
    ])
})

test('sighting entry rotation is unit-normalized, deeply frozen, canonicalizes -0, and refuses invalid quaternions', () => {
    const [valid, missing, zero, nonFinite, overflow] = collect(
        raw({ rotation: { w: 2, x: -0, y: 0, z: 0 } }),
        raw({}),
        raw({ rotation: { w: 0, x: 0, y: 0, z: 0 } }),
        raw({ rotation: { w: 1, x: NaN, y: 0, z: 0 } }),
        raw({ rotation: { w: 1e308, x: 1e308, y: 1e308, z: 1e308 } }),
    ).sightings

    assert.ok(Object.isFrozen(valid.rotation))
    assert.deepEqual(valid.rotation, { w: 1, x: 0, y: 0, z: 0 })
    assert.ok(Object.is(valid.rotation.x, 0))
    assert.equal(missing.rotation, null)
    assert.equal(zero.rotation, null)
    assert.equal(nonFinite.rotation, null)
    assert.equal(overflow.rotation, null)
})


