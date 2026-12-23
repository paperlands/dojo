import test from 'node:test'
import assert from 'node:assert/strict'
import { comparePassageForms, compareReadingForms, formatDiagnostic, readingTransformationExperiment, runPassageSummary, runReadingQuestions } from './reading_transformations.mjs'
import { walk } from './walk.mjs'
import { at, worldOf } from './harness.mjs'
import { readingPlan } from '../../../assets/js/turtling/laws/reading_plan.js'
import { readConfiguration } from '../../../assets/js/turtling/passage_reading.js'
import { boundaryBetween } from '../../../assets/js/turtling/mafs/tower.js'

const q = (name, supplied, extra = {}) => ({ name, supplied, targets: ['Q'], ...extra })
const ask = (baseline, variants, questions) => compareReadingForms({ baseline, variants, questions })
const revise = body => `let M\nlet N\nlet pilot=M\n${body}\nwait 1\nlet pilot=N`
const inheritedRevise = body => `let M\nlet N\nlet pilot=M\nlet holder\nas holder do\n${body}\nend\nwait 1\nlet pilot=N`
const placed = (extra, expr) => `let M\nas M do\n  jmpto (8,1,0)\nend\nlet pilot=M\n${extra}let Q=(${expr},3,0)`
const mixed = (extra, expr) => `let M\nlet N\nlet pilot=M\nlet other=N\n${extra}let Q=(${expr},3,0)`
const moving = body => `let M\n${body}\nas M do\n  speed 4\n  fw 4\nend`
const fnPlaced = (extra, expr) => `let M\nas M do\n  jmpto (8,1,0)\nend\n${extra}fn halfPoint(p) (p.x/2)\nlet Q=(${expr},3,0)`
const revisionQuestions = [
    q('before revision', { M: [8, 1], N: [8, 1] }, { members: ['M', 'N'] }),
    q('old plan after revision', { M: [8, 1], N: [8, 1] }, { time: 1000, plan: 'previous', members: ['M', 'N'] }),
    q('fresh plan equal positions', { M: [8, 1], N: [8, 1] }, { time: 1000, members: ['M', 'N'] }),
    q('fresh plan separated subjects', { M: [8, 1], N: [-4, 1] }, { time: 1000, members: ['M', 'N'] }),
]
const ok = result => assert.equal(result.ok, true, result.diagnostic ? formatDiagnostic(result.diagnostic) : '')

test('equivalent inline, named, function, alias and inherited forms agree on repeated questions', () => {
    const result = compareReadingForms(readingTransformationExperiment())
    ok(result)
    assert.deepEqual(result.baseline.observations.map(observation => observation.answers.Q), [
        [4, 3, 0],
        [-2, 3, 0],
        [4, 3, 0],
    ])
    for (const observation of result.baseline.observations) {
        assert.deepEqual(observation.stable, { repeat: true, supplied: true, world: true })
        assert.deepEqual(observation.current, { Q: true })
        assert.deepEqual(observation.leaves, { Q: ['M'] })
    }
})

test('agreement includes a hole in the domain, but cannot be earned by missing targets', () => {
    const result = compareReadingForms(readingTransformationExperiment('1/x', [1, 0, -1]))
    ok(result)
    assert.deepEqual(result.baseline.observations.map(o => o.answers.Q), [[1,3,0], null, [-1,3,0]])
    assert.equal(ask('let M', { missing: 'let M' }, [q('no Q', { M: [1,0] })]).ok, false)
})

test('a proposed reading reuses the recorded calls without asking the live evaluator to run again', () => {
    const w = walk(mixed('fn half(p) p.x/2\nlet h=half(M)-half(other)\n', 'h'))
    const M = w.point('M'), N = w.point('N'), Q = w.point('Q')
    const plan = readingPlan([M,N], [Q], w.s)
    const evaluator = w.host.deps.mathEvaluator
    const run = evaluator.run
    let evaluations = 0
    evaluator.run = function (...args) { evaluations++; return run.apply(this, args) }
    try {
        const answer = readConfiguration(plan, new Map([[M, at(8)], [N, at(-4)]]))
        assert.deepEqual(answer.poses.get(Q).position, [6,3,0])
        assert.equal(evaluations, 0)
    } finally { evaluator.run = run }
})

