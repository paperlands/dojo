import test from 'node:test'
import assert from 'node:assert/strict'
import { at, fork, worldOf } from '../laws/harness.mjs'
import { distance, near, walk } from '../laws/walk.mjs'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { capturePreviousWalkSpecs, collectFlowContinuations } from '../../../assets/js/turtling/hand_ghost.js'
import { evaluateCandidate } from '../../../assets/js/turtling/detached_eval.js'
import { nearestSighting, sightingsAtLine, visitEdges } from '../../../assets/js/turtling/witness.js'
import { createCurveFlow, createLinearFlow, flowPoseAt, flowStateAt, flowPositionAt, splitFlow, flowPolylines, paceMotion } from '../../../assets/js/turtling/flow.js'
import { StandingTrace, observeFlight, finishReadings } from '../../../assets/js/turtling/standing_trace.js'
import { TracePassage } from '../../../assets/js/turtling/trace_passage.js'
import { basisAt } from '../../../assets/js/turtling/frame_tree.js'
import { flowEpoch, flowHistoryEpoch } from '../../../assets/js/turtling/epoch.js'


const chain = `let C
let B
jmpto 30 0
let M
let distance(B,M) = 30
jmpto 30 30
let N
let distance(M,N) = 30
as B do
  speed 50
  arc (50/pi) 180
end`

for (const sibling of [false, true]) {
    test(`untouched cuts preserve every member at the same instant (independent edit: ${sibling})`, () => {
        const whole = walk(chain), part = walk(chain)
        const cuts = new Map([[270, 'N'], [493, 'B'], [803, 'M']])
        for (const t of [270, 307, 493, 559, 803, 951, 1000]) {
            whole.advance(t)
            part.advance(t)
            for (const member of ['B', 'M', 'N']) {
                const read = w => frameWorldTransform(w.point(member), t).position
                near(read(part), read(whole), `${member} at ${t}`)
            }
            if (!cuts.has(t)) continue
            const release = part.cut(cuts.get(t), t)
            if (sibling) part.move('C', t / 10, 15)
            release({ armed: false })
        }
        assert.ok(whole.s.done && part.s.done)
        if (sibling) near(worldOf(part.point('C')), [80.3, 15, 0], 'independent edit survives')
    })
}

test('the accepted change of a follower invalidates the old tail even on unarmed release', () => {
    const w = walk(chain)
    w.advance(270)
    const release = w.cut('N', 270)
    const n = w.point('N')
    const before = worldOf(n)
    const moved = w.move('N', 50, 15)
    assert.ok(distance(before, moved) > 10)
    release({ armed: false })
    w.advance(270.001)
    assert.ok(distance(frameWorldTransform(n, 270.001).position, moved) < 0.001)
    w.advance(1000)
    assert.ok(w.s.done)
    assert.ok(Math.abs(distance(worldOf(w.point('M')), worldOf(n)) - 30) < 1e-8)
})

test('removing a link while suspended frees only that participant', () => {
    const w = walk(chain)
    w.advance(270)
    const release = w.cut('M', 270)
    const n = w.point('N')
    const free = worldOf(n)
    w.s.laws.retractIdentity(n.id)
    release({ armed: false })
    w.advance(1000)
    near(worldOf(n), free, 'detached N')
    near(worldOf(w.point('B')), [0, 100 / Math.PI, 0], 'driver completed')
    assert.ok(Math.abs(distance(worldOf(w.point('M')), worldOf(w.point('B'))) - 30) < 1e-8)
})

test('release after replacement cannot move the new namesake or finish the retired one', () => {
    const w = walk(chain)
    w.advance(270)
    const release = w.cut('M', 270)
    const m = w.point('M'), old = worldOf(m)
    const fresh = w.s.hotSwapChild('host', fork('host', 'jmpto 90 0\nlet M'), { fresh: true, deferStart: true })
    release({ armed: false })
    w.advance(1000)
    assert.equal(w.s.registry.has(m.id), false)
    near(worldOf(m), old, 'retired M')
    near(worldOf(fresh.children.get('M')), [90, 0, 0], 'new M')
})

