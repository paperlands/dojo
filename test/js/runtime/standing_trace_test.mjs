import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, fork, worldOf } from '../laws/harness.mjs'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { incidence, visits } from '../../../assets/js/turtling/geometry.js'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { createDial } from '../../../assets/js/hooks/shell/dial.js'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/hooks/shell/walk-cursor.js'

function stage(text) {
    const scheduler = buildWorld({ trace: true, clock: () => 0, capacity: 512 })
    const scene = new Group()
    const compositor = createCompositor(scheduler, {
        scene, camera: { position: new Vector3(0, 0, 1000) },
        materials: createMaterialCache(), requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText: () => new Group() })
    scheduler.root._onSeatChange = () => compositor.verifyHold()
    const dial = createDial({ scheduler, compositor }, {
        seat: () => ({ slot: 'host', name: 'host', code: text }),
        authority: () => true,
    })
    const source = { docId: 'pencils', sourceRev: 1 }
    const seat = { ...fork('host', text), source }
    const host = scheduler.hotSwapChild('host', seat, { deferStart: true })
    const index = indexWalkCursor(seat.code.ast)
    const cue = line => createSeatCueObserver(scheduler, 'host', source, resolveSelection(index, line))
    const path = name => scheduler.readScalar(name).value?.runs
    compositor.beginPlay()
    compositor.advance(0)
    function seek(ms) {
        compositor.scrubTo(ms)
        compositor.flush()
    }
    return { scheduler, compositor, host, path, seek, cue, dial }
}

const ring = `let A = (0,0)
let B
let M
let M.position - A.position = B.position - M.position
let ink = trace M origin
as B do
  speed 100
  arc (100/(2*pi)) 360
  fw 100
end`

test('pause keeps the equation visible without spending the trace', () => {
    const page = readFileSync(new URL('../../../scripts/play/rungs/half-again.plang', import.meta.url), 'utf8')
    const w = stage(page)
    const equation = w.cue(7)
    w.seek(1750)
    assert.equal(w.dial.read().pause(), true)
    const held = equation.read().spans
    assert.equal(held.length, 2)
    w.compositor.advance(3000)
    assert.deepEqual(equation.read().spans, held)
    assert.deepEqual(w.path('half'), [])
    assert.equal(w.dial.read().resume(), true)
    w.seek(3500)
    assert.notDeepEqual(equation.read().spans, held)
    w.compositor.dispose()
})

test('the missing bridge is absent from the cue and the pupil crosses it without ink', () => {
    const page = readFileSync(new URL('../../../scripts/play/rungs/missing-bridge.plang', import.meta.url), 'utf8')
    const w = stage(page)
    const cue = w.cue(page.split('\n').findIndex(line => line.includes('let track')) + 1)
    w.seek(3000)
    assert.equal(w.dial.read().pause(), true)
    assert.deepEqual(w.path('track'), [])
    assert.equal(cue.read().hasStrokes, false)
    assert.equal(w.dial.read().resume(), true)
    w.seek(4500)
    const strokes = [[[-120,-40,0],[0,-40,0]], [[0,40,0],[120,40,0]]]
    assert.deepEqual(w.path('track'), strokes)
    assert.deepEqual(cue.read().segments.map(({ from, to }) => [from, to]), strokes)
    w.seek(7250)
    const pupil = w.host.children.get('pupil')
    const [x,y] = w.scheduler.poseAt(pupil, 7250).position
    assert.equal(x, 0)
    assert.ok(-40 < y && y < 40)
    for (const [a,b] of w.compositor.visibleInkSegments()) assert.equal(a[1], b[1])
    w.compositor.dispose()
})

