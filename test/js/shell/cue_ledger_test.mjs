import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork } from '../laws/harness.mjs'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/hooks/shell/walk-cursor.js'
import { createCueLedger, createProvenanceTable, querySubtreeCues, collectSubtreeSegments } from '../../../assets/js/turtling/cue_ledger.js'
import { worldTransform } from '../../../assets/js/turtling/scheduler.js'
import { SE3, AXIS_Z } from '../../../assets/js/turtling/se3.js'
import { Versor } from '../../../assets/js/turtling/mafs/versors.js'

const seat = 'study'
const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps
const near3 = (a, b, eps = 1e-3) => near(a[0], b[0], eps) && near(a[1], b[1], eps) && near(a[2], b[2], eps)

function runProgram(text, opts = {}) {
    const s = buildWorld({ trace: true, clock: () => 0, breathEvery: 0, ...opts })
    const spec = fork(seat, text)
    const root = s.hotSwapChild(seat, { ...spec, source: { docId: 'cue-test', sourceRev: 1 } }, { deferStart: true })
    drive(s)
    const frames = []
    const walk = (frame) => {
        const ledger = (frame.batch ?? frame.actorState)?.cueLedger
        if (ledger) frames.push({ frame, ledger })
        for (const child of frame.children.values()) walk(child)
    }
    walk(root)
    return {
        scheduler: s,
        root,
        frames,
        ast: spec.code.ast,
        worldTransformOf: worldTransform,
    }
}

test('ProvenanceTable folds recursive call cycles to O(unique lines) tags', () => {
    const p = createProvenanceTable()
    let tag = 0
    for (let depth = 0; depth < 100; depth++) {
        tag = p.intern(tag, 4)
        const strokeTag = p.intern(tag, 2)
        assert.ok(strokeTag > 0)
    }
    assert.equal(p.size, 3, 'root(0), line4, line4->line2; folded cycle reuses existing tags')
    const maskLine4 = p.resolveMask(new Set([4]))
    assert.equal(maskLine4[p.intern(0, 4)], 1)
    assert.equal(maskLine4[p.intern(p.intern(0, 4), 2)], 1)
    const maskLine2 = p.resolveMask(new Set([2]))
    assert.equal(maskLine2[p.intern(0, 4)], 0)
    assert.equal(maskLine2[p.intern(p.intern(0, 4), 2)], 1)
})

test('CueLedger composes strokes, 3D turns, glides, call sites, and blocks calling external defs', () => {
    const src = [
        'def spin a do',
        '  rt a',
        '  roll 45',
        'end',
        'def leg d do',
        '  fw d',
        '  pitch 30',
        'end',
        'leg 4',
        'spin 90',
        'jmp 3',
        'loop 2 do',
        '  leg 2',
        'end',
        'loop 2 do',
        '  rt 60',
        'end',
    ].join('\n')
    const { frames, ast, worldTransformOf } = runProgram(src)
    const idx = indexWalkCursor(ast)

    const legCall = querySubtreeCues(frames, resolveSelection(idx, 9), worldTransformOf)
    assert.equal(legCall.segments.length, 1)
    assert.equal(legCall.turns.length, 1, 'a call site composes what the call did: its ink and its pitch')
    assert.equal(legCall.heads.length, 1)
    assert.ok(legCall.heads[0].forward && legCall.heads[0].up)

    const spinCall = querySubtreeCues(frames, resolveSelection(idx, 10), worldTransformOf)
    assert.equal(spinCall.segments.length, 0)
    assert.equal(spinCall.turns.length, 2)
    assert.equal(spinCall.turns[0].rollOnly, false)
    assert.equal(spinCall.turns[1].rollOnly, true)

    const loopCallingDef = querySubtreeCues(frames, resolveSelection(idx, 12), worldTransformOf)
    assert.equal(loopCallingDef.segments.length, 2, 'loop calling external def lights strokes drawn through that call site')

    const turnLoop = querySubtreeCues(frames, resolveSelection(idx, 15), worldTransformOf)
    assert.equal(turnLoop.segments.length, 0)
    assert.equal(turnLoop.turns.length, 2)

    const explicit = querySubtreeCues(frames, resolveSelection(idx, [{ line: 6, endLine: 7 }, { line: 11, endLine: 11 }]), worldTransformOf)
    assert.equal(explicit.segments.length, 3)
    assert.equal(explicit.turns.length, 3)
    assert.equal(explicit.glides.length, 1)
})

