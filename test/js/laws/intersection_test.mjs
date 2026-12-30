import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, fork, drive, worldOf, IDENT } from './harness.mjs'
import { parseProgram, printAST } from '../../../assets/js/turtling/parse.js'
import { pointStateOf } from '../../../assets/js/turtling/laws/point_state.js'
import { marksOf, boundsOf, project } from '../../../assets/js/turtling/laws/constraints.js'
import { handFor, handPassage, sphereHand } from '../../../assets/js/turtling/laws/hand.js'
import { axisBound, radialBound, sphere, plane, point, meet, meetAll, nearest, dofOf, EMPTY } from '../../../assets/js/turtling/laws/meet.js'

const origin = [0,0,0]
const page = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const near = (p, q) => assert.ok(Math.hypot(...p.map((x,i) => x-q[i])) < 1e-7, `${p} vs ${q}`)
const laws = (...terms) => ['let A', ...terms.map(t => 'let A.' + t)].join('\n')

function play(source) {
    const s = buildWorld()
    const host = s.hotSwapChild('host', fork('host', source))
    drive(s)
    const a = host.children.get('A')
    const state = () => pointStateOf(a,s)
    const move = (position, frame = a) => {
        const result = s.requestMotion(frame, { ...IDENT, position }, s.motionRevision, 'world', { drag: true })
        assert.equal(result.kind, 'accept', result.message)
        drive(s)
        return worldOf(a)
    }
    return { s, host, a, state, move }
}

function checkMarks(state, admits) {
    assert.equal(state.status, 'accepted')
    assert.ok(state.interaction.offered)
    assert.ok(boundsOf(state.locus, state.at))
    const marks = marksOf(state.locus, { at: state.at, viewDir: [0,0,1] })
    assert.ok(marks.curves.length > 0)
    for (const curve of [...marks.curves, ...marks.rings]) {
        for (const p of curve) assert.ok(admits(p), String(p))
    }
    return marks
}

test('a distance equality and either bound have distinct replacement rights', () => {
    for (const terms of [['distance=50','distance>=20'], ['distance≥20','distance=50']]) {
        const source = laws(...terms, 'distance≤60', 'distance>=25')
        const ast = parseProgram(source)
        assert.deepEqual([...parseProgram(printAST(ast))], [...ast])
        const { s, state, move } = play(source)
        assert.deepEqual(s.errors, [])
        assert.deepEqual(s.laws.active().map(l => l.predicate).sort(), [25,50,60])
        assert.equal(state().locus.kind, 'sphere')
        assert.equal(state().dof, 2)
        near(move([0,100,0]), [0,50,0])
    }
    const { s, a } = play(laws('distance=50', 'distance>=20', 'distance=10'))
    assert.match(s.errors[0].message, /distance = 10 conflicts with distance >= 20 at line 3/)
    const narrow = play(laws('distance>=20.0000001', 'distance<=20'))
    assert.equal(narrow.s.errors[0].kind, 'contradiction')
    assert.equal(narrow.s.laws.count(),1)
    assert.deepEqual(s.laws.active().map(l => l.predicate), [50,20])
    near(worldOf(a), [50,0,0])
})

test('the cap offers a sphere hand, shows the rim and projects to its nearest point in either order', () => {
    for (const terms of [['distance=50','x>=20'], ['x>=20','distance=50']]) {
        const { state, move, s } = play(laws(...terms))
        const cap = state()
        assert.equal(cap.dof, 2)
        assert.equal(handFor(cap.locus), sphereHand)
        const marks = checkMarks(cap, p => p[0] >= 20-1e-7 && Math.abs(Math.hypot(...p)-50) < 1e-7)
        assert.ok(marks.curves.some(c => c.every(p => Math.abs(p[0]-20) < 1e-7)))
        const rim = [20,Math.sqrt(2100),0]
        near(project(cap, [0,100,0]), rim)
        near(move([0,100,0]), rim)
        near(move([30,40,0]), [30,40,0])
        assert.deepEqual(s.errors, [])
    }
    const { a } = play(laws('distance=50','y>=20'))
    near(worldOf(a), [Math.sqrt(2100),20,0])
})

