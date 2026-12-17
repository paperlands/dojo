import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { frameWorldTransform, worldTransform } from '../../../assets/js/turtling/scheduler.js'
import { SE3 } from '../../../assets/js/turtling/se3.js'
import { walkInside, near, walk } from './walk.mjs'
import { worldOf } from './harness.mjs'
import { preparePointRead } from '../../../assets/js/turtling/laws/point_state.js'
import { marksOf } from '../../../assets/js/turtling/laws/constraints.js'

const source = readFileSync(new URL('../../../scripts/play/rungs/the-lancers-return.plang', import.meta.url), 'utf8')
const heading = f => frameWorldTransform(f).rotation.rotateVec(1, 0, 0)

test('the rider keeps the sphere in view without becoming a drag target', () => {
    const w = walk(source)
    const rider = w.point('rider')
    for (let i = 0; i <= 274; i++) {
        w.advance(Math.round(i * 1000 / 30) + 1)
        if (![0,45,90,274].includes(i)) continue
        const state = preparePointRead(w.s, w.s.lastTickTime)(rider)
        assert.equal(state.interaction.offered, false)
        assert.equal(state.interaction.locus, null)
        assert.deepEqual(state.truth.locus, { kind: 'sphere', center: [0,0,0], radius: 100 })
        const marks = marksOf(state.truth.locus, { at: state.at, viewDir: [0,1,1], eye: [0,300,300] })
        assert.equal(marks.rings.length, 1)
        assert.equal(marks.curves.length, 2)
        near(marks.curves[0][0], state.at, 'the parallel follows the rider')
    }
    assert.ok(w.s.done)
})
test('the head carries steering as well as forward motion, even after a repeated summons', () => {
    const w = walkInside(`loop 2 do
  as spear do
    fw 35
  end
  wait 0.1
  rt 90
  fw 50
end`)
    const spear = w.point('spear')
    near(worldOf(spear), [35,0,0])
    w.advance(100)
    near(worldOf(spear), [0,-85,0])
    w.advance(200)
    assert.equal(spear, w.point('spear'))
    near(worldOf(spear), [-85,-50,0])
})

test('an observer can read a carried tip without constraining it', () => {
    const w = walkInside(`as spear do
  fw 35
end
wait 0.1
let Q = (spear.x,spear.y,0)
wait 0.1
rt 90
fw 50`)
    w.advance(100)
    near(worldOf(w.point('Q')), [35,0,0])
    w.advance(200)
    near(worldOf(w.point('Q')), [0,-85,0])
})
test('three right turns steer the attached lance; three destinations transport it', () => {
    const page = readFileSync(new URL('../../../scripts/play/rungs/the-lancers-triangle.plang', import.meta.url), 'utf8')
    const steered = walk(page.replace('triangle A B C', 'loop 3 do\n    fw (pi*R/2)\n    rt 90\n  end'))
    const carried = walk(page)
    for (const t of [1500,3100,4500,6500,9001]) {
        for (const w of [steered,carried]) w.advance(t)
        const pose = w => frameWorldTransform(w.point('rider'), t)
        near(pose(steered).position, pose(carried).position)
    }
    near(worldOf(steered.point('rider').children.get('spear')), [40,0,100])
    near(worldOf(carried.point('rider').children.get('spear')), [0,-40,100])
})
test('the same triangle closes on chords or arcs; only the curved trip turns the spear', () => {
    const triangle = readFileSync(new URL('../../../scripts/play/rungs/the-lancers-triangle.plang', import.meta.url), 'utf8')
        .replace('as rider do', 'let ink = trace rider\nas rider do')
    for (const page of [triangle, triangle.replace('speed (pi*R/6)', '')]) {
        for (const [source, tip] of [
            [page, [0,-40,100]],
            [page.replace('span = 90', 'span = 120'), [-20,-20*Math.sqrt(3),100]],
            [page.replace('triangle A B C', 'triangle A C B'), [0,40,100]],
            [page.replace('let distance(rider,origin) = R', ''), [40,0,100]],
        ]) {
            const w = walk(source)
            w.advance(10000)
            const rider = w.point('rider')
            assert.ok(w.s.done)
            assert.equal(rider.unresolved, null)
            near(worldOf(rider), [0,0,100])
            near(worldOf(rider.children.get('oath')), [45,0,100])
            near(worldOf(rider.children.get('spear')), tip)
            const { runs } = w.s.readScalar('ink').value
            assert.equal(runs.length, 1)
            const [run] = runs
            if (tip[0] === 40) assert.equal(run.length, 4)
            else {
                assert.ok(run.length > 4)
                for (const p of run) assert.ok(Math.abs(Math.hypot(...p) - 100) < 1e-8)
            }
        }
    }
})
function ride(page, corner) {
    const w = walk(page.replace('corner = 90', 'corner = ' + corner))
    const rider = w.point('rider')
    const spear = () => rider.children.get('spear')
    const advance = n => w.advance(Math.round(n * 1000 / 30) + 1)
    for (let i = 0; i <= 364 - corner; i++) {
        advance(i)
        const p = worldOf(rider)
        near(p, frameWorldTransform(rider).rotation.rotateVec(0, 0, 100), 'standing on the sphere')
        const direction = heading(spear())
        near(worldOf(spear()), p.map((x,j) => x + 35 * direction[j]), 'spear starts at the hand')
        if (i === 90) near(p, [100,0,0], 'first corner')
        if (i === 91 && page === source) {
            near(heading(rider), [0,-1,0], 'the rider steers')
            near(heading(spear()), [0,0,-1], 'the spear does not')
        }
    }
    assert.ok(w.s.done)
    assert.equal(rider.unresolved, null)
    near(worldOf(rider), [0,0,100], 'home')
    near(heading(rider), [1,0,0], 'facing the oath')
    near(worldOf(rider.children.get('oath')), [45,0,100], 'the oath stays behind')
    return heading(spear())
}

