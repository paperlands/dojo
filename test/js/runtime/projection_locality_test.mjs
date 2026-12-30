import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Group, Vector3 } from '../../../assets/js/utils/three-entry.js'
import { createCompositor } from '../../../assets/js/turtling/compositor.js'
import { createFocus } from '../../../assets/js/turtling/focus.js'
import { createMaterialCache } from '../../../assets/js/turtling/render/line/material-cache.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { projectionAt } from '../../../assets/js/turtling/sheet.js'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/hooks/shell/walk-cursor.js'
import { at, buildWorld, fork, IDENT } from '../laws/harness.mjs'

const SEAT_A = 'let k = 1\nlet B\nlet V = [80, k * B.x, 0]\nas B do\n  speed 10\n  fw 10\nend\nwait 2'
const SEAT_D_QUIET = 'let u = 1\nlet P\nwait 2'
const SEAT_D_FLYING = 'let u = 1\nlet Q\nlet W = [80, u * Q.x, 0]\nas Q do\n  speed 10\n  fw 10\nend\nwait 2'

function countTop(frame) {
    const ev = frame.deps.mathEvaluator, run = ev.run.bind(ev)
    let depth = 0, count = 0
    ev.run = (...args) => {
        if (depth === 0) count++
        depth++
        try { return run(...args) } finally { depth-- }
    }
    return { read: () => count, reset: () => { count = 0 } }
}

function stageSeats(defs, { setup } = {}) {
    const scheduler = buildWorld({ trace: true, clock: () => 0, capacity: 512 })
    const compositor = createCompositor(scheduler, {
        scene: new Group(), camera: { position: new Vector3(0, 0, 1000) },
        materials: createMaterialCache(), requestRender() {}, viewOffset: () => SE3.identity(),
    }, { focus: createFocus(scheduler), createText: () => new Group() })
    const extra = setup ? setup(scheduler) : {}
    const seats = {}
    for (const [name, code] of Object.entries(defs)) {
        const source = { docId: name, sourceRev: 1 }
        const spec = { ...fork(name, code), source }
        const frame = scheduler.hotSwapChild(name, spec, { fresh: true, deferStart: true })
        const index = indexWalkCursor(spec.code.ast)
        seats[name] = {
            frame, samples: countTop(frame),
            cue: line => createSeatCueObserver(scheduler, name, source, resolveSelection(index, line)),
        }
    }
    compositor.beginPlay()
    compositor.advance(0)
    const mark = (frame, name = 'V', ms = 700) => projectionAt(scheduler, ms).marks?.get(frame)?.get(`vector:${name}`)
    const vector = name => compositor.vectorNames().find(v => v.name === name)
    const snap = (seat, cue, name = 'V') => ({ seat, cue, name, ev: mark(seat.frame, name), res: cue.read() })
    const checkSame = (s, msg, { checkSamples = true } = {}) => {
        assert.equal(mark(s.seat.frame, s.name), s.ev, `${msg}: mark identity`)
        assert.equal(s.cue.read(), s.res, `${msg}: cue identity`)
        assert.deepEqual(vector(s.name).to, s.ev.to, `${msg}: compositor value`)
        if (checkSamples) assert.equal(s.seat.samples.read(), 0, `${msg}: 0 samples`)
    }
    const checkChanged = (s, expectedTo, msg, expectedSamples = 1) => {
        const ev = mark(s.seat.frame, s.name), res = s.cue.read()
        assert.notEqual(ev, s.ev, `${msg}: fresh mark`)
        assert.deepEqual(ev.to, expectedTo, `${msg}: mark value`)
        assert.notEqual(res, s.res, `${msg}: fresh cue`)
        assert.deepEqual(res.segments[0].to, expectedTo, `${msg}: cue value`)
        assert.deepEqual(vector(s.name).to, expectedTo, `${msg}: compositor value`)
        if (expectedSamples != null) assert.equal(s.seat.samples.read(), expectedSamples, `${msg}: sample count`)
    }
    return {
        scheduler, compositor, seats, extra, mark, snap, checkSame, checkChanged,
        seek(ms) { compositor.scrubTo(ms); compositor.flush() },
    }
}

