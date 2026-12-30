import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork, settleThrough } from './harness.mjs'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { AUTHORED, placementPoint } from '../../../assets/js/turtling/laws/authored.js'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'
import { normalAcceleration } from '../../../assets/js/turtling/laws/stride.js'
import { axisBound, meetAll, nearest, plane } from '../../../assets/js/turtling/laws/meet.js'
import { screwExtrema } from '../../../assets/js/turtling/flow.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'

function scene(source, expected = null) {
    const s = buildWorld({})
    const host = s.hotSwapChild('host', fork('host', 'let P\n' + source))
    drive(s)
    const P = host.children.get('P')
    if (expected) assert.match(host.error?.message ?? host.unresolved?.message ?? '', expected, source)
    else {
        assert.deepEqual(s.errors.map(e => e.message), [], source)
        assert.ok(!host.unresolved, source)
    }
    const at = (f = P) => frameWorldTransform(f).position
    function move(position, frame = P) {
        const answer = s.requestMotion(frame, { position, rotation: frame.transform.deref().rotation }, s.motionRevision)
        assert.equal(answer.kind, 'accept', source)
        drive(s)
        return at(frame)
    }
    return { s, host, P, at, move, state: () => pointStateOf(P, s), rows: () => s.laws.active() }
}

function near(got, want) {
    assert.ok(got?.length === want.length && want.every((x, i) => Math.abs(got[i] - x) < 1e-7), `${got} != ${want}`)
}

const diagonal = 'let P.y = P.x'
for (const source of [diagonal, 'let P.x=P.y', 'let P.y-P.x=0', 'let 0=P.y-P.x',
    'let 2*P.x=2*P.y', 'let 1e-16*(P.y-P.x)=0', 'let P.y/3=P.x/3',
    'let k=1\nfn slant(p,n) p.y-n*p.x\nlet slant(P,k)=0',
    'fn difference(x,y) x-y\nlet difference(P.x,P.y)=0',
    'fn slant(p,k) p.y-k*p.x\nlet 0=slant(P,1)',
    'def align a b do\n let a.x=b.y\nend\nalign P P']) {
    test('one diagonal, two drags: ' + source.replaceAll('\n', '; '), () => {
        const { rows, move, state } = scene(source)
        assert.equal(rows().length, 1)
        const [law] = rows()
        assert.equal(law.feature, 'equation')
        assert.equal(state().locus.kind, 'plane')
        assert.equal(state().dof, 2)
        const check = at => AUTHORED.equation.measure(law, { worldOf: () => at })
        assert.equal(check([0, 1, 0]).status, 'violation')
        assert.equal(check([0, 1e-7, 0]).status, 'valid')
        near(move([6, 2, 7]), [4, 4, 7])
        near(move([2, 10, 3]), [6, 6, 3])
    })
}

test('a scalar passed to an ordinary recipe is a value, unlike a point passed to a measurement', () => {
    const { move } = scene('def incline p k do\n let p.y=k*p.x\nend\nincline P (P.x+2)')
    near(move([5,0,1]), [1,2,1])
    near(move([10,0,1]), [2,4,1])
    assert.equal(scene('fn incline(p,k) p.y-k*p.x\nlet incline(P,P.x+2)=0', /affine/).rows().length, 0)
})
test('a rotating normal crosses every axis without a change of role', () => {
    for (let a = 0; a <= 360; a += 15) {
        const { move, state } = scene(`let a=${a}\nlet P.x*cos(a)+P.y*sin(a)=0\nlet P.z=0`)
        const u = Math.cos(a*Math.PI/180), v = Math.sin(a*Math.PI/180)
        const along = 5*u - 3*v
        assert.equal(state().locus.kind, 'line')
        near(move([3, 5, 1]), [-v*along, u*along, 0])
    }
})

test('the same two coordinate readings survive a displaced and turning author', () => {
    const { move } = scene('jmpto 10 20\nrt 45\nas F do\n let P.y=P.x\n rt 90\nend')
    near(move([8, 2, 7]), [5, 5, 7])
})

test('an offset, a second independent normal and a depth leave a unique point', () => {
    const { P, rows, at, state } = scene('let 2*P.x+P.y-P.z=5\nlet P.x=P.y\nlet P.z=1')
    near(at(), [2, 2, 1])
    near(placementPoint(rows(), P.id), [2, 2, 1])
    assert.equal(state().dof, 0)
})

test('a recipe can be called twice; revisiting one call in a loop revises only its offset', () => {
    const source = `fn slant(p,k) p.y-k*p.x
def stripe p k d do
  let slant(p,k) = d
end
stripe P 1 0
loop 2 do
  stripe P -1 (2+2*count)
end`
    const { rows, move } = scene(source)
    assert.equal(rows().length, 2)
    near(move([6, 2, 7]), [2, 2, 7])
})

