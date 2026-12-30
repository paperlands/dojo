import assert from 'node:assert/strict'
import { walk } from '../laws/walk.mjs'
import { worldOf } from '../laws/harness.mjs'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { recurrences } from '../../../assets/js/turtling/profile/observatory_model.js'
import { compareCaptures, formatDiff } from '../../../assets/js/turtling/profile/observatory_diff.js'
import { startWorldFlow } from '../../../assets/js/turtling/profile/world_flow.js'
import { gesture } from './scrub_gesture.mjs'
import { pressure } from './pressure.mjs'

const edits = [['A', 2, 4], ['A', -2, 4], ['U', 8, 4], ['A', 0, 0], ['U', 0, 0]]
const modes = ['off', 'world', 'observatory']

function experiment(mode) {
    const w = walk('let A\nlet U\nlet k=A.x*A.x\nlet B=(k,3,0)\nwait 2')
    w.advance(500)
    const b = w.point('B')
    const trace = mode === 'observatory' ? startObservatory({ scheduler: w.s })
        : mode === 'world' ? startWorldFlow(w.s, 1024) : null
    function step([name, x, expected]) {
        assert.deepEqual(w.move(name, x, 0), [x, 0, 0])
        w.advance(500)
        const state = createObservation(w.s, 500).motion(b)
        assert.deepEqual(state.position, [expected, 3, 0])
        assert.deepEqual(worldOf(b), state.position)
        return state
    }
    return { trace, step }
}

function journey(mode) {
    const { step, trace } = experiment(mode)
    let cursor = 0
    try {
        return edits.map(edit => {
            const state = step(edit)
            const { events = [], total, dropped = 0, gaps = [] } = trace?.read() ?? {}
            assert.equal(dropped, 0)
            assert.deepEqual(gaps, [])
            const window = events.slice(cursor)
            if (trace) assert.ok(window.some(e => e.stage === 'answer' && e.status === 'ready'))
            cursor = total
            return { state, events: window }
        })
    } finally { trace?.stop() }
}

function response({ state, events }, i) {
    const [name, x] = edits[i]
    const work = events.filter(e => e.work).map(e => ({ id: e.roles?.to.readout, work: e.work, changed: e.changed }))
    const moved = events.filter(e => e.moved).map(e => e.roles?.to.frame)
    return { edit: name + '.x=' + x, 'B.x': state.position[0], work, moved }
}

function scrub(mode) {
    const trace = startObservatory({ scheduler: walk('let A').s }, { now: () => 0 })
    const hand = gesture(8, mode, () => 0)
    try {
        for (const angle of [39, 40, 41, 40]) hand.sample(angle)
        const capture = trace.read()
        const { matches, gaps } = recurrences(capture, e => e.hand === 2, e => e.hand === 4)
        assert.deepEqual(gaps, [])
        const back = capture.events.filter(e => e.hand === 4)
        const finish = back.find(e => e.stage === 'finish')
        assert.equal(finish?.outcome, 'ready')
        assert.ok(back.some(e => e.roles?.to?.series != null))
        assert.ok(back.some(e => e.roles?.to?.lens != null))
        const sum = field => back.reduce((n, e) => n + (e[field] ?? 0), 0)
        if (process.argv.includes('--diff')) return capture
        return { mode, ticks: finish.ticks, rows: sum('rows'), inspected: sum('inspected'), matches }
    } finally {
        trace.stop()
        hand.dispose()
    }
}

async function footprint(mode, n) {
    const { step, trace } = experiment(mode)
    const cycle = () => edits.forEach(step)
    try {
        for (let i = 0; i < 50; i++) cycle()
        const before = trace?.read().total
        const { p50, p95, bytesPerStep, minor, other } = await pressure(n, cycle)
        const held = trace?.read()
        assert.deepEqual((held?.gaps ?? []).filter(g => g !== 'ring-evicted'), [])
        return { mode, p50, p95, bytesPerStep, minor, other,
            events: held ? held.total - before : null, droppedIncludingWarmup: held?.dropped ?? null }
    } finally { trace?.stop() }
}

const [off, world, observed] = modes.map(journey)
for (const run of [world, observed]) assert.deepEqual(run.map(r => r.state), off.map(r => r.state))
const work = run => run.map(r => r.events.map(e => [e.stage, e.work, e.changed, e.moved, e.status]))
assert.deepEqual(work(observed), work(world))
const editsObserved = observed.map(response)
const returns = ['mounted', 'replay'].map(scrub)
const costs = []
if (process.argv.includes('--pressure')) {
    for (let pass = 0; pass < modes.length; pass++) {
        for (let i = 0; i < modes.length; i++) costs.push({ pass, ...await footprint(modes[(pass + i) % modes.length], 200) })
    }
}
if (process.argv.includes('--diff')) {
    const delta = compareCaptures(returns[0], returns[1], 'h4', 'h4')
    const ticks = returns.map(r => r.events.find(e => e.hand === 4 && e.stage === 'finish').ticks)
    const label = 'Mounted → replay · fourth scrub · ticks ' + ticks.join(' → ')
    console.log(process.argv.includes('--json') ? JSON.stringify({ ...delta, ticks }) : label + '\n' + formatDiff(delta))
} else if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ edits: editsObserved, returns, costs }))
} else {
    console.table(editsObserved.map(({ work, moved, ...values }) => ({ ...values,
        work: work.map(e => e.id + ':' + e.work + (e.changed ? ' Δ' : ' =')).join(', '), moved: moved.join(', '),
    })))
    console.table(returns.map(({ matches, ...counts }) => ({ ...counts,
        again: matches.map(m => m.role + ' ' + m.id + ' #' + m.prior + '→#' + m.next).join(', '),
    })))
    if (costs.length) {
        console.log('Per five edits, including checks · ms and V8 allocated bytes · no panel or snapshot reads in the timed loop')
        console.table(costs)
    }
}
