import test from 'node:test'
import assert from 'node:assert/strict'
import { walk } from './walk.mjs'
import { at, fork, worldOf } from './harness.mjs'
import { readingPlan } from '../../../assets/js/turtling/laws/reading_plan.js'
import { readConfiguration } from '../../../assets/js/turtling/passage_reading.js'
import { projectRoads } from '../../../assets/js/turtling/standing_trace.js'
import { applyCheckedSplice, captureConditions, createSourceSnapshot, runTrial } from '../../../assets/js/turtling/trial_reading.js'

test('one unplotted plan reads hypothetical worlds without installing, resampling or reusing the last sample', () => {
    const w = walk(`let M
let O=(0,0)
let h=M.x/2
let A=(h,O.y,0)
let A.x<=M.y+10
let Q=(2*A.x,A.y,0)`)
    const M = w.point('M'), A = w.point('A'), Q = w.point('Q')
    const laws = w.s.laws.active(), epoch = w.s.motionRevision
    const plan = readingPlan([M], [Q], w.s)
    const good = new Map([[M, at(8, 1)]])
    const first = readConfiguration(plan, good)
    assert.equal(good.size, 1)
    assert.deepEqual(first.poses.get(A).position, [4, 0, 0])
    assert.deepEqual(first.poses.get(Q).position, [8, 0, 0])
    assert.deepEqual([...first.clearance.values()], [7])
    const outside = readConfiguration(plan, new Map([[M, at(32, 1)]]))
    assert.deepEqual([...outside.clearance.values()], [-5])
    assert.ok(outside.denied.has(A) && outside.denied.has(Q))
    assert.ok(readConfiguration(plan, new Map()).denied.has(Q))
    for (const bad of [null, {}, { position: null }, at(NaN)]) {
        const result = readConfiguration(plan, new Map([[M, bad]]))
        assert.ok(result.denied.has(A) && result.denied.has(Q))
    }
    assert.deepEqual(readConfiguration(plan, good), first)
    assert.equal(w.s.motionRevision, epoch)
    assert.equal(w.s.laws.active(), laws)
    for (const subject of [M, A, Q]) assert.deepEqual(worldOf(subject), [0, 0, 0])
    const guard = laws.find(l => l.feature === 'coordinate')
    w.s.readouts.retire(guard.scope, guard.address)
    assert.equal(plan.at(-1).current(), false)
    assert.deepEqual(readConfiguration(plan, good), first)
})

test('a proposed pose answers through the same subject, scalar and function as the live world', () => {
    for (const expr of ['M.x/2', 'pilot.x/2', 'half', 'halve(pilot.x)', 'halve(pilot.x)+M.x-pilot.x']) {
        const w = walk(`let M
let pilot=M
let half=pilot.x/2
fn halve(x) x/2
let Q=(${expr},3,0)`)
        const M = w.point('M'), Q = w.point('Q')
        const plan = readingPlan([M], [Q], w.s)
        const before = w.s.motionRevision
        for (const x of [8, -4, 8]) {
            const reading = readConfiguration(plan, new Map([[M, at(x, 1)]]))
            assert.deepEqual(reading.poses.get(Q)?.position, [x/2, 3, 0], expr)
        }
        assert.deepEqual(worldOf(Q), [0, 3, 0])
        assert.equal(w.s.motionRevision, before)
        w.move('M', 8, 1)
        w.advance(1)
        assert.deepEqual(worldOf(Q), [4, 3, 0], expr)
    }
})

test('equal answers do not conceal a change of subject, or rewrite an earlier question', () => {
    for (const expr of ['pilot.x/2', 'half']) {
        const w = walk(`let M
let B
let pilot=M
let half=pilot.x/2
let Q=(${expr},3,0)
wait 1
let pilot=B`)
        const M = w.point('M'), B = w.point('B'), Q = w.point('Q')
        const supplied = new Map([[M, at(8,0)], [B, at(-8,0)]])
        const ask = plan => readConfiguration(plan, supplied).poses.get(Q)?.position
        const old = readingPlan([M,B], [Q], w.s)
        assert.equal(old.at(-1).current(), true)
        w.advance(1000)
        assert.equal(old.at(-1).current(), false)
        const fresh = readingPlan([M,B], [Q], w.s)
        assert.deepEqual(ask(fresh), [-4,3,0], expr)
        assert.deepEqual(ask(old), [4,3,0], expr)
        assert.deepEqual(worldOf(Q), [0,3,0])
    }
})