test('duplicate geometry retains both owners; retracting one leaves the other', () => {
    const { s, move, rows } = scene(diagonal + '\nlet 2*P.x=2*P.y')
    assert.equal(rows().length, 2)
    s.laws.retract(rows()[0].owner)
    assert.equal(rows().length, 1)
    near(move([8, 4, 1]), [6, 6, 1])
})

test('a coordinate driver replaces; a self equality conjoins without installing a driver', () => {
    const { s, move, rows } = scene('let Q\nlet P.x=Q.y\nlet P.y=P.x\nlet P.x=10')
    assert.equal(rows().length, 2)
    assert.equal(s.readouts.size, 0)
    near(move([1, 2, 3]), [10, 10, 3])
    const follower = scene('let Q\nlet P.x=Q.y')
    const Q = follower.host.children.get('Q')
    follower.move([0, 7, 0], Q)
    near(follower.move([9, 2, 3]), [7, 2, 3])
    near(follower.at(Q), [0, 7, 0])
})

test('zero normal separates all, none, and a surviving axis', () => {
    const free = scene('let P.x=P.x')
    assert.equal(free.state().dof, 3)
    near(free.move([1, 2, 3]), [1, 2, 3])
    const impossible = scene('let P.z=4\nlet P.x=P.x+1', /nonzero constant/)
    assert.equal(impossible.host.error.kind, 'contradiction')
    assert.equal(impossible.rows().length, 1)
    near(impossible.at(), [0, 0, 4])
    near(scene('let P.x=(P.x+2)/2').move([5, 7, 3]), [2, 7, 3])
})

test('unearned sections never become assignments or sampled coefficients', () => {
    for (const [source, failure] of [
        ['let P.x=P.y*P.z', /affine/], ['let P.y=sin(P.x)', /affine/],
        ['let P.y=P.x^2', /affine/], ['let P.x=P.x/(P.y+1)', /affine/],
        ['let k=P.x\nlet P.y-k*P.x=0', /fixed parameters/],
        ['let Q\nlet P.x*Q.y=0', /affine/], ['let Q\nlet Q.y*P.x=0', /affine/],
        ['let P=(P.x,1,2)', /cannot be defined by itself/],
    ]) assert.equal(scene(source, failure).rows().length, 0)
})

const permutations = xs => xs.length ? xs.flatMap(x => permutations(xs.filter(y => y !== x)).map(tail => [x, ...tail])) : [[]]

test('the plane and sphere give a circle, the floor gives two roots, the sign chooses one in all 24 orders', () => {
    const radius = 'let distance(P,origin)=5', floor = 'let P.z=0'
    for (const order of permutations([diagonal, radius])) {
        const { move, state } = scene(order.join('\n'))
        assert.equal(state().locus.kind, 'circle')
        near(move([6, 2, 7]), [20/9, 20/9, 35/9])
    }
    assert.equal(scene([diagonal, radius, floor].join('\n')).state().locus.kind, 'points')
    for (const order of permutations([diagonal, radius, floor, 'let P.x>=0'])) {
        const { at, state } = scene(order.join('\n'))
        assert.equal(state().locus.kind, 'point')
        near(at(), [5/Math.SQRT2, 5/Math.SQRT2, 0])
    }
})

test('bounds clip the plane, then a diagonal rail, without reflecting the hand across the end', () => {
    for (const [suffix, kind, at] of [['', 'intersection', [1,1,7]], ['\nlet P.z=0', 'ray', [1,1,0]],
        ['\nlet P.z=0\nlet P.y>=-1', 'segment', [1,1,0]]]) {
        const { move, state } = scene(diagonal + '\nlet P.x<=1' + suffix)
        assert.equal(state().locus.kind, kind)
        near(move([6, 2, 7]), at)
    }
    const { move, state } = scene(diagonal + '\nlet P.x>=0\nlet P.y<=0')
    assert.equal(state().dof, 1)
    near(move([6, 2, 7]), [0, 0, 7])
})