test('mixed expressions keep independent aliases and functions equivalent', () => {
    const result = ask(mixed('', 'M.x/2+N.y-M.x'), {
        named: mixed('let half=M.x/2\n', 'half+N.y-M.x'),
        function: mixed('fn halve(x) x/2\n', 'halve(M.x)+N.y-M.x'),
        alias: mixed('', 'pilot.x/2+other.y-pilot.x'),
        inherited: `let M\nlet N\nlet pilot=M\nlet other=N\nlet holder\nas holder do\n  fn halve(x) x/2\n  let Q=(halve(pilot.x)+other.y-pilot.x,3,0)\nend`,
    }, [
        q('both moved', { M: [8, 1], N: [0, 2] }),
        q('independent alias', { M: [-4, 1], N: [0, 5] }),
        q('repeat first', { M: [8, 1], N: [0, 2] }),
    ])
    ok(result)
    assert.deepEqual(result.baseline.observations.map(observation => observation.answers.Q), [[-2, 3, 0], [7, 3, 0], [-2, 3, 0]])
    for (const observation of result.baseline.observations) {
        assert.deepEqual(observation.leaves, { Q: ['M', 'N'] })
        assert.deepEqual(observation.stable, { repeat: true, supplied: true, world: true })
    }
})

test('actual and proposed readings agree without mutating repeated questions', () => {
    const result = ask(placed('', 'pilot.x/2'), {
        named: placed('let half=pilot.x/2\n', 'half'),
        function: placed('fn halve(x) x/2\n', 'halve(pilot.x)'),
        inherited: `let M\nas M do\n  jmpto (8,1,0)\nend\nlet pilot=M\nlet holder\nas holder do\n  let Q=(pilot.x/2,3,0)\nend`,
    }, [q('actual pose', { M: 'actual' }), q('actual pose repeated', { M: 'actual' })])
    ok(result)
    for (const observation of result.baseline.observations) {
        assert.deepEqual(observation.answers.Q, [4, 3, 0])
        assert.deepEqual(observation.actual.Q, [4, 3, 0])
        assert.deepEqual(observation.supplied.M, [8, 1, 0])
        assert.deepEqual(observation.stable, { repeat: true, supplied: true, world: true })
    }
})

test('equal-position revised subjects change dependency and stale the old plan', () => {
    const result = ask(revise('let Q=(pilot.x/2,3,0)'), {
        named: revise('let half=pilot.x/2\nlet Q=(half,3,0)'),
        function: revise('fn halve(x) x/2\nlet Q=(halve(pilot.x),3,0)'),
        inherited: inheritedRevise('  let Q=(pilot.x/2,3,0)'),
    }, revisionQuestions)
    ok(result)
    const [before, stale, equal, separated] = result.baseline.observations
    assert.deepEqual(before.answers.Q, [4, 3, 0])
    assert.deepEqual(before.leaves, { Q: ['M'] })
    assert.deepEqual(stale.answers.Q, [4, 3, 0])
    assert.deepEqual(stale.current, { Q: false })
    assert.deepEqual(stale.leaves, { Q: ['M'] })
    assert.deepEqual(equal.answers.Q, [4, 3, 0])
    assert.deepEqual(equal.current, { Q: true })
    assert.deepEqual(equal.leaves, { Q: ['N'] })
    assert.deepEqual(separated.answers.Q, [-2, 3, 0])
    assert.deepEqual(separated.leaves, { Q: ['N'] })
})

test('a revised scalar readout to a new same-valued source matches direct revision', () => {
    const result = ask(`let M\nlet N\nlet Q=(M.x/2,3,0)\nwait 1\nlet Q=(N.x/2,3,0)`, {
        named: `let M\nlet N\nlet half=M.x/2\nlet Q=(half,3,0)\nwait 1\nlet half=N.x/2`,
    }, revisionQuestions)
    ok(result)
    const [, stale, equal, separated] = result.baseline.observations
    assert.deepEqual(stale.current, { Q: false })
    assert.deepEqual(stale.answers.Q, [4, 3, 0])
    assert.deepEqual(equal.current, { Q: true })
    assert.deepEqual(equal.answers.Q, [4, 3, 0])
    assert.deepEqual(equal.leaves, { Q: ['N'] })
    assert.deepEqual(separated.answers.Q, [-2, 3, 0])
})