for (const [command, y] of [
    ['fw -100', 10], ['jmp -100', 10],
    ['goto -100 0', 0], ['jmpto -100 0', 0], ['goto -100 0.01', 0.01],
]) {
    test(`the act, not alignment, determines the displaced remainder of ${command}`, () => {
        const w = walk(`def guide who do
  as who do
    speed 100
    ${command}
  end
end
let B
guide B`)
        w.advance(400)
        const release = w.cut('B', 400)
        w.move('B', -40, 10)
        const expected = [-100, y, 0]
        const preview = collectFlowContinuations(w.s, 400)
        near(preview[0].segments.at(-1).to, expected, 'preview')
        release({ armed: true })
        w.advance(1500)
        near(worldOf(w.point('B')), expected, 'execution')
        assert.ok(w.s.done)
    })
}

const rail = (command, pen = true) => `jmpto 0 -6
let B
jmpto 8 0
let M
let M.y = 0
let M.z = 0
let distance(B,M) = 10
${pen ? 'let ink = trace M' : ''}
as B do
  speed 12
  ${command}
end`

test('one straight driver edge has an out-and-back image, but watching and jumping leave no ink', () => {
    const plain = walk(rail('goto 0 6', false))
    for (const cut of [null, 263, 500]) {
        for (const command of ['goto 0 6', 'jmpto 0 6']) {
            const w = walk(rail(command))
            const ink = () => w.s.readScalar('ink').value.runs
            const t = cut ?? 500
            w.advance(t)
            const live = frameWorldTransform(w.point('M'), t).position
            near(live, [Math.sqrt(100 - (12 * t / 1000 - 6) ** 2), 0, 0], 'rail')
            assert.deepEqual(ink(), [])
            if (cut) w.cut('M', t)({ armed: false })
            w.advance(1000)
            assert.ok(w.s.done)
            for (const member of ['M', 'B']) {
                near(worldOf(w.point(member)), frameWorldTransform(plain.point(member), 1000).position, member)
            }
            if (command === 'jmpto 0 6') {
                assert.deepEqual(ink(), [])
                continue
            }
            const runs = ink()
            assert.equal(runs.length, 1)
            const [run] = runs
            near(run[0], [8, 0, 0], 'departure')
            near(run.at(-1), [8, 0, 0], 'return')
            if (cut) assert.ok(run.some(p => distance(p, live) < 1e-8))
            const length = run.slice(1).reduce((sum, p, i) => sum + distance(p, run[i]), 0)
            assert.ok(Math.abs(length - 4) < 0.05, `cut ${cut}: walked ${length}`)
        }
    }
})

test('freezing a pose does not borrow a velocity or ask for a second version of that pose', () => {
    const { s, point } = walk('jmpto 50 0\nlet A')
    const a = point('A')
    const reads = []
    let middle = 0
    const curve = createCurveFlow({
        target: a, owner: a, t0: 0, t1: 1000, segments: 2, draw: false,
        sample(t) {
            reads.push(t)
            return { position: [t === 500 ? ++middle : t / 1000, 0, 0] }
        },
    })
    reads.length = 0
    const held = flowEpoch(curve, 0)
    assert.deepEqual(reads, [0, 500, 1000])
    near(held.sample(0.5).position, [51, 0, 0], 'held')
    s.launchFlow(curve)
    s.cutEpochAt(a, 1000)
    const archive = flowHistoryEpoch(a._flowHistory)
    const carried = basisAt({ parent: a }, 500)
    near(archive.sample(0.5).position, carried.position, 'world and local histories agree')
    near(held.sample(0.5).position, [51, 0, 0], 'earlier hold stays detached')
    assert.equal(held.fidelity, 'sampled')
    assert.equal(archive.fidelity, 'sampled')
})

const circleRail = (angle, radius, pace, pen = true) => `let B
jmpto 10 0
let M
let M.y = 0
let M.z = 0
let distance(B,M) = 10
${pen ? 'let ink = trace M' : ''}
as B do
  ${pace}
  arc ${radius} ${angle}
end`

