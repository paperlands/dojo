import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { circle, plane, halfplane, sphere, point, axisBound, meet, meetAll, nearest, dofOf } from '../../../assets/js/turtling/laws/meet.js'
import { marksOf } from '../../../assets/js/turtling/laws/constraints.js'
import { circleHand, handPassage } from '../../../assets/js/turtling/laws/hand.js'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

const zero = [0,0,0], z = [0,0,1]
const rim = circle(zero,z,5)
const paper = plane(zero,z)
const left = axisBound(0,'>=',-3), right = axisBound(0,'<=',3)
const strip = () => meetAll([paper, sphere(zero,5), left, right])
const near = (a,b) => assert.ok(Math.hypot(...a.map((v,i) => v-b[i])) < 1e-6, `${a} ≠ ${b}`)
const member = (locus,p) => meet(locus,point(p)).kind === 'point'

test('a strip cuts a circle into two intervals, not a guessed half-circle or a bridge', () => {
    for (const pieces of [strip(), meet(meet(rim,left),right), meet(left,meet(right,rim)),
        meet(meet(rim,left),meet(rim,right))]) {
        assert.equal(pieces.kind, 'circle')
        assert.equal(dofOf(pieces), 1)
        const { curves } = marksOf(pieces)
        assert.equal(curves.length, 2)
        for (const curve of curves) {
            for (const p of curve) {
                assert.ok(Math.abs(p[0]) <= 3+1e-8 && Math.abs(p[1]) >= 4-1e-8)
                assert.equal(Math.sign(p[1]), Math.sign(curve[0][1]))
                assert.ok(member(pieces,p))
            }
        }
        assert.equal(member(pieces,[5,0,0]), false)
        near(nearest(pieces, [5,0,0], {keep:[3,-4,0]}).at, [3,-4,0])
        near(nearest(pieces, [5,0.1,0]).at, [3,4,0])
        near(nearest(pieces, [0,-10,0]).at, [0,-5,0])
        near(nearest(pieces, zero, {keep:[1,Math.sqrt(24),0]}).at, [1,Math.sqrt(24),0])
        const cut = meet(pieces,plane(zero,[1,0,0]))
        assert.equal(cut.kind, 'points')
        assert.ok(member(cut,[0,-5,0]) && member(cut,[0,5,0]))
        assert.equal(meet(pieces,plane(zero,[0,1,0])).kind,'empty')
    }
})

test('a rectangle on a circle may leave four arcs, four contacts or nothing', () => {
    for (const [limit,kind,count] of [[4.5,'circle',4],[4,'points',4],[3,'empty',0]]) {
        const bounds = [left,right,axisBound(1,'>=',-limit),axisBound(1,'<=',limit)]
        for (const locus of [meetAll([rim,...bounds]),meetAll([rim,...bounds.reverse()]),
            bounds.reduce((locus,wall) => meet(wall,locus),rim)]) {
            assert.equal(locus.kind, kind)
            const { curves, ghosts } = marksOf(locus)
            assert.equal(curves.length + ghosts.length, count)
            for (const p of [...curves.flat(), ...ghosts]) {
                assert.ok(Math.abs(p[0]) <= 3+1e-8 && Math.abs(p[1]) <= limit+1e-8)
            }
        }
    }
})

test('only travel within a single interval admits interpolation', () => {
    const locus = strip()
    const passage = (from,to) => handPassage({locus}, [{frame:{id:1}}], [from], to)
    assert.equal(passage([0,5,0],[0,-5,0]).kind, 'visits')
    const inside = passage([-3,4,0],[3,4,0])
    assert.equal(inside.kind,'path')
    near(inside.sampleAtU(0.5).get(1).position, [0,5,0])
    const anchor = [0,5,0], project = ([x,y]) => ({x:x*100,y:y*100})
    const grip = circleHand.freeze({locus,anchor,project})
    assert.ok(grip)
    const to = circleHand.place(grip, {anchor,project,pointer:project([0,-5,0])})
    near(to,[0,-5,0])
})

test('cuts shorten the walk, not the camera’s view of its supporting circle', () => {
    const ring = circle(zero,z,50), anchor = [0,50,0]
    const cap = meet(ring, axisBound(1,'>=',49))
    const shores = meetAll([ring, axisBound(0,'>=',-10), axisBound(0,'<=',10)])
    for (const locus of [ring, cap, shores]) {
        for (const scale of [0, 0.03, 0.05, 1]) {
            const project = ([x,y]) => ({x, y:y*scale})
            const grip = circleHand.freeze({ locus, anchor, project })
            assert.ok(grip, 'a flattened ring must not fall back to the camera plane')
            const move = p => circleHand.place(grip, { anchor, project, pointer:project(p) })
            const target = [8, Math.sqrt(2500-64), 0]
            if (50*scale < 2) {
                assert.deepEqual(move(target), anchor)
                assert.deepEqual(move([8,-50,0]), anchor)
                continue
            }
            const here = move(target)
            assert.ok(member(locus, here))
            assert.ok(Math.hypot(here[0]-target[0], here[1]-target[1]) < 0.01)
            if (locus === cap) assert.ok(move([50,0,0])[1] >= 49)
            if (locus === shores) {
                const there = move([8,-target[1],0])
                assert.ok(there[1] < -49 && member(locus, there))
                assert.equal(handPassage({locus}, [{frame:{id:1}}], [anchor], there).kind, 'visits')
            }
        }
    }
})