test('a held sample can be reused; a hypothetical world cannot ask for a new draw', () => {
    for (const term of ['offset', 'random']) {
        const w = walk(`let M
let pilot=M
let offset=random
let Q=(pilot.x+${term},0)
wait 1
let pilot=M`)
        const M = w.point('M'), Q = w.point('Q')
        const saved = w.s.readScalar('offset').value
        let draws = 0
        w.host.deps.mathEvaluator.constants.random = () => ++draws
        for (const time of [0, 1000]) {
            w.advance(time)
            const plan = readingPlan([M], [Q], w.s)
            for (const x of [3, 7]) {
                const image = readConfiguration(plan, new Map([[M, at(x,0)]]))
                assert.equal(image.poses.get(Q)?.position[0], term === 'offset' ? x + saved : undefined)
            }
        }
        assert.equal(draws, 0)
    }
})

test('factoring a parabola through a being and scalar preserves its interior, not just its endpoints', () => {
    function draw(x) {
        const w = walk(`let M
let pilot=M
let h=pilot.x
let Q=(${x},(${x})^2,0)
let ink=trace Q
as M do
  speed 4
  fw 4
end`)
        const [trace] = w.point('Q').plots
        w.advance(500)
        const preview = trace.preview(500)
        assert.deepEqual(preview?.at(-1), [2,4,0])
        w.advance(1000)
        return { preview, runs: w.s.readScalar('ink').value.runs }
    }
    const direct = draw('M.x')
    assert.deepEqual(draw('pilot.x'), direct)
    assert.deepEqual(draw('h'), direct)
})

const pinForms = [
    'let O=(0,0,0)',
    'let O\nlet O.y=0\nlet O.x=0\nlet O.z=0',
    'let O\nlet O.x<=0\nlet O.y=0\nlet O.x>=0\nlet O.z=0',
]

test('a checked edit and a passage agree at the midpoint for every static spelling of the anchor', () => {
    const { conditions } = captureConditions({})
    for (const anchor of pinForms) {
        const image = 'let Q=(M.x,M.x^2+O.x,0)'
        const snapshot = createSourceSnapshot([anchor, 'let M=(0,0)', image, 'jmpto Q'].join('\n'))
        const from = snapshot.source.indexOf('M=(') + 3
        const w = walk([anchor, 'let M', image].join('\n'))
        const M = w.point('M'), Q = w.point('Q')
        const plan = readingPlan([M], [Q], w.s)
        for (const x of [0, 6, 12]) {
            const edit = applyCheckedSplice(snapshot, { from, to: from+1, expectedText: '0', insert: String(x) })
            const trial = runTrial(edit.toSnapshot, conditions)
            assert.deepEqual(trial.terminalPose.position, [x, x*x, 0])
            assert.deepEqual(readConfiguration(plan, new Map([[M, at(x)]])).poses.get(Q)?.position, trial.terminalPose.position)
        }
        const law = w.s.laws.active().find(l => l.endpoints.includes(w.point('O').id))
        w.s.laws.apply(law)
        assert.equal(plan.at(-1).current(), false, 'an equal answer is not the same installation')
    }
})

test('an equivalent static anchor cannot bridge a pole; an unproved anchor cannot supply a chord', () => {
    for (const pace of ['', 'speed 12']) for (const anchor of [...pinForms, 'let O']) {
        const w = walk([anchor, 'let M', 'let Q=(M.x,1/(M.x-6)+O.x,0)', 'let A=(Q.x,Q.y,0)',
            'let ink=trace Q', 'let image=trace A', 'as M do', pace, 'fw 12', 'end'].join('\n'))
        w.advance(1000)
        for (const name of ['ink','image']) {
            const runs = w.s.readScalar(name).value.runs
            assert.equal(runs.length, 2, anchor)
            assert.equal(runs[0].length > 1, anchor !== 'let O')
            assert.ok(runs[0].every(([x]) => x < 6) && runs[1].every(([x]) => x > 6))
        }
    }
})