test('the same rail domain governs an arc with or without a clock or a drawing', () => {
    for (const [angle, radius] of [[1439, 5.000002], [92160, 6]]) {
        for (const pace of ['', 'speed 100']) for (const pen of [true, false]) {
            const w = walk(circleRail(angle, radius, pace, pen))
            assert.match(w.point('B').unresolved?.reason ?? '', /continuous/)
            assert.equal(w.point('M').inFlight, null)
            near(worldOf(w.point('M')), [10, 0, 0], 'unchanged')
            if (pen) assert.deepEqual(w.s.readScalar('ink').value.runs, [])
        }
    }
})

test('an instant rail excursion and its paced twin share a response, not just an endpoint', () => {
    const instant = walk(circleRail(360, 3, ''))
    const paced = walk(circleRail(360, 3, 'speed 100'))
    const m = paced.point('M')
    const t = m.inFlight.t1 / 2
    const midway = frameWorldTransform(m, t).position
    const held = flowEpoch(m.inFlight, 0)
    assert.equal(held.fidelity, 'direct')
    paced.advance(1000)
    for (const w of [instant, paced]) {
        const [run] = w.s.readScalar('ink').value.runs
        near(run[0], [10, 0, 0], 'start')
        near(run.at(-1), run[0], 'return')
        assert.equal(run.length, 4)
        assert.ok(Math.abs(run[1][0] - Math.sqrt(13 ** 2 - 3 ** 2)) < 0.05)
        assert.ok(Math.abs(run[2][0] - Math.sqrt(7 ** 2 - 3 ** 2)) < 0.05)
        assert.ok(run.every(([, y, z]) => y === 0 && z === 0))
        assert.ok(run[1][0] > midway[0] && midway[0] > run[2][0])
    }
    paced.s.removeChild('host')
    near(held.sample(t / 1000).position, [8, 0, 0], 'detached rail')
})

test('a detached midpoint preserves the first half-turn of 24 turns, even after retirement', () => {
    const w = walk(`let A = (0,0)
let B
let M
let M.position - A.position = B.position - M.position
as B do
  speed 100
  arc (100/(48*pi)) 8640
end`)
    const m = w.point('M')
    const held = flowEpoch(m.inFlight, 0)
    const times = [1 / 48, 0.263, 0.501, 0.993]
    const live = times.map(t => frameWorldTransform(m, t * 1000).position)
    w.s.removeChild('host')
    assert.equal(held.fidelity, 'direct')
    assert.ok(live[0][1] > 0.66)
    times.forEach((t, i) => near(held.sample(t).position, live[i], 'detached image'))
})

test('timed history covers only its own edges, not an earlier walk or a sibling', () => {
    for (const rest of ['speed 10\nfw 10', 'as C do\n speed 10\n fw 10\nend']) {
        const w = walk('fw 10\n' + rest, { trace: true })
        for (const t of [400, 1500]) {
            w.advance(t)
            const past = capturePreviousWalkSpecs(w.s, { tMs: t })
            assert.equal(past.length, 2)
            const trace = past.find(spec => spec.origin === 'trace')
            const timed = past.find(spec => spec.epoch.timed).epoch
            assert.equal(trace.pick, null)
            near(trace.epoch.sample(trace.epoch.t0).position, [0, 0, 0], 'untimed start')
            near(trace.epoch.sample(trace.epoch.t1).position, [10, 0, 0], 'untimed end')
            near(timed.sample(timed.t0).position, [10, 0, 0], 'timed start')
            near(timed.sample(timed.t1).position, [t === 400 ? 14 : 20, 0, 0], 'timed end')
        }
    }
})

test('a short trace remains explicitly partial through capture and ghost storage', () => {
    const w = walk('fw 5\nfw 5', { trace: true, traceMax: 2 })
    const [past] = capturePreviousWalkSpecs(w.s)
    assert.equal(past.anchor, null)
    assert.equal(past.meta.truncatedAtTail, true)
    assert.equal(past.pick, null)
    w.s.ghosts.add(past)
    const [span] = w.s.ghosts.sampleSpan(0, 2000)
    assert.equal(span.meta.truncatedAtTail, true)
})