test('clipped planes agree with a separate search along the normal, without enumerating edges', () => {
    let seed = 41011
    function draw() {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        return seed / 2**31 - 1
    }
    const axes = [0,1,2]
    const box = axes.flatMap(i => [axisBound(i, '>=', -5), axisBound(i, '<=', 5)])
    for (let j = 0; j < 256; j++) {
        const n = axes.map(draw), p = axes.map(() => 5*draw()), wish = axes.map(() => 20*draw())
        const at = t => axes.map(i => Math.min(5, Math.max(-5, wish[i] - t*n[i])))
        const side = t => at(t).reduce((sum, x, i) => sum + (x-p[i])*n[i], 0)
        let lo = -1, hi = 1
        while (side(lo) < 0) lo *= 2
        while (side(hi) > 0) hi *= 2
        for (let i = 0; i < 64; i++) {
            const mid = (lo + hi) / 2
            if (side(mid) > 0) lo = mid
            else hi = mid
        }
        near(nearest(meetAll([plane(p, n), ...box]), wish).at, at(lo))
    }
})
test('a corner contact is a rail, not a paper-thin sheet; a small opening is still a sheet', () => {
    for (const op of ['<=','>=']) {
        const { move, state } = scene(`let P.x+P.y=10\nlet P.x${op}5\nlet P.y${op}5`)
        assert.equal(state().dof, 1)
        near(move([2, 3, 7]), [5, 5, 7])
    }
    assert.equal(scene('let P.x+P.y=10\nlet P.x>=5\nlet P.y>=4.99999').state().dof, 2)
})

test('a loop revisits a site even when the normal turns; a different site cannot revise it', () => {
    const revised = scene('let k=1\nloop 2 do\n let P.y-k*P.x=0\n let k=-1\nend')
    assert.equal(revised.rows().length, 1)
    near(revised.move([6, 2, 7]), [2,-2,7])
    const conflict = scene('let P.y-P.x=3\nlet P.y-P.x=5', /no point in common/)
    assert.equal(conflict.host.error.kind, 'contradiction')
    assert.equal(conflict.rows().length, 1)
    near(conflict.at(), [-1.5,1.5,0])
})
test('the variation agrees with the plane and refuses a transverse stride', () => {
    const { rows, P } = scene(diagonal)
    const ctx = { writerId: P.id }
    const bend = v => normalAcceleration(rows(), ctx, [0,0,0], v)
    assert.match(bend([1,0,0]).reason, /tangent/)
    assert.ok(!bend([1,1,0]).reason)
})

test('the language still distinguishes a reading, a coordinate slot and a compound assertion', () => {
    const [a,b,c] = parseProgram('let y=0\nlet P.y=0\nlet 2*P.y=0')
    assert.deepEqual([a.type,b.value,c.value], ['Declaration','coordinate','equation'])
})

test('the glass, the midpoint and the nearest hand agree without sharing an output', () => {
    const rung = readFileSync(new URL('../../../scripts/play/rungs/where-the-fold-stays.plang', import.meta.url), 'utf8')
    for (const a of [0, 30, 45, 90, 135]) {
        const s = buildWorld({})
        const h = s.hotSwapChild('host', fork('host', rung.replace('a = 45', 'a = ' + a)))
        drive(s)
        const P = h.children.get('P'), Q = h.children.get('Q'), M = h.children.get('M')
        const drag = (frame, position) => {
            assert.equal(s.requestMotion(frame, { ...frameWorldTransform(frame), position }, s.motionRevision, 'world').kind, 'accept')
            drive(s)
        }
        for (const wish of [[80,-20,0], [-25,55,0]]) {
            drag(Q, wish)
            drag(P, wish)
            near(frameWorldTransform(P).position, frameWorldTransform(M).position)
            near(frameWorldTransform(Q).position, wish)
            assert.deepEqual(s.errors.map(e => e.message), [])
        }
    }
})

test('the largest diagonal excursion falls between the Cartesian extrema', () => {
    const turn = 2*Math.PI
    const screw = { omegaRad: [0,0,turn], vDisp: [turn,0,0] }
    const times = screwExtrema(SE3.identity().rotation, screw, [1,1,0])
    near(times.sort((a,b) => a-b), [3/8,7/8])
})
test('a whole turn has the same endpoints as standing still, but visits the tilted great circle', () => {
    const s = buildWorld({ clock: () => 0, capacity: 512 })
    const h = s.hotSwapChild('host', fork('host', `jmpto 0 0 50
let P
home
let P.distance=50
let P.y=P.x
as P do
  lt 45
  speed (100*pi)
  fw (100*pi)
end`), { deferStart: true })
    for (let t = 0; t <= 1000; t += 125) {
        settleThrough(s, t)
        const P = h.children.get('P')
        const phase = 2*Math.PI*t/1000, x = 50*Math.sin(phase)/Math.SQRT2
        assert.ok(!P.unresolved)
        near(frameWorldTransform(P, t).position, [x,x,50*Math.cos(phase)])
    }
})

test('a nonlinear follower cannot borrow a proof about the root trajectory', () => {
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', `let A
jmpto 30 30 0
let B
home
let distance(A,B)=sqrt(1800)
let B.y=B.x
as A do
  speed 10
  fw 10
end`), { deferStart: true })
    settleThrough(s, 1000)
    const A = host.children.get('A')
    assert.match(A.unresolved?.reason ?? '', /continuous path/)
    near(frameWorldTransform(A).position, [0,0,0])
})
