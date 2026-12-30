import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveBinding, takeSync } from '../../../assets/js/turtling/scheduler.js'
import { createFreeRotorSystem, RIGID_ROTOR_MODEL } from '../../../assets/js/turtling/dynamics.js'
import { createCoupledFlow, createEpochFlow, createLinearFlow } from '../../../assets/js/turtling/flow.js'
import { at, buildWorld, drive, fork, worldOf } from '../laws/harness.mjs'

const ROTOR_MODEL = Object.freeze({ ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow })

function scene(text) {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const seat = { ...fork('host', text), source: { docId: 'sheet', sourceRev: 1 } }
    const host = s.hotSwapChild('host', seat)
    drive(s)
    assert.equal(host.unresolved, null)
    assert.deepEqual(s.errors, [])
    const move = (frame, x) => assert.equal(s.requestMotion(frame, at(x), s.motionRevision).kind, 'accept')
    return { s, host, seat, move, ...Object.fromEntries(host.children) }
}

test('a lexical read and a display read agree in either overwrite order', () => {
    for (const last of ['random', '5']) {
        const first = last === 'random' ? '5' : 'random'
        const { s, host } = scene(`let X=${first}\nlet X=${last}`)
        const x = resolveBinding(host, 'X')
        assert.ok(last === '5' ? x === 5 : x >= 0 && x < 1)
        assert.deepEqual(s.readScalar('X'), { kind: 'value', value: x })
        assert.equal(s.readouts.size, last === '5' ? 1 : 0)
    }
})

test('a new reading follows its source and an overwritten trace loses its pencil', () => {
    const { s, host, A, move } = scene('let A\nlet X=random\nlet X=A.x\nlet t=trace A\nlet t=random')
    assert.equal(A.plots.size, 0)
    assert.equal(s.readouts.size, 1)
    move(A, 12)
    assert.equal(resolveBinding(host, 'X'), 12)
    assert.equal(s.readScalar('X').value, 12)
    assert.equal(s.readScalar('t').value, resolveBinding(host, 't'))
})

test('fresh keeps the seat choice, not the old incarnation or its queued work; eviction forgets both', () => {
    const { s, host, seat, A, move } = scene('let A\nlet B\nlet B.x=A.x')
    move(A, 7)
    assert.ok(s.root._derivedMoves.length)
    const fresh = s.hotSwapChild('host', seat, { fresh: true })
    assert.notEqual(host, fresh)
    assert.ok(s.root._derivedMoves.every(m => m.spec.observer !== host))
    drive(s)
    assert.equal(worldOf(fresh.children.get('A'))[0], 7)
    move(fresh.children.get('A'), 9)
    s.removeChild('host')
    assert.equal(s.root._derivedMoves.length, 0)
    const next = s.hotSwapChild('host', seat)
    drive(s)
    assert.equal(worldOf(next.children.get('A'))[0], 0)
})

test('retirement disconnects both ends of a foreign cue ledger', () => {
    const { s, pen, sheet } = scene('let sheet\nas pen sheet do\n fw 5\nend')
    const sinks = (pen.batch ?? pen.actorState).cueSinks
    assert.equal(sheet.sinkCueLedgers.get(pen).segmentCount, 1)
    assert.ok(sinks.has(sheet))
    s.removeChild('host')
    assert.equal(sheet.sinkCueLedgers.size, 0)
    assert.equal(sinks.size, 0)
})

test('a readout sees the parent change through a warm inherited world transform on the first publication', () => {
    const { s, host, P, move } = scene('let P\nas P do\n let C\nend')
    const C = P.children.get('C')
    C.origin = null
    const id = s.readouts.register(host.id, 'cx', () => worldOf(C)[0])
    s.readouts.recompute({})
    assert.equal(s.readouts.value(id), 0)
    const seen = []
    s.readouts.watch(change => { if (change.id === id) seen.push(change.value) })
    move(P, 10)
    assert.deepEqual(seen, [10])
})

test('trace -> scalar -> trace survives retiring the old external sink and cleans cueSinks', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const S1 = s.hotSwapChild('S1', fork('S1', ''))
    const host = s.hotSwapChild('host', {
        ...fork('host', 'let A\nlet S2\nlet t = trace A S1\nlet t = 5\nlet t = trace A S2'),
        source: { docId: 'sheet', sourceRev: 1 },
    })
    drive(s)
    assert.equal(host.unresolved, null)
    const A = host.children.get('A')
    const S2 = host.children.get('S2')
    const sinks = (host.batch ?? host.actorState).cueSinks
    assert.ok(!sinks?.has(S1))
    assert.ok(sinks?.has(S2))
    assert.equal(s.requestMotion(A, at(6), s.motionRevision).kind, 'accept')
    drive(s)
    s.removeChild('S1')
    assert.equal(s.requestMotion(A, at(14), s.motionRevision).kind, 'accept')
    drive(s)
    assert.equal(resolveBinding(host, 't').kind, 'path')
    assert.equal(resolveBinding(host, 't').runs[0].at(-1)[0], 14)
})

