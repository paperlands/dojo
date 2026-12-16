import test from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork, at, worldOf } from '../laws/harness.mjs'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { tracePoints } from '../../../assets/js/turtling/trace_builder.js'
import { coldScan, equalGaps, pinCard, EXACT, RELATIVE } from '../../../assets/js/challenge/first_three_visits.js'
import { spanCrossing } from '../../../assets/js/turtling/geometry.js'

const source = { docId: 'lesson', sourceRev: 1 }
const lesson = { from: [0, 0, 0], to: [32, 0, 0] }
const zero = (pt) => pt.every((n) => n === 0)

const find = (frame, name) => {
    if (!frame) return null
    if (frame.name === name) return frame
    for (const child of frame.children.values()) {
        const hit = find(child, name)
        if (hit) return hit
    }
    return null
}

function play(src) {
    const scheduler = buildWorld({ trace: true, breathEvery: 1000 })
    const host = scheduler.hotSwapChild('host', { ...fork('host', src), source })
    drive(scheduler, { maxTicks: 40 })
    assert.deepEqual(scheduler.errors, [])
    return { scheduler, host, root: scheduler.readAcceptedTrace(host._tracePath) }
}

const walk = (root) => [...tracePoints(root)]
const coil = (head) => `${head}def coil n do
  fw n
  rt 120
  when n < 36 do
    coil n+4
  end
end
coil 8`

test('rt 90 and rt 72 close; rt 120 leaves a residual in the plane and none on z', () => {
    const end = (turn, n) => walk(play(`loop ${n} do\nfw 8\nrt ${turn}\nend`).root).at(-1).pt
    assert.ok(zero(end(90, 4)))
    assert.ok(zero(end(72, 5)))
    const open = end(120, 3)
    assert.equal(zero(open), false)
    assert.ok(Math.hypot(open[0], open[1]) < 1e-12)
    assert.equal(open[2], 0)
})

test('the lesson ray refuses a spiral that starts on it, and calls the shifted spiral a miss', () => {
    const onAxis = play(coil('')).root
    const refused = coldScan(onAxis)
    assert.equal(refused.status, 'undetermined')
    assert.equal(equalGaps(refused).status, 'unavailable')
    assert.equal(equalGaps(refused).reason, 'overlap')
    const traced = walk(onAxis)
    let dusty = null
    for (let i = 1; i < traced.length; i++) {
        if (!traced[i].cont) continue
        const hit = spanCrossing({ from: traced[i - 1].pt, to: traced[i].pt }, lesson)
        if (hit.kind === 'point' && hit.at[1] !== 0) dusty = hit.at
    }
    assert.ok(dusty)
    assert.ok(Math.abs(dusty[1]) < 1e-12)
    assert.equal(dusty[2], 0)

    const scan = coldScan(play(coil('jmpto (0, 3, 0)\n')).root)
    assert.equal(scan.status, 'closed')
    const before = scan.marks.map((m) => [...m.at])
    const exact = equalGaps(scan, EXACT)
    const relative = equalGaps(scan, RELATIVE)
    assert.equal(exact.status, 'misses')
    assert.equal(relative.status, 'holds')
    assert.equal(exact.measurement.residual, relative.measurement.residual)
    assert.ok(Math.abs(exact.measurement.residual) < 1e-12)
    assert.deepEqual(scan.marks.map((m) => [...m.at]), before)
})

test('a crossing remembers the fw line and not which call or loop drew it', () => {
    const scan = coldScan(play(coil('jmpto (0, 3, 0)\n')).root)
    assert.equal(scan.status, 'closed')
    assert.equal(new Set(scan.marks.map((m) => m.span.line)).size, 1)
    for (const mark of scan.marks) {
        assert.deepEqual(Object.keys(mark).sort(), ['at', 'bParam', 'occ', 'pointIndex', 'span'])
        assert.deepEqual(Object.keys(mark.span).sort(), ['endLine', 'line'])
    }
    const lines = (src) => walk(play(src).root).filter((p) => p.cont).map((p) => p.span.line)
    const looped = lines('loop 4 do\nfw 10\nrt 90\nend')
    const called = lines('def side do\nfw 10\nrt 90\nside\nend\nlimitRecurse 4\nside')
    const unrolled = lines('fw 10\nrt 90\nfw 10\nrt 90\nfw 10\nrt 90\nfw 10')
    assert.equal(new Set(looped).size, 1)
    assert.equal(new Set(called).size, 1)
    assert.equal(new Set(unrolled).size, unrolled.length)
    assert.equal(unrolled.length, 4)
})

test('a pen placed on the carrier sheet pins a square, not the braid of its moving head', () => {
    const pen = `loop 4 do
  fw 10
  rt 90
  wait 1
end`
    const watch = (src) => {
        const scheduler = buildWorld({ trace: true, breathEvery: 1000 })
        const host = scheduler.hotSwapChild('host', { ...fork('host', src), source })
        const cuts = []
        for (let i = 0; i < 20 && !scheduler.done; i++) {
            scheduler.tick(i * 1000)
            for (const frame of scheduler.registry.values()) frame.channel.drain()
            const child = find(host, 'pen')
            const carrier = find(host, 'carrier')
            const root = child && scheduler.readAcceptedTrace(child._tracePath)
            if (!root || cuts.at(-1)?.count === root.pointCount) continue
            cuts.push({ count: root.pointCount, carrier: [...frameWorldTransform(carrier).position], root })
        }
        assert.deepEqual(scheduler.errors, [])
        return cuts
    }
    const square = [[0, 0, 0], [10, 0, 0], [10, -10, 0], [0, -10, 0], [0, 0, 0]]
    const moved = watch(`as carrier do
  as pen me do
${pen}  end
  loop 8 do
    fw 5
    wait 1
  end
end`)
    const still = watch(`as carrier do
  as pen me do
${pen}  end
end`)
    const pinned = walk(moved.at(-1).root).map((p) => p.pt)
    assert.deepEqual(pinned, square)
    assert.deepEqual(walk(still.at(-1).root).map((p) => p.pt), square)
    assert.ok(still.every((cut) => zero(cut.carrier)))
    const during = moved.filter((cut) => cut.count > 1 && cut.count <= 5)
    assert.deepEqual(during.map((cut) => cut.carrier[0]), [5, 10, 15, 20])
    const braid = during.map((cut, i) => [cut.carrier[0] + square[i + 1][0], square[i + 1][1]])
    assert.deepEqual(pinned[0], pinned.at(-1))
    assert.notDeepEqual(braid[0], braid.at(-1))
    assert.deepEqual(Object.keys(walk(moved.at(-1).root)[1]).sort(), ['cont', 'pt', 'span'])
})


