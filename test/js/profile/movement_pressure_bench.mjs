import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'
import { chain, expectFixture, find, seat, tick, unrelated } from './movement_fixture.mjs'
import { pressure } from './pressure.mjs'

async function counts(step) {
    const session = new Session()
    session.connect()
    try {
        await session.post('Profiler.enable')
        await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
        await session.post('Profiler.takePreciseCoverage')
        for (let i = 0; i < 10; i++) step()
        const { result } = await session.post('Profiler.takePreciseCoverage')
        const calls = { 'frame_tree.js:allDone': 0, 'frame_tree.js:sumCounts': 0 }
        for (const script of result) {
            if (!script.url.includes('/turtling/')) continue
            for (const { functionName, ranges } of script.functions) {
                if (!['measure', 'meetAll', 'compose', 'apply', 'position', 'candidatePosition', 'candidateBasis', 'placementObligations', 'checkedDistanceTerm', 'spanDistance', 'spanVerdict', 'multiply', 'worldTransform', 'allDone', 'lawViolation', 'restHolds', 'checkDone', 'sumCounts'].includes(functionName)) continue
                const key = `${script.url.split('/').pop()}:${functionName}`
                calls[key] = (calls[key] ?? 0) + ranges[0].count / 10
            }
        }
        return calls
    } finally { session.disconnect() }
}

const pairs = Number(process.argv[2] ?? 0)
assert.ok(Number.isSafeInteger(pairs) && pairs >= 0)
const constrained = !process.argv.includes('--bare')
const recheck = process.argv.includes('--recheck')
const world = seat(chain(4) + '\n' + unrelated(pairs, constrained))
const { scheduler, host, state } = world
expectFixture(world, { laws: 3 + (constrained ? pairs : 0), settled: true, participants: ['P0'] })
const root = find(host, 'P0')
const frozen = process.argv.includes('--frozen')
const cold = process.argv.includes('--cold')
const drift = process.argv.includes('--drift')
const moving = drift && [find(host, 'U0a'), find(host, 'U0b')]
if (drift) assert.ok(constrained && moving.every(Boolean), '--drift needs an unrelated distance')
const observed = frozen && find(host, 'U0a')
if (frozen) assert.ok(observed && constrained, '--frozen needs an unrelated distance')
let n = 0
function step() {
    if (frozen) {
        observed._cycleLocal = observed.transform.deref()
        observed._cycleEpoch = scheduler.root._obsEpoch
    }
    const x = ++n % 2
    if (drift) for (const frame of moving) frame.transform.swap(p => ({ ...p, position: [0, x, 0] }))
    const finished = scheduler.root._finished
    if (cold) scheduler.root._finished = false
    const start = performance.now()
    const verdict = scheduler.requestMotion(root, { position: [x, 0, 0], rotation: { w: 1, x: 0, y: 0, z: 0 } }, scheduler.motionRevision, 'world')
    const handMs = performance.now() - start
    if (cold) scheduler.root._finished = finished
    assert.equal(verdict.kind, 'accept')
    if (recheck) {
        for (let i = 0; i < 2; i++) {
            assert.equal(scheduler.done, true)
            scheduler.done = true
            tick(scheduler, state)
        }
    } else tick(scheduler, state, 2)
    assert.equal(frameWorldTransform(root).position[0], x)
    return handMs
}

const steps = 140
const fixture = { pairs, constrained, recheck, frozen, cold, drift, registry: scheduler.registry.size, steps }
for (let i = 0; i < 36; i++) step()
for (let pass = 0; pass < 3; pass++) console.log(JSON.stringify({ ...fixture, pass, ...await pressure(steps, step) }))
console.log(JSON.stringify({ pairs, constrained, recheck, frozen, cold, drift, callsPerEdit: await counts(step) }))
