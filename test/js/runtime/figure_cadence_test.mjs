// Logical waits reveal drawing; CPU preemption must not replace an accepted picture.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { LineMaterial } from '../../../assets/js/utils/three-addons/lines/LineMaterial.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { createPacer } from '../../../assets/js/turtling/pacer.js'
import { at, buildWorld, fork, worldOf } from '../laws/harness.mjs'

// A deterministic work clock: cadence is asserted logically, not decided by wall time.
// Wall-time performance belongs in the probes. (id:render-construction-cadence)
function display(source, { scheduler = buildWorld({ capacity: 512, clock: () => 0 }), pacer } = {}) {
    const host = scheduler.hotSwapChild('host', {
        ...fork('host', source), source: { docId: 'host', sourceRev: 1 },
    })
    const scene = new Group(), ink = new LineMaterial({ vertexColors: true })
    ink._cached = true
    const compositor = createCompositor(scheduler, {
        scene, camera: { position: new Vector3(0, 0, 1000) },
        materials: { getInk: () => ink }, requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), pacer, createText: () => { throw Error('fixture has no labels') } })
    const segments = () => {
        let n = 0
        scene.traverse(obj => { n += obj.geometry?.instanceCount || 0 })
        return n
    }
    return { scheduler, host, compositor, segments }
}

const waited = 'draw r n do\n fw n\n wait 0.1\n fw n\nend\nlet F = r 2'

test('a waited figure displays its first step while sleeping, then its second step when due', () => {
    const r = display(waited), F = r.host.children.get('F')
    r.compositor.advance(0)
    assert.equal(F.done, false)
    assert.equal(F.resumeAt, 100)
    assert.equal(r.segments(), 1, 'first ink must not wait for the entire recipe to finish')
    r.compositor.advance(32)
    assert.equal(r.segments(), 1, 'a display pump must not fast-forward a logical wait')
    r.compositor.advance(64)
    assert.equal(r.segments(), 1)
    r.compositor.advance(100)
    assert.equal(F.done, true)
    assert.equal(r.segments(), 2)
})

test('an ordinary process still draws incrementally and sleeps on the same clock', () => {
    const r = display('fw 2\nwait 0.1\nfw 2')
    r.compositor.advance(0)
    assert.equal(r.segments(), 1)
    r.compositor.advance(32)
    r.compositor.advance(64)
    assert.equal(r.segments(), 1)
    r.compositor.advance(100)
    assert.equal(r.segments(), 2)
})

test('a wait-free orbit draws the growing parent and the current circle before replacement', () => {
    const scheduler = buildWorld({ clock: () => 0, strokeMax: 512, breathEvery: 512, trace: true })
    const pacer = createPacer({ startMs: -1, minMs: -1, maxMs: -1 })
    const r = scheduler.withSlice(-1, () => display(`as circle do
  loop 4 do
    fw 10
    rt 1
    as circling do
      loop 360 do
        fw 3
        rt 1
      end
    end
  end
end`, { scheduler, pacer }))
    const outer = r.host.children.get('circle')
    const inner = outer.children.get('circling')
    const visible = frame => r.compositor.probeLayerFor(frame.id)?.trails[0]?.geomInstanceCount
    for (let n = 1; n <= 4; n++) {
        r.compositor.advance(16 * n)
        assert.equal(r.compositor.playhead, 0)
        assert.equal(visible(outer), n)
        assert.equal(visible(inner), 360)
        assert.equal((outer.batch ?? outer.actorState).cueLedger.segmentCount, n)
        assert.equal(inner.actorState.cueLedger.segmentCount, 360)
        assert.equal(r.segments(), 360 + n)
        if (n < 4) assert.equal(scheduler.done, false)
    }
    assert.equal(scheduler.done, true)
    assert.equal(scheduler.stock.resident, 364)
    assert.deepEqual(scheduler.errors, [])
})

test('a respawned circle and its parent reach the same wait across silent breaths', () => {
    const scheduler = buildWorld({ clock: () => 0, strokeMax: 512, breathEvery: 512, trace: true })
    const pacer = createPacer({ startMs: -1, minMs: -1, maxMs: -1 })
    const r = display(`as charge do
  loop 5 do
    fw 1
    rt 1
    as spear do
      loop 360 do
        fw 1
        lt 1
      end
    end
    wait 1/15
  end
end`, { scheduler, pacer })
    const charge = r.host.children.get('charge')
    const spear = charge.children.get('spear')
    for (let step = 0; step < 5; step++) {
        const t = Math.ceil(step * 1000 / 15)
        r.compositor.advance(t)
        assert.equal(r.compositor.playhead, t)
        assert.equal(spear.lastEventAt, spear.logicalBirth)
        assert.equal(r.segments(), 360 + step + 1)
        assert.equal(scheduler.isSettledThrough(t), true)
    }
})

test('a silent walk cannot borrow an unbounded frame while looking for ink', () => {
    let work = 0
    const scheduler = buildWorld({ clock: () => ++work, breathEvery: 8 })
    const pacer = createPacer({ startMs: 1, minMs: 1, maxMs: 1 })
    const r = display('wait 0.1\nloop 5000 do\n rt 1\nend', { scheduler, pacer })
    r.compositor.advance(0)
    r.compositor.advance(100)
    assert.equal(r.host.suspension.kind, 'breath')
    assert.ok(r.host.batch.reductions < 64 * 8)
})

