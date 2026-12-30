import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { lawWorld } from '../../../assets/js/turtling/scheduler.js'
import { AUTHORED } from '../../../assets/js/turtling/laws/authored.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { revisionInputs } from '../../../assets/js/turtling/laws/verdict.js'
import { walk } from './walk.mjs'
import { at, worldOf } from './harness.mjs'

const score = `let U=(7,0,0)
let A
let B=(A.x+1,3,0)
let C=(A.x+2,3,0)
let D=(A.x+3,3,0)
wait 2`

function run(mode, recheck) {
    const original = AUTHORED.position.measure
    const position = lawWorld.position
    if (recheck) AUTHORED.position.measure = (law, ctx) => original(law, ctx)
    const w = walk(score)
    const { s, point } = w
    w.advance(500)
    const u = point('U'), b = point('B')
    const pin = s.laws.active().find(law => law.endpoints[0] === u.id)
    let drift = false
    const reader = (f, edits) => f === u && drift ? [9, 0, 0] : position(f, edits)
    if (mode === 'getter') s.laws.apply({ ...pin, expression: { ...pin.expression,
        get value() { return [drift ? 9 : 7, 0, 0] },
    } })
    if (mode === 'custom') lawWorld.position = reader
    w.move('A', 4, 0)
    if (mode === 'cycle') u._cycleEpoch = s.root._obsEpoch
    const poses = () => ['B', 'C', 'D'].map(name => worldOf(point(name))[0])
    const receipts = []
    s.onAcceptedChange(receipt => {
        receipts.push(poses())
        if (!receipt.subjects?.includes(b.id)) return
        drift = true
        if (mode === 'late-cycle') u._cycleEpoch = s.root._obsEpoch
        if (mode === 'cycle' || mode === 'late-cycle') u._cycleLocal = at(9, 0)
        if (mode === 'missing') s.root._registry.delete(u.id)
        if (mode === 'reader') lawWorld.position = reader
        if (mode === 'replacement') s.root._laws.apply({ ...pin, expression: { ...pin.expression, value: [9, 0, 0] } })
        if (mode === 'batch') s.root._laws.applyAll([{ ...pin, expression: { ...pin.expression, value: [9, 0, 0] } }])
        if (mode === 'hole' || mode === 'redirect') {
            const previous = s.laws.active().find(law => law.endpoints[0] === b.id)
            const expression = mode === 'hole' ? { ...previous.expression, value: [99, 0, 0] }
                : { ...previous.expression, references: [u.id] }
            s.root._laws.apply({ ...previous, expression })
        }
        if (mode === 'measure') AUTHORED.position.measure = (law, ctx) => law === pin
            ? { status: 'violation', residual: 2 } : original(law, ctx)
    })
    const recorder = startObservatory({ scheduler: s })
    try {
        w.advance(500)
        const { events, gaps } = recorder.read()
        assert.deepEqual(gaps, [])
        return { receipts, poses: poses(), decisions: events.filter(e => e.stage === 'propose').map(e => e.status) }
    } finally {
        recorder.stop()
        lawWorld.position = position
        AUTHORED.position.measure = original
    }
}

for (const mode of ['stable', 'getter', 'cycle', 'late-cycle', 'missing', 'replacement', 'batch',
    'hole', 'redirect', 'reader', 'custom', 'measure']) {
    test('later siblings retain the full placement verdict: ' + mode, () => {
        const actual = run(mode, false)
        assert.deepEqual(actual, run(mode, true))
        const stable = mode === 'stable'
        assert.deepEqual(actual.poses, stable ? [5, 6, 7] : [5, 2, 3])
        const status = stable ? 'commit' : mode === 'missing' ? 'unresolved' : 'obstructed'
        assert.deepEqual(actual.decisions, ['commit', status, status])
    })
}