test('a visible grip can turn inward even when the closest sample lies outside the viewport', () => {
    const ring = circle(zero,z,50), cap = meet(ring,axisBound(1,'>=',49))
    const shores = meetAll([ring, axisBound(0,'>=',-40), axisBound(0,'<=',40)])
    for (const [locus, edge] of [[ring,2.9], [cap,0.2], [shores,0.8]]) {
        const x = 0.99 * edge, anchor = [x, Math.sqrt(2500-x*x), 0]
        const project = ([x,y]) => x > edge ? null : { x:5000+x, y:5000+y }
        const grip = circleHand.freeze({ locus, anchor, project })
        const move = p => circleHand.place(grip, { anchor, project, pointer:project(p) })
        assert.deepEqual(move(zero), anchor)
        const inward = move([-9,49,0])
        assert.ok(inward[0] < -8 && member(locus, inward))
    }
})

test('both ends of a long arc compete; its normal cannot break a tie', () => {
    const anchor = [50,0,0], project = ([x,y]) => ({ x:5000+x, y:5000+y })
    for (const sign of [-1,1]) {
        const locus = meet(circle(zero,[0,0,sign],50), axisBound(0,'>=',-40))
        const grip = circleHand.freeze({ locus, anchor, project })
        const move = y => circleHand.place(grip, { anchor, project, pointer:project([-40,y]) })
        assert.deepEqual(move(0), anchor)
        for (const side of [-1,1]) {
            const at = move(side)
            assert.ok(member(locus, at))
            assert.ok(at[0] < -39.99 && side*at[1] >= 30)
        }
    }
})

test('a refused proposal cannot choose the next branch on the other shore', () => {
    const locus = meetAll([circle(zero,z,50),axisBound(0,'>=',-48),axisBound(0,'<=',48)])
    const anchor = [0,50,0], project = ([x,y]) => ({x:x*4, y:y*10})
    const grab = () => circleHand.freeze({ locus, anchor, project })
    const move = (grip,x,y) => circleHand.place(grip, { anchor, project, pointer:project([x,y]) })
    const grip = grab()
    move(grip,5,-20)
    const next = move(grip,-5,-10)
    assert.deepEqual(next, move(grab(),-5,-10))
    assert.ok(next[0] < -47 && next[1] < 0)
})

test('a pointer at the centre cannot decide which disconnected arc to visit', () => {
    const project = ([x,y]) => ({ x: 100*x, y: 100*y })
    for (const width of [10,30,60,90]) {
        const locus = meetAll([circle(zero,z,100),axisBound(0,'>=',-width),axisBound(0,'<=',width)])
        for (let i=0; i<24; i++) {
            const x = width*Math.cos(i)
            const anchor = [x,Math.sqrt(10000-x*x)*(-1)**i,0]
            const grip = circleHand.freeze({ locus, anchor, project })
            near(circleHand.place(grip,{ pointer:project(zero), anchor, project }), anchor)
        }
    }
})