test('a function parameter shadows an outer alias while an independent alias stays separate', () => {
    const result = ask(`let M\nlet N\nlet Q=(N.x/2,3,0)`, {
        shadowed: `let M\nlet N\nlet pilot=M\nlet other=N\nfn halfpoint(pilot) (pilot.x/2)\nlet Q=(halfpoint(other),3,0)`,
        plain: `let M\nlet N\nlet pilot=M\nlet other=N\nfn halfpoint(p) (p.x/2)\nlet Q=(halfpoint(other),3,0)`,
    }, [q('independent aliases', { M: [8, 1], N: [20, 2] }), q('swap aliases', { M: [20, 1], N: [8, 2] })])
    ok(result)
    assert.deepEqual(result.baseline.observations.map(observation => observation.answers.Q), [[10, 3, 0], [4, 3, 0]])
    for (const observation of result.baseline.observations) assert.deepEqual(observation.leaves, { Q: ['N'] })
})

test('an alias snapshot divergence is reported with sources and first divergent answers', () => {
    const baseline = revise('let Q=(pilot.x/2,3,0)')
    const alias = revise('let steersman=pilot\nlet Q=(steersman.x/2,3,0)')
    const result = ask(baseline, { alias }, [
        q('before revision', { M: [8, 1], N: [8, 1] }, { members: ['M', 'N'] }),
        q('after revision separated', { M: [8, 1], N: [-4, 1] }, { time: 1000, members: ['M', 'N'] }),
    ])
    assert.equal(result.ok, false)
    const diagnostic = result.diagnostic
    assert.equal(diagnostic.form, 'alias')
    assert.equal(diagnostic.question.name, 'after revision separated')
    assert.deepEqual(diagnostic.answers, { baseline: { Q: [-2, 3, 0] }, variant: { Q: [4, 3, 0] } })
    assert.ok(diagnostic.differing.includes('answers'))
    assert.ok(diagnostic.differing.includes('leaves'))
    assert.equal(diagnostic.source, alias)
    assert.equal(diagnostic.baselineSource, baseline)
    const text = formatDiagnostic(diagnostic)
    assert.ok(text.includes('steersman=pilot'))
    assert.ok(text.includes('after revision separated'))
    assert.ok(text.includes('[-2,3,0]'))
    assert.ok(text.includes('[4,3,0]'))
})

test('a playhead question uses the moving input without publishing the derived position', () => {
    const timeline = [0, 250, 500, 750, 1000].map(time => q(`t=${time}`, { M: 'actual' }, { time }))
    const result = ask(moving('let Q=(M.x/2,3,0)'), {
        named: moving('let half=M.x/2\nlet Q=(half,3,0)'),
        function: moving('fn halve(x) x/2\nlet Q=(halve(M.x),3,0)'),
        inherited: `let M\nlet pilot=M\nlet holder\nas holder do\n  let Q=(pilot.x/2,3,0)\n  as pilot do\n    speed 4\n    fw 4\n  end\nend`,
    }, timeline)
    ok(result)
    for (const observation of result.baseline.observations) {
        const t = observation.question.time
        assert.deepEqual(observation.supplied.M, [t/250,0,0])
        assert.deepEqual(observation.answers.Q, [t/500,3,0])
        assert.deepEqual(observation.actual.Q, [t === 1000 ? 2 : 0,3,0])
        assert.deepEqual(observation.stable, { repeat: true, supplied: true, world: true })
    }
    assert.deepEqual(result.baseline.observations.at(-1).answers.Q, [2, 3, 0])
    assert.deepEqual(runReadingQuestions(moving('let Q=(M.x/2,3,0)'), timeline).observations, result.baseline.observations)

    const world = walk(`let M\nlet Q=(M.x,M.x^2,0)\nlet ink=trace Q\nas M do\n  speed 4\n  fw 4\nend`)
    const M = world.point('M')
    const Q = world.point('Q')
    const [trace] = Q.plots
    world.advance(500)
    const preview = trace.preview(500)
    const plan = readingPlan([M], [Q], world.s)
    const proposed = readConfiguration(plan, new Map([[M, at(2, 0)]]))
    assert.deepEqual(preview.at(-1), proposed.poses.get(Q).position)
    world.advance(1000)
    assert.deepEqual(worldOf(Q), [4, 16, 0])
})