test('sill pause and repeated observation do not commit the live head; completed travel survives cadence', () => {
    const slow = stage(ring)
    const fast = stage(ring)
    const cue = fast.cue(5)
    fast.seek(300)
    assert.equal(fast.dial.read().pause(), true)
    for (const ms of [400, 600, 1800]) {
        fast.compositor.advance(ms)
        assert.equal(fast.dial.read().phase, 'paused')
        assert.equal(fast.compositor.playhead, 300)
        assert.deepEqual(fast.path('ink'), [])
        assert.equal(cue.read().hasStrokes, false)
    }
    assert.equal(fast.dial.read().resume(), true)
    for (let ms = 320; ms <= 2000; ms += 16) {
        fast.seek(ms)
        const segments = ms < 1000 ? 0 : ms < 2000 ? 48 : 49
        assert.equal(cue.read().segments.length, segments)
        assert.equal(fast.path('ink').flat().length, segments ? segments + 1 : 0)
    }
    slow.seek(2000)
    assert.deepEqual(slow.path('ink'), fast.path('ink'))
    assert.equal(fast.dial.read().phase, 'finished')
    assert.equal(fast.scheduler.readAcceptedTrace(['host','B']).pointCount, 50)
    assert.equal(fast.scheduler.readAcceptedTrace(['host','M']), null)
})

test('cutting the epoch, unlike pausing, deposits only the prefix and resumes the remainder', () => {
    const w = stage(ring)
    w.seek(250)
    assert.deepEqual(w.path('ink'), [])
    const b = w.host.children.get('B')
    assert.ok(w.scheduler.cutEpochAt(b, 250))
    const [prefix] = w.path('ink')
    assert.equal(prefix.length, 13)
    assert.deepEqual(prefix.at(-1), worldOf(w.host.children.get('M')))
    w.seek(2200)
    const [driver] = b.actorState.traceBuilder.materializeRuns()
    const [image] = w.path('ink')
    assert.equal(prefix.length, 13)
    assert.equal(image.length, driver.length)
    assert.ok(image.length > 49)
    driver.forEach(([x,y], i) => assert.ok(Math.hypot(image[i][0]-x/2, image[i][1]-y/2) < 1e-9))
})
test('selection follows the declaration onto translated paper; a saved cut does not', () => {
    const w = stage(`jmpto 10 0
let paper
jmpto 30 0
let P
let ink = trace P paper
as P do
  fw 10
end`)
    const cue = w.cue(5), saved = w.path('ink')
    const [from, to] = saved[0]
    assert.deepEqual(cue.read().segments, [{ from, to }])
    const s = w.scheduler
    assert.equal(s.requestMotion(w.host.children.get('paper'), at(20,5), s.motionRevision, 'world').kind, 'accept')
    assert.deepEqual(cue.read().segments, [{ from: [40,5,0], to: [50,5,0] }])
    assert.deepEqual(w.path('ink'), [[[40,5,0],[50,5,0]]])
    assert.deepEqual(saved, [[[30,0,0],[40,0,0]]])
})

test('a trammel pencil reads the admitted slide, independently of display cadence', () => {
    const text = readFileSync(new URL('../../../scripts/play/rungs/twin-trammel.plang', import.meta.url), 'utf8')
    const control = stage(text)
    const pens = text.replace('as A do', 'let ink = trace P\nlet tip = trace B\nas A do')
    const one = stage(pens), many = stage(pens)
    for (let ms = 50; ms < 5500; ms += 50) many.seek(ms)
    for (const w of [one, many, control]) {
        w.seek(5500)
        assert.deepEqual(w.scheduler.errors, [])
        assert.equal(w.scheduler.done, true)
    }
    for (const name of ['A','B','P','I','Q']) {
        const pos = w => worldOf(w.host.children.get(name))
        assert.deepEqual(pos(many), pos(control))
        assert.deepEqual(pos(one), pos(control))
    }
    for (const name of ['ink','tip']) {
        assert.deepEqual(many.path(name), one.path(name))
    }
    const [ellipse] = one.path('ink')
    assert.ok(ellipse.length > 4)
    for (const [x, y] of ellipse) assert.ok(Math.abs((x / 45) ** 2 + (y / 75) ** 2 - 1) < 1e-8)
    assert.equal(ellipse.filter(([x, y]) => Math.abs(x - 45) < 1e-8 && Math.abs(y) < 1e-8).length, 3)
    const [rail] = one.path('tip')
    assert.ok(rail.every(([, y, z]) => y === 0 && z === 0))
    const travel = rail.slice(1).reduce((sum, [x], i) => sum + Math.abs(x - rail[i][0]), 0)
    assert.ok(Math.abs(travel - 4 * (120 - Math.sqrt(120 ** 2 - 105 ** 2))) < 1e-8)
})

