import test from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, drive, fork, at } from '../laws/harness.mjs'
import { committedPose, readAcceptedPoseCut } from '../../../assets/js/challenge/pose_cut.js'
import { equalSteps, findSome, midpoint } from '../../../assets/js/challenge/midpoint.js'
import { EXACT, RELATIVE } from '../../../assets/js/challenge/first_three_visits.js'

const accept = ({ requested }) => ({ accepted: true, transform: requested })
const names = (binding) => binding && ({
    mid: binding.mid.name,
    ends: binding.ends.map((entry) => entry.name),
})

function world(src, opts = {}) {
    const scheduler = buildWorld({ breathEvery: 1000, ...opts })
    const host = scheduler.hotSwapChild('host', fork('host', src))
    return { scheduler, host, cut: () => readAcceptedPoseCut(scheduler, ['host']) }
}

test('an open scope waits for a later place, and a sealed scope may miss', () => {
    const born = world('let P = (3, 2, 0)\nlet Q = (9, 6, 0)\nlet S = (9, 7, 0)\nwait 1\nlet R = (6, 4, 0)')
    const early = midpoint(born.cut())
    assert.equal(early.status, 'waiting')
    assert.equal(early.reason, 'open-domain')
    assert.equal(early.binding, null)
    assert.equal(born.cut().entries.some((entry) => entry.name === 'R'), false)
    drive(born.scheduler, { maxTicks: 8 })
    const held = midpoint(born.cut(), EXACT)
    assert.equal(born.cut().scope.extent, 'sealed')
    assert.equal(held.status, 'holds')
    assert.equal(held.measurement.residual, 0)
    assert.deepEqual(names(held.binding), { mid: 'R', ends: ['P', 'Q'] })

    const absent = world('let P = (3, 2, 0)\nlet Q = (9, 6, 0)\nlet S = (9, 7, 0)\nwait 1')
    assert.equal(midpoint(absent.cut()).status, 'waiting')
    drive(absent.scheduler, { maxTicks: 8 })
    const missed = midpoint(absent.cut())
    assert.equal(absent.cut().scope.extent, 'sealed')
    assert.equal(missed.status, 'misses')
    assert.equal(missed.reason, 'no-matching-binding')
    assert.equal(missed.binding, null)
    assert.equal(missed.measurement.examined, missed.measurement.domainSize)
})

test('unresolved termination faults both the pose scope and the trace', () => {
    const { scheduler, cut } = world('let A = (0,0)\nas B do\nfw 1\nend\nlet distance(A, B) = 5', { trace: true })
    drive(scheduler)
    assert.equal(scheduler.readAcceptedTrace(['host']).extent, 'faulted')
    assert.equal(cut().scope.extent, 'faulted')
    assert.equal(midpoint(cut()).reason, 'faulted')
})

test('a pending keyed readout makes a pose cut unsettled before its next derivation', () => {
    const { scheduler, host, cut } = world('let A\ndef line a do\n  goto a\nend\nlet figure = line A')
    drive(scheduler)
    const before = cut(), seen = []
    assert.equal(before.coverage, 'settled')
    const off = scheduler.onAcceptedChange(() => seen.push(cut()))
    assert.equal(scheduler.requestMotion(host.children.get('A'), at(3), scheduler.motionRevision, 'world').kind, 'accept')
    assert.equal(scheduler.isSettledThrough(scheduler.lastTickTime), false)
    assert.equal(cut().scope.extent, 'sealed')
    assert.equal(cut().coverage, 'unsettled')
    assert.equal(seen.at(-1).coverage, 'unsettled')
    scheduler.tick(scheduler.lastTickTime + 1000)
    assert.equal(cut().coverage, 'settled')
    assert.equal(seen.at(-1).coverage, 'settled')
    off()
})

test('a readout can settle without a pose publication or waking another frame', () => {
    const { scheduler, host, cut } = world('let A')
    drive(scheduler)
    const A = host.children.get('A')
    scheduler.readouts.register(host.id, 'observation', {
        scope: host, capture: () => A.transform.deref().position[0], build: value => value,
    })
    scheduler.refreshReadoutsAt(scheduler.lastTickTime)
    assert.equal(cut().coverage, 'unsettled')
    const seen = []
    const off = scheduler.onAcceptedChange(() => seen.push(cut()))
    const revision = scheduler.motionRevision
    scheduler.tick(scheduler.lastTickTime + 1000)
    assert.equal(scheduler.motionRevision, revision)
    assert.deepEqual(seen.map(c => c.coverage), ['settled'])
    off()
})