test('a function receiving a bare place agrees with an alias for proposed and actual readings', () => {
    const result = ask(fnPlaced('let pilot=M\n', 'halfPoint(pilot)'), {
        bare: fnPlaced('', 'halfPoint(M)'),
    }, [q('proposed pose', { M: [8, 1] }), q('actual pose', { M: 'actual' })])
    ok(result)
    for (const observation of result.baseline.observations) {
        assert.deepEqual(observation.answers.Q, [4, 3, 0])
        assert.deepEqual(observation.actual.Q, [4, 3, 0])
    }
})

test('grouping arguments in a tuple preserves beings, without treating them as positions', () => {
    const program = pair => `let M
as M do
  jmpto (2,1)
end
let N
as N do
  jmpto (8,3)
end
fn pair(a,b) (a,b)
fn first(p) p.x
fn second(p) p.y
fn diff(a,b) a.x-b.x
fn gap(t) diff(second(t),first(t))
let Q=(gap(${pair}),3)`
    const result = ask(program('pair(M,N)'), {
        tuple: program('(M,N)'), tupleOfTuples: program('second((M,(M,N)))'),
    }, [q('actual', { M: 'actual', N: 'actual' }), q('reverse', { M: [9,1], N: [4,1] })])
    ok(result)
    assert.deepEqual(result.baseline.observations.map(o => o.answers.Q), [[6,3,0],[-5,3,0]])
})

test('the same function called twice with different beings keeps each argument', () => {
    const double = (fn, expr) => `let M\nas M do\n  jmpto (8,1,0)\nend\nlet N\nas N do\n  jmpto (-4,2,0)\nend\n${fn}let Q=(${expr},3,0)`
    const result = ask(double('', 'M.x/2+N.x/2'), {
        function: double('fn halfPoint(p) (p.x/2)\n', 'halfPoint(M)+halfPoint(N)'),
    }, [
        q('proposed two beings', { M: [8, 1], N: [-4, 2] }),
        q('proposed swap', { M: [-4, 1], N: [20, 2] }),
        q('actual two beings', { M: 'actual', N: 'actual' }),
    ])
    ok(result)
    assert.deepEqual(result.baseline.observations.map(observation => observation.answers.Q), [[2, 3, 0], [8, 3, 0], [2, 3, 0]])
    assert.deepEqual(result.baseline.observations.at(-1).actual.Q, [2, 3, 0])
})

