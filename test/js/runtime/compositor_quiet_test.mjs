import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { Sheet } from '../../../assets/js/turtling/sheet.js'
import { worldProgress } from '../../../assets/js/turtling/vitals.js'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { buildWorld, fork } from '../laws/harness.mjs'

const stage = () => ({
    scene: new Group(), camera: { position: new Vector3(0, 0, 1000) }, materials: createMaterialCache(),
    requestRender() {}, viewOffset: () => SE3.identity(),
})

function rig(source, opts = {}, presentation = {}) {
    const scheduler = buildWorld(opts)
    const compositor = createCompositor(scheduler, stage(), {
        focus: createFocus(scheduler),
        ...presentation,
        createText() { throw Error('fixture has no labels') },
    })
    const seat = scheduler.root.children.get('A')
    scheduler.hotSwapChild('A', fork('A', source))
    return { scheduler, compositor, seat: seat ?? scheduler.root.children.get('A') }
}

function waiting(t, source = 'wait 12\njmp 4', presentation) {
    const run = rig(source, { clock: () => 0 }, presentation)
    t.after(() => run.compositor.dispose())
    run.compositor.flush()
    run.compositor.advance(0)
    return run
}

test('clock-only service crosses long waits without rebasing, draining or passing the next turn', t => {
    const passes = []
    const { scheduler:s, compositor:c, seat } = waiting(t, undefined, { onPass: done => passes.push(done) })
    const prior = passes.length
    const drains = s.readouts.stats().drains
    const scans = t.mock.method(s.root._registry, 'values')
    for (let ms=100; ms<12000; ms+=100) {
        assert.equal(c.advanceWait(ms),true)
        assert.equal(c.observedAt,ms)
        assert.equal(s.time.current,ms)
        assert.equal(s.time.horizon,ms)
        assert.equal(s.time.frontier,0)
    }
    assert.equal(passes.length-prior,119)
    assert.equal(s.readouts.stats().drains,drains)
    assert.equal(scans.mock.callCount(), 1)
    assert.equal(c.advanceWait(12000),false)
    assert.equal(s.time.current,11900)
    assert.deepEqual(seat.transform.deref().position,[0,0,0])
    c.advance(12000)
    assert.deepEqual(seat.transform.deref().position,[4,0,0])
    assert.equal(s.done,true)
    assert.equal(s.time.frontier,12000)
    assert.equal(passes.at(-1),true)
})

test('a previously quiet participant can contradict the next pulse without changing the picture', t => {
    const { scheduler:s, compositor:c, seat } = waiting(t, 'let P\nwait 12')
    const p = seat.children.get('P')
    let wall = 1
    for (const [frame, key, value] of [
        [p, 'midInstant', true],
        [p, 'suspension', { kind:'mail' }],
        [p, 'inFlight', { t1:1000 }],
        [p, 'compareOwed', true],
        [p, 'done', false],
        [seat, 'resumeAt', 1],
    ]) {
        const prior = frame[key]
        assert.ok(c.advanceWait(wall))
        frame[key] = value
        assert.equal(c.advanceWait(wall + 1), false, key)
        assert.equal(s.time.current, wall)
        assert.equal(s.time.horizon, wall)
        frame[key] = prior
        wall++
    }
    seat.resumeAt = 0
    seat.logicalBirth = 800
    assert.ok(c.advanceWait(wall))
    seat.logicalBirth = wall + 1
    assert.equal(c.advanceWait(wall + 1), false)
})

test('membership and a reentrant pass can each move the deadline', t => {
    let change
    const { scheduler:s, compositor:c, seat } = waiting(t, 'let P\nwait 12', {
        onPass() { change?.() },
    })
    const registry = s.root._registry
    const p = seat.children.get('P')
    assert.ok(c.advanceWait(10))
    registry.delete(p.id)
    p.done = false
    p.resumeAt = 20
    assert.ok(c.advanceWait(15))
    registry.set(p.id, p)
    assert.equal(c.advanceWait(20), false)
    p.done = true
    change = () => { seat.resumeAt = 30 }
    assert.ok(c.advanceWait(25))
    assert.equal(c.advanceWait(30), false)
    assert.equal(s.time.current, 25)
})