test('publishing one derived place does not settle the rest of its queued batch', () => {
    const { scheduler, host, cut } = world('let A\nlet M = (A.x, 0)\nlet N = (A.x, 1)', { admit: accept })
    drive(scheduler)
    const seen = []
    const off = scheduler.onAcceptedChange(() => {
        const { coverage, entries } = cut()
        seen.push([coverage, entries.map(e => e.position[0])])
    })
    assert.equal(scheduler.requestMotion(host.children.get('A'), at(2), scheduler.motionRevision).kind, 'accept')
    scheduler.tick(scheduler.lastTickTime + 1000)
    assert.ok(seen.some(([coverage, xs]) => coverage === 'unsettled' && xs[1] !== xs[2]))
    assert.ok(seen.every(([coverage, xs]) => coverage !== 'settled' || xs.every(x => x === 2)))
    assert.deepEqual(seen.at(-1), ['settled', [2, 2, 2]])
    off()
})
test('a moving actor is not a place in the cut', () => {
    const seen = world('let P = (1, 0, 0)\nas walker do\nfw 3\nend')
    drive(seen.scheduler)
    assert.deepEqual(seen.cut().entries.map((entry) => entry.name), ['P'])
})

test('coupled motion stays one pose, and a derived place is not judged while the move is queued', () => {
    const law = `jmp -4
let A
jmp 8
let B
jmp -4
let M
let M.position - A.position = B.position - M.position`
    const coupled = world(law)
    drive(coupled.scheduler)
    const A = coupled.host.children.get('A')
    const before = committedPose(A)
    assert.equal(coupled.scheduler.requestMotion(A, at(0, 2), coupled.scheduler.motionRevision, 'world').kind, 'accept')
    assert.notDeepEqual(committedPose(A), before)
    const immediate = coupled.cut()
    assert.equal(coupled.scheduler.root._derivedMoves.length, 0)
    assert.equal(immediate.coverage, 'settled')
    const held = midpoint(immediate)
    assert.equal(held.status, 'holds')
    assert.equal(held.binding.mid.name, 'M')

    const driven = world('let A\nlet C = (4, 0)\nlet M = (A.x, 0)', { admit: accept })
    drive(driven.scheduler)
    const handle = driven.host.children.get('A')
    assert.equal(driven.scheduler.requestMotion(handle, at(2), driven.scheduler.motionRevision).kind, 'accept')
    assert.ok(driven.scheduler.root._derivedMoves.length > 0)
    const torn = driven.cut()
    assert.equal(torn.coverage, 'unsettled')
    assert.equal(midpoint(torn).status, 'waiting')
    assert.equal(midpoint(torn).reason, 'unsettled')
    assert.notEqual(midpoint(torn).status, 'misses')
    drive(driven.scheduler, { maxTicks: 4 })
    const healed = driven.cut()
    assert.equal(driven.scheduler.root._derivedMoves.length, 0)
    assert.equal(healed.coverage, 'settled')
    const placed = Object.fromEntries(healed.entries.map((entry) => [entry.name, entry.position]))
    assert.equal(placed.M[0], placed.A[0])
})

test('a derived move that drains without publishing still wakes a waiting slot', () => {
    const pinned = world(`let P = (0, 5)
let A
let M = (A.x, 0)
let distance(M, P) = 5`)
    drive(pinned.scheduler)
    const seen = []
    const off = pinned.scheduler.onAcceptedChange(() => {
        const cut = pinned.cut()
        seen.push({ coverage: cut.coverage, ...midpoint(cut) })
    })
    const A = pinned.host.children.get('A')
    assert.equal(pinned.scheduler.requestMotion(A, at(3), pinned.scheduler.motionRevision, 'world').kind, 'accept')
    assert.equal(pinned.scheduler.root._derivedMoves.length, 1)
    assert.equal(seen.at(-1).coverage, 'unsettled')
    assert.equal(seen.at(-1).status, 'waiting')
    assert.equal(seen.at(-1).reason, 'unsettled')
    const edges = seen.length
    pinned.scheduler.tick(999999)
    assert.equal(pinned.scheduler.root._derivedMoves.length, 0)
    assert.equal(seen.length, edges + 1, 'the silent drain emits exactly one settled edge')
    assert.equal(seen.at(-1).coverage, 'settled')
    assert.notEqual(seen.at(-1).reason, 'unsettled')
    assert.deepEqual(pinned.host.children.get('M').transform.deref().position, [0, 0, 0])
    off()
})