test('chronological head fold preserves arrival heading at revisited vertices', () => {
    const src = [
        'fw 10',
        'rt 90',
        'fw 10',
        'rt 90',
        'fw 10',
        'rt 90',
        'fw 10',
        'rt 45',
    ].join('\n')
    const { frames, ast, worldTransformOf } = runProgram(src)
    const idx = indexWalkCursor(ast)
    const firstLeg = querySubtreeCues(frames, resolveSelection(idx, 1), worldTransformOf)
    assert.equal(firstLeg.heads.length, 1)
    assert.ok(near3(firstLeg.heads[0].position, [10, 0, 0]))
    assert.ok(near3(firstLeg.heads[0].forward, [1, 0, 0]))

    const wholeLoop = querySubtreeCues(frames, resolveSelection(idx, [{ line: 1, endLine: 7 }]), worldTransformOf)
    assert.equal(wholeLoop.heads.length, 1)
    assert.ok(near3(wholeLoop.heads[0].position, [0, 0, 0]))
    assert.ok(near3(wholeLoop.heads[0].forward, [0, 1, 0]), 'arrival heading before unselected line-8 rt 45')
})

test('erase clears pre-erase strokes, turns, glides, and heads while keeping post-erase provenance', () => {
    const src = [
        'fw 10',
        'rt 90',
        'jmp 5',
        'erase',
        'fw 20',
    ].join('\n')
    const { frames, ast, worldTransformOf } = runProgram(src)
    const idx = indexWalkCursor(ast)

    const before = querySubtreeCues(frames, resolveSelection(idx, 1), worldTransformOf)
    assert.equal(before.hasStrokes, false)
    assert.equal(before.segments.length, 0)
    assert.equal(before.heads.length, 0)

    const oldTurn = querySubtreeCues(frames, resolveSelection(idx, 2), worldTransformOf)
    assert.equal(oldTurn.turns.length, 0)

    const oldGlide = querySubtreeCues(frames, resolveSelection(idx, 3), worldTransformOf)
    assert.equal(oldGlide.glides.length, 0)

    const after = querySubtreeCues(frames, resolveSelection(idx, 5), worldTransformOf)
    assert.equal(after.hasStrokes, true)
    assert.equal(after.segments.length, 1)
    assert.equal(after.heads.length, 1)

    const surviving = collectSubtreeSegments(frames, worldTransformOf)
    assert.equal(surviving.length, 1)
})

test('recursive fractal (polygon-style) keeps bounded tags, bounded reservoirs, and never refuses Lamp', () => {
    const src = [
        'def poly depth len do',
        '  when depth > 0 do',
        '    loop 3 do',
        '      fw len',
        '      poly depth - 1 len / 2',
        '      rt 120',
        '    end',
        '  end',
        'end',
        'poly 7 80',
    ].join('\n')
    const { root, frames, ast, worldTransformOf } = runProgram(src)
    const idx = indexWalkCursor(ast)
    const prov = (root.batch ?? root.actorState).cueLedger.provenance
    assert.ok(prov.size <= 16, `expected tiny cycle-folded tag table, got ${prov.size}`)

    const strokeQuery = querySubtreeCues(frames, resolveSelection(idx, 4), worldTransformOf)
    assert.equal(strokeQuery.hasStrokes, true)
    assert.equal(strokeQuery.segmentsOverflow, true, 'surviving diff buffer caps cleanly at 2048')
    assert.equal(strokeQuery.heads.length, 1, 'the recursive run folds to one arrival; heads are never capped')

    const turnQuery = querySubtreeCues(frames, resolveSelection(idx, 6), worldTransformOf)
    assert.ok(turnQuery.turns.length >= 1024 && turnQuery.turns.length <= 2048, 'large runs keep a bounded candidate pool')
    assert.equal(new Set(turnQuery.turns.map(t => t.seq)).size, turnQuery.turns.length, 'detail and per-tag samples merge without duplicates')
})