test('overwriting a static path binding with an external trace retracts the old frame mark', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const S1 = s.hotSwapChild('S1', fork('S1', ''))
    const host = s.hotSwapChild('host', {
        ...fork('host', 'let A\nas A do\n fw 4\nend\nlet p = A.path\nlet p = trace A S1'),
        source: { docId: 'sheet', sourceRev: 1 },
    })
    drive(s)
    assert.equal(host.unresolved, null)
    const sinks = (host.batch ?? host.actorState).cueSinks
    assert.equal(takeSync(host).filter(e => e.type === 'pathmark').at(-1)?.removed, true)
    assert.ok(sinks?.has(S1))
    s.removeChild('S1')
    assert.ok(!sinks?.has(S1))
})

test('a registered installation can own motion without becoming the body that moves', () => {
    const { s, A } = scene('let A\nlet B\nlet kept = A')
    const src = s.hotSwapChild('src', fork('src', `def attach subject do
  as subject do
    wait 0.1
  end
end
attach A`))
    drive(s)
    const [record] = s.installationsOf(src)
    const writer = record.frame
    assert.equal(record.receiver, A)
    assert.equal(s.registry.get(writer.id), writer)
    assert.equal(writer.done, true)
    const rotor = { model: ROTOR_MODEL, system: createFreeRotorSystem({ inertia: [1, 1, 1] }), Lb: [0, 0, 1] }
    assert.deepEqual(s.carriers.bind(writer, rotor), { ok: false, reason: 'not-being' })
    assert.equal(s.carriers.has(writer), false)
    const t0 = s.time.current, t1 = t0 + 1000
    const segment = target => createLinearFlow({
        target, owner: writer, t0, t1, q0: [0, 0, 0], q1: [5, 0, 0], rotation: target.transform.deref().rotation,
    })
    const original = s.launchFlow(segment(A))
    const pair = createCoupledFlow({ t0, t1, members: [segment(A), segment(writer)] })
    assert.throws(() => s.launchFlow(pair), /live target beings/)
    assert.equal(A.inFlight, original)
    assert.equal(writer.inFlight, null)
    s.splitFlow(A, t0)
    assert.ok(s.carriers.bind(A, { ...rotor, owner: writer }).ok)
    s.removeChild('src')
    assert.equal(s.carriers.has(A), false)
    assert.equal(s.boundSubject('kept', 'host'), A)
    assert.equal(s.carriers.bind(writer, rotor).reason, 'not-live')
    assert.ok(s.carriers.bind(A, rotor).ok)
})

test('retiring a carrier owner unbinds and stops the live carrier without wedging its frame', () => {
    const s = buildWorld({ trace: true, clock: () => 0 })
    const main = s.hotSwapChild('main', fork('main', 'let P'))
    const ctl = s.hotSwapChild('ctl', fork('ctl', 'let C'))
    drive(s)
    const P = main.children.get('P')
    const C = ctl.children.get('C')
    const rotor = {
        model: ROTOR_MODEL,
        system: createFreeRotorSystem({ inertia: [2, 2, 1] }),
        Lb: [0, 0, 1],
        chunkSec: 0.5,
        stepSec: 0.01,
        untilMs: 5000,
    }
    assert.ok(s.carriers.bind(main, rotor).ok)
    assert.ok(s.carriers.bind(P, { ...rotor, owner: C }).ok)
    const parentFlow = main.inFlight
    assert.throws(() => s.launchFlow(parentFlow), /unbind/)
    assert.equal(s.cutEpochAt(P, 250), null)
    s.tick(250)
    const landed = s.poseAt(P, 250).rotation
    s.removeChild('ctl')
    assert.equal(s.carriers.has(P), false)
    assert.equal(P.inFlight, null)
    assert.deepEqual(P.transform.deref().rotation, landed)
    assert.equal(main.inFlight, parentFlow, 'retiring a controller must not cut an independent ancestor')
    assert.equal(s.cutEpochAt(P, 250), null)
    assert.equal(s.splitFlow(main, 250), null)
    assert.equal(main.inFlight, parentFlow)
    assert.ok(s.carriers.unbind(main))
    assert.equal(s.requestMotion(P, at(5), s.motionRevision).kind, 'accept')
    assert.ok(s.carriers.bind(P, rotor).ok)
})