describe('Readout locality — edits, observations and hidden inputs', () => {
    test('a settled binding edit reaches its readers without polling unrelated proofs or rebuilding their plan', t => {
        const w = stageSeats({ A: SEAT_A, D: SEAT_D_QUIET })
        t.after(() => w.compositor.dispose())
        const { scheduler: s, seats: { A, D } } = w
        w.seek(700)
        s.bindings.bindStatic(D.frame, 'u', 2)
        const before = projectionAt(s, 700)
        const owns = t.mock.method(s.root._bindings, 'owns')
        const plan = t.mock.method(s.root._readouts, 'varyingDrives')
        for (let i = 3; i <= 10; i++) {
            s.bindings.bindStatic(D.frame, 'u', i)
            assert.equal(projectionAt(s, 700), before)
        }
        assert.equal(owns.mock.callCount(), 0)
        assert.equal(plan.mock.callCount(), 0)
        s.bindings.bindStatic(A.frame, 'k', 4)
        assert.equal(w.compositor.vectorNames()[0].to[1], 28)
    })
    test('clock advancement changes the answers, not which drawings move', t => {
        const w = stageSeats({ A: SEAT_A })
        t.after(() => w.compositor.dispose())
        const plans = t.mock.method(w.scheduler.root._readouts, 'varyingDrives')
        for (let at = 100; at <= 900; at += 100) {
            w.compositor.advance(at)
            assert.equal(w.compositor.vectorNames()[0].to[1], at / 100)
        }
        assert.ok(plans.mock.callCount() <= 1)
    })

    test('a carried child enters and leaves the moving set when its parent flies', t => {
        const A = 'as P do\n as C do\n  jmpto 10 0\n end\n let V = [80,C.x,0]\n wait 0.2\n speed 10\n fw 10\nend\nwait 2'
        const w = stageSeats({ A })
        t.after(() => w.compositor.dispose())
        for (const [time, height] of [[100, 10], [700, 15], [1300, 20]]) {
            w.compositor.advance(time)
            assert.equal(w.compositor.vectorNames()[0].to[1], height)
        }
    })

    test('a standing set of edges does not freeze a coefficient read through a scalar', t => {
        const A = SEAT_A.replace('let V = [80, k * B.x', 'let d = 2 * k\nlet V = [80, d * B.x')
        const w = stageSeats({ A })
        t.after(() => w.compositor.dispose())
        w.seek(700)
        const { frame } = w.seats.A
        w.scheduler.bindings.bindStatic(frame, 'k', 2)
        assert.equal(w.compositor.vectorNames()[0].to[1], 28)
        const plans = t.mock.method(w.scheduler.root._readouts, 'varyingDrives')
        w.scheduler.bindings.bindStatic(frame, 'k', 3)
        assert.equal(w.compositor.vectorNames()[0].to[1], 42)
        assert.equal(plans.mock.callCount(), 0)
    })
    test('hand publications touch the moved point and its scalar readers, not the other seat', t => {
        const D = 'let P\nlet d = P.x * 2\nlet W = [40,d,0]\nwait 2'
        const w = stageSeats({ A: SEAT_A, D })
        t.after(() => w.compositor.dispose())
        w.seek(700)
        const { scheduler: s, seats: { A, D: other } } = w
        const p = other.frame.children.get('P')
        const move = x => assert.equal(s.requestMotion(p, at(x, 0), s.motionRevision, 'world').kind, 'accept')
        move(2)
        const before = w.snap(A, A.cue(3))
        const owns = t.mock.method(s.root._bindings, 'owns')
        const plans = t.mock.method(s.root._readouts, 'varyingDrives')
        for (const x of [4, 7, 1]) {
            move(x)
            assert.equal(w.compositor.vectorNames().find(v => v.name === 'W').to[1], 2 * x)
        }
        assert.equal(owns.mock.calls.some(call => call.arguments[0] === A.frame), false)
        assert.equal(plans.mock.callCount(), 0)
        w.checkSame(before, 'unrelated hand', { checkSamples: false })
    })
    test('a definition edit survives a later disjoint write before the next causal pass', t => {
        const A = 'fn f(x) (x*2)\nlet B = (3,0)\nlet V = [80,f(B.x),0]\nwait 2'
        const w = stageSeats({ A, D: SEAT_D_QUIET })
        t.after(() => w.compositor.dispose())
        const { scheduler: s, seats: { A: a, D } } = w
        s.bindings.bindStatic(D.frame, 'u', 2)
        assert.equal(w.compositor.vectorNames()[0].to[1], 6)
        a.frame.deps.mathParser.defineFunction('f(x)', 'x*10')
        s.bindings.bindStatic(D.frame, 'u', 3)
        assert.equal(s.readScalar('V', 'A').value[1], 30)
        assert.equal(w.compositor.vectorNames()[0].to[1], 30)
    })
    test('distance follows a moving observer even when the named target is still', t => {
        const A = 'let anchor\nas anchor do\n fw 10\nend\nlet obs\nas obs do\n let W = [80, anchor.distance, 0]\n speed 10\n fw 10\nend\nwait 2'
        const w = stageSeats({ A })
        t.after(() => w.compositor.dispose())
        w.seek(700)
        assert.equal(w.compositor.vectorNames()[0].to[1], 3)
        assert.equal(w.seats.A.cue(7).read().segments[0].to[1], 3)
    })

    test('a bearing follows what the observer faces, not just the two endpoints', t => {
        const A = 'let pilot\nlet anchor\nas anchor do\n fw 10\nend\nlet needle\nlet needle.facing = (pilot.x, 4)\nas needle do\n let W = [80, anchor.bearing, 0]\nend\nas pilot do\n speed 10\n fw 10\nend\nwait 2'
        const w = stageSeats({ A })
        t.after(() => w.compositor.dispose())
        w.seek(700)
        const bearing = Math.atan2(4, 7) * 180 / Math.PI
        assert.ok(Math.abs(w.compositor.vectorNames()[0].to[1] - bearing) < 1e-9)
    })
    test('a disjoint write cannot run the arithmetic of a settled sibling, even before observation', t => {
        const w = stageSeats({ A: SEAT_A, D: SEAT_D_QUIET })
        t.after(() => w.compositor.dispose())
        const { A, D } = w.seats
        w.seek(700)
        const before = w.snap(A, A.cue(3))
        A.samples.reset()
        w.scheduler.bindings.bindStatic(D.frame, 'u', 99)
        assert.equal(A.samples.read(), 0, 'binding')
        assert.equal(w.scheduler.requestMotion(D.frame.children.get('P'), at(4, 0), w.scheduler.motionRevision, 'world').kind, 'accept')
        assert.equal(A.samples.read(), 0, 'motion')
        w.checkSame(before, 'after both writes')
    })
    test('a preview cannot displace the displayed dependencies of a path or arrow', t => {
        const A = 'let B\nlet k = 2\nlet d = k*B.x\nlet V = [80,d,0]\nlet P = path((0,0),(d,10))\nas B do\n speed 10\n fw 10\nend\nwait 2'
        const w = stageSeats({ A, D: SEAT_D_QUIET })
        t.after(() => w.compositor.dispose())
        w.seek(700)
        const a = w.seats.A, path = a.cue(5)
        const read = () => [...projectionAt(w.scheduler, 700).marks.get(a.frame).values()]
        const initial = read()
        assert.equal(initial.length, 2)
        assert.equal(path.read({ at: 300 }).segments[0].to[0], 6)
        a.samples.reset()
        w.scheduler.bindings.bindStatic(w.seats.D.frame, 'u', 3)
        const after = read()
        assert.equal(after[0], initial[0])
        assert.equal(after[1], initial[1])
        assert.equal(a.samples.read(), 0)
        w.scheduler.bindings.bindStatic(a.frame, 'k', 4)
        assert.equal(path.read().segments[0].to[0], 28)
        const updated = read()
        w.scheduler.bindings.bindStatic(w.seats.D.frame, 'u', 8)
        const next = read()
        assert.equal(next[0], updated[0])
        assert.equal(next[1], updated[1])
    })
    test('a unary call depends on the absence of a nearer binding, including inside another function', t => {
        for (const [expression, expected] of [['f(B.x)', 30], ['outer(B.x)', 31]]) {
            const A = `fn f(x) (x*2)
fn g(x) (x*10)
fn outer(x) (f(x)+1)
let B = (3,0)
let V = [80,${expression},0]
wait 1
let f = g
wait 1`
            const w = stageSeats({ A, D: SEAT_D_QUIET })
            t.after(() => w.compositor.dispose())
            const cue = w.seats.A.cue(5)
            w.scheduler.bindings.bindStatic(w.seats.D.frame, 'u', 99)
            assert.equal(cue.read().segments[0].to[1], expected - 24)
            w.seek(1200)
            assert.equal(w.compositor.vectorNames()[0].to[1], expected)
            assert.equal(cue.read().segments[0].to[1], expected)
        }
    })
    test('a rule can be shadowed at an unchanged instant and an unchanged committed answer', t => {
        const A = 'fn f(x) (x*2)\nfn g(x) (x*10)\nlet ruleG = g\nlet B\nlet V = [80,f(B.x),0]\nas B do\n speed 10\n fw 10\nend\nwait 2'
        const w = stageSeats({ A })
        t.after(() => w.compositor.dispose())
        w.seek(700)
        const seat = w.seats.A, s = w.scheduler
        const cue = seat.cue(5)
        assert.equal(cue.read().segments[0].to[1], 14)
        s.bindings.bindStatic(seat.frame, 'f', s.readScalar('ruleG', 'A').value)
        assert.equal(w.compositor.vectorNames()[0].to[1], 70)
        assert.equal(cue.read().segments[0].to[1], 70)
    })
    test('unrelated scalar write, actor motion, and seat add/retire in disjoint seats preserve A identity and do 0 samples', t => {
        const w = stageSeats({ A: SEAT_A, D: SEAT_D_QUIET })
        t.after(() => w.compositor.dispose())
        const { A, D } = w.seats
        w.seek(700)
        const s0 = w.snap(A, A.cue(3))
        assert.deepEqual(s0.ev.to, [80, 7, 0])

        w.scheduler.bindings.bindStatic(D.frame, 'u', 99)
        A.samples.reset()
        w.checkSame(s0, 'unrelated scalar edit in D')

        assert.equal(w.scheduler.requestMotion(D.frame.children.get('P'), at(4, 0), w.scheduler.motionRevision, 'world').kind, 'accept')
        A.samples.reset()
        w.checkSame(s0, 'unrelated actor motion in D')

        w.scheduler.hotSwapChild('E', { ...fork('E', 'let q = 1\nlet R\nwait 2'), source: { docId: 'E', sourceRev: 1 } })
        A.samples.reset()
        w.checkSame(s0, 'adding unrelated seat E')

        w.scheduler.removeChild('E')
        A.samples.reset()
        w.checkSame(s0, 'retiring unrelated seat E')
    })

    test('dihybrid cross: editing flying seat D re-samples D while preserving flying seat A identity and 0 samples', t => {
        const w = stageSeats({ A: SEAT_A, D: SEAT_D_FLYING })
        t.after(() => w.compositor.dispose())
        const { A, D } = w.seats
        w.seek(700)
        const sA = w.snap(A, A.cue(3), 'V'), sD = w.snap(D, D.cue(3), 'W')

        w.scheduler.bindings.bindStatic(D.frame, 'u', 4)
        A.samples.reset(); D.samples.reset()
        w.checkChanged(sD, [80, 28, 0], 'flying D edit', 1)
        w.checkSame(sA, 'flying A untouched by D edit')
    })

    test('same-seat independent marks (disjoint flying frames B and C): editing k2 preserves V1 identity and samples only V2', t => {
        const code = 'let k1 = 1\nlet k2 = 1\nlet B\nlet C\nlet V1 = [80, k1 * B.x, 0]\nlet V2 = [80, k2 * C.x, 0]\nas B do\n  speed 10\n  fw 10\nend\nas C do\n  speed 10\n  fw 10\nend\nwait 2'
        const w = stageSeats({ A: code })
        t.after(() => w.compositor.dispose())
        const { A } = w.seats
        w.seek(700)
        const s1 = w.snap(A, A.cue(5), 'V1'), s2 = w.snap(A, A.cue(6), 'V2')

        A.samples.reset()
        w.scheduler.bindings.bindStatic(A.frame, 'k2', 4)
        assert.equal(A.samples.read(), 1, 'only the changed rule should run during the write')
        A.samples.reset()
        w.checkChanged(s2, [80, 28, 0], 'same-seat V2 edit', 1)
        w.checkSame(s1, 'same-seat V1 untouched (disjoint frames)', { checkSamples: false })
        assert.equal(A.samples.read(), 1, 'only V2 should be sampled in seat A')
    })

    test('same-seat marks sharing one flying frame B (different coefficients k1, k2): editing k2 preserves V1 identity and samples only V2', t => {
        const code = 'let k1 = 1\nlet k2 = 1\nlet B\nlet V1 = [80, k1 * B.x, 0]\nlet V2 = [80, k2 * B.x, 0]\nas B do\n  speed 10\n  fw 10\nend\nwait 2'
        const w = stageSeats({ A: code })
        t.after(() => w.compositor.dispose())
        const { A } = w.seats
        w.seek(700)
        const s1 = w.snap(A, A.cue(4), 'V1'), s2 = w.snap(A, A.cue(5), 'V2')

        A.samples.reset()
        w.scheduler.bindings.bindStatic(A.frame, 'k2', 4)
        assert.equal(A.samples.read(), 1, 'one causal calculation despite a shared frame')
        A.samples.reset()
        w.checkChanged(s2, [80, 28, 0], 'shared-frame V2 edit', 1)
        w.checkSame(s1, 'shared-frame V1 untouched by k2 edit', { checkSamples: false })
        assert.equal(A.samples.read(), 1, 'only V2 should be sampled despite shared flying frame B')
    })

    test('related zero-product edit in A (invariant resting value) invalidates mark and cue with 1 shared sample', t => {
        const w = stageSeats({ A: SEAT_A, D: SEAT_D_QUIET })
        t.after(() => w.compositor.dispose())
        const { A } = w.seats
        w.seek(700)
        const s0 = w.snap(A, A.cue(3))
        const ver0 = A.frame.sheet.version, rest0 = A.frame.sheet.marks.get('vector:V')
        assert.deepEqual(rest0.to, [80, 0, 0])

        w.scheduler.bindings.bindStatic(A.frame, 'k', 3)
        A.samples.reset()
        assert.equal(A.frame.sheet.version, ver0)
        assert.equal(A.frame.sheet.marks.get('vector:V'), rest0)
        w.checkChanged(s0, [80, 21, 0], 'zero-product k edit', 1)
    })

    test('hidden dependency cross 1: transitive cross-seat zero-product read (s = D.x, V = [80, s * B.x, 0]) falsifies naive seat partition', t => {
        const w = stageSeats({
            D: 'jmpto 2 0\nlet P\nwait 2',
            A: 'let s = D.x\nlet B\nlet V = [80, s * B.x, 0]\nas B do\n  speed 10\n  fw 10\nend\nwait 2',
        })
        t.after(() => w.compositor.dispose())
        const { A } = w.seats
        w.seek(700)
        const s0 = w.snap(A, A.cue(3))
        assert.deepEqual(A.frame.sheet.marks.get('vector:V').to, [80, 0, 0])
        assert.deepEqual(s0.ev.to, [80, 14, 0])

        w.scheduler.hotSwapChild('D', { ...fork('D', 'jmpto 5 0\nlet P\nwait 2'), source: { docId: 'D', sourceRev: 2 } })
        A.samples.reset()
        w.checkChanged(s0, [80, 35, 0], 'transitive cross-seat D move', 1)
    })

    test('mounting a name that already supplies a position changes the lookup, unlike an unrelated mount', t => {
        const w = stageSeats({ A: SEAT_A })
        t.after(() => w.compositor.dispose())
        const { scheduler: s, compositor: c } = w
        const { A } = w.seats
        w.seek(700)
        const cue = A.cue(3)
        const check = y => {
            assert.equal(c.vectorNames()[0].to[1], y)
            assert.equal(cue.read().segments[0].to[1], y)
            assert.equal(s.readScalar('V', 'A').value[1], y)
        }
        check(7)
        const ghost = s.ambients.mount('unused', { spatial: true })
        ghost.update(at(77, 0))
        assert.equal(s.ambients.isObserved('unused'), false)
        const replacement = s.ambients.mount('B', { spatial: true })
        replacement.update(at(25, 0))
        c.flush()
        check(25)
        replacement.unmount()
        c.flush()
        check(7)
    })

    test('hidden dependency cross 2: seatless ambient zero-product read (wand.x * B.x) invalidates A while unrelated ghost stays local', t => {
        const w = stageSeats({
            A: 'let B\nlet V = [80, wand.x * B.x, 0]\nas B do\n  speed 10\n  fw 10\nend\nwait 2',
        }, {
            setup(scheduler) {
                const wand = scheduler.ambients.mount('wand', { spatial: true })
                const ghost = scheduler.ambients.mount('ghost', { spatial: true })
                wand.update({ present: true, position: [2, 0, 0], rotation: IDENT.rotation })
                ghost.update({ present: true, position: [1, 0, 0], rotation: IDENT.rotation })
                return { wand, ghost }
            },
        })
        t.after(() => w.compositor.dispose())
        const { A } = w.seats, { wand, ghost } = w.extra
        w.seek(700)
        const s0 = w.snap(A, A.cue(2))
        assert.deepEqual(s0.ev.to, [80, 14, 0])

        ghost.update({ present: true, position: [9, 0, 0], rotation: IDENT.rotation })
        A.samples.reset()
        w.checkSame(s0, 'unrelated ambient ghost move')

        wand.update({ present: true, position: [5, 0, 0], rotation: IDENT.rotation })
        A.samples.reset()
        w.checkChanged(s0, [80, 35, 0], 'observed seatless ambient wand move', 1)
    })
})