test('coincidence is not a midpoint, and scale does not hide a real offset', () => {
    const same = [5, 5, 0]
    assert.equal(equalSteps(same, same, same, EXACT).status, 'holds')
    const angle = 120 * Math.PI / 180
    const a = [2, 0, 0]
    const c = [2 * Math.cos(angle), 2 * Math.sin(angle), 0]
    const dusty = [(a[0] + c[0]) / 2 + 1e-15, (a[1] + c[1]) / 2, 0]
    const exact = equalSteps(a, dusty, c, EXACT)
    const relative = equalSteps(a, dusty, c, RELATIVE)
    assert.equal(exact.status, 'misses')
    assert.equal(relative.status, 'holds')
    assert.equal(exact.measurement.residual, relative.measurement.residual)
    assert.ok(exact.measurement.residual < 1e-12)
    const tiny = equalSteps([0, 0, 0], [1e-10, 0, 0], [3e-10, 0, 0], RELATIVE)
    assert.equal(tiny.status, 'misses')
    assert.ok(tiny.measurement.residual > tiny.policy.rel * tiny.measurement.scale)
})

test('a conjunction does not splice witnesses, and a short budget does not become a miss', () => {
    const onXAxis = (triple, policy) => {
        const off = Math.hypot(triple.b.position[1], triple.b.position[2])
        const holds = policy.kind === 'exact' ? off === 0 : off <= policy.rel * Math.max(Math.abs(triple.b.position[0]), 1) + policy.abs
        return { status: holds ? 'holds' : 'misses', reason: null, measurement: { residual: off, scale: 1, values: [off] }, policy }
    }
    const entries = [
        ['A', [0, 0, 0]], ['B', [1, 0, 0]], ['C', [3, 0, 0]],
        ['P', [0, 2, 0]], ['Q', [4, 2, 0]], ['R', [2, 3, 0]],
    ].map(([name, position]) => ({ name, position, isPlace: true }))
    const cut = { coverage: 'settled', scope: { extent: 'sealed' }, entries }
    const group = findSome(cut, [
        (triple, policy) => equalSteps(triple.a.position, triple.b.position, triple.c.position, policy),
        onXAxis,
    ], EXACT)
    assert.equal(group.status, 'misses')
    assert.equal(group.binding, null)
    const stopped = findSome(cut, [
        (triple, policy) => equalSteps(triple.a.position, triple.b.position, triple.c.position, policy),
    ], EXACT, { maxCandidates: 1 })
    assert.equal(stopped.status, 'waiting')
    assert.equal(stopped.reason, 'budget-exhausted')
    assert.equal(stopped.binding, null)
    assert.notEqual(stopped.status, 'misses')
})

const sealed = (...positions) => ({ coverage: 'settled', scope: { extent: 'sealed' },
    entries: positions.map((position, name) => ({ name, position })) })

test('required misses dominate unknowns in either order; skipped rows cannot witness', () => {
    const cut = sealed(0, 1, 2)
    const unavailable = () => ({ status: 'unavailable', reason: 'non-finite' })
    const waiting = () => ({ status: 'waiting', reason: 'pending' })
    const skip = () => ({ status: 'not-applicable' })
    for (const unknown of [waiting, unavailable]) {
        assert.equal(findSome(cut, [unknown, () => false], EXACT).status, 'misses')
        assert.equal(findSome(cut, [() => false, unknown], EXACT).status, 'misses')
    }
    const missed = residual => () => ({ status: 'misses', measurement: { residual } })
    const misses = findSome(cut, [missed(1), unavailable, missed(2)], EXACT)
    assert.equal(misses.measurement.minResidual, 1)
    assert.deepEqual(findSome(cut, [missed(2), unavailable, missed(1)], EXACT), misses)
    assert.equal(findSome(cut, [unavailable, waiting], EXACT).reason, 'non-finite')
    assert.equal(findSome(cut, [waiting, unavailable], EXACT).reason, 'non-finite')
    assert.equal(findSome(cut, [skip], EXACT).status, 'misses')
    assert.equal(findSome(cut, [skip, () => true], EXACT).status, 'holds')
    assert.equal(findSome(cut, [skip, unavailable], EXACT).status, 'unavailable')
})