test('beat pairs and sheet updates interrupt a certified interval without discarding it', t => {
    const { scheduler:s, compositor:c, seat } = waiting(t)
    assert.ok(c.advanceWait(5))
    assert.ok(seat.channel.putPair({ type:'beat' }, { type:'beat' }))
    assert.equal(c.advanceWait(10), false)
    c.advance(10)
    assert.equal(seat.channel.length, 0)
    assert.ok(c.advanceWait(15))
    Sheet.publish(seat.sheet, 'head', { type:'head' })
    assert.equal(c.advanceWait(20), false)
    c.advance(20)
    const scans = t.mock.method(s.root._registry, 'values')
    assert.ok(c.advanceWait(25))
    assert.equal(scans.mock.callCount(), 0)
})
test('clock service is observationally equivalent through two sibling turns and an intervening edit', t => {
    const score = 'as B do\nwait 0.2\njmp 3\nend\nwait 0.5\njmp 5'
    function run(skip) {
        const {scheduler:s,compositor:c,seat} = waiting(t,score)
        const cuts = [], pulses = []
        for (const wall of [30,135,200,250,310,501,560]) {
            if (wall === 200) {
                const child = s.hotSwapChild('edit',fork('edit','wait 0.175\njmp 9'))
                assert.equal(child.logicalBirth,135)
            }
            if (skip && c.advanceWait(wall)) pulses.push(wall)
            else c.advance(wall)
            cuts.push([s.time.current,s.time.frontier,s.time.horizon,s.done,
                seat.transform.deref().position,seat.children.get('B').transform.deref().position,
                s.root.children.get('edit')?.transform.deref().position])
        }
        if (skip) assert.deepEqual(pulses,[30,135,250])
        return cuts
    }
    assert.deepEqual(run(true),run(false))
})

test('progress and settlement borrow the wait, not the next turn or the caller’s copy', t => {
    const { scheduler:s, compositor:c, seat } = waiting(t, 'let P\nwait 0.1\njmp 7\nwait 0.2')
    assert.ok(c.advanceWait(5))
    const proof = s.waitProof
    assert.ok(Object.isFrozen(proof))
    assert.equal(proof.until, 100)
    const before = worldProgress(s)
    const local = worldProgress(s, ['A'])
    const scans = t.mock.method(s.root._registry, 'values')
    const walks = t.mock.method(seat.children, 'values')
    assert.ok(c.advanceWait(25))
    worldProgress(s).ambients = 100
    assert.deepEqual(worldProgress(s), before)
    assert.deepEqual(worldProgress(s, ['A']), local)
    assert.equal(s.isSettledThrough(99), true)
    assert.equal(scans.mock.callCount(), 0)
    assert.equal(walks.mock.callCount(), 0)
    assert.equal(s.isSettledThrough(100), false)
    c.advance(100)
    assert.ok(c.advanceWait(125))
    assert.notEqual(s.waitProof, proof)
    assert.ok(worldProgress(s).commands > before.commands)
    assert.ok(worldProgress(s, ['A']).commands > local.commands)
})

test('sparse diagnostics follow registration order, notice edits, replacement and retirement', t => {
    const { scheduler:s, compositor:c, seat } = waiting(t, 'let P\nlet Q\nwait 12')
    const p = seat.children.get('P'), q = seat.children.get('Q')
    const registry = s.root._registry
    const scans = t.mock.method(registry, Symbol.iterator)
    const messages = () => s.errors.map(e => e.message)
    assert.ok(c.advanceWait(10))
    assert.deepEqual(messages(), [])
    q.error = { message:'last' }
    p.notices.push({ message:'first' })
    assert.deepEqual(messages(), ['first','last'])
    p.notices.push({ message:'second' })
    assert.deepEqual(messages(), ['first','second','last'])
    registry.delete(p.id)
    assert.deepEqual(messages(), ['last'])
    registry.set(p.id,p)
    assert.deepEqual(messages(), ['last','first','second'])
    q.error = null
    assert.deepEqual(messages(), ['first','second'])
    assert.equal(scans.mock.callCount(), 0)
    s.hotSwapChild('A', fork('A', 'wait 1'), { fresh:true })
    p.error = { message:'retired' }
    assert.deepEqual(messages(), [])
})
test('a moving sibling needs intermediate samples even before its landing is due', t => {
    const { scheduler:s, compositor:c, seat } = waiting(t,'as B do\nspeed 10\nfw 120\nend\nwait 12')
    const b = seat.children.get('B')
    assert.equal(s.isSettledThrough(250),true)
    assert.equal(c.advanceWait(250),false)
    c.advance(250)
    assert.equal(s.poseAt(b,s.time.current).position[0],2.5)
})

