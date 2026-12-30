import assert from 'node:assert/strict'
import { captureConditions, createSourceSnapshot, createTrialFrontier, observeTrial } from '../../../assets/js/turtling/trial_reading.js'
import { tupleKind } from '../../../assets/js/turtling/mafs/value.js'
import { writeFlow } from '../../../assets/js/turtling/profile/information_flow.js'

const scores = {
    latePose: 'as early do\n wait 1\n fw B.x\nend\nas B do\n jmp @\nend',
    lateValue: 'as early do\n wait 1\n fw rail\nend\nlet rail=@',
    latePoint: 'as early do\n wait 1\n fw B.x\nend\nlet B=(@,0)',
    lateSpeed: 'as early do\n wait 1\n fw B.x\nend\nas B do\n speed @\n fw 20\nend',
    carry: 'loop 3 do\n fw 1\n rt @\nend',
    feedback: 'fn n 0\nloop 3 do\n fw n\n fn n n+@\nend',
    path: 'fn f(t) path((0,0),(t,0))\nlet rail=f(7)\nfw 2\nfn f(t) path((0,0),(t+@,0))',
    frame: 'as early do\n  fw 3\nend\njmp @',
    scalar: 'let t=3\nfw t\nlet t=@\nfw t',
    traj: 'speed 4\nfw 3\nwait @\nfw 2',
    wait: 'as early do\n wait 1\n fw 3\nend\nwait @\nfw 1',
    pure: 'fn edge(t) (t,t*t)\nlet r=path(edge,steps(0..1,4))\nfw @',
    numeric: 'fn scale @\nfw scale\nlet u=2\nfw u',
    word: 'fn scale @\nfn change(t) scale+t\nfw change(2)',
    cycle: 'fn n @\nloop 3 do\n fw n\n fn n n+1\nend',
    stable: 'jmp @\nhome\nfw 2',
    branch: 'loop 3 do\n when @>2 do\n   fw 5\n end\n rt 120\nend',
    recede: 'as early do\n  wait 1\n  fw B.x\nend\nas B do\n  speed 10\n  fw @\nend',
    foot: 'fn edge(t) (t,t*t)\nlet rail=path(edge,steps(0..1,8))\nlet w=@\nfw w',
    ink: 'fn inc(t) t+1\nlet n=inc(@)\nlet product=n*2\nfw product',
    axes: 'as gate do\n roll @\nend\nlet bead=(2,3,4)\nlet answer=gate.local(bead)\nfw 4',
    ignored: 'fw 2\nlet shadow=@\nfw 3',
    sibling: 'let a=@\nas A do\n  fw a\nend\nas B do\n fw 21\nend',
    unit: 'fn inc(t) t+1\nlet n=inc(@)\nfn tr(s) n+s\nfw tr(9)\nfw 3',
    label: 'def shift x do\n fw x\nend\nshift @\nshift 20',
    style: 'color silver\nbold @\nfw 1',
    ambient: 'fw beacon.x\nfw @',
    light: 'fn eye (0,0,5)\nwhen @>3 do\n fn eye [0,0,5]\nend\nfn edge(t) cast(eye,(t,0,1))\nlet rail=path(edge,steps(0..1,8))',
}
const requests = [
    { witness: true, terms: true, epochs: true },
    { witness: true, terms: true, readingsOnly: true },
    { witness: true, maxSightings: 3 },
    {},
]
const ambient = x => ({ beacon: { position: [x, 1, 0], rotation: { w: 1, x: 0, y: 0, z: 0 } } })
const edits = [2, 5, 10, 2, 5, 123.5, 0, 123.5, 1, 42, 2]

function samples({ sample, observe, runs, t0, t1, ...rest }) {
    return { ...rest, t0, t1, runs: runs?.map(samples), check: [t0, (t0 + t1) / 2, t1].map(t => sample(t)) }
}

function kinds(value, out = []) {
    if (Array.isArray(value)) out.push(tupleKind(value))
    if (value && typeof value === 'object') for (const child of Object.values(value)) kinds(child, out)
    return out
}

function evidence({ status, reason, error, extent, basis, cue, terminalPose, witness, readings, epochs }) {
    const record = witness ?? readings
    return {
        status, reason, error, extent, basis, cue, terminalPose, witness, readings, kinds: kinds(record),
        edges: record?.experiment?.terms ? writeFlow(record) : null,
        epochs: epochs.map(s => ({ ...s, epoch: samples(s.epoch) })),
    }
}

const totals = { trials: 0, retained: 0 }
function check(page, options, conditions) {
    const frontier = createTrialFrontier(conditions)
    try {
        for (const n of edits) {
            const snapshot = createSourceSnapshot(page.replace('@', String(n)))
            const request = frontier.ask(snapshot, options)
            let now = 0
            const run = request.run({ clock: () => now += 10, sliceMs: 4, prefixes: false })
            let result, steps = 0
            do {
                result = run.next()
                assert.ok(++steps < 4000)
            } while (!result.done)
            const fresh = observeTrial(snapshot, conditions, options, { sliceMs: null, prefixes: false }).next()
            assert.ok(fresh.done)
            assert.equal(result.value.snapshot, snapshot)
            assert.deepEqual(evidence(result.value), evidence(fresh.value))
            totals.trials++
            totals.retained += Number(request.known)
            totals[fresh.value.status] = (totals[fresh.value.status] ?? 0) + 1
        }
    } finally { frontier.close() }
}

const beaconReadings = [2, 5].map(x => {
    const { conditions } = captureConditions({ ambients: ambient(x) })
    const snapshot = createSourceSnapshot('fw beacon.x')
    return observeTrial(snapshot, conditions, {}, { sliceMs: null }).next().value.cue.segments[0].to[0]
})
assert.deepEqual(beaconReadings, [2, 5])
for (const [name, page] of Object.entries(scores)) {
    for (const ageMs of [0, 500, 1500, null]) {
        const { conditions } = captureConditions({ ageMs, ambients: ambient(7) })
        for (const options of requests) {
            try { check(page, options, conditions) }
            catch (error) {
                console.error({ name, ageMs, options })
                throw error
            }
        }
    }
}
console.log(totals)
