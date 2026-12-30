import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { createObservation } from '../../../assets/js/turtling/optics.js'
import { createCurveFlow } from '../../../assets/js/turtling/flow.js'
import { startWorldFlow } from '../../../assets/js/turtling/profile/world_flow.js'
import { walk } from '../laws/walk.mjs'

const args = process.argv.slice(2)
const inspect = args.includes('--coverage')
const json = args.includes('--json')
const forms = args.includes('--forms') ? ['literal', 'scalar', 'point', 'pair', 'axes'] : ['scalar']
const sizes = args.filter(a => !a.startsWith('--')).map(Number)
if (!sizes.length) sizes.push(1, 4, 16)
if (!sizes.every(n => Number.isSafeInteger(n) && n > 0 && n <= 64)) throw new RangeError('Expected 1–64 points')

function edits() {
    const w = walk(`let A
let U
let k=A.x*A.x
let B=(k,3,0)
as B do
  as tip do
    jmp 5
  end
end
wait 2`)
    w.advance(500)
    const tip = w.point('B').children.get('tip')
    const roles = { A: w.point('A').id, U: w.point('U').id, B: w.point('B').id, tip: tip.id }
    const cases = []
    for (const [name, x] of [['A', 2], ['A', -2], ['U', 8]]) {
        const trace = startWorldFlow(w.s)
        w.move(name, x, 0)
        w.advance(500)
        const { position } = createObservation(w.s, 500).motion(tip)
        assert.deepEqual(position, [9, 3, 0])
        cases.push({ name, x, position, ...trace.read() })
        trace.stop()
    }
    return { roles, cases }
}

const session = inspect ? new Session() : null
async function coverage() {
    if (!session) return
    const { result } = await session.post('Profiler.takePreciseCoverage')
    const counts = {}
    for (const { url, functions } of result) {
        if (!url.includes('/assets/js/turtling/')) continue
        for (const { functionName, ranges } of functions) {
            const name = url.split('/').at(-1) + ':' + functionName
            if (['readout.js:projectionOf', 'readout.js:visitFrame', 'use.js:project', 'reading_plan.js:project',
                'scheduler.js:isSettledThrough'].includes(name))
                counts[functionName] = (counts[functionName] ?? 0) + ranges[0].count
        }
    }
    return counts
}

async function chain(n, form) {
    const seed = {
        literal: ['A.x/2'], scalar: ['A.x/k', 'let k=2'], point: ['A.x/K.x', 'let K=(2,0,0)'],
        pair: ['(A.x+K.x)/4', 'let K'], axes: ['A.x/K.x', 'let K=(2,0,0)'],
    }
    const [first, ...setup] = seed[form]
    const steps = Array.from({ length: n }, (_, i) => {
        const name = 'P' + i, x = (i ? 'P' + (i - 1) + '.x' : first) + '+1'
        return form === 'axes'
            ? ['let ' + name, 'let ' + name + '.x=' + x, 'let ' + name + '.y=3', 'let ' + name + '.z=0'].join('\n')
            : 'let ' + name + '=(' + x + ',3,0)'
    })
    const w = walk(['let A', ...setup, ...steps, 'wait 2'].join('\n'), { capacity: 4096 })
    const points = steps.map((_, i) => w.point('P' + i))
    let samples = 0
    const launch = a => w.s.launchFlow(createCurveFlow({
        target: a, owner: a, t0: 0, t1: 1000, draw: false, segments: 2, pureSampler: true,
        sample(t) { samples++; return { position: [t / 100, 0, 0] } },
    }))
    launch(w.point('A'))
    if (form === 'pair') launch(w.point('K'))
    w.advance(500)
    const now = createObservation(w.s, 500)
    const rows = []
    let reference
    for (const [mode, read] of [['alone', () => points.map(now.motion)], ['together', () => now.motions(points)]]) {
        const trace = startWorldFlow(w.s, 8192)
        samples = 0
        await coverage()
        const states = read()
        const counters = await coverage()
        const { events, dropped } = trace.read()
        trace.stop()
        assert.equal(dropped, 0)
        if (reference) assert.deepEqual(states, reference)
        else reference = states
        const plans = events.filter(e => e.stage === 'plan').length
        const nodes = events.reduce((n, e) => n + (e.nodes ?? 0), 0)
        const evaluations = events.filter(e => e.stage === 'project').length
        const supplied = events.filter(e => e.stage === 'supply').reduce((n, e) => n + e.count, 0)
        assert.deepEqual(states.map(s => s.position), points.map((_, i) => [3.5 + i, 3, 0]))
        assert.equal(supplied, samples + (form === 'point' || form === 'axes' ? plans : 0))
        if (inspect) assert.equal(counters.project, evaluations)
        rows.push({ n, form, mode, plans, nodes, evaluations, supplied, samples, ...counters, ...(json && { events }) })
    }
    return rows
}

const admission = edits()
const batches = []
try {
    if (session) {
        session.connect()
        await session.post('Profiler.enable')
        await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
    }
    for (const n of sizes) for (const form of forms) batches.push(...await chain(n, form))
} finally {
    if (session) session.disconnect()
}
if (json) console.log(JSON.stringify({ admission, batches }))
else {
    console.log('Frames:', admission.roles)
    for (const { name, x, events, position } of admission.cases) {
        console.log(name + '.x = ' + x, '→ tip', position)
        console.log(events.map(e => e.stage === 'readout'
            ? 'r' + e.node + ':' + e.work + (e.changed ? ' Δ' : ' =')
            : e.stage + (e.status ? ':' + e.status : '')).join(' → '))
    }
    console.table(batches)
}