test('paper, catch, hold and observation windows demand the full path', t => {
    const { compositor:c, seat } = waiting(t)
    assert.ok(c.advanceWait(100))
    const off = c.watchCatch({ eligible:Infinity })
    assert.equal(c.advanceWait(120),false)
    off()
    assert.ok(seat.channel.put({type:'beat'}))
    assert.equal(c.advanceWait(120),false)
    assert.equal(seat.channel.length,1)
    c.advance(120)
    Sheet.publish(seat.sheet, 'head', {type:'head'})
    assert.equal(c.advanceWait(140),false)
    assert.ok(seat.sheet.pending)
    c.advance(140)
    c.setHeld(true)
    assert.equal(c.advanceWait(190),false)
    c.advance(190)
    c.setHeld(false)
    assert.equal(c.advanceWait(210),false)
    c.advance(210)
    assert.equal(c.observedAt,140)
    assert.ok(c.advanceWait(240))
    assert.equal(c.observedAt,170)
    const token = { id:7, witness:()=>true }
    assert.ok(c.hold(token))
    assert.ok(c.seekTo(150,{quiet:true,lease:7}))
    assert.ok(c.releaseHold(token))
    assert.equal(c.advanceWait(260),false)
    assert.equal(c.observedAt,150)
})

test('a real idle gap still rebases and a disposed compositor cannot spend clock time', t => {
    const { compositor:c,scheduler:s } = waiting(t)
    assert.ok(c.advanceWait(50))
    assert.equal(c.advanceWait(3050),false)
    c.advance(3050)
    assert.ok(Math.abs(s.time.current-50-1000/60)<1e-8)
    c.dispose()
    assert.equal(c.advanceWait(3060),false)
})
test('erasing the last pending mark releases the sheet without consuming an unrelated head', () => {
    const s = buildWorld(), sheet = s.root.sheet
    Sheet.publish(sheet, 'm1', { type: 'vector' })
    Sheet.erase(sheet)
    assert.equal(sheet.pending, null)
    assert.deepEqual([...s.root._registry.pendingPaper()].map(([id]) => id), [s.root.id])
    assert.deepEqual([...s.root._registry.pendingPaper()], [])
    assert.equal(Sheet.take(sheet), null)

    const head = { type: 'head' }
    Sheet.publish(sheet, 'head', head)
    Sheet.publish(sheet, 'm2', { type: 'vector' })
    Sheet.erase(sheet)
    assert.deepEqual(Sheet.take(sheet), { head })
})

test('a head-only hand needs no channel drains, even for its two new heads', t => {
    const { scheduler: s, compositor, seat } = rig('let P\njmp 5\nlet Q\nlet distance(P,Q)=5\nlet quiet')
    t.after(() => compositor.dispose())
    compositor.flush()
    const drains = [...s.registry.values()].map(f => t.mock.method(f.channel, 'drain'))
    const p = seat.children.get('P')
    const move = s.requestMotion(p, { ...p.transform.deref(), position: [1, 0, 0] }, s.motionRevision, null, { drag: true })
    assert.equal(move.kind, 'accept')
    assert.deepEqual([...s.registry.values()].filter(f => f.sheet.pending?.head).map(f => f.name), ['P', 'Q'])
    compositor.flush()
    assert.equal(drains.reduce((n, drain) => n + drain.mock.callCount(), 0), 0)
    assert.ok([...s.registry.values()].every(f => !f.sheet.pending))
})