test('a recorded turn owns its local sweep and poses but takes the current placement at read time', () => {
    const ledger = createCueLedger(createProvenanceTable())
    const home = SE3.identity()
    const quarter = SE3.rotateLocal(home, AXIS_Z, 90)
    const omega = [0, 0, Math.PI / 2]
    ledger.recordTurn(home.position, omega, home.rotation, quarter.rotation, 0)
    omega[2] = home.rotation.w = quarter.rotation.w = 0
    const read = wt => querySubtreeCues([{ ledger }], { whole: true }, () => wt).turns[0]
    const first = read(SE3.identity())
    assert.ok(near3(first.start, [1,0,0]) && near3(first.end, [0,1,0]))
    assert.equal(first.angleRad, Math.PI / 2)
    const placed = read(SE3.rotateLocal(SE3.identity(), AXIS_Z, 90))
    assert.ok(near3(placed.start, [0,1,0]) && near3(placed.end, [-1,0,0]))
    assert.ok(Object.isFrozen(first.axis))
})
test('the subtree budget cuts turn candidates before transforming their world poses', () => {
    const provenance = createProvenanceTable()
    const tag = provenance.intern(0, 1)
    const home = SE3.identity()
    const turned = SE3.rotateLocal(home, AXIS_Z, -90)
    const frames = Array.from({ length: 4 }, (_, frame) => {
        const ledger = createCueLedger(provenance)
        for (let i = 0; i < 600; i++) ledger.recordTurn([100 + i, frame, 0], [0, 0, -Math.PI / 2], home.rotation, turned.rotation, tag)
        return { frame, ledger }
    })
    const transforms = frames.map(({ frame }) => ({ position: [3, frame * 17, 2], rotation: turned.rotation }))
    let positionTransforms = 0
    const lines = new Set([1])
    const result = querySubtreeCues(frames, { coveredLines: lines }, i => {
        const { position, rotation } = transforms[i]
        return {
            position,
            rotation: {
                ...rotation,
                rotateVec(x, y, z) {
                    if (x >= 100) positionTransforms++
                    return rotation.rotateVec(x, y, z)
                },
            },
        }
    })
    assert.equal(result.turns.length, 2048)
    assert.equal(positionTransforms, result.turns.length)
    const step = (2400 - 1) / (2048 - 1)
    for (const [i, turn] of result.turns.entries()) {
        const sampled = Math.round(i * step)
        const seq = Math.floor(sampled / 4) + 1
        const frame = sampled % 4
        assert.equal(turn.seq, seq)
        assert.ok(near3(turn.position, SE3.apply(transforms[frame], [99 + seq, frame, 0])))
    }
})

test('maxRecurseDepth cap surfaces executionTruncated on frame and sealed trace root', () => {
    const src = [
        'def deep n do',
        '  fw 1',
        '  deep n + 1',
        'end',
        'deep 1',
    ].join('\n')
    const { scheduler, root } = runProgram(src, { maxRecurseDepth: 4 })
    assert.equal(root.executionTruncated, true)
    const accepted = scheduler.readAcceptedTrace([seat])
    assert.equal(accepted?.executionTruncated, true)
})

const LINES = [1, 2, 3, 4, 5, 6]

