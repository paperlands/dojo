import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'
import { near } from './walk.mjs'
import { compareReadingForms, formatDiagnostic } from './reading_transformations.mjs'
import { readingPlan } from '../../../assets/js/turtling/laws/reading_plan.js'
import { readConfiguration } from '../../../assets/js/turtling/passage_reading.js'
import { projected } from '../../../assets/js/turtling/numerics.js'

function play(score) {
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', score), { deferStart: true })
    let draws = 0
    host.deps.mathEvaluator.constants.random = () => ++draws / 1000
    drive(s)
    const point = name => host.children.get(name)
    const value = name => s.readScalar(name).value
    const move = (name, x, y) => {
        assert.equal(s.requestMotion(point(name), at(x, y), s.motionRevision, 'world').kind, 'accept')
        drive(s)
        assert.deepEqual(s.errors, [])
    }
    return { s, point, move, draws: () => draws, run: name => value(name).runs[0], scalar: name => projected(value(name)) }
}

test('selecting a named component agrees with the original facet, an alias and a function', () => {
    const start = 'jmpto 30 60 9\nlet B\n'
    const result = compareReadingForms({
        baseline: start + 'let Q=(B.x,B.y,B.z)',
        variants: {
            direct: start + 'let v=B.position\nlet Q=(v.x,v.y,v.z)',
            separate: start + 'let v=[B.x,B.y,B.z]\nlet Q=(v.x,v.y,v.z)',
            alias: start + 'let v=B.position\nlet w=v\nlet Q=(w.x,w.y,w.z)',
            formal: start + 'fn pos(t) (t.x,t.y,t.z)\nlet v=B.position\nlet Q=pos(v)',
        },
        questions: [[60,30,12], [20,-10,9], [30,60,9]].map(B => ({ supplied: { B }, targets: ['Q'] })),
    })
    assert.ok(result.ok, formatDiagnostic(result.diagnostic))
})

test('the question asks for one component; replay needs the vector it came from', () => {
    const { point, move, draws, run } = play(`jmpto 2 1
let B
let v=B.position
let Q
let Q.x=v.x+random
fn line(t) (v.y+t,t*v.x)
let ink=path(line,steps(0..1,4))`)
    for (const [x, y, count] of [[2,1,1], [2,4,1], [7,4,2], [7,8,2], [2,1,3]]) {
        move('B', x, y)
        assert.equal(draws(), count)
        assert.ok(Math.abs(worldOf(point('Q'))[0] - (x + count / 1000)) < 1e-12)
        for (const [i, p] of run('ink').entries()) near(p, [y + i / 4, x * i / 4, 0])
    }
})

test('a missing component is not a missing vector or an invented zero', () => {
    const { s } = play('let v=[2,3]\nlet Q\nlet Q.x=v.z')
    assert.match(s.errors[0].message, /coordinate payload must be finite/)
    assert.equal(s.laws.count(), 0)
    const w = play('let B\nlet v=[2,B.x,9]\nlet Q\nlet Q.x=v.z\nwait 1\nlet v=[2,B.x]\nwait 1\nlet v=[2,B.x,12]')
    assert.equal(worldOf(w.point('Q'))[0], 12)
    assert.deepEqual(w.s.errors, [])
})

test('a sampled vector is held in the forecast without freezing the rest of the point', () => {
    const { s, point, move, draws } = play('jmpto 30 60\nlet B\nlet X\nlet v=[B.x+0*random,B.y]\nlet Q=(X.x+v.x,0)')
    const X = point('X'), Q = point('Q')
    const plan = readingPlan([X], [Q], s)
    const answer = readConfiguration(plan, new Map([[X, at(100)]])).poses.get(Q)
    near(answer.position, [130,0,0])
    move('B', 40, 0)
    move('X', 100, 0)
    near(worldOf(Q), answer.position)
    assert.equal(draws(), 1)
})

const score = readFileSync(new URL('../../../scripts/play/rungs/two-tangents.plang', import.meta.url), 'utf8')

test('one fold gives the curve, its tangents and the same arc drawn from three new controls', () => {
    const { s, point, move, run, scalar } = play(score)
    const roots = ['A','B','C','hand'].map(point)
    const targets = ['left','knot','right','twin'].map(point)
    const pose = name => worldOf(point(name))
    for (const [name, x, y] of [['hand',130,30], ['hand',190,-30], ['hand',160,0], ['hand',100,60],
        ['B',-85,-85], ['hand',220,-60], ['B',25,100], ['hand',120,-15], ['A',-200,-60]]) {
        const supplied = new Map(roots.map(p => [p, p === point(name) ? at(x, y) : at(...worldOf(p))]))
        const plan = readingPlan(roots, targets, s)
        const { poses } = readConfiguration(plan, supplied)
        move(name, x, y)
        for (const p of targets) near(worldOf(p), poses.get(p).position)
        const [A,B,C] = roots.slice(0,3).map(worldOf)
        const curve = t => A.map((a,i) => (1-t)**2*a + 2*t*(1-t)*B[i] + t*t*C[i])
        const tangent = (t, r) => curve(t).map((p,i) => p + (r-t)*((1-t)*(B[i]-A[i]) + t*(C[i]-B[i])))
        const u = scalar('u'), v = scalar('v')
        near(pose('twin'), [100+120*v, -60+120*u, 0])
        near(pose('left'), curve(u))
        near(pose('right'), curve(v))
        near(pose('knot'), tangent(u,v))
        near(pose('knot'), tangent(v,u))
        for (const [key,t] of [['one',u], ['two',v]]) {
            const [from,to] = run(key)
            near(from, tangent(t,0))
            near(to, tangent(t,1))
        }
        const piece = run('piece')
        assert.equal(piece.length, 41)
        for (const [i,p] of piece.entries()) near(p, curve(u+(v-u)*i/40))
        assert.ok(Math.abs(scalar('part') - (v-u)**3 * scalar('whole')) < 1e-8)
        assert.ok(Math.abs(scalar('error')) < 1e-8)
    }
})