test('a lifted return separates both strokes even when the pencil comes back to the same place', () => {
    const rail = stage(`let B
jmpto 10 0
let M
let M.y = 0
let M.z = 0
let distance(B,M) = 10
let ink = trace M
as B do
  speed 12
  goto 0 -6
  jmpto 0 6
  goto 0 0
end`)
    rail.seek(2100)
    const bar = stage(ring.replace('  arc', '  fw 10\n  arc'))
    const driver = bar.host.children.get('B')
    driver.batch.style.down = false
    bar.seek(200)
    assert.equal(driver.inFlight.draw, false)
    driver.batch.style.down = true
    bar.seek(2200)
    for (const w of [rail, bar]) {
        const runs = w.path('ink')
        assert.equal(runs.length, 2)
        assert.ok(Math.abs(runs[0].at(-1)[0] - runs[1][0][0]) < 1e-8)
        w.compositor.dispose()
    }
})

test('a paper can send its own ink elsewhere without taking the attached trace cue with it', () => {
    const w = stage(`jmpto 10 0
as paper origin do
  fw 10
end
jmpto 30 0
let P
let line = trace P paper
as P do
  fw 10
end`)
    const [from, to] = w.path('line')[0]
    assert.deepEqual(w.cue(7).read().segments, [{ from, to }])
    assert.deepEqual(w.cue(3).read().segments, [{ from: [10,0,0], to: [20,0,0] }])
})

test('cut and project commute off the arc mesh, through either end of the bar', () => {
    for (const ms of [1, 137, 263, 499, 813, 999]) {
        const w = stage(ring.replace('as B do', 'let road = trace B origin\nas B do'))
        const driver = w.host.children.get('B')
        const follower = w.host.children.get('M')
        w.seek(ms)
        assert.ok(w.scheduler.cutEpochAt(ms === 263 ? driver : follower, ms))
        const check = () => {
            const [road] = w.path('road'), [ink] = w.path('ink')
            assert.deepEqual(road, (driver.batch ?? driver.actorState).traceBuilder.materializeRuns()[0])
            assert.equal(road.length, ink.length)
            road.forEach(([x,y], i) => assert.ok(Math.hypot(x/2-ink[i][0], y/2-ink[i][1]) < 1e-9, `${ms} ms: vertex ${i}`))
        }
        check()
        w.seek(2200)
        check()
        w.compositor.dispose()
    }
})

test('releasing one of two pencils leaves the other selected on the same sheet', () => {
    const w = stage(`let paper
let P
let a = trace P paper
let b = trace P paper
let a = 5
as P do
  fw 5
end`)
    assert.deepEqual(w.cue(3).read().segments, [])
    assert.deepEqual(w.cue(4).read().segments, [{ from: [0,0,0], to: [5,0,0] }])
    w.compositor.dispose()
})

const constrained = (law = '', observation = 'let ink = trace M') => stage(`let M
let M.distance = 50
let M.z = 0
${law}
color red
${observation}`)

function drag(w, x, y, ref = null) {
    const m = w.host.children.get('M')
    const answer = w.scheduler.requestMotion(m, at(x, y), w.scheduler.motionRevision, ref)
    assert.equal(answer.kind, 'accept')
    w.compositor.flush()
    return worldOf(m)
}

