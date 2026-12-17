import test from 'node:test'
import assert from 'node:assert/strict'
import { near, walk } from './walk.mjs'
import { capturePreviousWalkSpecs } from '../../../assets/js/turtling/hand_ghost.js'
import { walkRunsAt } from '../../../assets/js/turtling/trace_evidence.js'
import { tracePoints } from '../../../assets/js/turtling/trace_builder.js'

function experiment(move, extra = '') {
    const w = walk(`as arm do
  jmp 35
  as nib do
    jmp 10
    wait 1/2
    speed 10
    fw 20
  end
  wait 1
  ${move}
end
${extra}
let track = trace nib world
let own = trace nib nib
wait 3
as pupil do
  jmp 45
  speed 10
  path track
end`, { trace: true })
    const nib = w.point('arm').children.get('nib')
    const [paper, own] = nib.plots
    const past = () => capturePreviousWalkSpecs(w.s).find(g => g.meta.frameId === nib.id && g.epoch.timed).epoch
    const track = () => w.s.readScalar('track').value.runs
    return { ...w, nib, paper, own, past, track }
}

const flat = runs => runs.flatMap((run, i) => i ? [null, ...run] : run)

for (const extra of ['', 'trace arm world']) test(`the pupil walks the old stroke before the new one (${extra || 'alone'})`, () => {
    const { advance, s, point, nib, paper, own, past, track } = experiment('jmpto 35 20', extra)
    advance(750)
    assert.deepEqual(paper.previewOnPaper(750), [[45,0,0],[47.5,0,0]])
    advance(1500)
    const runs = x => [[[45,0,0],[50,0,0]], [[50,20,0],[x,20,0]]]
    assert.deepEqual(paper.previewOnPaper(1500), flat(runs(55)))
    assert.deepEqual(walkRunsAt(nib, nib.batch, 1500), runs(55))
    assert.deepEqual(own.previewOnPaper(1500), [[10,0,0],[20,0,0]])
    assert.deepEqual(track(), [])
    advance(2500)
    assert.deepEqual(track(), runs(65))
    assert.deepEqual(past().runs.map(r => [r.sample(r.t0).position, r.sample(r.t1).position]), runs(65))
    const closed = []
    for (const { pt, cont } of tracePoints(s.readAcceptedTrace(['host','arm','nib']))) {
        if (!cont) closed.push([])
        closed.at(-1).push(pt)
    }
    assert.deepEqual(closed, runs(65))
    advance(3250)
    near(s.poseAt(point('pupil'), 3250).position, [47.5,0,0])
    advance(8000)
    near(s.poseAt(point('pupil'), 8000).position, [65,20,0])
})

test('equal departure and landing do not make a walk and a jump interchangeable', () => {
    const step = experiment('fw 20'), jump = experiment('jmp 20')
    for (const w of [step, jump]) w.advance(2500)
    assert.deepEqual(jump.track(), [[[45,0,0],[50,0,0]], [[70,0,0],[85,0,0]]])
    assert.deepEqual(step.track(), [[[45,0,0],[50,0,0],[70,0,0],[85,0,0]]])
})

test('a sheet can change placement without lending its movement to the nib', () => {
    const { advance, point } = walk(`as cart do
  as sheet do
  end
  wait 1
  jmpto 0 20
end
as nib do
  jmp 45
  wait 1/2
  speed 10
  fw 20
end
trace nib sheet
trace nib world`)
    const [print, floor] = point('nib').plots
    advance(1500)
    assert.deepEqual(print.previewOnPaper(1500), [[45,0,0],[50,0,0],null,[50,-20,0],[55,-20,0]])
    advance(2500)
    assert.deepEqual(print.read().runs, [[[45,20,0],[50,20,0]], [[50,0,0],[65,0,0]]])
    assert.deepEqual(floor.read().runs, [[[45,0,0],[65,0,0]]])
})

test('a cut spends each side of the lift once, including a return to the same place', () => {
    const { advance, s, nib, paper, track } = experiment('jmp 20\n  jmp -20')
    advance(1500)
    const prefix = [[45,0,0],[50,0,0],null,[50,0,0],[55,0,0]]
    for (let i = 0; i < 3; i++) assert.deepEqual(paper.previewOnPaper(1500), prefix)
    const close = s.defer(nib)
    s.cutEpochAt(nib, 1500)
    close({ armed: false })
    advance(2500)
    assert.deepEqual(track(), [[[45,0,0],[50,0,0]], [[50,0,0],[55,0,0],[65,0,0]]])
})

function coordinateCopy(motion, withNib) {
    const { point, advance } = walk(`as arm do
  jmp 35
  as nib do
    jmp 10
    wait 1/2
    speed 10
    fw 20
  end
  wait 0.1
  let Q = (nib.x,nib.y,nib.z)
  trace Q world
  wait 0.9
  ${motion}
end
${withNib ? 'trace nib world' : ''}`)
    advance(750)
    const arm = point('arm')
    const [copy] = arm.children.get('Q').plots
    const [nib] = arm.children.get('nib').plots ?? []
    if (withNib) assert.deepEqual(copy.previewOnPaper(750), nib.previewOnPaper(750))
    advance(1500)
    const preview = copy.previewOnPaper(1500)
    if (withNib) assert.deepEqual(preview, nib.previewOnPaper(1500))
    assert.deepEqual(copy.read().runs, [])
    advance(2500)
    const runs = copy.read().runs
    if (withNib) assert.deepEqual(runs, nib.read().runs)
    return { preview, runs }
}

for (const motion of ['jmpto 35 20', 'fw 20', 'lt 90', 'lt 90\n  jmp 20\n  rt 90']) {
    test(`the coordinate copy across ${motion.trim().split(/\s+/).join(' ')} needs no second observer`, () => {
        assert.deepEqual(coordinateCopy(motion, false), coordinateCopy(motion, true))
    })
}

test('a turn carries the walking nib at its instantaneous radius', () => {
    const { advance, paper, track } = experiment('lt 90')
    advance(1500)
    const preview = paper.previewOnPaper(1500)
    near(preview[0], [45,0,0])
    near(preview.at(-1), [35,20,0])
    advance(2500)
    const [run] = track()
    assert.equal(track().length, 1)
    near(run[0], [45,0,0])
    near(run.at(-1), [35,30,0])
    assert.ok(run.length > 6)
    for (const [x,y] of run.slice(1,-1)) assert.ok(Math.abs(Math.hypot(x - 35, y) - 15) < 1e-8)
})