test('coincident endpoints are a binding guard, not lost evidence', () => {
    assert.equal(midpoint(sealed(0, 0, 3, 11), EXACT).status, 'misses')
    assert.equal(midpoint(sealed(0, 0, 0), EXACT).status, 'misses')
    assert.equal(midpoint(sealed(0, 0, 1, 2), EXACT).status, 'holds')
    assert.equal(midpoint(sealed(0, 0, Infinity), EXACT).reason, 'non-finite')
})

test('the search reads only candidates it can examine', () => {
    const zero = { name: 'A', position: 0 }, one = { name: 'B', position: 1 }, two = { name: 'C', position: 2 }
    const cut = { ...sealed(), entries: {
        length: 2000, 0: zero, 1: two, 2: one,
        get 3() { assert.fail('looked past the first triple') },
    } }
    assert.equal(midpoint(cut, EXACT, 0).measurement.examined, 0)
    assert.equal(midpoint(cut, EXACT, 1).binding.mid, one)
    assert.equal(findSome(cut, [() => false], EXACT, 1).measurement.examined, 1)
})

test('equal steps are translation invariant, exact on dyadics, and bounded by finite evidence', () => {
    const shifted = equalSteps(1e12, 1e12 + 1, 1e12 + 3, RELATIVE)
    assert.equal(shifted.status, 'misses')
    assert.deepEqual(shifted.measurement, equalSteps(0, 1, 3, RELATIVE).measurement)
    assert.equal(equalSteps(0, 1e100, 3, RELATIVE).measurement.scale, 3)
    assert.equal(equalSteps(2 ** 53, 2 ** 53, 2 ** 53 + 2, EXACT).measurement.residual, 1)
    assert.equal(equalSteps(0, 0, Number.MIN_VALUE, EXACT).status, 'misses')
    assert.equal(equalSteps(1e308, 1.1e308, 1.2e308, RELATIVE).status, 'holds')
    const large = 2 ** 1023, step = 2 ** 971
    assert.equal(equalSteps(large, large + step, large + 2 * step, EXACT).status, 'holds')
    assert.equal(equalSteps(-1e308, 0, 1e308, EXACT).reason, 'non-finite')
    assert.equal(equalSteps(1e308, -1e308, 1e308, EXACT).reason, 'non-finite')
})

test('a pinned cut answers after the world is gone, and the step relation is the same shape in 1D and 3D', () => {
    const { scheduler, host, cut } = world('jmp 0\nlet P\njmp 4\nlet Q\njmp -2\nlet R')
    drive(scheduler)
    const pin = cut()
    const before = pin.entries.map((entry) => [...entry.position])
    const R = host.children.get('R')
    scheduler.requestMotion(R, at(2, 3), scheduler.motionRevision, 'world')
    drive(scheduler)
    const live = midpoint(cut())
    assert.equal(live.status, 'misses')
    assert.ok(live.measurement.minResidual > 0)
    scheduler.removeChild('host')
    const held = midpoint(pin, EXACT)
    assert.equal(held.status, 'holds')
    assert.equal(held.measurement.residual, 0)
    assert.deepEqual(pin.entries.map((entry) => [...entry.position]), before)
    const again = midpoint(pin, RELATIVE)
    assert.equal(again.status, 'holds')
    assert.equal(again.measurement.residual, held.measurement.residual)
    const line = equalSteps(4, 8, 12, EXACT)
    const space = equalSteps([0, 0, 0], [2, 0, 0], [4, 0, 0], EXACT)
    assert.equal(line.status, 'holds')
    assert.equal(space.status, 'holds')
    assert.deepEqual(Object.keys(line).sort(), Object.keys(space).sort())
    assert.deepEqual(Object.keys(line.measurement).sort(), Object.keys(space.measurement).sort())
})