test('two points can use the same observer without borrowing each other’s cuts', () => {
    const { s, host, a } = play(laws('distance=50','distance>=20','x>=20') +
        '\nlet B\nlet B.distance=50\nlet B.y>=30')
    assert.equal(host.unresolved, null)
    assert.deepEqual(s.errors, [])
    assert.equal(s.laws.count(),5)
    near(worldOf(a),[50,0,0])
    near(worldOf(host.children.get('B')),[40,30,0])
})
test('additional cuts simplify an intersection to an arc, a tangent point or an empty set', () => {
    const ball = sphere(origin,50), x = axisBound(0,'>=',30)
    const cap = meet(ball,x)
    assert.equal(meet(cap,point([0,50,0])), EMPTY)
    assert.equal(meet(cap,point([30,40,0])).kind, 'point')
    const arc = meet(cap,plane(origin,[0,0,1]))
    assert.equal(dofOf(arc),1)
    near(nearest(arc,[0,60,0]).at,[30,40,0])
    const tip = meet(cap,axisBound(1,'>=',40))
    assert.equal(dofOf(tip),0)
    near(tip.at,[30,40,0])
    assert.equal(meet(cap,axisBound(1,'>=',41)), EMPTY)
    const corners = meetAll([sphere(origin,3), ...[1,2,2].flatMap((r,i) =>
        [axisBound(i,'>=',-r),axisBound(i,'<=',r)])])
    assert.equal(corners.kind, 'points')
    assert.equal(corners.at.length,8)
})

test('two crowns: disconnected patches remain movable without certifying a path across the gap', () => {
    const { state, move, a, s } = play(page('two-crowns'))
    const valid = ([x,y,z]) => Math.max(Math.abs(x),Math.abs(y)) <= 18+1e-7 && Math.abs(Math.hypot(x,y,z)-50) < 1e-7
    const marks = checkMarks(state(), valid)
    for (const c of marks.curves) assert.ok(c.every(p => p[2]*c[0][2] > 0))
    const from = move([0,0,90]), to = move([0,0,-90])
    near(from,[0,0,50])
    near(to,[0,0,-50])
    const passage = handPassage(state(), [{ frame: a }], [from], to, { drag: true })
    assert.equal(passage.kind,'visits')
    for (const run of s.readScalar('ink').value.runs) assert.ok(run.every(p => p[2]*run[0][2] > 0))
    near(move([40,40,-1]),[18,18,-Math.sqrt(2500-2*18**2)])
})

test('hollow window: an annular slice retains its interior as well as both clipped rims', () => {
    const { state, move } = play(page('hollow-window'))
    assert.equal(state().dof,2)
    const marks = checkMarks(state(), ([x,y,z]) => x >= 10-1e-7 && z === 0 && Math.hypot(x,y) >= 20-1e-7 && Math.hypot(x,y) <= 50+1e-7)
    const sides = marks.curves.filter(c => c.length === 2)
    assert.equal(sides.length, 2)
    assert.ok(sides.every(([a,b]) => a[1]*b[1] > 0))
    near(move([30,0,10]), [30,0,0])
    near(move([1,0,10]), [20,0,0])
    near(move([0,100,10]), [10,Math.sqrt(2400),0])
})

test('a rim frames the little cap but not the complementary patch with the same rim', () => {
    const ball = sphere(origin,50)
    for (const guard of [axisBound(1,'>=',49),radialBound([0,100,0],'<=',Math.sqrt(2700))]) {
        const cap = meet(ball,guard)
        const bounds = boundsOf(cap,[0,50,0])
        near(bounds.center,[0,49,0])
        assert.ok(Math.abs(bounds.radius-Math.sqrt(99)) < 1e-7)
    }
    for (const guard of [axisBound(1,'<=',49),radialBound([0,100,0],'>=',Math.sqrt(2700))]) {
        const rest = meet(ball,guard)
        assert.deepEqual(boundsOf(rest,[0,-50,0]),{center:origin,radius:50})
    }
})