test('selection, repeated visits and picking refer to the same three circles', () => {
    const result = evaluateCandidate('loop 3 do\n arc (100/(2*pi)) 360\n jmp 60\nend', { witness: true, focus: { line: 2 } })
    const rows = sightingsAtLine(result.witness, 2)
    assert.equal(rows.length, 3)
    let i = 0
    for (const row of rows) {
        const edges = []
        visitEdges({ ...row }, (from, to) => edges.push({ from, to }))
        assert.equal(edges.length, 48)
        for (const edge of edges) {
            const selected = result.cue.segments[i++]
            assert.ok(distance(selected.from, edge.from) < 1e-5 && distance(selected.to, edge.to) < 1e-5)
        }
        const hit = nearestSighting(result.witness, edges[24].from, { line: 2, maxDist: 0.001 })
        assert.deepEqual(hit.matches, [row])
    }
    assert.equal(i, result.cue.segments.length)
    assert.equal(result.epochs.length, 3)
})

test('focus on the entire program preserves both a lift at zero distance and an unbroken turn', () => {
    for (const middle of ['jmp 0', 'rt 0']) {
        const code = `fw 10\n${middle}\nfw 10`
        const all = evaluateCandidate(code)
        const focus = evaluateCandidate(code, { focus: { line: 1, endLine: 3 } })
        assert.equal(all.epochs.length, middle === 'jmp 0' ? 2 : 1)
        assert.equal(focus.epochs.length, all.epochs.length)
    }
})

test('an omitted zero-length lift remains a gap between timed spans at capture and at rest', () => {
    for (const [middle, count] of [['jmp 0', 2], ['rt 0', 1]]) {
        const w = walk(`speed 10\nfw 10\n${middle}\nfw 10`, { trace: true })
        for (const t of [1400, 2100]) {
            w.advance(t)
            const past = capturePreviousWalkSpecs(w.s, { tMs: t })
            assert.equal(past.length, 1)
            assert.equal(past[0].epoch.runs.length, count)
        }
    }
})

test('a fixed chart does not borrow a moving ancestor just because it is in the tree', () => {
    const w = walk('jmpto 8 0\nlet A')
    const a = w.point('A')
    const line = target => createLinearFlow({ target, t0: 0, t1: 1000, q0: [0,0,0], q1: [60,0,0] })
    a.parent.inFlight = line(a.parent)
    const fixed = flowEpoch(line(a), 0)
    assert.equal(fixed.fidelity, 'direct')
    near(fixed.sample(0.5).position, [38,0,0], 'fixed')
    const carried = flowEpoch(line({ parent: a.parent }), 0)
    assert.equal(carried.fidelity, 'sampled')
    near(carried.sample(0.5).position, [60,0,0], 'carried')
})

test('a detached trial restricts the original screw rather than interpolating its display grid', () => {
    const result = evaluateCandidate('speed 100\narc (100/(48*pi)) 8640', { ageMs: 700 })
    assert.equal(result.extent, 'in-flight')
    const [{ epoch }] = result.epochs
    assert.equal(epoch.fidelity, 'direct')
    assert.equal(epoch.t1, 0.7)
    near(epoch.sample(1 / 48).position, [0, 100 / (24 * Math.PI), 0], 'first half-turn')
    near(epoch.sample(5).position, epoch.sample(0.7).position, 'cut is the limit')
})

test('pacing and restricting the same admitted midpoint never separate driver and image', () => {
    const w = walk(`let A = (0,0)
let B
let M
let M.position - A.position = B.position - M.position
as B do
  speed 73
  arc (100/(48*pi)) 8640
end`)
    for (const start of [0, 180.75, 410.99, 799.5]) {
        if (start) {
            w.advance(start)
            w.cut('M', start)({ armed: false })
            w.advance(start)
        }
        const driver = w.point('B').inFlight, image = w.point('M').inFlight
        const archived = flowEpoch(driver, start)
        const { closed, remainder } = splitFlow(driver, start + 70)
        for (const t of [start + 11.9, start + 72.3, start + 129.7, driver.t1]) {
            const expected = flowPositionAt(image, t).map(x => 2 * x)
            assert.deepEqual(flowPoseAt(driver, t).position, expected)
            assert.deepEqual(flowStateAt(driver, t).position, expected)
            assert.deepEqual(flowPositionAt(t <= closed.t1 ? closed : remainder, t), expected)
            near(archived.sample(t / 1000).position, expected, 'detached driver')
        }
    }
})