test('single-lane selection preserves branch cuts through tuples, functions, named points and per-axis laws', () => {
    const crossing = (body, target = 'Q') => `let M\nas M do\n  jmpto (-0.3,0,0)\nend\n${body}\nlet ink=trace ${target}\nas M do\n  speed 1\n  fw 1\nend`
    const jumping = comparePassageForms({
        baseline: crossing('let Q=(mod(M.x,1),0,0)'),
        variants: {
            fst: crossing('fn fst(p) p.x\nlet Q=(fst((mod(M.x,1),2)),0,0)'),
            snd: crossing('fn snd(p) p.y\nlet Q=(snd((2,mod(M.x,1))),0,0)'),
            forwarded: crossing('fn id(v) v\nfn fst(p) p.x\nlet Q=(fst(id((mod(M.x,1),2))),0,0)'),
            namedX: crossing('let pair=(mod(M.x,1),M.x)\nlet Q=(pair.x,0,0)'),
            positionFst: crossing('let pair=(mod(M.x,1),M.x)\nfn fst(p) p.x\nlet Q=(fst(pair.position),0,0)'),
            shifted: crossing('let pair=(mod(M.x,1),M.x)+[0,1]\nlet Q=(pair.x,0,0)'),
            perAxis: crossing('let pair\nlet pair.x=mod(M.x,1)\nlet pair.y=M.x\nlet pair.z=0\nlet Q=(pair.x,0,0)'),
        },
    })
    assert.equal(jumping.ok, true, JSON.stringify(jumping.diagnostic))
    assert.equal(jumping.baseline.runCount, 2)

    const smooth = comparePassageForms({
        baseline: crossing('let Q=(M.x,0,0)'),
        variants: {
            unusedFnY: crossing('fn fst(p) p.x\nlet Q=(fst((M.x,mod(M.x,1))),0,0)'),
            unusedNamedX: crossing('let pair=(mod(M.x,1),M.x)\nlet Q=(pair.y,0,0)'),
            unusedPositionSnd: crossing('let pair=(mod(M.x,1),M.x)\nfn snd(p) p.y\nlet Q=(snd(pair.position),0,0)'),
            unusedPerAxis: crossing('let pair\nlet pair.x=mod(M.x,1)\nlet pair.y=M.x\nlet pair.z=0\nlet Q=(pair.y,0,0)'),
        },
    })
    assert.equal(smooth.ok, true, JSON.stringify(smooth.diagnostic))
    assert.equal(smooth.baseline.runCount, 1)

    const shiftedSmooth = walk(crossing('let pair=(mod(M.x,1),M.x)+[0,1]\nlet Q=(pair.y,0,0)'))
    shiftedSmooth.advance(1000)
    assert.equal(shiftedSmooth.s.readScalar('ink').value.runs.length, 1)

    const wholePoint = walk(crossing('let pair=(mod(M.x,1),M.x)', 'pair'))
    wholePoint.advance(1000)
    assert.equal(wholePoint.s.readScalar('ink').value.runs.length, 2)

    const bothLanes = walk(crossing('fn sum(p) p.x+p.y\nlet Q=(sum((mod(M.x,1),M.x)),0,0)'))
    bothLanes.advance(1000)
    assert.equal(bothLanes.s.readScalar('ink').value.runs.length, 2)

    const ambientScale = walk(crossing('let s=mod(M.x,1)\nlet pair=(0,0)+s*[1,2]\nlet Q=(pair.y,0,0)'))
    ambientScale.advance(1000)
    assert.equal(ambientScale.s.readScalar('ink').value.runs.length, 2)
})

test('a proposed place and a swept visit share scalar admission, not discarded components', () => {
    for (const [argument, present] of [['1/M.x',false],['sqrt(M.x-1)',false],['[1,2]/M.x',true]]) {
        const w = walk(`let M=(2,0)
fn keep(a,b) (a,0)
let Q=keep(M.x,${argument})`)
        const M = w.point('M'), Q = w.point('Q')
        const plan = readingPlan([M],[Q],w.s)
        const proposed = x => readConfiguration(plan,new Map([[M,at(x)]])).poses.get(Q)
        assert.deepEqual(proposed(2).position,[2,0,0])
        assert.equal(!!proposed(0),present,argument)
    }
})

