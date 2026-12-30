import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, fork, worldOf } from '../laws/harness.mjs'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { incidence, visits } from '../../../assets/js/turtling/geometry.js'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { projectionAt } from '../../../assets/js/turtling/sheet.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { createDial } from '../../../assets/js/hooks/shell/dial.js'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/hooks/shell/walk-cursor.js'

function stage(text, { camera = { position: new Vector3(0, 0, 1000) }, ...options } = {}) {
    const scheduler = buildWorld({ trace: true, clock: () => 0, capacity: 512 })
    const scene = new Group()
    const compositor = createCompositor(scheduler, {
        scene, camera,
        materials: createMaterialCache(), requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText: () => new Group(), ...options })
    const dial = createDial({ scheduler, compositor }, {
        seat: () => ({ slot: 'host', name: 'host', code: text }),
        authority: () => true,
    })
    const source = { docId: 'pencils', sourceRev: 1 }
    const seat = { ...fork('host', text), source }
    if (options.createHead) seat.style.showTurtle = 10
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

test('a midpoint visit cannot change the drawing left by equal endpoints', t => {
    for (const visit of [false, true]) {
        const w = stage('let B\nlet d = B.x*(10-B.x)\nlet V = [80,d,0]\nas B do\n speed 10\n fw 10\nend\nwait 2')
        t.after(() => w.compositor.dispose())
        const cue = w.cue(3)
        const check = y => {
            assert.equal(w.scheduler.readScalar('d').value, y)
            assert.equal(w.compositor.vectorNames()[0].to[1], y)
            assert.equal(cue.read().segments[0].to[1], y)
        }
        check(0)
        if (visit) {
            w.seek(500)
            check(25)
        }
        w.seek(1000)
        check(0)
        w.compositor.flush()
        check(0)
    }
})

test('replacing a coefficient changes a moving drawing even when both resting values are zero', t => {
    const w = stage('let B\nlet k = 2\nlet V = [80,k*B.x,0]\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    const cue = w.cue(3)
    const check = y => {
        assert.equal(w.scheduler.readScalar('V').value[1], y)
        assert.equal(w.compositor.vectorNames()[0].to[1], y)
        assert.equal(cue.read().segments[0].to[1], y)
    }
    w.seek(800)
    check(16)
    w.scheduler.bindings.bindStatic(w.host, 'k', 3)
    check(24)
    w.compositor.flush()
    check(24)
})
test('a pole hides only the undefined arrow; a finite sample on either side recovers it', t => {
    const w = stage('let B\nlet V = [80,10/(B.x-5),0]\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    const cue = w.cue(2)
    const check = y => {
        const arrow = cue.read({ at: w.compositor.observedAt }).segments
        assert.equal(w.compositor.vectorNames().length, y == null ? 0 : 1)
        assert.equal(arrow.length, y == null ? 0 : 1)
        if (y != null) {
            assert.equal(w.compositor.vectorNames()[0].to[1], y)
            assert.equal(arrow[0].to[1], y)
        }
    }
    w.seek(400)
    check(-10)
    w.seek(500)
    assert.equal(w.scheduler.readScalar('V').value[1], Infinity)
    check(null)
    w.seek(600)
    check(10)
    assert.ok(w.compositor.hold({ id: 55, witness: () => true }))
    for (const [at, y] of [[500, null], [400, -10], [500, null]]) {
        assert.ok(w.compositor.seekTo(at, { quiet: true, lease: 55 }))
        check(y)
    }
})

test('a held room can be shown for sixty frames without changing paper or losing its proof', t => {
    const w = stage('let B\nlet V = [80,B.x,0]\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    w.seek(800)
    w.compositor.setHeld(true)
    const cue = w.cue(2)
    const proof = w.scheduler.admitObservation(200, 800)
    const version = w.host.sheet.version
    const reads = w.scheduler.root._readouts
    const sample = reads.sample.bind(reads)
    let count = 0
    reads.sample = id => { count++; return sample(id) }
    for (let i = 0; i < 60; i++) {
        w.compositor.advance(1000 + i * 16)
        assert.equal(cue.read().segments[0].to[1], 8)
        assert.equal(w.compositor.vectorNames()[0].to[1], 8)
    }
    assert.equal(count, 0)
    assert.equal(w.host.sheet.version, version)
    assert.ok(proof.covers(200))
})

test('one failing expression cannot freeze its neighbor or swallow a delivered beat', t => {
    const beats = []
    const w = stage('let B\nlet V = [80,B.x,0]\nlet W = [90,B.x,0]\nas B do\n speed 10\n fw 10\nend\nwait 2', {
        onBeat: event => beats.push(event),
    })
    t.after(() => w.compositor.dispose())
    w.seek(300)
    const { scheduler, compositor, host } = w
    const beat = { type: 'beat', line: 72 }
    assert.ok(host.channel.put(beat))
    const reads = scheduler.root._readouts
    const sample = reads.sample.bind(reads)
    const logged = t.mock.method(console, 'error', () => {})
    const bad = reads.varyingDrives(d => d.spec.name === 'W', () => true)[0].id
    reads.sample = id => {
        if (id === bad) throw Error('draw failed')
        return sample(id)
    }
    const good = w.cue(2), broken = w.cue(3)
    try {
        compositor.seekTo(600)
        assert.equal(beats.filter(event => event.line === 72).length, 1)
        assert.deepEqual(compositor.vectorNames().map(v => v.to), [[80, 6, 0]])
        assert.equal(good.read().segments[0].to[1], 6)
        assert.equal(broken.read().segments.length, 0)
        assert.equal(logged.mock.callCount(), 1)
        assert.match(logged.mock.calls[0].arguments.at(-1).message, /draw failed/)
    } finally {
        reads.sample = sample
    }
    compositor.seekTo(700)
    assert.equal(compositor.vectorNames().length, 2)
    assert.equal(broken.read().segments[0].to[1], 7)
    assert.equal(beats.filter(event => event.line === 72).length, 1)
})
test('a shared sample does not lend out the path or the arrow for editing', t => {
    const w = stage('let B\nlet V = [80,B.x,0]\nlet P = path((0,0),(80,B.x))\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    w.seek(800)
    const cue = w.cue(3)
    const { marks } = projectionAt(w.scheduler, 800)
    const entries = marks.get(w.host)
    assert.equal(marks.clear, undefined)
    assert.equal(entries.clear, undefined)
    const path = [...entries.values()].find(m => m.name === 'P')
    assert.throws(() => { entries.get('vector:V').to[1] = 44 }, TypeError)
    assert.throws(() => { path.runs[0][1][1] = 44 }, TypeError)
    assert.equal(w.path('P')[0][1][1], 8)
    assert.equal(cue.read().segments[0].to[1], 8)
    assert.equal(w.compositor.vectorNames()[0].to[1], 8)
})
test('a hosted path belongs to its writer even when its paper has an unrelated moving arrow', t => {
    const w = stage('let K\nlet V = [80,K.x,0]\nas K do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    const s = w.scheduler
    const source = { docId: 'writer', sourceRev: 1 }
    const seat = { ...fork('writer', 'as pen host do\n let S = path((0,0),(10,0))\n wait 0.5\n let S = path((0,0),(20,0))\n wait 2\nend'), source }
    const writer = s.hotSwapChild('writer', seat, { fresh: true, deferStart: true })
    const cue = line => createSeatCueObserver(s, 'writer', source, resolveSelection(indexWalkCursor(seat.code.ast), line))
    const first = cue(2), next = cue(4)
    w.seek(200)
    const reading = first.read()
    assert.deepEqual(reading.segments, [{ from: [0, 0, 0], to: [10, 0, 0] }])
    w.seek(400)
    assert.equal(first.read(), reading)
    w.seek(800)
    assert.deepEqual(first.read().segments, [])
    assert.deepEqual(next.read().segments, [{ from: [0, 0, 0], to: [20, 0, 0] }])
    const pen = writer.children.get('pen')
    assert.equal(pen.batch.cueSinks.get(w.host), 1)
    s.bindings.bindStatic(pen, 'S', 3)
    assert.equal(pen.batch.cueSinks.has(w.host), false)
    assert.deepEqual(next.read().segments, [])
})

test('starting a run on a receiver does not erase a different writer’s standing trace', t => {
    const w = stage('let paper\nlet A\nlet ink = trace A paper\nas A do\n fw 10\nend\nwait 0.1\nas paper do\n wait 1\n erase\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    const cue = w.cue(3)
    w.seek(50)
    const before = cue.read().segments
    assert.equal(before.length, 1)
    w.seek(500)
    assert.deepEqual(cue.read().segments, before)
    w.seek(1200)
    assert.deepEqual(cue.read().segments, [])
    assert.equal(w.path('ink').length, 1)
})
test('an offscreen cue read cannot evict the displayed sample', t => {
    const w = stage('let B\nlet V = [80,B.x,0]\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    w.seek(800)
    const cue = w.cue(2)
    assert.ok(w.compositor.hold({ id: 7, witness: () => true }))
    assert.ok(w.compositor.seekTo(500, { lease: 7, quiet: true }))
    const displayed = projectionAt(w.scheduler, 500)
    const reads = w.scheduler.root._readouts
    const sample = reads.sample.bind(reads)
    let count = 0
    reads.sample = id => { count++; return sample(id) }
    for (const ms of [300, 400, 200]) {
        assert.equal(cue.read({ at: ms }).segments[0].to[1], ms / 100)
        assert.equal(w.compositor.vectorNames()[0].to[1], 5)
        assert.equal(projectionAt(w.scheduler, 500), displayed)
    }
    assert.equal(count, 3)
})
test('a window belongs to one world, not to anyone reporting the same time', t => {
    const source = 'let B\nlet V = [80,B.x,0]\nas B do\n speed 10\n fw 10\nend\nwait 2'
    const left = stage(source), right = stage(source)
    for (const w of [left, right]) {
        t.after(() => w.compositor.dispose())
        w.seek(800)
        assert.ok(w.compositor.hold({ id: 17, witness: () => true }))
        assert.ok(w.compositor.seekTo(300, { quiet: true, lease: 17 }))
    }
    const local = left.compositor.observation
    for (const observation of [right.compositor.observation, { ...local }, local]) {
        const cue = left.cue(2)
        assert.deepEqual(cue.read({ at: 300, observation }).segments[0].to, [80, 3, 0])
        assert.equal(left.compositor.observation, local)
    }
})
test('a historical vector, its cue and a moving tip share a sample without writing the actor', t => {
    const w = stage('let B\nlet V = [80,B.x,0]\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    const { compositor, host } = w
    w.seek(800)
    const cue = w.cue(2)
    const revision = host.sheet.version
    const mark = host.sheet.marks.get('vector:V')
    const check = x => {
        assert.equal(compositor.observedAt, x * 100)
        assert.deepEqual(compositor.vectorNames()[0].to, [80, x, 0])
        assert.deepEqual(compositor.visibleInkSegments().at(-1)[1], [x, 0, 0])
        assert.deepEqual(cue.read({ at: compositor.observedAt }).segments[0].to, [80, x, 0])
        assert.equal(host.sheet.version, revision)
        assert.equal(host.sheet.marks.get('vector:V'), mark)
        assert.deepEqual(mark.to, [80, 0, 0])
    }
    check(8)
    let standing = true
    assert.ok(compositor.hold({ id: 5, witness: () => standing }))
    for (const at of [200, 600, 200]) {
        assert.ok(compositor.seekTo(at, { quiet: true, lease: 5 }))
        check(at / 100)
    }
    standing = false
    check(8)
    compositor.flush()
    assert.deepEqual(compositor.vectorNames()[0].to, [80, 8, 0])
})

test('ending the last flight retires its projected marks before and after a flush', t => {
    const w = stage('let B\nlet V = [80,B.x,0]\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    const { compositor, host, scheduler } = w
    w.seek(800)
    assert.ok(compositor.hold({ id: 5, witness: () => true }))
    assert.ok(compositor.seekTo(200, { quiet: true, lease: 5 }))
    scheduler.splitFlow(host.children.get('B'), 800)
    assert.equal(scheduler.hasInFlight(), false)
    assert.deepEqual(compositor.vectorNames()[0].to, [80, 8, 0])
    compositor.flush()
    assert.deepEqual(compositor.vectorNames()[0].to, [80, 8, 0])
})

test('historical path and cue project the same scalar without overwriting the paper', t => {
    const w = stage('let B\nlet d = B.x\nlet V = path((0,0),(d,10))\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    const { compositor, host } = w
    w.seek(800)
    const cue = w.cue(3)
    const revision = host.sheet.version
    const check = x => {
        assert.deepEqual(cue.read({ at: compositor.observedAt }).segments[0].to, [x, 10, 0])
        const geometry = [...compositor.inkLayersOf(new Set([host]))]
            .map(mesh => mesh.geometry?.attributes?.instanceEnd).find(end => end?.getY(0) === 10)
        assert.equal(geometry.getX(0), x)
        assert.equal(host.sheet.version, revision)
    }
    check(8)
    let standing = true
    compositor.hold({ id: 5, witness: () => standing })
    assert.ok(compositor.seekTo(200, { lease: 5, quiet: true }))
    check(2)
    standing = false
    check(8)
})

test('a sampled head cannot pan the causal camera and its last flight can end before flush', t => {
    const target = new Vector3()
    const w = stage('speed 10\nfw 10', {
        camera: { desire: 'pan', position: new Vector3(0, 0, 1000) },
        controls: { target },
        focus: { isFocused: () => true },
        createHead(group) {
            const turtleGroup = new Group()
            group.add(turtleGroup)
            return {
                turtleGroup, scale() {}, show() {}, hide() {},
                position: () => turtleGroup.position,
                update: position => turtleGroup.position.fromArray(position),
            }
        },
    })
    t.after(() => w.compositor.dispose())
    const { compositor, host, scheduler } = w
    const x = () => compositor.probeLayers().find(layer => layer.id === host.id).headLocal[0]
    w.seek(800)
    assert.equal(x(), 8)
    assert.equal(target.x, 8)
    compositor.hold({ id: 5, witness: () => true })
    assert.ok(compositor.seekTo(200, { quiet: true, lease: 5 }))
    assert.equal(x(), 2)
    assert.equal(target.x, 8)
    scheduler.splitFlow(host, 800)
    assert.equal(x(), 8)
    assert.equal(compositor.visibleInkSegments().length, 0)
})

test('a removed seat cannot leave a projected layer available to the next renderer', t => {
    const w = stage('speed 10\nfw 10')
    t.after(() => w.compositor.dispose())
    w.seek(800)
    w.compositor.hold({ id: 5, witness: () => true })
    assert.ok(w.compositor.seekTo(200, { quiet: true, lease: 5 }))
    assert.ok(w.compositor.probeLayerFor(w.host.id))
    w.scheduler.removeChild('host')
    assert.equal(w.compositor.probeLayerFor(w.host.id), null)
})

test('erase withdraws the drawing, not the variable, even when time or another actor moves', t => {
    for (const moving of [false, true]) {
        const w = stage(['let B', 'let V = [80,B.x,0]', 'let P = path((0,0),(3,4))',
            'wait 0.1', 'erase', ...(moving ? ['as B do', ' speed 10', ' fw 10', 'end'] : []), 'wait 2'].join('\n'))
        t.after(() => w.compositor.dispose())
        const cue = w.cue(2)
        assert.equal(w.compositor.vectorNames().length, 1)
        w.seek(800)
        assert.equal(w.scheduler.readScalar('V').kind, 'value')
        assert.equal(w.scheduler.readScalar('P').kind, 'value')
        assert.equal(w.compositor.vectorNames().length, 0)
        w.compositor.hold({ id: 7, witness: () => true })
        assert.ok(w.compositor.seekTo(200, { lease: 7, quiet: true }))
        assert.deepEqual(w.compositor.vectorNames(), [])
        assert.deepEqual(cue.read({ at: 200 }).segments, [])
        assert.equal(w.compositor.probeLayerFor(w.host.id).children.length, 0)
    }
})

test('an accepted hand move at unchanged time is visible without draining the paper', t => {
    const w = stage('let B\nlet V = [80,B.x,0]\nwait 2')
    t.after(() => w.compositor.dispose())
    w.seek(800)
    const { scheduler, compositor, host } = w
    compositor.setHeld(true)
    const cue = w.cue(2)
    const seen = []
    scheduler.onAcceptedChange(() => seen.push([compositor.vectorNames()[0].to, cue.read().segments[0].to]))
    host.channel.put({ type: 'beat' })
    assert.equal(scheduler.proposePlace(['host', 'B'], [7, 0, 0], scheduler.motionRevision).kind, 'accept')
    assert.deepEqual(seen, [[[80, 7, 0], [80, 7, 0]]])
    assert.equal(host.channel.length, 1)
})

test('a scheduler step is visible to cue and stage before delivery, without taking paper', t => {
    const w = stage('let B\nlet V = [80,B.x,0]\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    w.seek(800)
    const cue = w.cue(2)
    w.scheduler.tick(950)
    const before = w.host.sheet.version
    assert.equal(cue.read().segments[0].to[1], 9.5)
    assert.equal(w.compositor.vectorNames()[0].to[1], 9.5)
    assert.equal(w.host.sheet.version, before)
    w.compositor.flush()
    assert.equal(w.compositor.vectorNames()[0].to[1], 9.5)
})
test('a receipt combines the new hand pose and the moving neighbor at the same instant', t => {
    const w = stage('let A\nlet B\nlet V = [A.x,B.x,0]\nas B do\n speed 10\n fw 10\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    w.seek(800)
    const cue = w.cue(3)
    const { scheduler: s, compositor: c } = w
    const seen = []
    s.onAcceptedChange(() => seen.push([s.readScalar('V').value, c.vectorNames()[0].to, cue.read().segments[0].to]))
    assert.equal(s.proposePlace(['host', 'A'], [7, 0, 0], s.motionRevision).kind, 'accept')
    assert.deepEqual(seen, [[[7, 8, 0], [7, 8, 0], [7, 8, 0]]])
    c.flush()
    assert.deepEqual(c.vectorNames()[0].to, [7, 8, 0])
})

test('delivery samples only varying drawings and never once per unrelated tick', t => {
    const w = stage('let B\nlet V = [80,B.x,0]\nlet W = [80,12,0]\nas B do\n speed 10\n fw 10\nend\nas A do\n loop 10 do\n wait 0.01\n fw 1\n end\nend\nwait 2')
    t.after(() => w.compositor.dispose())
    w.seek(0)
    const reads = w.scheduler.root._readouts
    const sample = reads.sample.bind(reads)
    let count = 0
    reads.sample = id => { count++; return sample(id) }
    const cue = w.cue(2)
    w.seek(200)
    for (let i = 0; i < 20; i++) {
        assert.equal(cue.read().segments[0].to[1], 2)
        w.compositor.vectorNames()
    }
    assert.equal(count, 1)
    assert.deepEqual(w.compositor.vectorNames().find(v => v.name === 'V').to, [80, 2, 0])
})
test('time alone does not resample stationary vectors', t => {
    const w = stage('let B\nlet V = [80,B.x,0]\nwait 2')
    t.after(() => w.compositor.dispose())
    w.seek(800)
    w.compositor.hold({ id: 7, witness: () => true })
    const reads = w.scheduler.root._readouts
    const sample = reads.sample.bind(reads)
    let count = 0
    reads.sample = id => { count++; return sample(id) }
    for (const at of [300, 200, 400]) {
        assert.ok(w.compositor.seekTo(at, { lease: 7, quiet: true }))
        assert.deepEqual(w.compositor.vectorNames()[0].to, [80, 0, 0])
    }
    assert.equal(count, 0)
})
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
    driver.batch.pen.down = false
    bar.seek(200)
    assert.equal(driver.inFlight.draw, false)
    driver.batch.pen.down = true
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