test('timed coverage belongs to its actual walk, not its registry key or a reused frame id', () => {
    const old = walk('speed 10\nfw 10', { trace: true })
    old.advance(1500)
    const timed = old.host
    const fresh = walk('fw 25', { trace: true })
    const replacement = fresh.host
    const capture = (key, frame) => capturePreviousWalkSpecs({ registry: new Map([[key, frame]]) })
    assert.equal(capture('retired', timed).length, 1)
    const mixed = capture(timed.id, { ...timed, actorState: replacement.actorState })
    const ink = mixed.find(spec => spec.origin === 'trace')
    assert.ok(ink)
    near(ink.epoch.sample(ink.epoch.t1).position, [25, 0, 0], 'different walk survives')
})

test('the same placement applied to paper and pencil cannot lift the pencil', () => {
    const parent = { parent: null, transform: { deref: () => at(0, 0) } }
    const pencil = { parent, origin: at(0, 0) }
    const paper = { parent, origin: at(0, 0) }
    const ink = new StandingTrace(pencil, paper, 32, () => {}, () => {})
    ink.record(new TracePassage([0, 0, 0]).stroke([1, 0, 0]))
    pencil.origin = paper.origin = at(5, 0)
    ink.record(new TracePassage([1, 0, 0]).stroke([2, 0, 0]))
    assert.deepEqual(ink.read().runs, [[[5, 0, 0], [6, 0, 0], [7, 0, 0]]])
})

const slider = `jmpto 0 -6
let B
jmpto 8 0
let M
let M.y = 0
let M.z = 0
let distance(B,M) = 10
let ink = trace M`
const half = `let A = (0,0)
jmpto 4 0
let Q
let Q.position - A.position = M.position - Q.position
let shadow = trace Q`
const driveRail = (extra = '', to = 6) => `${slider}
${extra}
as B do
  speed 12
  goto 0 ${to}
end`

test('changing the handle can turn the same midpoint into a regular distance driver', () => {
    const source = driveRail(half).replace('as B', 'as Q').replace('goto 0 6', 'goto -4 0')
    const w = walk(source)
    for (const t of [0, 107, 333, 515, 700]) {
        w.advance(t)
        const read = name => frameWorldTransform(w.point(name), t).position
        const m = 8 - 16 * Math.min(1, t * 12 / 8000)
        const scale = 10 / Math.hypot(m, 6)
        near(read('Q'), [m / 2, 0, 0], 'handle')
        near(read('M'), [m, 0, 0], 'image')
        near(read('B'), [m * (1 - scale), -6 * scale, 0], 'distance follower')
    }
})
test('a pinned distance permits a landing or a surface walk, not a chord through the interior', () => {
    const source = (act, pace) => `jmpto -6 0
let B
let M = (0,8)
let distance(B,M) = 10
let ink = trace B
as B do
  ${pace}
  ${act}
end`
    for (const act of ['jmp 12', 'jmpto 6 0']) {
        const w = walk(source(act, 'speed 12'))
        assert.match(w.point('B').unresolved?.reason ?? '', /continuous/, act)
        w.advance(500)
        near(worldOf(w.point('B')), [-6, 0, 0], act)
        assert.deepEqual(w.s.readScalar('ink').value.runs, [])
    }
    near(worldOf(walk(source('jmp 12', '')).point('B')), [6, 0, 0], 'instant landing')
    for (const pace of ['', 'speed 12']) {
        const across = walk(source('fw 12', pace))
        assert.match(across.point('B').unresolved.reason, /tangent/)
        assert.deepEqual(across.s.readScalar('ink').value.runs, [])
        const along = walk(source('goto 6 0', pace))
        if (pace) {
            const half = Math.asin(0.6) * 10000 / 12
            along.advance(half)
            near(frameWorldTransform(along.point('B'), half).position, [0,-2,0], 'arc midpoint')
            along.advance(1100)
        }
        near(worldOf(along.point('B')), [6,0,0], 'short arc')
        const [run] = along.s.readScalar('ink').value.runs
        assert.ok(run.length > 2)
        for (const [x,y,z] of run) assert.ok(Math.abs(Math.hypot(x,y-8,z) - 10) < 1e-9)
    }
})