test('region partition agrees across tuple and named projections, preserves poles and keeps denial whole-subject', () => {
    const poleQuestions = [q('left', { M: [-1, 0] }), q('hole', { M: [0, 0] }), q('right', { M: [1, 0] })]
    const init = 'let M\nas M do\n  jmpto (1,0,0)\nend\n'
    const pole = ask(init + 'let Q=(1/M.x,3,0)', {
        fst: init + 'fn fst(p) p.x\nlet Q=(fst((1/M.x,2)),3,0)',
        namedX: init + 'let pair=(1/M.x,M.x)\nlet Q=(pair.x,3,0)',
    }, poleQuestions)
    ok(pole)
    assert.deepEqual(pole.baseline.observations.map(o => o.boundary.Q), [null, 'absent', 'gap'])

    const guarded = walk(`let M\nas M do\n  jmpto (0.6,0,0)\nend\nlet pair=(mod(M.x,1),M.x)\nlet pair.x>=0.5\nlet Q=(pair.y,0,0)`)
    const M = guarded.point('M'), Q = guarded.point('Q')
    const plan = readingPlan([M], [Q], guarded.s)
    const allowed = readConfiguration(plan, new Map([[M, at(0.6)]]))
    const denied = readConfiguration(plan, new Map([[M, at(0.2)]]))
    assert.equal(allowed.denied.has(Q), false)
    const across = readConfiguration(plan, new Map([[M, at(1.6)]]))
    assert.equal(across.denied.has(Q), false)
    assert.deepEqual(across.poses.get(Q).position, [1.6,0,0])
    assert.equal(boundaryBetween(allowed.poses.get(Q).region, across.poses.get(Q).region), null)
    assert.equal(denied.denied.has(Q), true)
    assert.equal(denied.poses.get(Q), null)
})

test('a point needs all spatial coordinates to exist even when only one is observed', () => {
    const source = pair => `let M
as M do
  jmpto (-0.3,0)
end
fn pack(a,b) (a,b)
let pair=${pair}
let Q=(pair.y,0)
let ink=trace Q
as M do
  speed 1
  fw 1
end`
    const baseline = source('(1/M.x,M.x)')
    const variants = { packed: source('pack(1/M.x,M.x)') }
    const readings = ask(baseline, variants, [-0.3,0,0.7].map(x => q(String(x), { M: [x,0] })))
    ok(readings)
    assert.deepEqual(readings.baseline.observations.map(o => o.boundary.Q), [null,'absent','gap'])
    const passage = comparePassageForms({ baseline, variants })
    assert.equal(passage.ok, true)
    assert.equal(passage.baseline.runCount, 2)
    assert.equal(runPassageSummary(source('(mod(M.x,1),M.x)')).runCount, 1)
})

test('sweep path preserves single-lane discontinuity and smooth unused-lane selection', () => {
    const jumping = walk('fn fst(p) p.x\nfn curve(t) (fst((mod(t,1),2)),0,0)\nlet p=path(curve,-0.3..0.7)')
    assert.equal(jumping.s.readScalar('p').value.runs.length, 2)
    const smooth = walk('fn fst(p) p.x\nfn curve(t) (fst((t,mod(t,1))),0,0)\nlet p=path(curve,-0.3..0.7)')
    assert.equal(smooth.s.readScalar('p').value.runs.length, 1)
})

test('comparePassageForms rejects missing traces and empty variants, and agrees across clock subdivisions', () => {
    const missing = comparePassageForms({ baseline: 'let M', variants: { missing: 'let N' } })
    assert.equal(missing.ok, false)
    assert.equal(missing.diagnostic.baseline.present, false)
    assert.equal(missing.diagnostic.variant.present, false)
    assert.throws(() => comparePassageForms({ baseline: 'let M', variants: {} }))

    const source = `let M\nas M do\n  jmpto (-0.3,0,0)\nend\nlet Q=(mod(M.x,1),0,0)\nlet ink=trace Q\nas M do\n  speed 1\n  fw 1\nend`
    const finalOnly = runPassageSummary(source, { times: [1000] })
    const staggered = runPassageSummary(source, { times: [250, 500, 750, 1000] })
    assert.equal(finalOnly.present, true)
    assert.equal(finalOnly.runCount, 2)
    assert.equal(staggered.runCount, finalOnly.runCount)
    assert.deepEqual(staggered.endpoints, finalOnly.endpoints)
})