test('an unrelated movement never interrupts another reading; matching live limits are not a static writer', () => {
    const w = walk('let M\nlet N\nlet O\nlet O.x>=N.x\nlet O.x<=N.x\nlet O.y=0\nlet O.z=0\nlet Q=(M.x,M.x^2+O.x,0)\nlet T')
    const Q = w.point('Q')
    assert.deepEqual(readingPlan([w.point('T')], [Q], w.s), [])
    const M = w.point('M')
    const plan = readingPlan([M], [Q], w.s)
    assert.ok(readConfiguration(plan, new Map([[M, at(6)]])).denied.has(Q))
})
test('unreadable geometry propagates through a scalar and an unplotted point regardless of request order', () => {
    const w = walk('let M\nlet O\nlet h=M.x^2+O.x\nlet Q=(M.x,h,0)\nlet A=(Q.x,Q.y,0)')
    const [M,Q,A] = ['M','Q','A'].map(w.point)
    for (const targets of [[A], [A,Q], [Q,A]]) {
        const plan = readingPlan([M], targets, w.s)
        const result = readConfiguration(plan, new Map([[M,at(6)]]))
        for (const target of targets) {
            const row = plan.find(r => r.target === target)
            assert.ok(row.unsupported && row.current())
            assert.ok(result.denied.has(target))
        }
    }
})
test('two sphere charts agree after a change of coordinates only where both can answer', () => {
    const w = walk(`let A
let A.distance=50
let S=(50*A.x/(50+A.z),50*A.y/(50+A.z),0)
let N=(50*A.x/(50-A.z),50*A.y/(50-A.z),0)
let d=S.x^2+S.y^2
let T=(2500*S.x/d,2500*S.y/d,0)`)
    const [A,S,N,T] = ['A','S','N','T'].map(w.point)
    const revision = w.s.motionRevision
    const plan = readingPlan([A], [S,N,T], w.s)
    const read = (y, z) => {
        const x = Math.sqrt(2500-y*y-z*z)
        const { poses } = readConfiguration(plan, new Map([[A, { position: [x,y,z] }]]))
        return [S,N,T].map(frame => poses.get(frame)?.position)
    }
    for (const [dy,dz] of [[1,0],[0,1],[3,4]]) {
        const h = 0.001
        const plus = read(h*dy, h*dz), minus = read(-h*dy, -h*dz)
        for (const row of [plus, minus]) {
            assert.ok(row[1].every((x,i) => Math.abs(x - row[2][i]) < 1e-10))
        }
        const expected = [[-dz,dy,0], [dz,dy,0], [dz,dy,0]]
        plus.forEach((p,i) => p.forEach((x,j) => {
            assert.ok(Math.abs((x - minus[i][j])/(2*h) - expected[i][j]) < 1e-7)
        }))
    }
    assert.deepEqual(read(0,50), [[0,0,0], undefined, undefined])
    assert.deepEqual(read(0,-50), [undefined, [0,0,0], undefined])
    assert.deepEqual(worldOf(A), [50,0,0])
    assert.equal(w.s.motionRevision, revision)
})

test('checking during a temporary guard cannot change what remains current afterwards', () => {
    const w = walk('let M=(1,0)\nlet Q=(M.x*2,0)')
    const plan = () => readingPlan([w.point('M')], [w.point('Q')], w.s).at(-1)
    const observed = plan(), untouched = plan()
    const guard = code => {
        w.s.hotSwapChild('guard', fork('guard', code))
        w.advance(0)
    }
    guard('let Q.x >= -100')
    assert.equal(observed.current(), false)
    guard('')
    assert.equal(untouched.current(), true)
    assert.equal(observed.current(), untouched.current())
    w.s.hotSwapChild('host', fork('host', 'let M=(1,0)\nlet Q=(M.x*2,0)'))
    w.advance(0)
    assert.equal(observed.current(), false)
})

