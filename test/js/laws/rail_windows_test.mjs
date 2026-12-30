import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, drive, fork, worldOf } from './harness.mjs'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { line, nearestWindow, point, railWindows, ray, SPACE } from '../../../assets/js/turtling/laws/meet.js'
import { project } from './projection_ref.mjs'
import { stops } from '../../../scripts/play/stops.mjs'

const source = readFileSync(new URL('../../../scripts/play/rungs/four-clicks.plang', import.meta.url), 'utf8')
const x = t => [t, 0, 0]
const axis = line(x(0), x(1))
const span = (a, b, min, max = min) => ({ set: { kind: 'box', min: x(a), max: x(b) }, min, max })
const contains = (intervals, x) => intervals.some(([lo, hi]) => lo <= x && x <= hi)

function seat(code) {
    const s = buildWorld({ breathEvery: 0 })
    const host = s.hotSwapChild('host', fork('host', code))
    const a = host.children.get('A')
    const ctx = { worldOf: id => worldOf(s.registry.get(id)) }
    function check() {
        assert.equal(host.error, null)
        assert.equal(host.unresolved, null)
        for (const law of s.laws.active()) {
            assert.equal(AUTHORED[law.feature].measure(law, ctx).status, 'valid', law.address)
        }
    }
    function view() {
        const positions = new Map(Array.from(host.children.values(), f => [f.id, worldOf(f)]))
        return project(a.id, s.laws.active(), { positions, movable: new Set(positions.keys()) })
    }
    return { s, host, a, check, view }
}

test('open exclusions may touch without eating the point between them', () => {
    const bars = [span(-80,0,60), span(-40,40,60), span(0,80,60)]
    const expected = [-60,-20,20,60].map(t => [t,t])
    for (const arms of [bars, bars.toReversed(), [...bars, bars[0]]]) {
        const w = railWindows(axis, arms)
        assert.deepEqual(w.intervals, expected)
        assert.deepEqual(nearestWindow(w, x(0)), x(-20))
        assert.deepEqual(nearestWindow(w, x(0.01)), x(20))
    }
    const smaller = railWindows(axis, [bars[0], span(-40,40,60 + 1e-10), bars[2]])
    assert.deepEqual(smaller.intervals, [[-60,-60],[60,60]])
    const wider = railWindows(axis, bars.map(b => ({ ...b, min: 0 })))
    assert.deepEqual(wider.intervals, [[-60,60]])
})

test('three rods give four stops; the readout counts which rods point left', () => {
    const { s, host, a, check, view } = seat(source)
    for (const [step, digit] of [0,1,2,3,2,1,0].entries()) {
        s.tick(1000 * step)
        check()
        const handle = -60 + digit * 40
        assert.deepEqual(worldOf(a), x(handle))
        const read = name => s.readScalar(name).value
        assert.equal(read('digit'), digit)
        assert.deepEqual(read('reading').runs[0], [[handle,-112,0], [handle,-96,0]])
        for (const [i, arm] of ['B','C','D'].entries()) {
            const at = worldOf(host.children.get(arm))
            assert.equal(at[0] - handle, i < digit ? -60 : 60)
            assert.deepEqual(read(['first','second','third'][i]).runs[0], [x(handle), at])
        }
    }
    const q = view()
    assert.deepEqual(q.windows().intervals, [[-60,-60],[-20,-20],[20,20],[60,60]])
    for (const [wish, at] of [[-59,-60],[0,-20],[26,20],[100,60]]) {
        const pose = q.near(x(wish)).lift()
        assert.equal(pose.kind, 'witness')
        assert.deepEqual(pose.positions.get(a.id), x(at))
    }
    assert.deepEqual(worldOf(a), x(-60))
})

test('wider rails turn stops into bands and then one interval without joining the full poses', () => {
    for (const slack of [5,20,25]) {
        const { s, a, host, view, check } = seat(source.replace('slack = 0', 'slack = ' + slack))
        const readings = []
        for (let i = 0; i <= 6; i++) {
            s.tick(i * 1000)
            check()
            if (i === 0) {
                const expected = slack < 20 ? [-60,-20,20,60].map(t => [t-slack,t+slack]) : [[-60-slack,60+slack]]
                assert.deepEqual(view().windows().intervals, expected)
            }
            if (i === 2 || i === 5) readings.push([worldOf(a)[0], s.readScalar('digit').value, worldOf(host.children.get('C'))[0]])
        }
        if (slack === 5) assert.deepEqual(readings, [[15,2,-45],[-15,1,45]])
        else assert.deepEqual(readings, [[0,1,60],[0,2,-60]])
    }
})

