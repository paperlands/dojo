import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, fork, drive } from './harness.mjs'
import { pointStateOf, preparePointRead, createPointReadCache } from '../../../assets/js/turtling/laws/point_state.js'
import { copyLocus, SPACE, EMPTY, UNCERTAIN, UNRESOLVED, point, points, circle, sphere, halfplane, meet, meetAll } from '../../../assets/js/turtling/laws/meet.js'
import { AUTHORED, pointSubjects, pointQuery, bindWorld } from '../../../assets/js/turtling/laws/authored.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { heldIdentity } from '../../../assets/js/turtling/laws/constraints.js'
import { frameWorldTransform, worldTransform } from '../../../assets/js/turtling/scheduler.js'
import { pointCandidates, exposed } from '../../../assets/js/turtling/laws/batch.js'

function world(source) {
    const scheduler = buildWorld({ capacity: 4096, breathEvery: 1024 })
    const host = scheduler.hotSwapChild('host', fork('host', source))
    drive(scheduler, { maxTicks: 1000 })
    assert.equal(host.error, null)
    assert.equal(host.unresolved, null)
    return { scheduler, host }
}

for (const source of [
    'let A\nlet B = (0,0,0)\nlet distance(A,B)=0',
    'let A\nlet B\nlet C=(0,0,0)\nlet distance(A,B)=0\nlet distance(B,C)=0',
    'let A\nlet B\nlet distance(A,B)=0',
    'let A\nlet A.distance=5\nlet A.y=0',
    'let A\nlet A.distance=5\nlet A.tilt=45',
    'let A\nas A do\n fw 1\nend',
]) test(`prepared point reading agrees with scanning: ${source.replaceAll('\n', '; ')}`, () => {
    const { scheduler, host } = world(source)
    const read = preparePointRead(scheduler)
    for (const frame of host.children.values()) {
        assert.deepEqual(read(frame), pointStateOf(frame, scheduler))
        assert.equal(read(frame), read(frame), 'one interpretation per identity per pass')
    }
})

test('a partner pin stays visible through the full indexed context', () => {
    const { scheduler, host } = world('let A\nlet B=(0,0,0)\nlet distance(A,B)=0')
    const state = preparePointRead(scheduler)(host.children.get('A'))
    assert.equal(state.tag, 'pinned')
    assert.equal(state.truth.pinned, true)
    assert.equal(state.truth.coincident, false)
})

test('preparation is lazy and performs linear law incidence work, not points × laws', () => {
    const count = 120
    const { scheduler, host } = world(Array.from({ length: count }, (_, i) => `let P${i}=(${i},0,0)`).join('\n'))
    let snapshots = 0, incidenceReads = 0
    const active = scheduler.laws.active.bind(scheduler.laws)
    scheduler.laws.active = () => { snapshots++; return active() }
    const points = AUTHORED.position.points
    AUTHORED.position.points = law => { incidenceReads++; return points(law) }
    try {
        const read = preparePointRead(scheduler)
        assert.equal(snapshots, 0)
        for (const frame of host.children.values()) { read(frame); read(frame) }
        assert.equal(snapshots, 1)
        assert.equal(incidenceReads, 2 * count, 'one index visit and one point query per law')
    } finally {
        AUTHORED.position.points = points
    }
})

test('each new pass sees motion, holds, retraction and body attachment', () => {
    const { scheduler, host } = world('let A\nlet B=(0,0,0)\nlet distance(A,B)=0')
    const A = host.children.get('A')
    assert.equal(preparePointRead(scheduler)(A).truth.pinned, true)
    scheduler.laws.clear()
    A.transform.swap(pose => ({ ...pose, position: [2, 3, 4] }))
    assert.deepEqual(preparePointRead(scheduler)(A).at, [2, 3, 4])
    A.held = 'unresolved attempt'
    assert.equal(preparePointRead(scheduler)(A).interaction.offered, false)
    A.held = null
    assert.equal(preparePointRead(scheduler)(A).interaction.offered, true)
    A.actorState = {}
    assert.deepEqual(preparePointRead(scheduler)(A), pointStateOf(A, scheduler))
    assert.equal(preparePointRead(scheduler)(A).role, 'headed')
})