test('building and rechecking a diamond visit each projection once per question', () => {
    const levels = Array.from({ length: 7 }, (_, i) =>
        `let a${i+1}=a${i}+b${i}\nlet b${i+1}=a${i}-b${i}`)
    const w = walk(['let M', 'let a0=M.x', 'let b0=M.y', ...levels, 'let Q=(a7,b7)'].join('\n'))
    const { readouts, laws, registry } = w.s
    let calls = 0
    const counted = Object.create(readouts)
    counted.projectionOf = id => {
        const p = readouts.projectionOf(id)
        return { ...p, current() { calls++; return p.current() } }
    }
    const plan = readingPlan([w.point('M')], [w.point('Q')], { laws, registry, readouts: counted })
    assert.equal(plan.length, 17)
    assert.equal(calls, plan.length)
    w.s.hotSwapChild('other', fork('other', 'let X=(4,5,6)'))
    w.advance(0)
    for (let i = 0; i < 2; i++) {
        calls = 0
        assert.equal(plan.at(-1).current(), true)
        assert.equal(calls, plan.length)
    }
})

test('one incidence scan supplies many readers and a new scan follows an installation change', () => {
    const names = Array.from({ length: 32 }, (_, i) => 'P' + i)
    const w = walk(['let M', ...names.map(name => `let ${name}=(M.x,M.y,0)`)].join('\n'))
    const { laws, readouts } = w.s
    let scans = 0
    const counted = {
        get version() { return laws.version },
        lawAt: key => laws.lawAt(key),
        active() { scans++; return laws.active() },
    }
    const plan = readingPlan([w.point('M')], names.map(n => w.point(n)), { laws: counted, readouts })
    assert.equal(plan.length, names.length)
    assert.equal(scans, 1)
    const last = laws.active().at(-1)
    laws.retract(last.owner)
    assert.ok(plan.slice(0, -1).every(r => r.current()))
    assert.equal(plan.at(-1).current(), false)
    assert.equal(scans, 2)
})

test('the very same bound expression can be asked of the held and the proposed follower', () => {
    for (const [rhs, x, expected] of [['T.x+10', 15, [false, true]], ['10-T.x', 8, [true, false]]]) {
        const w = walk(`let M
let O=(0,0)
let S
let T
let T.position-O.position=S.position-T.position
let S.x=M.x/2
let S.x<=${rhs}`)
        const T = w.point('T')
        const law = w.s.laws.active().find(l => l.expression.op === '<=')
        const { id } = w.s.readouts.drivenAnswer(law.scope, law.address)
        const plan = readingPlan([T], [id], w.s)
        const passes = n => x <= readConfiguration(plan, new Map([[T, at(n)]])).poses.get(id)
        assert.deepEqual([passes(0), passes(x/2)], expected)
        assert.deepEqual(worldOf(T), [0, 0, 0])
        assert.equal(w.s.laws.lawAt(law.address).predicate, 10)
    }
})

test('an incomplete supplied road cannot publish undefined coordinates', () => {
    const w = walk('let M\nlet ink=trace M')
    const frame = w.point('M')
    for (const hole of [0, 0.5, 1]) {
        const sampleAtU = u => u === hole ? new Map() : new Map([[frame.id, at(u)]])
        const roads = projectRoads([{ frame }], { passage: { kind: 'path', segments: 2, sampleAtU } })
        assert.equal(roads.get(frame.id).kind, 'unavailable')
    }
})

test('an unsupported mechanical obligation cannot become a straight chord across a pole', () => {
    const w = walk(`let M
let O=(0,0,0)
let A=(M.x,1/(M.x-6),0)
let C
let C.position-A.position=O.position-C.position
let ink=trace A
let Q=(A.x,A.y,0)
let image=trace Q
as M do
  speed 12
  fw 12
end`)
    w.advance(500)
    for (const name of ['A', 'Q']) assert.equal([...w.point(name).plots][0].preview(500), null)
    w.advance(1000)
    for (const name of ['ink', 'image']) {
        assert.deepEqual(w.s.readScalar(name).value.runs, [[[0,-1/6,0]], [[12,1/6,0]]])
    }
})