test('a waited polar cardioid exposes each successive chord before completion', () => {
    const r = display(`as curve do
  loop 360 do
    let th = count + 1
    let r = 40 * (1 - cos(th))
    goto r * cos(th) r * sin(th)
    wait 1/20
  end
end`)
    for (const t of [0, 50, 100, 150, 200]) {
        r.compositor.advance(t)
        assert.equal(r.segments(), 1 + t / 50)
        assert.equal(r.scheduler.done, false)
    }
})

test('a recursive animation reveals each waited step without needing done', () => {
    const r = display('draw r n do\n fw n\n wait 0.01\n r n\nend\nlet F = r 1')
    r.compositor.advance(0)
    assert.equal(r.segments(), 1)
    r.compositor.advance(10)
    assert.equal(r.segments(), 2)
    r.compositor.advance(20)
    assert.equal(r.segments(), 3)
    assert.equal(r.host.children.get('F').done, false)
})

test('a waited child reveals ink even when its enclosing figure has ended its own body', () => {
    const r = display('draw r n do\n as kid do\n  fw n\n  wait 0.1\n  fw n\n end\nend\nlet F = r 2')
    r.compositor.advance(0)
    assert.equal(r.host.children.get('F').done, true)
    assert.equal(r.host.children.get('F').children.get('kid').done, false)
    assert.equal(r.segments(), 1)
    r.compositor.advance(32)
    r.compositor.advance(64)
    r.compositor.advance(100)
    assert.equal(r.segments(), 2)
})

test('the unit-circle recipe reveals one triangle per authored second', () => {
    const r = display(`draw tri theta hyp inc do
 when inc>0 do
  beColour darkorange
  fw cos[theta]*hyp
  lt 90
  beColour red
  fw sin[theta]*hyp
  lt 90+theta
  beColour blue
  fw hyp
  lt 180-theta
  wait 1
  tri theta+10 hyp inc-10
 end
end
let X
let X.distance=5
let X.z=0
let circle=tri 10 5 350-X.bearing`)
    r.compositor.advance(0)
    assert.equal(r.segments(), 3)
    for (let t = 16; t < 1000; t += 16) r.compositor.advance(t)
    assert.equal(r.segments(), 3, 'wait 1 must preserve the first triangle for a second')
    r.compositor.advance(1000)
    assert.equal(r.segments(), 6)
    assert.equal(r.host.children.get('circle').done, false)
})

test('a restarted figure exposes its incremental new ink', () => {
    // F draws `size` paths, then waits; size reads the moving point X. Moving X
    // changes F's captured question, so the same slot begins a NEW run. The first
    // frame of that run must already show its own ink: a restart starts a new
    // drawing, it does not hold the previous picture. (id:render-construction-cadence)
    const r = display(`draw r n do
 loop n do
  fw 1
 end
 wait n
 fw n
end
let X
let size=X.x+1
let F=r size`)
    const F = r.host.children.get('F'), X = r.host.children.get('X')
    r.compositor.advance(0)
    assert.equal(r.segments(), 1)
    r.compositor.advance(1000)
    assert.equal(F.done, true)
    assert.equal(r.segments(), 2)
    const run = F.runIncarnation
    assert.equal(r.scheduler.requestMotion(X,
        { rotation: SE3.identity().rotation, position: [4, 0, 0] }, r.scheduler.motionRevision, 'world').kind, 'accept')
    r.compositor.advance(1001)
    assert.ok(F.runIncarnation > run, 'the new question starts a fresh run')
    assert.equal(F.done, false, 'the restarted run is still drawing')
    assert.equal(r.segments(), 5, 'the restarted drawing is visible before it finishes')
})

test('with budget left, the display pump follows a dependent stop before the next hand sample', () => {
    const { scheduler, host, compositor } = display(`let U
let A
let D
let D.x >= U.x - A.x - 2
let D.x <= U.x - A.x + 2
let A.x = U.x/2`)
    compositor.advance(0)
    const { U, D } = Object.fromEntries(host.children)
    const positions = [12, 24, 12, 0].map((x, i) => {
        assert.equal(scheduler.requestMotion(U, at(x), scheduler.motionRevision).kind, 'accept')
        compositor.advance(16 * (i + 1))
        return worldOf(D)[0]
    })
    assert.deepEqual(positions, [4, 10, 8, 2])
})

test('a spent slice is crossed to the display cut: an instant lands whole, never a prefix', () => {
    // A zero-millisecond quantum is spent before the first tick, and breathEvery 4
    // parks the walk mid-instant. The display must still show the whole authored
    // instant, never a prefix: a prefix of a value is a broken figure, not a slow one.
    // (id:render-construction-cadence-wait-regression)
    const scheduler = buildWorld({ capacity: 512, breathEvery: 4, clock: () => 0 })
    const r = display(`draw r n do
 loop n do
  fw 4
 end
 wait 1
 r n
end
let F = r 40`, { scheduler, pacer: createPacer({ startMs: -1, minMs: -1, maxMs: -1 }) })
    r.compositor.advance(0)
    const F = r.host.children.get('F')
    assert.equal(r.segments(), 40, 'the first instant is whole')
    for (let t = 16; t <= 1008; t += 16) r.compositor.advance(t)
    assert.equal(r.segments(), 80, 'the second instant lands whole across a spent slice')
    assert.equal(F.done, false, 'and the figure is still drawing')
})