test('a sparse drag and the same drag without a pencil establish the same circle', () => {
    const seen = constrained(), unseen = constrained('', '')
    for (const [x,y] of [[0,50], [-50,0], [0,-50], [50,0]]) {
        assert.deepEqual(drag(seen,x,y), drag(unseen,x,y))
        assert.equal(seen.scheduler.motionRevision, unseen.scheduler.motionRevision)
    }
    const [ring] = seen.path('ink')
    assert.ok(ring.length > 30)
    assert.deepEqual(ring[0], ring.at(-1))
    for (const [i,p] of ring.entries()) {
        assert.ok(Math.abs(Math.hypot(...p) - 50) < 1e-9)
        if (i) {
            const prev = ring[i-1]
            assert.ok(prev[0]*p[1] - prev[1]*p[0] > 0)
            assert.ok(Math.hypot(p[0]-prev[0],p[1]-prev[1]) < 7)
        }
    }
    seen.compositor.dispose()
    unseen.compositor.dispose()
})

test('the only allowed arc can be longer than a half turn', () => {
    const w = constrained('let M.x >= -30')
    drag(w, -30, 40, 'world')
    const first = w.path('ink')[0]
    drag(w, -30, -40, 'world')
    const suffix = w.path('ink')[0].slice(first.length)
    assert.ok(suffix.some(p => p[0] > 49))
    assert.ok(suffix.every(p => p[0] >= -30-1e-8 && Math.abs(Math.hypot(...p)-50) < 1e-8))
    assert.ok(first.every(p => p[1] >= -1e-9))
    w.compositor.dispose()
})

test('two isolated choices leave point visits, never an intervening cue span', () => {
    const w = constrained('let M.x = 30')
    const cue = w.cue(6)
    const up = [30,40,0], down = [30,-40,0]
    assert.deepEqual(w.path('ink'), [])
    drag(w, 30, -40)
    const saved = w.path('ink')
    const cut = w.scheduler.readScalar('ink').value
    assert.deepEqual([...visits(cut)].map(v => v.start), [true,true])
    assert.equal(incidence(cut, up), true)
    assert.equal(incidence(cut, [30,0,0]), false)
    assert.deepEqual(saved, [[up],[down]])
    drag(w, 30, -40)
    assert.deepEqual(w.path('ink'), saved)
    drag(w, 30, 40)
    assert.deepEqual(w.path('ink'), [[up],[down],[up]])
    assert.deepEqual(saved, [[up],[down]])
    const reading = cue.read()
    assert.equal(reading.hasStrokes, true)
    assert.deepEqual(reading.segments, [up,down,up].map(p => ({ from: p, to: p })))
    w.compositor.dispose()
})

for (const discrete of [false, true]) {
    test(`a midpoint observes its handle's ${discrete ? 'isolated visits' : 'arc'} without a pencil on the handle`, () => {
        const w = stage(`let A = (0,0)
let M
let distance(A,M) = 50
let M.z = 0
${discrete ? 'let M.x = 30' : ''}
let Q
let Q.position - A.position = M.position - Q.position
let small = trace Q`)
        drag(w, 30, -40)
        const runs = w.path('small')
        if (discrete) assert.deepEqual(runs, [[[15,20,0]],[[15,-20,0]]])
        else {
            assert.equal(runs.length, 1)
            assert.ok(runs[0].length > 10)
            for (const p of runs[0]) assert.ok(Math.abs(Math.hypot(...p)-25) < 1e-9)
        }
        w.compositor.dispose()
    })
}

test('the hand rung keeps the same two projections with a named or anonymous pencil', () => {
    const text = readFileSync(new URL('../../../scripts/play/rungs/trace-hand.plang', import.meta.url), 'utf8')
    for (const code of [text, text.replace('let rim = ', '')]) {
        const w = stage(code)
        drag(w, 0, 50)
        const [run] = w.path('half')
        assert.ok(run.length > 10)
        const line = code.split('\n').findIndex(s => s.endsWith('trace M')) + 1
        const red = w.cue(line).read().segments
        assert.equal(red.length, run.length - 1)
        for (const [i, edge] of red.entries()) {
            assert.ok(Math.hypot(...edge.to.map((x, j) => x - 2 * run[i + 1][j])) < 1e-10)
        }
        w.compositor.dispose()
    }
})