test('a choice on a clipped rim keeps the same margin through the enclosing patch', () => {
    const crown = meetAll([sphere(origin,50), ...[0,1].flatMap(i => [axisBound(i,'>=',-18),axisBound(i,'<=',18)])])
    const height = Math.sqrt(50**2-2*18**2), keep = [18,-18,-height], wish = [40,-40,0.01]
    near(nearest(crown,wish,{keep}).at,[18,-18,height])
    near(nearest(crown,wish,{keep,margin:1}).at,keep)
    near(nearest(crown,[40,-40,5],{keep,margin:1}).at,[18,-18,height])
})

test('a radial interval cannot grow to touch a disjoint sphere or coaxial circle', () => {
    const ball = sphere(origin,50), rim = meet(ball,plane(origin,[0,0,1]))
    const distance = Math.hypot(50,30)
    for (const [center, limit] of [[origin,50], [[0,0,30],distance]]) {
        assert.equal(meet(rim,radialBound(center,'<=',limit-1e-7)),EMPTY)
        assert.equal(meet(rim,radialBound(center,'<=',limit)).kind,'circle')
    }
    assert.equal(meet(ball,radialBound([1e-15,0,0],'>=',50+1e-7)),EMPTY)
})

test('a wall of the window and a rail on that wall show the same two stretches', () => {
    const paper = plane(origin,[0,0,1]), wall = axisBound(0,'>=',10)
    const floor = radialBound(origin,'>=',20), ceiling = radialBound(origin,'<=',50)
    const rail = plane([10,0,0],[1,0,0])
    const foot = [10,30,0]
    for (const limits of [[floor,ceiling], [floor]]) {
        const window = meetAll([paper,wall,...limits])
        const strokes = locus => {
            const { curves, axes } = marksOf(locus, {at:foot, size:60})
            return [...curves, ...axes].filter(c => c.length === 2)
        }
        const sides = strokes(window)
        assert.equal(sides.length, 2)
        for (const cut of [meet(window, rail), meetAll([rail, ...limits, paper])]) {
            assert.equal(dofOf(cut), 1)
            assert.deepEqual(strokes(cut), sides)
            for (const [a,b] of sides) {
                assert.ok(a[1]*b[1] > 0)
                for (const p of [a,b,a.map((v,i) => (v+b[i])/2)]) {
                    assert.equal(meet(cut,point(p)).kind,'point')
                    near(nearest(cut,p).at,p)
                }
            }
            assert.equal(meet(cut,point([10,0,0])).kind,'empty')
            assert.equal(handPassage({locus:cut}, [{frame:{id:1}}], [foot], [10,-30,0]).kind, 'visits')
        }
    }
})

test('a straight drag on an annulus lends its segment only if the whole segment clears the hole', () => {
    const locus = meetAll([plane(origin,[0,0,1]), radialBound(origin,'>=',1), radialBound(origin,'<=',100)])
    const passage = (from,to) => handPassage({locus}, [{frame:{id:1}}], [from], to, {drag:true})
    for (const y of [0, 0.9999999]) {
        assert.equal(passage([-10,y,0],[90,y,0]).kind, 'visits')
    }
    assert.equal(passage([-80,-60,0],[80,60,0]).kind, 'visits')
    const outside = meetAll([plane(origin,[0,0,1]), radialBound(origin,'>=',1)])
    assert.equal(handPassage({locus:outside}, [{frame:{id:1}}], [[-1e16,-1e16,0]], [1e16,1e16,0], {drag:true}).kind, 'visits')
    for (const y of [1, 10]) {
        const trip = passage([-10,y,0],[90,y,0])
        assert.equal(trip.kind,'path')
        near(trip.sampleAtU(0.1).get(1).position,[0,y,0])
    }
    const cap = meet(sphere(origin,50),axisBound(0,'>=',20))
    assert.equal(handPassage({locus:cap}, [{frame:{id:1}}], [[30,40,0]], [30,-40,0], {drag:true}).kind, 'visits')
})

test('a clipped segment keeps an isolated end without lending it a bridge', () => {
    const locus = meetAll([plane(origin,[0,0,1]), plane(origin,[0,1,0]),
        axisBound(0,'>=',-20), axisBound(0,'<=',40), radialBound(origin,'>=',20)])
    const at = [25,0,0], end = [-20,0,0]
    const { curves, ghosts } = marksOf(locus,{at})
    assert.deepEqual(curves,[[[20,0,0],[40,0,0]]])
    assert.deepEqual(ghosts,[end])
    const drag = to => handPassage({locus}, [{frame:{id:1}}], [at], to, {drag:true})
    assert.equal(drag(end).kind,'visits')
    assert.equal(drag([35,0,0]).kind,'path')
    near(drag(at).sampleAtU(0.5).get(1).position,at)
})