test('an implicit point request preserves the general verdict, including obstruction evidence', () => {
    const w = walk(score)
    w.advance(500)
    const { root } = w.s
    const target = w.point('B')
    const law = root._laws.active().find(row => row.endpoints[0] === target.id)
    const { id, drives: { spec }, value } = root._readouts.drivenAnswer(law.scope, law.address)
    const pump = {
        registry: root._registry, laws: root._laws, readouts: root._readouts,
        poses: new Set(root._registry.values()), frameOpts: { geometry: {} },
        hands: { hasInput: () => false, prepare: poses => poses },
    }
    function propose(rediscover = false) {
        if (rediscover) spec.privateMovers = []
        else delete spec.privateMovers
        pump.frameOpts.geometry.pins = null
        const revision = revisionInputs({ node: id, raw: value, spec }, pump)
        return revision.propose(lawWorld, { root, native: () => true })
    }

    const direct = propose()
    assert.deepEqual(direct, propose(true))
    assert.equal(direct.kind, 'commit')
    assert.equal(direct.operation.movable, law.endpoints)
    assert.deepEqual(direct.operation, {
        policy: 'target-only', movable: [target.id], held: [], request: value, explicit: false,
    })
    for (const part of [direct.operation, direct.operation.movable, direct.operation.held, direct.operation.request])
        assert.ok(Object.isFrozen(part))

    spec.operation = {}
    assert.equal(propose().operation.explicit, true)
    spec.operation = { movable: [] }
    assert.equal(propose().kind, 'rejected')
    spec.operation = { movable: [w.point('C').id] }
    assert.equal(propose().kind, 'relation')
    delete spec.operation

    w.point('U').transform.swap(() => at(9, 0))
    const failure = propose()
    assert.deepEqual(failure, propose(true))
    assert.equal(failure.kind, 'obstructed')
    assert.equal(failure.residual, 2)
    assert.deepEqual(failure.members.map(frame => frame.id), [target.id, spec.observer.id])
})

function afterFirstPin(change) {
    const w = walk(score)
    w.advance(500)
    w.move('A', 4, 0)
    w.s.onAcceptedChange(receipt => {
        if (receipt.subjects?.includes(w.point('B').id)) change()
    })
    const trace = startObservatory({ scheduler: w.s })
    try {
        w.advance(500)
        const { events, gaps } = trace.read()
        assert.deepEqual(gaps, [])
        return {
            decisions: events.filter(e => e.stage === 'propose').map(e => e.status),
            poses: ['B', 'C', 'D'].map(key => worldOf(w.point(key))[0]),
        }
    } finally { trace.stop() }
}

test('a position method can change the next request while naming the current one', () => {
    const row = AUTHORED.position
    const name = Object.getOwnPropertyDescriptor(row, 'name')
    try {
        const result = afterFirstPin(() => {
            Object.defineProperty(row, 'name', { configurable: true, get() {
                row.reachPolicies = []
                return 'position'
            } })
        })
        assert.deepEqual(result, { decisions: ['commit', 'commit', 'relation'], poses: [5, 6, 3] })
    } finally {
        delete row.reachPolicies
        Object.defineProperty(row, 'name', name)
    }
})

test('a proposer obtained from a self-restoring catalog still decides its own request', () => {
    const saved = Object.getOwnPropertyDescriptor(AUTHORED, 'position')
    const row = saved.value
    try {
        const result = afterFirstPin(() => {
            Object.defineProperty(row, 'symmetric', { configurable: true, get() {
                delete row.symmetric
                Object.defineProperty(AUTHORED, 'position', { configurable: true, get() {
                    Object.defineProperty(AUTHORED, 'position', saved)
                    return { ...row, propose: envelope => {
                        assert.equal(typeof envelope.worldOf, 'function')
                        return { ok: false, kind: 'rejected' }
                    } }
                } })
                return false
            } })
        })
        assert.deepEqual(result, { decisions: ['commit', 'rejected', 'commit'], poses: [5, 2, 7] })
    } finally {
        Object.defineProperty(AUTHORED, 'position', saved)
        delete row.symmetric
    }
})