test('user-call argument provenance stays isolated by formal index while preserving strict pole boundaries', () => {
    for (const [expr, want] of [
        ['fst((t,mod(t,1)))', 1],
        ['fst(pack(t,mod(t,1)))', 1],
        ['first(t,mod(t,1))', 1],
        ['first(0.5,mod(t,1))', 1],
        ['fst(pack(mod(t,1),t))', 2],
        ['first(mod(t,1),t)', 2],
        ['first(t,1/t)', 2],
        ['fst((t,1/t))', 1],
    ]) {
        const w = walk(`fn fst(p) p.x\nfn pack(a,b) (a,b)\nfn first(a,b) a\nfn rule(t) (t,${expr})\nlet ink=path(rule,-0.3..0.7)`)
        assert.equal(w.s.readScalar('ink').value.runs.length, want, `sweep ${expr}`)
    }

    const crossing = body => `let M\nas M do\n  jmpto (-0.3,0,0)\nend\nfn fst(p) p.x\nfn pack(a,b) (a,b)\nfn first(a,b) a\n${body}\nlet ink=trace Q\nas M do\n  speed 1\n  fw 1\nend`
    for (const [expr, want] of [
        ['fst(pack(M.x,mod(M.x,1)))', 1],
        ['first(M.x,mod(M.x,1))', 1],
        ['first(0.5,mod(M.x,1))', 1],
        ['fst(pack(mod(M.x,1),M.x))', 2],
        ['first(M.x,1/M.x)', 2],
        ['fst((M.x,1/M.x))', 1],
    ]) {
        const w = walk(crossing(`let Q=(${expr},M.x,0)`))
        w.advance(1000)
        assert.equal(w.s.readScalar('ink').value.runs.length, want, `trace ${expr}`)
    }
})

test('alpha-renaming caller formals preserves answers across live reading, replay and sweep', () => {
    const form = param => `let p\nas p do\n  jmpto (100,200,0)\nend\nlet M\nas M do\n  jmpto (5,0,0)\nend\nfn readP(q) p.x+q\nfn outer(${param}) readP(1)\nlet Q=(outer(M),0,0)`
    const result = ask(form('p'), { renamed: form('z') }, [
        q('initial', { M: [5, 0], p: [100, 200] }),
        q('moved M only', { M: [50, 0], p: [100, 200] }),
        q('moved p', { M: [50, 0], p: [12, 0] }),
    ])
    ok(result)
    assert.deepEqual(result.baseline.observations.map(o => o.answers.Q), [[101, 0, 0], [101, 0, 0], [13, 0, 0]])

    const sweepA = walk('let p=(100,0,0)\nfn readP(q) p.x+q\nfn outer(p) (readP(1),0,0)\nlet ink=path(outer,0..1)')
    const sweepB = walk('let p=(100,0,0)\nfn readP(q) p.x+q\nfn outer(z) (readP(1),0,0)\nlet ink=path(outer,0..1)')
    assert.deepEqual(sweepA.s.readScalar('ink').value.runs, sweepB.s.readScalar('ink').value.runs)
    assert.equal(sweepA.s.readScalar('ink').value.runs[0][0][0], 101)
})

test('an earlier read cannot make a changing selector look fixed', () => {
    const askSelector = expr => runReadingQuestions(`let M
let A0=(1,2)
let A8=(5,2)
fn choose(p) "A[p]".x
let Q=(${expr},0)`, [q('change the selected name', { M: [8,0] })]).observations[0]
    for (const expr of ['"A[M.x]".x+0*M.x', '0*M.x+"A[M.x]".x', 'choose(M.x)']) {
        const observation = askSelector(expr)
        assert.deepEqual(observation.actual.Q, [1,0,0])
        assert.equal(observation.answers.Q, null, expr)
    }
    assert.deepEqual(askSelector('M.x+"A[0]".x').answers.Q, [9,0,0])
})

test('a formal selector cannot borrow its last target when the supplied pose could change it', () => {
    const choose = '((M.x>0)&&"M")||"N"'
    const answer = expr => runReadingQuestions(`let M
let N
let name="M"
fn gx(p) p.x
fn id(p) p
fn via(q) gx(q)
fn first(a,b) a
fn left(p) p.x
fn always(p) "M"
fn chooseAt(t) ((t>0)&&"M")||"N"
let Q=(${expr},3)`, [q('cross the choice', { M: [8,0], N: [42,0] })]).observations[0].answers.Q
    for (const expr of ['gx("M")', 'gx(id("M"))', 'gx(name)', 'via("M")',
        'gx(first("M",M.x))', 'gx(left(("M",M.x)))', 'gx(always(M.x))'])
        assert.deepEqual(answer(expr), [8,3,0], expr)
    for (const expr of [`gx(${choose})`, `via(${choose})`, `gx(id(${choose}))`, 'gx(chooseAt(M.x))',
        `gx(first(${choose},"M"))`, `gx(left((${choose},"M")))`])
        assert.equal(answer(expr), null, expr)
})