test('paper follows the live registry, not arrival order or a detached dirty batch', t => {
    for (const variant of ['wake', 'reinsert', 'self', 'nested']) {
        const { scheduler: s, compositor, seat } = rig('let P\nlet Q\nlet R')
        t.after(() => compositor.dispose())
        compositor.flush()
        const [p, q, r] = ['P', 'Q', 'R'].map(k => seat.children.get(k))
        const beat = f => assert.ok(f.channel.put({ type: 'beat' }))
        const seen = []
        compositor.watchCatch({ eligible: Infinity, sink(f) {
            seen.push(f.name)
            if (seen.length !== 1) return
            if (variant === 'reinsert' || variant === 'self') {
                const frame = variant === 'self' ? p : q
                s.root._registry.delete(frame.id)
                s.root._registry.set(frame.id, frame)
            }
            if (variant === 'wake') beat(q)
            if (variant === 'nested') compositor.flush()
            if (variant !== 'reinsert') beat(p)
        } })
        beat(r)
        if (variant !== 'wake') beat(q)
        beat(p)
        compositor.flush()
        assert.equal(seen.join(''), { wake: 'PQR', reinsert: 'PRQ', self: 'PQRP', nested: 'PQR' }[variant], variant)
        compositor.flush()
        assert.equal(seen.join(''), variant === 'reinsert' ? 'PRQ' : 'PQRP', variant)
    }
})

test('an ambient returning mid-pass receives a new registry turn even with the same identity', t => {
    const { scheduler: s, compositor } = rig('let quiet')
    t.after(() => compositor.dispose())
    const p = s.ambients.mount('pointer', { spatial: true })
    const q = s.ambients.mount('beacon', { spatial: true })
    p.update(SE3.identity())
    q.update(SE3.identity())
    compositor.flush()
    const seen = []
    compositor.watchCatch({ eligible: Infinity, sink(f, event) {
        seen.push(event.key)
        if (event.key === 'p') {
            p.update(false)
            p.update(SE3.identity())
            f.channel.put({ type: 'beat', key: 'again' })
        }
    } })
    q.frame.channel.put({ type: 'beat', key: 'q' })
    p.frame.channel.put({ type: 'beat', key: 'p' })
    compositor.flush()
    assert.deepEqual(seen, ['p', 'q', 'again'])
})

test('a quiet seek drains a breakpoint mid-loop and still feeds no catch', () => {
    const { scheduler, compositor } = rig("wait 0.5\nfw 1\nfw 1\nfw 1\nfw 1\nfw 1\nfw 1\nfw 1\nfw 1", {
        capacity: 4, clock: () => 0,
    })
    scheduler.tick(0)
    const frame = [...scheduler.registry.values()].find((f) => f !== scheduler.root && f.batch)
    assert.ok(frame, 'the walk owns a batch channel')
    frame.batch.breakRequest = Object.freeze({ path: null })
    frame.batch.breakLine = 2

    let breakpointsMidLoop = 0
    let drains = 0
    const drain = frame.channel.drain.bind(frame.channel)
    frame.channel.drain = (...args) => {
        const events = drain(...args)
        if (!scheduler.done && events.some((e) => e.type === 'breakpoint')) breakpointsMidLoop += 1
        drains += 1
        return events
    }

    const sunk = []
    const stop = compositor.watchCatch({ sink: (_ambient, event) => sunk.push(event.type) })
    try {
        assert.equal(compositor.seekTo(1000, { quiet: true }), true)
    } finally {
        stop()
        frame.channel.drain = drain
    }

    assert.ok(drains > 0, 'the drive drained inside the loop, not only at the pass end')
    assert.ok(breakpointsMidLoop >= 1, 'a breakpoint was drained while the walk was still unfinished')
    assert.deepEqual(sunk, [], 'a quiet seek never feeds a catch, even mid-loop')
})

test('caughtUp is the honest completion signal, not a frontier comparison', () => {
    const { scheduler, compositor } = rig("fw 10\nwait 1\nfw 5")
    scheduler.tick(0)
    assert.equal(compositor.seekTo(700, { quiet: true }), true)
    assert.equal(compositor.caughtUp, true, 'nothing is pending between the cursor and H')
    assert.equal(compositor.seekTo(1400, { quiet: true }), true)
    assert.equal(compositor.caughtUp, true, 'a seek past a pending wait catches up')
    assert.equal(scheduler.done, true)
})