test('typed incidence, self-zero and unavailable contributions agree with the scan', () => {
    const { scheduler, host } = world('let A\nlet B')
    const A = host.children.get('A'), B = host.children.get('B')
    const laws = [
        bindLaw({ feature: 'distance', endpoints: [A.id, B.id], frame: host.id, predicate: 0 }),
        bindLaw({ feature: 'distance', endpoints: [A.id, A.id], frame: host.id, predicate: 0 }),
        bindLaw({ feature: 'coordinate', endpoints: [A.id], frame: host.id, axis: 'x', predicate: 0,
            expression: { type: 'coordinate', references: [A.id], frame: host.id, axis: 'x', value: null } }),
        bindLaw({ feature: 'position', endpoints: [String(A.id)], frame: host.id, predicate: [0, 0, 0] }),
    ]
    for (const law of laws) scheduler.laws.apply(law)
    const read = preparePointRead(scheduler)
    assert.deepEqual(read(A), pointStateOf(A, scheduler))
    assert.equal(read(A).truth.pinned, false, 'a numeric id never borrows its string namesake pin')
    assert.ok(read(A).refusal)

    const active = scheduler.laws.active(), indexed = new Map()
    for (const law of active) for (const id of new Set(pointSubjects(law))) {
        if (!indexed.has(id)) indexed.set(id, [])
        indexed.get(id).push(law)
    }
    const ctx = bindWorld(id => scheduler.registry.get(id), {
        writerId: A.id, live: frameWorldTransform, placement: worldTransform,
        heldOf: id => heldIdentity(scheduler.registry.get(id), active, scheduler.registry),
    })
    assert.deepEqual(pointQuery(A.id, indexed, ctx), pointQuery(A.id, active, ctx))
})

test('prepared candidates remain topmost-first and never offer a pinned or headed place', () => {
    const { scheduler, host } = world('let A\nlet D\nlet B=(0,0,0)\nlet C\nas C do\n fw 1\nend')
    const read = preparePointRead(scheduler)
    const candidates = pointCandidates(scheduler.registry.values(), frame =>
        exposed(frame) && read(frame).interaction.offered)
    assert.deepEqual(candidates, [host.children.get('D'), host.children.get('A')])
    const D = host.children.get('D')
    D.actorState = {}
    assert.equal(preparePointRead(scheduler)(D).interaction.offered, false, 'a later head revokes the next offer')
})