test('identical final laws and handle; the preceding pose selects a different sign', () => {
    const prefix = source.split('wait 1')[0].replace('slack = 0', 'slack = 20')
    function arrive(from) {
        const { s, host, a, check } = seat(prefix + 'let A.x = ' + from + '\nlet A.x = 0')
        drive(s)
        check()
        assert.deepEqual(worldOf(a), x(0))
        assert.deepEqual(s.handChoices(host), [])
        const rows = s.laws.active().map(law => [law.feature, law.endpoints.map(id => s.registry.get(id).name),
            law.axis, law.expression.op, law.predicate])
        const c = worldOf(host.children.get('C'))
        return { rows, c, digit: s.readScalar('digit').value }
    }
    const left = arrive(-40), right = arrive(40)
    assert.deepEqual(left.rows, right.rows)
    assert.deepEqual([left.c, right.c], [[60,45,0], [-60,45,0]])
    assert.deepEqual([left.digit, right.digit], [1,2])
})

test('compile disjoint windows to equal rods, project them back and recover their joints', () => {
    for (const intervals of [
        [[7,7]], [[-10,10]], [[-7,-7],[-4,0],[8,8],[10,20]],
        [[-5,-3],[-2,-2],[0,1],[4,5]], [0,1,2,3,5,8,13,21].map(t => [t,t]),
    ]) {
        const text = stops(intervals)
        const { s, view, check, a } = seat(text)
        drive(s)
        check()
        const q = view()
        assert.deepEqual(q.windows().intervals, intervals)
        assert.equal(new Set(s.laws.active().filter(l => l.feature === 'distance').map(l => l.predicate)).size, 1)
        for (const [lo, hi] of intervals) {
            for (const t of [lo, (lo+hi)/2, hi]) {
                const answer = q.at(x(t)).lift()
                assert.equal(answer.kind, 'witness')
                assert.deepEqual(answer.positions.get(a.id), x(t))
            }
            const live = seat(text + '\nlet A.x >= ' + (lo - 0.125))
            drive(live.s)
            live.check()
            assert.deepEqual(worldOf(live.a), x(lo))
        }
    }
    assert.throws(() => stops([[5,6],[6,10]]))
    assert.throws(() => stops([[7,4]]))
})

test('an entire free elbow sends an interval, not the distance of its current posture', () => {
    const { s, check, view } = seat(`let A
jmp 5
let J
jmp 3
let B
let A.y=0
let A.z=0
let B.x=8
let B.y=0
let B.z=0
let distance(A,J)=5
let distance(J,B)=3`)
    drive(s)
    check()
    const q = view()
    assert.deepEqual(q.windows().intervals, [[0,6],[10,16]])
    for (const t of [0,3,6,10,13,16]) {
        const answer = q.at(x(t)).lift()
        assert.equal(answer.kind, 'witness')
        assert.equal(answer.positions.size, 3)
    }
})

test('no rail reach leaves the last complete drawing, revision and owners in place', () => {
    const { s, host, check } = seat(source.split('wait 1')[0] + 'let A.x >= -10\nwait 1\nlet A.x <= 10')
    s.tick(0)
    check()
    const positions = () => Array.from(host.children.values(), worldOf)
    const before = positions(), laws = s.laws.active(), rev = s.motionRevision
    s.tick(1000)
    assert.equal(host.error, null)
    assert.match(host.unresolved.reason, /no shared reach/)
    assert.deepEqual(positions(), before)
    assert.deepEqual(s.laws.active(), laws)
    assert.equal(s.motionRevision, rev)
})

test('independent squared-distance oracle across all axes, box interiors, points and rays', () => {
    let seed = 76
    const pick = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n
    const square = x => x*x
    for (let k = 0; k < 450; k++) {
        const i = k % 3, origin = [1,-2,3]
        const track = line(origin, [0,1,2].map(j => +(j === i)))
        const spans = Array.from({ length: 1 + pick(4) }, () => {
            const lo = origin.map(v => v + pick(11) - 5)
            const hi = lo.map(v => v + pick(6))
            const min = pick(9)
            return { set: { kind: 'box', min: lo, max: hi }, min, max: min + pick(4) }
        })
        const w = railWindows(track, spans)
        assert.equal(w.axis, i)
        assert.ok(w.intervals.length <= spans.length + 1)
        for (let t = -18; t <= 18; t += 0.5) {
            const here = [...origin]
            here[i] = t
            const feasible = spans.every(({set,min,max}) => {
                let near = 0, far = 0
                for (const j of [0,1,2]) {
                    const a = set.min[j] - here[j], b = set.max[j] - here[j]
                    near += square(Math.max(0, a, -b))
                    far += Math.max(square(a), square(b))
                }
                return near <= square(max) && far >= square(min)
            })
            assert.equal(contains(w.intervals, t), feasible, JSON.stringify({ t, spans, w }))
        }
    }
    assert.deepEqual(railWindows(ray(x(3), x(-1)), [{ set: SPACE, min: 2, max: 2 }]).intervals, [[-Infinity,3]])
    assert.deepEqual(railWindows(axis, [{ set: point([0,3,4]), min: 5, max: 5 }]).intervals, [[0,0]])
    assert.equal(railWindows(line(x(0), [1,1,0]), []).kind, 'unresolved')
    const corner = { kind: 'box', min: [-3,-7,5], max: [0,-3,10] }
    const contact = railWindows(line([1,-2,3], x(1)), [{ set: corner, min: 2, max: 3 }])
    assert.deepEqual(contact.intervals, [[-5,2]])
})
