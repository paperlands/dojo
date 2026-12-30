import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { parseArgs } from 'node:util'
import { walk } from '../laws/walk.mjs'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { worldOf } from '../laws/harness.mjs'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { pressure } from './pressure.mjs'

const flag = { type: 'boolean' }
const { values: opts, positionals } = parseArgs({ allowPositionals: true, options: {
    full: flag, wide: flag, recheck: flag, rebind: flag, renew: flag, rediscover: flag,
    cpu: flag, json: flag, steps: { type: 'string' },
} })
const steps = Number(opts.steps ?? 30)
if (opts.wide) delete AUTHORED.position.proposalSnapshot
if (opts.rebind) {
    const { replacePayload } = AUTHORED.position
    AUTHORED.position.replacePayload = (term, value) => replacePayload(term, value)
}
if (opts.recheck) {
    const { measure } = AUTHORED.position
    AUTHORED.position.measure = (law, ctx) => measure(law, ctx)
}

async function inspect(step) {
    const session = new Session()
    session.connect()
    try {
        await session.post('Profiler.enable')
        if (opts.cpu) {
            await session.post('Profiler.setSamplingInterval', { interval: 200 })
            await session.post('Profiler.start')
            const start = performance.now()
            do { step() } while (performance.now() - start < 750)
            const { profile } = await session.post('Profiler.stop')
            const samples = new Map()
            for (const { callFrame: f, hitCount } of profile.nodes) {
                const name = (f.url.split('/').pop() || 'V8') + ':' + (f.functionName || f.lineNumber + 1)
                samples.set(name, (samples.get(name) ?? 0) + hitCount)
            }
            return { self: [...samples].sort((a, b) => b[1] - a[1]).slice(0, 10), samples: profile.samples.length }
        }
        await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
        await session.post('Profiler.takePreciseCoverage')
        step()
        const { result } = await session.post('Profiler.takePreciseCoverage')
        const calls = {}
        for (const { url, functions } of result) {
            if (!url.includes('/assets/js/turtling/')) continue
            for (const { functionName: name, ranges } of functions) {
                const key = url.split('/').pop() + ':' + name
                if (!['reactive.js:capture', 'readout.js:ensureScalar', 'readout.js:unchanged', 'scheduler.js:worldReading',
                    'scheduler.js:committedInputs', 'scheduler.js:publishAccepted', 'authored.js:measureValue', 'verdict.js:lawViolation',
                    'replacement.js:fixedPosition', 'scheduler.js:publicationLaws', 'verdict.js:survivingLaws',
                    'replacement.js:bindLaw', 'replacement.js:reviseLaw', 'replacement.js:snapshotPayload',
                    'authored.js:nativePlacement', 'authority.js:inspectMethods',
                    'verdict.js:reachOperation', 'verdict.js:siblingReach', 'verdict.js:reachProposal', 'verdict.js:settle',
                    'authored.js:fixedCoordinateVerdict', 'authored.js:checkedValueTerm', 'authored.js:boundTerm',
                    'verdict.js:snapshotEntry', 'verdict.js:independentPins', 'replacement.js:active', 'verdict.js:conflictAt',
                    'readout.js:recompute', 'se3.js:compose', 'reactive.js:compute'].includes(key)) continue
                calls[name] = (calls[name] ?? 0) + ranges[0].count
            }
        }
        return { calls }
    } finally { session.disconnect() }
}

async function run(pair) {
    const [n, m = n] = pair.split(':').map(Number)
    assert.ok(Number.isInteger(n) && Number.isInteger(m) && m >= 0 && m <= n && n <= 512)
    const pins = Array.from({ length: n }, (_, i) => 'let B' + i + '=(' + (i < m ? 'A' : 'U') + '.x+' + (i + 1) + ',3,0)')
    const w = walk(['let A', 'let U', ...pins, 'wait 2'].join('\n'), { capacity: 2048 })
    w.advance(500)
    assert.equal(w.s.readouts.size, n)
    if (opts.rediscover) {
        for (const law of w.s.laws.active()) {
            const { drives } = w.s.root._readouts.drivenAnswer(law.scope, law.address)
            drives.spec.privateMovers = []
        }
    }
    if (opts.full) {
        const readers = w.s.root._readouts, recompute = readers.recompute
        readers.recompute = (snapshot, _, trace) => recompute.call(readers, { ...snapshot, committedInputs: null }, null, trace)
    }
    let x = 0
    function step() {
        x = 1 - x
        const t = performance.now()
        w.move('A', x, 0)
        const hand = performance.now() - t
        w.advance(500)
        return hand
    }
    const check = () => {
        assert.deepEqual(worldOf(w.point('A')), [x, 0, 0])
        for (let i = 0; i < n; i++) assert.deepEqual(worldOf(w.point('B' + i)), [i + 1 + (i < m ? x : 0), 3, 0])
    }
    for (let i = 0; i < 12; i++) step()
    check()
    const timing = global.gc && !opts.cpu ? await pressure(steps, step) : undefined
    check()
    if (opts.renew) Object.defineProperty(AUTHORED.position, 'term', Object.getOwnPropertyDescriptor(AUTHORED.position, 'term'))
    const counts = await inspect(step)
    check()
    const trace = startObservatory({ scheduler: w.s }, { capacity: 65536 })
    const work = opts.cpu ? {} : { poses: counts.calls.snapshotEntry ?? 0 }
    try {
        step()
        const { events, gaps } = trace.read()
        assert.deepEqual(gaps, [])
        for (const e of events) {
            const key = e.work ?? e.stage
            work[key] = (work[key] ?? 0) + 1
        }
        assert.equal(work.publish ?? 0, m)
    } finally {
        trace.stop()
    }
    check()
    return { n, m, full: !!opts.full, wide: !!opts.wide, recheck: !!opts.recheck, rebind: !!opts.rebind,
        renew: !!opts.renew, rediscover: !!opts.rediscover, timing, ...counts, work }
}

const rows = []
for (const pair of positionals.length ? positionals : ['4', '16', '32:0', '32:16', '32']) rows.push(await run(pair))
if (opts.json || opts.cpu) console.log(JSON.stringify(rows))
else console.table(rows.map(({ n, m, timing: t, calls, work }) => ({
    n, m, capture: calls.capture ?? 0, compute: calls.compute ?? 0, same: work['same-question'] ?? 0,
    bases: calls.unchanged ?? 0, reads: calls.worldReading ?? 0, poses: work.poses, scopes: calls.survivingLaws ?? 0,
    active: calls.active ?? 0, binds: calls.bindLaw ?? 0, copies: calls.snapshotPayload ?? 0,
    plans: calls.reachOperation ?? 0, terms: calls.checkedValueTerm ?? 0,
    inspect: calls.inspectMethods ?? 0, checks: calls.measureValue ?? 0, publish: work.publish ?? 0,
    cpuMs: t?.threadMsPerStep, p50: t?.p50, p95: t?.p95, bytes: t?.bytesPerStep, late: t?.over16, overlaps: t?.overlap,
})))