test('a downstream midpoint preserves the rail at every reading and cut', () => {
    for (const split of [false, true]) {
        const w = walk(driveRail(half))
        for (const t of [0, 250, 500, 750, 1000]) {
            w.advance(t)
            const read = name => frameWorldTransform(w.point(name), t).position
            const y = -6 + t * 0.012, x = Math.sqrt(100 - y * y)
            near(read('B'), [0, y, 0], 'driver')
            near(read('M'), [x, 0, 0], 'slider')
            near(read('Q'), [x / 2, 0, 0], 'midpoint')
            if (split && t === 500) {
                const release = w.cut('Q', t)
                assert.equal(distance(worldOf(w.point('B')), worldOf(w.point('M'))), 10)
                assert.equal(worldOf(w.point('Q'))[0], 5)
                release({ armed: false })
            }
        }
        for (const [name, length] of [['ink', 4], ['shadow', 2]]) {
            const [run] = w.s.readScalar(name).value.runs
            const total = run.slice(1).reduce((sum, p, i) => sum + distance(p, run[i]), 0)
            assert.ok(Math.abs(total - length) < 1e-8)
        }
    }
})

test('a wall on an image and a closure cannot borrow permission from coincident endpoints', () => {
    for (const extra of ['let Q.x <= 4.99999', 'let distance(B,Q) = sqrt(52)']) {
        const w = walk(driveRail(half + '\n' + extra))
        assert.match(w.point('B').unresolved?.reason ?? '', /continuous/, extra)
        w.advance(1000)
        near(worldOf(w.point('B')), [0, -6, 0], 'no partial publication')
        assert.deepEqual(w.s.readScalar('shadow').value.runs, [])
    }
})

const circle = `let A = (0,0)
let B
let M
let M.position - A.position = B.position - M.position
let road = trace B
let ink = trace M
as B do
  speed 100
  arc (100/(2*pi)) 360
end`

test('a restriction spends only the grid of the original circle plus actual off-grid cuts', () => {
    const draw = (cuts, bound) => {
        const w = walk(circle, { trace: true, traceMax: bound })
        for (const t of cuts) {
            w.advance(t)
            w.cut('M', t)({ armed: false })
        }
        w.advance(1000)
        return ['road', 'ink'].map(name => w.s.readScalar(name).value.runs[0])
    }
    const whole = draw([], 60)
    for (const cuts of [[500], [125, 250, 500, 750], [137, 217, 811], Array.from({ length: 63 }, (_, i) => 1000 * (i + 1) / 64)]) {
        const extra = cuts.filter(t => !Number.isInteger(48 * t / 1000)).length
        const split = draw(cuts, 60 + extra)
        for (const [i, run] of split.entries()) {
            assert.equal(run.length, 49 + extra)
            for (const p of whole[i]) assert.ok(run.some(q => distance(p, q) < 1e-9))
        }
    }
})

test('a second image, a harmless wall and a redundant fixed coordinate preserve the pull', () => {
    for (const extra of ['let Q.y = 0', 'let Q.x <= 5']) {
        const w = walk(driveRail(half + '\n' + extra + `
jmpto 2 0
let R
let R.position - A.position = Q.position - R.position`, 0))
        w.advance(250)
        near(frameWorldTransform(w.point('R'), 250).position, [Math.sqrt(91) / 4, 0, 0], 'second image')
        w.advance(500)
        near(worldOf(w.point('R')), [2.5, 0, 0], 'new endpoint')
    }
})