test('the same three corners bring the rider home with or without the counterturn', () => {
    near(ride(source, 90), [0,-1,0], 'the trip turns the spear')
    near(ride(source.replace('lt turned', 'lt 0'), 90), [1,0,0], 'steering with the rider')
})

test('widen the spherical triangle and leave the spear marks on the world', () => {
    near(ride(source.replace('as spear do', 'as spear world do'), 60), [-0.5,-Math.sqrt(3)/2,0], '120 degrees')
})

const launch = (law, pace, arc) => walk(`jmpto 0 0 50
let A
home
${law}
let trail = trace A
as A do
  ${pace}
  ${arc}
end`)

test('a latitude also keeps the distance; the law does not prescribe a great circle', () => {
    const w = launch('let O = (0,30,10)\nlet distance(A,O) = 50', '', 'arc (20*pi) 0 90')
    near(worldOf(w.point('A')), [40,0,10], 'quarter latitude')
    const [run] = w.s.readScalar('trail').value.runs
    for (const [x,y,z] of run) {
        assert.ok(Math.abs(Math.hypot(x,y-30,z-10) - 50) < 1e-9)
    }
})
for (const pace of ['', 'speed (25*pi)']) {
    test(`a quarter turn preserves the distance for the whole passage: ${pace || 'instant'}`, () => {
        for (const law of ['let A.distance = 50', 'let distance(origin,A) = 50', 'let O = (0,0,0)\nlet distance(O,A) = 50']) {
            const w = launch(law, pace, 'arc (25*pi) 0 90')
            if (pace) {
                w.advance(500)
                const [plot] = w.point('A').plots
                const halfway = SE3.apply(worldTransform(w.point('A')), plot.preview(500).at(-1))
                near(halfway, [Math.sqrt(1250),0,Math.sqrt(1250)], 'halfway')
            }
            w.advance(1000)
            near(worldOf(w.point('A')), [50,0,0], law)
            const { runs } = w.s.readScalar('trail').value
            assert.equal(runs.length, 1)
            assert.ok(runs[0].length > 2)
            assert.ok(runs[0].every(p => Math.abs(Math.hypot(...p) - 50) < 1e-9))
        }
    })

    test(`a smaller circle returns home but cannot claim the sphere: ${pace || 'instant'}`, () => {
        const w = launch('let A.distance = 50', pace, 'arc (40*pi) 0 360')
        assert.ok(w.point('A').unresolved)
        assert.deepEqual(w.s.readScalar('trail').value.runs, [])
    })
}