test('a midpoint inherits the gaps of its handle even with no trace on the handle', () => {
    const s = buildWorld({ clock: () => 0, trace: true })
    const host = s.hotSwapChild('host', fork('host', `let O=(0,0)
jmpto 60 80
let P
let P.z=0
let distance(P,O)=100
let P.x>=-60
let P.x<=60
let P.y>=-90
let P.y<=90
let Q
let Q.position-O.position=P.position-Q.position
let small=trace Q world`))
    drive(s)
    assert.equal(host.unresolved, null)
    assert.deepEqual(s.errors, [])
    const p = host.children.get('P')
    for (const [x,y] of [[50,90],[50,-90],[-50,-90],[-60,-80]]) {
        assert.equal(s.requestMotion(p, at(x,y), s.motionRevision, 'world', {drag:true}).kind, 'accept')
        near(worldOf(host.children.get('Q')), worldOf(p).map(v => v/2))
    }
    const runs = s.readScalar('small').value.runs
    assert.equal(runs.length,3)
    assert.ok(runs[0].length>1 && runs[1].length===1 && runs[2].length>1)
    for (const run of runs) for (const [x,y] of run) {
        assert.ok(Math.abs(x)<=30+1e-6 && Math.abs(y)<=45+1e-6)
        assert.ok(x*run[0][0]>0 && y*run[0][1]>0)
        assert.ok(Math.abs(Math.hypot(x,y)-50)<1e-6)
    }
})
test('two shores: the same walls draw, admit and record the same disconnected motion', () => {
    const source = readFileSync(new URL('../../../scripts/play/rungs/two-shores.plang', import.meta.url), 'utf8')
    for (const w of [0,60,100]) {
        const s = buildWorld({ clock: () => 0, trace: true })
        const h = s.hotSwapChild('host', fork('host', source.replace('w = 60', 'w = ' + w)))
        drive(s)
        assert.deepEqual(s.errors, [])
        assert.equal(h.unresolved, null)
        const p = h.children.get('P')
        const state = pointStateOf(p,s)
        assert.equal(state.dof, w ? 1 : 0)
        const { curves, ghosts } = marksOf(state.locus)
        assert.equal(curves.length, w === 100 ? 1 : w === 60 ? 2 : 0)
        assert.equal(ghosts.length, w ? 0 : 2)
        if (w !== 60) continue
        for (const [x,y] of [[60,80],[0,-100],[-60,-80],[0,100]]) {
            assert.equal(s.requestMotion(p, at(x,y), s.motionRevision, 'world', {drag:true}).kind, 'accept')
            near(worldOf(p), [x,y,0])
        }
        const runs = s.readScalar('ink').value.runs
        assert.equal(runs.length,3)
        assert.deepEqual(runs.map(r => Math.sign(r[0][1])), [1,-1,1])
        assert.ok(runs[0].length > 2 && runs[1].length > 2)
        for (const run of runs) for (const q of run) {
            assert.ok(Math.abs(q[0]) <= w+1e-6)
            assert.ok(Math.sign(run[0][1]) * q[1] >= 80-1e-6)
            assert.ok(Math.abs(Math.hypot(...q)-100) <= 1e-6)
        }
    }
})

test('the same signed cuts commute with a supporting sphere and a further distance', () => {
    const a = halfplane([-3,0,0],z,[1,0,0]), b = halfplane([3,0,0],z,[-1,0,0])
    const ball = sphere(zero,5)
    for (const order of [[a,b,ball],[b,a,ball],[a,ball,b],[ball,b,a]]) {
        const arc = meetAll(order)
        assert.equal(marksOf(arc).curves.length,2)
        const two = meet(arc,sphere([6,0,0],5))
        assert.equal(two.kind,'points')
        assert.ok(member(two,[3,-4,0]) && member(two,[3,4,0]))
    }
})

test('narrow intervals keep both ends even when the chord rounds to the radius', () => {
    for (const w of [1e-3,1e-5,1e-6,1e-7]) {
        const set = meetAll([circle(zero,z,100),axisBound(0,'>=',-w),axisBound(0,'<=',w)])
        const { curves } = marksOf(set)
        assert.equal(curves.length,2)
        for (const curve of curves) {
            assert.ok(Math.abs(Math.abs(curve.at(-1)[0]-curve[0][0])-2*w) < 1e-11)
        }
        assert.ok(Math.abs(nearest(set,[10,-100,0]).at[0]-w) < 1e-11)
    }
})
test('a surviving contact beside an arc remains a choice, not a zero-length stroke', () => {
    const cuts = [left,axisBound(0,'<=',4),axisBound(1,'>=',0),axisBound(1,'<=',4)]
    for (const locus of [meetAll([rim,...cuts]), cuts.reverse().reduce((a,b) => meet(a,b),rim)]) {
        const { curves, ghosts } = marksOf(locus)
        assert.equal(curves.length,1)
        assert.equal(ghosts.length,1)
        near(ghosts[0],[-3,4,0])
        near(nearest(locus,[-4,4,0]).at,[-3,4,0])
        assert.ok(curves[0].every(([x,y]) => x>=3-1e-8 && y>=3-1e-8))
        assert.equal(handPassage({locus},[{frame:{id:1}}],ghosts,[3,4,0]).kind,'visits')
    }
})
test('coordinate stops cannot erase a signed cut before it sees the support', () => {
    const rightHalf = halfplane(zero,z,[1,0,0])
    const horizontal = [axisBound(1,'>=',0),axisBound(1,'<=',0)]
    for (const cuts of [[rightHalf,...horizontal],[...horizontal,rightHalf]]) {
        const rail = meetAll(cuts)
        assert.equal(rail.kind,'ray')
        assert.ok(member(rail,[3,0,0]))
        assert.ok(!member(rail,[-3,0,0]))
        assert.ok(!member(rail,[3,0,1]))
    }
    const wall = axisBound(1,'<=',3)
    assert.deepEqual(meetAll([wall,rightHalf]), meet(wall,rightHalf))
})

test('a further half-plane can keep one arc or just its tips', () => {
    const keep = y => halfplane([0,y,0],z,[0,1,0])
    const cap = meet(strip(),keep(0))
    assert.equal(marksOf(cap).curves.length,1)
    assert.ok(member(cap,[0,5,0]))
    assert.equal(member(cap,[0,-5,0]),false)
    assert.equal(meet(cap,keep(5)).kind,'point')
    assert.equal(meet(strip(),keep(6)).kind,'empty')
})