test('a restricted rail lends its stretches and its gap to a downstream pencil', () => {
    const { move,s } = play(`jmpto 20 0
let A
home
let A.y=0
let A.z=0
let A.distance>=10
let A.distance<=50
let Q=(A.x,A.x*A.x/20,0)
let ink=trace A
let graph=trace Q`)
    for (const x of [40,-40,-20]) near(move([x,0,0]),[x,0,0])
    const [ink,graph] = ['ink','graph'].map(name => s.readScalar(name).value.runs)
    assert.deepEqual(ink,[[[20,0,0],[40,0,0]], [[-40,0,0],[-20,0,0]]])
    assert.equal(graph.length,2)
    for (const run of graph) {
        assert.ok(run.length>2)
        for (const [x,y] of run) {
            assert.ok(x*run[0][0]>0)
            assert.ok(Math.abs(y-x*x/20)<1e-8)
        }
    }
})

test('framing a rectangle with a hole includes the corners, not just the hole', () => {
    const cuts = [plane(origin,[0,0,1]), axisBound(0,'>=',10), axisBound(0,'<=',60),
        axisBound(1,'>=',-40), axisBound(1,'<=',40), radialBound(origin,'>=',20)]
    for (const locus of [meetAll(cuts),meetAll(cuts.toReversed())]) {
        const at = [60,40,0]
        const { center, radius } = boundsOf(locus,at)
        const sides = marksOf(locus,{at}).curves.filter(c => c.length === 2)
        assert.equal(sides.length,5)
        for (const x of [10,60]) for (const y of [-40,40]) {
            const corner = [x,y,0]
            assert.equal(sides.flat().filter(p => p.every((v,i) => v === corner[i])).length,2)
            assert.ok(Math.hypot(...center.map((v,i) => v-corner[i])) <= radius+1e-7)
        }
    }
})

test('borrowed moon: the cutting radius and the sphere have different centers', () => {
    const { state, move } = play(page('borrowed-moon'))
    checkMarks(state(), ([x,y,z]) => Math.hypot(x,y,z) <= 40+1e-7 && Math.abs(Math.hypot(x-30,y,z)-50)<1e-7)
    near(move([50,100,0]), [0,40,0])
    const section = meet(state().locus, plane(origin,[0,0,1]))
    assert.equal(section.kind,'circle')
    near(nearest(section,[50,-100,0]).at, [0,-40,0])
})

test('dragging a separate slider turns a cap into a point and restores the whole sphere', () => {
    const { state, move, host, s } = play(page('vanishing-cap'))
    const slide = x => move([x,-75,0], host.children.get('K'))
    near(slide(30), [40,30,0])
    assert.equal(state().locus.kind, 'intersection')
    near(slide(50), [0,50,0])
    assert.equal(state().dof, 0)
    slide(-50)
    assert.equal(state().locus.kind, 'sphere')
    assert.equal(state().dof, 2)
    near(move([0,-100,0]), [0,-50,0])
    assert.deepEqual(s.errors, [])
})
test('a live ceiling can contract, fail and recover without retiring the floor', () => {
    const { move, host, state, s } = play('let K\n' + laws('distance>=20','distance<=50+K.x'))
    const k = host.children.get('K')
    near(move([49,0,0]), [49,0,0])
    near(move([-20,0,0], k), [30,0,0])
    near(move([-35,0,0], k), [30,0,0])
    assert.deepEqual(s.laws.active().map(l => l.predicate), [20,30])
    near(move([-10,0,0], k), [30,0,0])
    near(move([100,0,0]), [40,0,0])
    assert.equal(state().dof, 3)
    assert.deepEqual(s.errors, [])
    assert.equal(meet(radialBound(origin,'>=',20), radialBound(origin,'<=',20)).kind,'sphere')
    assert.equal(play(laws('distance>=0')).state().dof,3)
    assert.equal(play(laws('distance<=0')).state().dof,0)
})