test('a fixed placement holds a coincident partner; opening one bound restores both handles', () => {
    for (const [source, fixed] of [
        ['let O=(0,0,0)', true],
        ['let O\nlet O.y=0\nlet O.x=0\nlet O.z=0', true],
        ['let O\nlet O.z=0\nlet O.x<=0\nlet O.y=0\nlet O.x>=0', true],
        ['let O\nlet O.z=0\nlet O.x<=1\nlet O.y=0\nlet O.x>=0', false],
    ]) {
        const { scheduler, host } = world(source + '\nlet M\nlet distance(M,O)=0')
        const read = preparePointRead(scheduler)
        for (const frame of host.children.values()) {
            const state = read(frame)
            assert.deepEqual(state, pointStateOf(frame, scheduler))
            assert.equal(state.truth.pinned, fixed, frame.name + ': ' + source)
            assert.equal(state.interaction.offered, !fixed)
        }
    }
})
test('a zero-span chain answers one hold question per component and per pass', () => {
    const n = 120
    const { scheduler, host } = world(Array.from({ length: n }, (_, i) => 'let P' + i).join('\n'))
    const points = [...host.children.values()]
    scheduler.laws.applyAll(points.slice(1).map((p, i) => bindLaw({
        feature: 'distance', endpoints: [points[i].id, p.id], scope: host.id, frame: host.id, predicate: 0,
    })))
    const cache = createPointReadCache()
    let lookups = 0
    const model = { laws: scheduler.laws, registry: { get(id) {
        lookups++
        return scheduler.registry.get(id)
    } } }
    for (const held of [false, true, false]) {
        points.at(-1).actorState = held ? {} : null
        const read = cache.read(model)
        lookups = 0
        for (const p of points.slice(0, -1)) assert.equal(read(p).truth.pinned, held)
        assert.ok(lookups <= 6 * n, `${lookups} registry lookups for ${n} points`)
    }
})
test('scan and prepared holds agree across every four-point coincidence graph and pin assignment', () => {
    const { scheduler, host } = world('let A\nlet B\nlet C\nlet D')
    const frames = [...host.children.values()]
    const edges = []
    for (let a = 0; a < frames.length; a++) for (let b = a + 1; b < frames.length; b++) {
        edges.push(bindLaw({ feature: 'distance', endpoints: [frames[a].id, frames[b].id],
            scope: host.id, frame: host.id, predicate: 0 }))
    }
    const pins = frames.map(frame => bindLaw({ feature: 'position', endpoints: [frame.id],
        scope: host.id, frame: host.id, predicate: [0, 0, 0] }))
    for (let graph = 0; graph < 64; graph++) for (let fixed = 0; fixed < 16; fixed++) {
        scheduler.laws.clear()
        edges.forEach((law, i) => { if (graph & (1 << i)) scheduler.laws.apply(law) })
        pins.forEach((law, i) => { if (fixed & (1 << i)) scheduler.laws.apply(law) })
        const read = preparePointRead(scheduler)
        for (const frame of frames) assert.deepEqual(read(frame), pointStateOf(frame, scheduler),
            `graph=${graph}, pins=${fixed}, frame=${frame.name}`)
    }
})

test('copyLocus deep-clones valid loci and rejects sentinels and unknown kinds', () => {
    for (const sentinel of [null, undefined, SPACE, EMPTY, UNCERTAIN, UNRESOLVED, { kind: 'bogus' }]) {
        assert.equal(copyLocus(sentinel), null)
    }
    const arc = meet(halfplane([2, 0, 0], [0, 0, 1], [1, 0, 0]), sphere([0, 0, 0], 5))
    const composite = { kind: 'intersection', parts: [arc, points([[1, 2, 3], [4, 5, 6]]), circle([0, 0, 0], [0, 0, 1], 3)] }
    for (const sample of [point([1, 2, 3]), arc, composite]) {
        const cloned = copyLocus(sample)
        assert.deepEqual(cloned, structuredClone(sample))
        assert.notEqual(cloned, sample)
    }
    const copy = copyLocus(composite)
    copy.parts[1].at[0][0] = 999
    assert.equal(composite.parts[1].at[0][0], 1)
})

test('a retained answer lends no writable coordinates or interaction geometry', () => {
    const { scheduler, host } = world('let A\njmp 5\nlet B\nlet distance(A,B)=5')
    const cache = createPointReadCache(), b = host.children.get('B')
    const state = cache.read(scheduler)(b)
    assert.throws(() => { state.at[0] = 99 }, TypeError)
    assert.throws(() => { state.interaction.locus.radius = 14 }, TypeError)
    assert.throws(() => { state.truth.spokes[0][0][0] = 50 }, TypeError)
    assert.deepEqual(cache.read(scheduler)(b), pointStateOf(b, scheduler))
})