test('retargeting a selector through a name or call renews the bound receiver, not the old answer', () => {
    const program = expression => `let M
as M do
  jmpto (2,0)
end
let N
as N do
  jmpto (100,0)
end
fn gx(p) p.x
fn id(p) p
let s="M"
let t=s
let Q=(gx(${expression}),3)
wait 0.5
let s="N"`
    const supplied = { M: [8,0], N: [42,0] }
    const result = ask(program('s'), { named: program('t'), call: program('id(t)'), quoted: program('"[t]"') }, [
        q('before', supplied),
        q('historical', supplied, { time: 600, plan: 'previous' }),
        q('fresh', supplied, { time: 600 }),
    ])
    ok(result)
    assert.deepEqual(result.baseline.observations.map(o => [o.answers.Q[0], o.current.Q]), [[8,true],[8,false],[42,true]])
})

test('a fixed selector survives extraction even when its call also evaluates a moving input', () => {
    const form = receiver => `let M
let N
fn pick(a,b) a
fn gx(p) p.x
fn id(p) p
let s=pick("M",N.x)
let t=id(s)
let Q=(gx(${receiver}),3)`
    const result = ask(form('pick("M",N.x)'), { named: form('s'), chain: form('t'), quoted: form('"[s]"') }, [
        q('first', { M: [8,0], N: [42,0] }),
        q('second', { M: [1,0], N: [-4,0] }),
    ])
    ok(result)
    assert.deepEqual(result.baseline.observations.map(o => o.answers.Q), [[8,3,0],[1,3,0]])
})

test('selector evidence follows every projection of a nested tuple, not just the last', () => {
    const read = (x, y) => runReadingQuestions(`let M
let N
let s=((M.x>0)&&"M")||"N"
fn gx(p) p.x
fn left(p) p.x
fn right(p) p.y
fn pair(a,b) (a,b)
let Q=(gx(${x}),gx(${y}))`, [q('change the choice', { M: [8,0], N: [42,0] })]).observations[0]
    for (const pair of [(a,b) => `(${a},${b})`, (a,b) => `pair(${a},${b})`]) {
        const left = name => `left(right(${pair('M.x', pair(name, 's'))}))`
        const right = name => `right(left(${pair(pair('s', name), 'M.x')}))`
        assert.deepEqual(read(left('"M"'), right('"N"')).answers.Q, [8,42,0])
        assert.equal(read(left('s'), right('"N"')).answers.Q, null)
        assert.equal(read(left('"M"'), right('s')).answers.Q, null)
    }
})

test('plain strings replay as inert arguments while dynamic interpolated selectors fail closed, and def params shadow globals', () => {
    const viaSelector = runReadingQuestions('let M\nfn getx(p) p.x\nlet Q=(getx("M"),2,0)', [
        q('proposed', { M: [8, 0] }),
    ])
    assert.deepEqual(viaSelector.observations[0].answers.Q, [8, 2, 0])

    const unusedString = runReadingQuestions('let M\nfn first(a,b) a\nlet Q=(first(M.x,"notused"),2,0)', [
        q('proposed', { M: [8, 0] }),
    ])
    assert.deepEqual(unusedString.observations[0].answers.Q, [8, 2, 0])

    const dynamic = runReadingQuestions('let M1=(10,0,0)\nlet M\nas M do\n  jmpto (1,0,0)\nend\nlet Q=("M[M.x]".x,2,0)', [
        q('proposed', { M: [1, 0] }),
    ])
    assert.equal(dynamic.observations[0].answers.Q, null)

    const recipeShadow = walk('let p=(100,0,0)\ndef inner p do\n  let r=p.x\nend\ninner 5')
    assert.equal(recipeShadow.s.readScalar('r')?.value ?? null, null)
})