test('a mixed gate cannot enroll a position from an earlier coordinate sample', () => {
    const w = walk(score.replace('let U=(7,0,0)', 'let U\nlet U.y=0\nlet U.position=(7,0,0)'))
    w.advance(500)
    w.move('A', 4, 0)
    const u = w.point('U'), saved = u.transform.deref()
    u.transform.swap(() => at(saved.position[0] + 9, 0))
    u._cycleLocal = saved
    u._cycleEpoch = w.s.root._obsEpoch
    const { measure } = AUTHORED.coordinate
    let changed = false
    AUTHORED.coordinate.measure = (law, ctx) => {
        const answer = measure(law, ctx)
        if (law.endpoints[0] === u.id && w.s.root._derivedMove && !changed) {
            u._cycleEpoch = -1
            changed = true
        }
        return answer
    }
    try {
        w.advance(500)
        assert.ok(changed)
        assert.deepEqual(['B', 'C', 'D'].map(name => worldOf(w.point(name))[0]), [5, 2, 3])
    } finally { AUTHORED.coordinate.measure = measure }
})

test('doubling an independent fan-out does not quadruple geometric measurements', () => {
    const path = fileURLToPath(new URL('../profile/placement_fanout.mjs', import.meta.url))
    const samples = (...opts) => JSON.parse(execFileSync(process.execPath, [path, '--json', '8', '16', ...opts]))
    const fast = samples(), broad = samples('--recheck'), rebound = samples('--rebind')
    const cold = samples('--renew')
    const general = samples('--rediscover')
    for (const [i, cut] of fast.entries()) {
        assert.equal(cut.work.publish, cut.n)
        assert.equal(cut.calls.reviseLaw, cut.n)
        assert.equal(cut.calls.settle, cut.n)
        assert.equal(cut.calls.checkedValueTerm, cut.n)
        assert.equal(cut.calls.boundTerm, cut.n)
        for (const pass of ['reachOperation', 'fixedCoordinateVerdict', 'siblingReach', 'reachProposal']) {
            assert.equal(cut.calls[pass] ?? 0, 0)
            assert.equal(general[i].calls[pass], cut.n)
        }
        assert.equal(general[i].calls.measureValue, cut.calls.measureValue)
        assert.deepEqual(general[i].work, cut.work)
        assert.equal(cut.calls.inspectMethods ?? 0, 0)
        assert.ok(cold[i].calls.inspectMethods > 0)
        assert.equal(cold[i].calls.inspectMethods, cold[0].calls.inspectMethods)
        assert.equal(cold[i].calls.measureValue, cut.calls.measureValue)
        assert.deepEqual(cold[i].work, cut.work)
        assert.equal(cut.calls.bindLaw ?? 0, 0)
        assert.equal(cut.calls.snapshotPayload ?? 0, 0)
        assert.equal(rebound[i].calls.bindLaw, cut.n)
        assert.ok(rebound[i].calls.snapshotPayload > 0)
        assert.equal(rebound[i].calls.measureValue, cut.calls.measureValue)
        assert.deepEqual(rebound[i].work, cut.work)
        assert.deepEqual({ ...cut.work, poses: 3 * cut.n }, broad[i].work)
        assert.equal(cut.work.poses, 0)
        assert.equal(cut.calls.independentPins, 1)
        assert.equal(cut.calls.survivingLaws, 1)
        assert.equal(cut.calls.conflictAt ?? 0, 0)
        assert.equal(broad[i].calls.survivingLaws, cut.n)
        assert.equal(cut.calls.active, fast[0].calls.active)
        assert.ok(cut.calls.measureValue > 0 && cut.calls.measureValue <= 5 * cut.n)
        assert.ok(cut.calls.fixedPosition <= 2 * cut.n)
        assert.equal(broad[i].calls.measureValue, cut.n * (cut.n + 2))
    }
})