test('an image wall between probes and a singular derived centre both stop before travel', () => {
    const cases = [
        ['B', driveRail(half + '\nlet Q.x <= 4.9999', 4)],
        ['Q', `let A = (0,0)
jmpto -3 0
let Q
jmpto -6 0
let B
let Q.position - A.position = B.position - Q.position
jmpto 4 0
let M
let distance(B,M) = 10
let ink = trace M
let shadow = trace Q
as Q do
  speed 6
  goto 3 0
end`],
    ]
    for (const [driver, source] of cases) {
        const w = walk(source)
        assert.match(w.point(driver).unresolved?.reason ?? '', /continuous/)
        for (const name of ['B', 'M', 'Q']) assert.equal(w.point(name).inFlight, null)
        for (const name of ['ink', 'shadow']) assert.deepEqual(w.s.readScalar(name).value.runs, [])
    }
})

test('curved pencils share each inspected configuration but not their vertex budgets', () => {
    const frames = Array.from({ length: 4 }, (_, id) => ({ id }))
    const calls = []
    const path = {
        component: frames.slice(1).map(frame => ({ frame })),
        plotPath: true,
        sampleAtU(u) {
            calls.push(u)
            const a = 2 * Math.PI * u
            const circle = r => at(r * Math.cos(a), r * Math.sin(a))
            return new Map([[0, circle(40)], [1, at(u, 0)], [2, circle(100)], [3, circle(100)]])
        },
    }
    const flows = paceMotion({ kind: 'screw', segments: 48, coupledFlow: path, draw: true },
        { t0: 0, t1: 1000, target: frames[0] }, () => ({}))
    for (const n of [3, 4]) {
        calls.length = 0
        const lines = flowPolylines(flows.slice(0, n), 1000)
        assert.equal(new Set(calls).size, calls.length, 'one configuration per parameter')
        assert.equal(lines.get(flows[0]).length, 49)
        assert.deepEqual(lines.get(flows[1]), [[0,0,0], [1,0,0]])
        assert.ok(lines.get(flows[2]).length > 49)
        if (n === 4) assert.deepEqual(lines.get(flows[3]), lines.get(flows[2]))
        if (n === 4) {
            const traces = frames.map((frame, i) => {
                frame.inFlight = flows[i]
                return new StandingTrace(frame, frame)
            })
            observeFlight({ readouts: { producedFrames: () => [] } }, flows)
            traces[2].preview(100)
            calls.length = 0
            for (const t of [317, 825, 212]) {
                const a = traces[2].preview(t), b = traces[3].preview(t)
                assert.deepEqual(a, b)
                near(a.at(-1), flowPositionAt(flows[2], t), 'only the live endpoint is new')
            }
            assert.equal(calls.length, 3)
            const grid = finishReadings(flows[0], 1000)
            assert.deepEqual(flowPolylines(flows, 1000, grid), lines)
            assert.equal(calls.length, 3, 'landing reuses the same probes')
        }
    }
})
test('one configuration per common grid instant regardless of the number of columns', () => {
    const frames = Array.from({ length: 17 }, (_, id) => ({ id }))
    const calls = []
    const path = {
        component: frames.slice(1).map(frame => ({ frame })),
        plotPath: true,
        sampleAtU(u) {
            calls.push(u)
            return new Map(frames.map(({ id }) => [id, at(u, id)]))
        },
    }
    const flows = paceMotion({ kind: 'screw', segments: 48, coupledFlow: path },
        { t0: 0, t1: 1000, target: frames[0] }, () => ({}))
    for (const n of [1, 2, 5, 17]) {
        calls.length = 0
        const lines = flowPolylines(flows.slice(0, n), 1000)
        assert.equal(calls.length, n === 1 ? 47 : 97)
        assert.equal(new Set(calls).size, calls.length)
        for (const [flow, points] of lines) {
            assert.equal(points.length, flow === flows[0] ? 49 : 2)
            near(points[0], [0, flow.target.id, 0], 'departure')
            near(points.at(-1), [1, flow.target.id, 0], 'landing')
        }
    }
})