test('pacing does not move a square deposited on the carrier sheet', () => {
    const square = [[0, 0, 0], [10, 0, 0], [10, -10, 0], [0, -10, 0], [0, 0, 0]]
    const src = `as carrier do
  speed 5
  as pen me do
    speed 10
    loop 4 do
      fw 10
      rt 90
    end
  end
  loop 8 do
    fw 5
  end
end`
    const scheduler = buildWorld({ trace: true, breathEvery: 1000 })
    const host = scheduler.hotSwapChild('host', { ...fork('host', src), source })
    let flew = false
    const cuts = []
    for (let i = 0; i < 20 && !scheduler.done; i++) {
        scheduler.tick(i * 1000)
        for (const frame of scheduler.registry.values()) frame.channel.drain()
        const pen = find(host, 'pen')
        const carrier = find(host, 'carrier')
        if (pen?.inFlight) flew = true
        const root = pen && scheduler.readAcceptedTrace(pen._tracePath)
        if (!root || root.pointCount === 0 || cuts.at(-1)?.count === root.pointCount) continue
        cuts.push({ i, count: root.pointCount, carrier: frameWorldTransform(carrier).position[0] })
    }
    const pen = find(host, 'pen')
    const root = scheduler.readAcceptedTrace(pen._tracePath)
    assert.equal(flew, true)
    assert.ok(cuts[0].i > 0, 'a paced knot is not accepted at the opening tick')
    assert.deepEqual(walk(root).map((p) => p.pt), square)
    assert.deepEqual(cuts.filter((cut) => cut.count > 1 && cut.count <= 5).map((cut) => cut.carrier), [5, 10, 15, 20])
    assert.deepEqual(scheduler.errors, [])
})
test('two pins of one figure keep the corner and not the length', () => {
    const src = `def arm d do
  fw d
  rt 90
  fw d
end
let X
let flake = arm X.x
wait 1`
    const scheduler = buildWorld({ trace: true, breathEvery: 1000 })
    const host = scheduler.hotSwapChild('host', { ...fork('host', src), source })
    const pump = () => {
        drive(scheduler, { maxTicks: 20 })
        scheduler.readouts.drain()
        drive(scheduler, { maxTicks: 20 })
    }
    const drag = (x) => scheduler.requestMotion(find(host, 'X'), at(x), scheduler.motionRevision)
    pump()
    assert.equal(drag(8).kind, 'accept')
    pump()
    const flake = find(host, 'flake')
    const before = scheduler.readAcceptedTrace(flake._tracePath)
    const card = pinCard(before, coldScan(before))
    assert.equal(drag(20).kind, 'accept')
    pump()
    const after = scheduler.readAcceptedTrace(flake._tracePath)
    const corner = (root) => {
        const [a, b, c] = walk(root).map((p) => p.pt)
        return (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])
    }
    assert.notEqual(after, card.traceRoot)
    assert.notEqual(after.runIncarnation, card.traceRoot.runIncarnation)
    assert.deepEqual(walk(card.traceRoot).map((p) => p.pt), [[0, 0, 0], [8, 0, 0], [8, -8, 0]])
    assert.deepEqual(walk(after).map((p) => p.pt), [[0, 0, 0], [20, 0, 0], [20, -20, 0]])
    assert.deepEqual(card.traceRoot.source, after.source)
    assert.deepEqual(walk(card.traceRoot).map((p) => p.span), walk(after).map((p) => p.span))
    assert.equal(corner(card.traceRoot), 0)
    assert.equal(corner(after), 0)
    assert.deepEqual(scheduler.errors, [])
})

test('a stated point does not mint a second walk when the hand asks it to move', () => {
    const src = `def arm d do
  fw d
  rt 90
  fw d
end
let X = (8, 0)
let flake = arm X.x
wait 1`
    const scheduler = buildWorld({ trace: true, breathEvery: 1000 })
    const host = scheduler.hotSwapChild('host', { ...fork('host', src), source })
    const pump = () => {
        drive(scheduler, { maxTicks: 20 })
        scheduler.readouts.drain()
        drive(scheduler, { maxTicks: 20 })
    }
    pump()
    const flake = find(host, 'flake')
    const before = scheduler.readAcceptedTrace(flake._tracePath)
    const asked = scheduler.requestMotion(find(host, 'X'), at(20), scheduler.motionRevision, 'world')
    pump()
    assert.equal(asked.kind, 'accept')
    assert.deepEqual(asked.motion.landed, [8, 0, 0])
    assert.equal(scheduler.readAcceptedTrace(flake._tracePath), before)
    assert.deepEqual([...worldOf(find(host, 'X'))], [8, 0, 0])
    assert.deepEqual(scheduler.errors, [])
})