function mulberry32(seed) {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6d2b79f5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function assertOracle(p, tag, contextLines, rand, where) {
    for (let k = 0; k < 4; k++) {
        const set = new Set(LINES.filter(() => rand() < 0.4))
        const mask = p.resolveMask(set)
        const expected = [...contextLines].some(line => set.has(line)) ? 1 : 0
        assert.equal(mask[tag], expected, `${where}: tag ${tag} without lines ${LINES.filter(l => contextLines.has(l))} missed ${[...set]}`)
    }
}

test('resolveMask is an exact oracle over the dynamic call path (mutual recursion included)', () => {
    for (let seed = 1; seed <= 40; seed++) {
        const rand = mulberry32(seed)
        const p = createProvenanceTable(256)
        const stack = [{ tag: 0, lines: new Set() }]
        for (let step = 0; step < 240; step++) {
            const roll = rand()
            if (roll < 0.42 && stack.length < 8) {
                const line = LINES[Math.floor(rand() * LINES.length)]
                const top = stack[stack.length - 1]
                const tag = p.intern(top.tag, line)
                const lines = new Set(top.lines)
                lines.add(line)
                stack.push({ tag, lines })
                assertOracle(p, tag, lines, rand, `seed ${seed} step ${step}`)
            } else if (roll < 0.62 && stack.length > 1) {
                stack.pop()
            } else {
                const line = LINES[Math.floor(rand() * LINES.length)]
                const top = stack[stack.length - 1]
                const tag = p.intern(top.tag, line)
                const lines = new Set(top.lines)
                lines.add(line)
                assertOracle(p, tag, lines, rand, `seed ${seed} step ${step}`)
            }
        }
    }
})

test('ProvenanceTable surfaces overflow and refuses impossible capacities', () => {
    const p = createProvenanceTable(4)
    for (let line = 1; line <= 40; line++) p.intern(0, line)
    assert.equal(p.size, 4)
    assert.equal(p.overflowed, true)
    const q = createProvenanceTable(64)
    for (let line = 1; line <= 10; line++) q.intern(0, line)
    assert.equal(q.overflowed, false)
    assert.throws(() => createProvenanceTable(0x10001))
})

test('querySubtreeCues opts out of segments and caps them globally', () => {
    const src = ['fw 5', 'fw 5', 'fw 5'].join('\n')
    const { frames, ast, worldTransformOf } = runProgram(src)
    const idx = indexWalkCursor(ast)
    const selection = resolveSelection(idx, [{ line: 1, endLine: 3 }])
    const all = querySubtreeCues(frames, selection, worldTransformOf)
    assert.equal(all.segments.length, 3)
    assert.equal(all.segmentsOverflow, false)
    const skipped = querySubtreeCues(frames, selection, worldTransformOf, { includeSegments: false })
    assert.deepEqual(skipped.segments, [])
    assert.equal(skipped.segmentsOverflow, false)
    assert.equal(skipped.hasStrokes, true)
    const capped = querySubtreeCues(frames, selection, worldTransformOf, { maxSegments: 1 })
    assert.equal(capped.segments, null)
    assert.equal(capped.segmentsOverflow, true)
})

test('glides keep ordered travel, so a periodic programme cannot alias', () => {
    const src = ['loop 100 do', '  jmp 1', 'end'].join('\n')
    const { frames, ast, worldTransformOf } = runProgram(src)
    const idx = indexWalkCursor(ast)
    const query = querySubtreeCues(frames, resolveSelection(idx, 2), worldTransformOf)
    assert.equal(query.glides.length, 100, 'every travel survives the ledger, not a sample of it')
    const xs = query.glides.map(g => Math.round(g.to[0]))
    assert.deepEqual(xs, Array.from({ length: 100 }, (_, i) => i + 1), 'contiguous travel order, no stride')
    const again = querySubtreeCues(frames, resolveSelection(idx, 2), worldTransformOf)
    assert.deepEqual(again.glides.map(g => g.to), query.glides.map(g => g.to), 'a re-read is stable')
})

test('the glide ring drops the oldest travel instead of re-rolling the set', () => {
    const provenance = createProvenanceTable()
    const tag = provenance.intern(0, 1)
    const ledger = createCueLedger(provenance)
    for (let i = 0; i < 4200; i++) ledger.recordGlide([i, 0, 0], [i + 1, 0, 0], tag, null)
    const out = []
    ledger.collectGlides(new Uint8Array([0, 1]), null, out, Infinity)
    assert.equal(out.length, 4096, 'the ring is bounded')
    assert.equal(out[0].from[0], 104, 'the oldest travel is the one that goes')
    assert.equal(out[out.length - 1].to[0], 4200, 'the newest travel is kept')
})

test('arrival heads collapse knots inside one selection run, and split at a run boundary', () => {
    const provenance = createProvenanceTable()
    const a = provenance.intern(0, 1)
    const b = provenance.intern(0, 2)
    const c = provenance.intern(0, 3)
    const ledger = createCueLedger(provenance)
    const rot = { x: 0, y: 0, z: 0, w: 1 }
    ledger.recordStroke([0, 0, 0], [10, 0, 0], a, rot)
    ledger.recordGlide([10, 0, 0], [20, 0, 0], b, rot)
    ledger.recordStroke([20, 0, 0], [30, 0, 0], c, rot)
    const mask = new Uint8Array(provenance.size).fill(1)
    mask[0] = 0

    const one = []
    ledger.collectHeads(mask, mask, null, one, null)
    assert.deepEqual(one.map(h => Math.round(h.position[0])), [30], 'stroke, travel, stroke is one passage')

    const split = new Int16Array(provenance.size).fill(1)
    split[a] = 0
    const two = []
    ledger.collectHeads(mask, mask, null, two, split)
    assert.deepEqual(two.map(h => Math.round(h.position[0])), [10, 30], 'a run boundary is a real arrival')
})

test('a rebased stroke ends a chain instead of knotting it away', () => {
    const provenance = createProvenanceTable()
    const tag = provenance.intern(0, 1)
    const ledger = createCueLedger(provenance)
    const rot = { x: 0, y: 0, z: 0, w: 1 }
    ledger.recordStroke([0, 0, 0], [10, 0, 0], tag, rot)
    ledger.recordStroke([10, 0, 0], [20, 0, 0], tag, rot)
    const mask = new Uint8Array(provenance.size).fill(1)
    mask[0] = 0

    const continuous = []
    ledger.collectHeads(mask, mask, null, continuous, null)
    assert.deepEqual(continuous.map(h => Math.round(h.position[0])), [20], 'a continuing run is one chain')

    ledger.recordStroke([90, 0, 0], [100, 0, 0], tag, rot, true)
    const rebased = []
    ledger.collectHeads(mask, mask, null, rebased, null)
    assert.deepEqual(rebased.map(h => Math.round(h.position[0])), [20, 100], 'the chart moved, so the walk really stopped')
})

test('hasStrokes sees a drawing in-flight stroke before its first knot commits', () => {
    const provenance = createProvenanceTable(32)
    const tag = provenance.intern(0, 7)
    const selection = { coveredLines: new Set([7]), containers: [] }
    const ledger = createCueLedger(provenance)
    const flying = querySubtreeCues([{ frame: { inFlight: { draw: true, tag } }, ledger }], selection, null)
    assert.equal(flying.hasStrokes, true)
    const gliding = querySubtreeCues([{ frame: { inFlight: { draw: false, tag } }, ledger }], selection, null)
    assert.equal(gliding.hasStrokes, false)
    const elsewhere = querySubtreeCues([{ frame: { inFlight: { draw: true, tag: provenance.intern(0, 9) } }, ledger }], selection, null)
    assert.equal(elsewhere.hasStrokes, false)
})

test('a parked stroke lands after its turns but still folds them into the arrival facing', () => {
    const provenance = createProvenanceTable()
    const ink = provenance.intern(0, 3)
    const turn = provenance.intern(0, 4)
    const ledger = createCueLedger(provenance)
    const level = new Versor(1, 0, 0, 0)
    const quarter = Versor.fromAxisAngle(AXIS_Z, -90)
    // admission order: every turn lands before the ink it followed (step 1 < 2)
    ledger.recordTurn([10, 0, 0], [0, 0, -Math.PI / 2], level, quarter, turn, 2)
    ledger.recordStroke([10, 0, 0], [10, 0, 0], ink, level, false, 1)
    const mask = new Uint8Array(provenance.size).fill(1)
    mask[0] = 0

    const heads = []
    ledger.collectHeads(mask, mask, null, heads, null)
    assert.equal(heads.length, 1)
    const forwards = heads[0].forward
    assert.ok(Math.abs(forwards[0]) < 1e-3 && Math.abs(forwards[1] + 1) < 1e-3,
        `the arrival wears the post-turn facing, got ${forwards}`)
})

test('consecutive parked strokes of one tag stay separate walks instead of merging into one', () => {
    const provenance = createProvenanceTable()
    const ink = provenance.intern(0, 3)
    const turn = provenance.intern(0, 4)
    const ledger = createCueLedger(provenance)
    const level = new Versor(1, 0, 0, 0)
    const quarter = Versor.fromAxisAngle(AXIS_Z, -90)
    ledger.recordTurn([10, 0, 0], [0, 0, -Math.PI / 2], level, quarter, turn, 2)
    ledger.recordStroke([0, 0, 0], [10, 0, 0], ink, level, false, 1)
    ledger.recordStroke([10, 0, 0], [10, 10, 0], ink, quarter, false, 3)
    const mask = new Uint8Array(provenance.size).fill(1)
    mask[0] = 0

    const heads = []
    ledger.collectHeads(mask, mask, null, heads, null)
    assert.equal(heads.length, 1)
    assert.ok(Math.abs(heads[0].position[1] - 10) < 1e-6, 'the walk ends where the ink ends, not at the first stroke')
})

test('whole query reads ledgerless marks and tag-0 strokes/turns without leaking tag 0 into focused queries', () => {
    const ledgerless = querySubtreeCues([{
        frame: {},
        ledger: null,
        marks: new Map([[1, { type: 'vector', from: [0, 0, 0], to: [1, 0, 0] }]]),
    }], { whole: true }, null)
    assert.equal(ledgerless.hasStrokes, true)
    assert.equal(ledgerless.segments.length, 1)
    assert.deepEqual(ledgerless.segments[0], { from: [0, 0, 0], to: [1, 0, 0] })

    const provenance = createProvenanceTable()
    const ledger = createCueLedger(provenance)
    const level = new Versor(1, 0, 0, 0)
    const quarter = Versor.fromAxisAngle(AXIS_Z, -90)
    ledger.recordStroke([0, 0, 0], [10, 0, 0], 0, level, false, 1)
    ledger.recordTurn([10, 0, 0], [0, 0, -Math.PI / 2], level, quarter, 0, 2)

    const whole = querySubtreeCues([{ frame: {}, ledger }], { whole: true }, null)
    assert.equal(whole.hasStrokes, true)
    assert.equal(whole.segments.length, 1)
    assert.equal(whole.turns.length, 1)

    const focused = querySubtreeCues([{ frame: {}, ledger }], { coveredLines: new Set([1]), runs: [{ from: 1, to: 1 }] }, null)
    assert.equal(focused.hasStrokes, false)
    assert.equal(focused.segments.length, 0)
    assert.equal(focused.turns.length, 0)
})