test('a frozen row with a live accessor is a question, not a fixed premise', () => {
    const { scheduler, host } = world('let A\njmp 5\nlet B\nlet distance(A,B)=5')
    const cache = createPointReadCache(), b = host.children.get('B')
    const [law] = scheduler.laws.active()
    let radius = 5
    scheduler.laws.apply({ ...law, expression: { ...law.expression, get radius() { return radius } } })
    assert.equal(cache.read(scheduler)(b).locus.radius, 5)
    radius = 17
    assert.equal(cache.read(scheduler)(b).locus.radius, 17)
})
test('createPointReadCache reuses untouched traces and invalidates on every live dependency', () => {
    const { scheduler, host } = world([
        'let A = (0,0,0)',
        'let B',
        'let distance(A,B) = 5',
        'let C',
        'let D',
        'let distance(C,D) = 0',
        'let E = (10,0,0)',
        'let F',
        'let distance(E,F) = 3',
        'let G',
        'let G.bearing = 45',
    ].join('\n'))
    const cache = createPointReadCache()
    const frames = [...host.children.values()]
    const A = host.children.get('A'), B = host.children.get('B')
    const C = host.children.get('C'), D = host.children.get('D')
    const E = host.children.get('E'), F = host.children.get('F')
    const G = host.children.get('G')

    const checkAll = (t = undefined) => {
        const cached = cache.read(scheduler, t)
        const fresh = preparePointRead(scheduler, t)
        const out = new Map()
        for (const f of frames) {
            const state = cached(f)
            assert.deepEqual(state, fresh(f), `frame=${f.name}`)
            out.set(f, state)
        }
        return out
    }

    const pass1 = checkAll()
    const pass2 = checkAll()
    for (const f of frames) assert.equal(pass2.get(f), pass1.get(f), `idle hit for ${f.name}`)

    const bMove = scheduler.requestMotion(B, { position: [0, 5, 0], rotation: B.transform.deref().rotation }, scheduler.motionRevision)
    assert.equal(bMove.kind, 'accept')
    const pass3 = checkAll()
    assert.notEqual(pass3.get(B), pass2.get(B), 'moved B recomputes')
    assert.equal(pass3.get(F), pass2.get(F), 'untouched F reuses cached state')
    assert.equal(pass3.get(C), pass2.get(C), 'untouched C reuses cached state')

    E.transform.swap(pose => ({ ...pose, position: [12, 0, 0] }))
    const pass4 = checkAll()
    assert.notEqual(pass4.get(E), pass3.get(E), 'direct transform swap invalidates E')
    assert.notEqual(pass4.get(F), pass3.get(F), 'partner transform swap invalidates F')
    assert.deepEqual(pass4.get(F).locus.center, [12, 0, 0])
    assert.equal(pass4.get(C), pass3.get(C), 'unrelated C stays cached')

    D.actorState = {}
    const pass5 = checkAll()
    assert.equal(pass5.get(C).truth.pinned, true, 'partner body flips held state on C')
    assert.notEqual(pass5.get(C), pass4.get(C))
    D.actorState = null
    const pass6 = checkAll()
    assert.equal(pass6.get(C).truth.pinned, false)

    C.held = 'pending'
    assert.equal(checkAll().get(C).interaction.offered, false)
    C.held = null
    assert.equal(checkAll().get(C).interaction.offered, true)

    host.origin = { ...host.origin, position: [1, 2, 0] }
    const pass7 = checkAll()
    assert.notEqual(pass7.get(G), pass6.get(G), 'placement change invalidates bearing frame G')
    assert.deepEqual(pass7.get(G).locus.point, [1, 2, 0])

    const missingId = 999999
    scheduler.laws.apply(bindLaw({ feature: 'distance', endpoints: [C.id, missingId], scope: host.id, frame: host.id, predicate: 4 }))
    const withMissing = checkAll()
    assert.equal(withMissing.get(C).refusal?.kind, 'unsupported')
    scheduler.root._registry.set(missingId, A)
    const withAppeared = checkAll()
    assert.equal(withAppeared.get(C).refusal?.kind, 'empty', 'appearing registry target invalidates cached refusal')
    scheduler.root._registry.delete(missingId)

    const { scheduler: otherScheduler, host: otherHost } = world('let X = (1,2,3)')
    const X = otherHost.children.get('X')
    assert.deepEqual(cache.read(otherScheduler)(X), preparePointRead(otherScheduler)(X))
    cache.clear()
    assert.deepEqual(cache.read(scheduler)(B), preparePointRead(scheduler)(B))
})
