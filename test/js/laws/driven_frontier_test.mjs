import { test } from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, worldOf } from './harness.mjs'

function scene(...steps) {
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', ['let U', 'let A', 'let B', 'let D', ...steps].join('\n')))
    drive(s)
    assert.deepEqual(s.errors, [])
    const { U, A, B, D } = Object.fromEntries(host.children)
    const trace = []
    s.onAcceptedChange(() => {
        const x = worldOf(D)[0]
        if (x !== trace.at(-1)) trace.push(x)
    })
    const request = x => assert.equal(s.requestMotion(U, at(x), s.motionRevision, 'world').kind, 'accept')
    const move = x => {
        request(x)
        drive(s)
        assert.equal(s.done, true)
        assert.deepEqual(s.errors, [])
        return worldOf(D)[0]
    }
    return { s, host, U, A, B, D, trace, move, request }
}

test('a lower stop cannot remember the lag between a hand and its exact copy', () => {
    const chain = ['let D.x >= U.x - A.x', 'let A.x = U.x']
    for (const order of [chain, chain.toReversed()]) {
        const { move, trace } = scene(...order)
        assert.equal(move(10), 0)
        assert.equal(move(-7), 0)
        assert.deepEqual(trace, [0])
    }
})

test('a window on the residual of two parallel slots never sees a half-updated gap as a push', () => {
    const stages = {
        A: 'let A.x >= U.x - 6\nlet A.x <= U.x + 6',
        B: 'let B.x >= U.x - 18\nlet B.x <= U.x + 18',
        D: 'let D.x >= gap - 2\nlet D.x <= gap + 2',
    }
    for (const order of ['ABD', 'BAD', 'ADB', 'BDA', 'DAB', 'DBA']) {
        const { move, trace } = scene('let mean = (A.x+B.x)/2', 'let gap = U.x - mean', ...[...order].map(k => stages[k]))
        assert.deepEqual([36, 0, -36].map(move), [10, -10, -10], order)
        assert.deepEqual(trace, [0, 10, -10], order)
    }
})

test('even the unchanged face can depend on a pending producer through a second producer', () => {
    const { move, trace } = scene('let D.x >= U.x-2', 'let D.x <= 20-B.x', 'let B.x=A.x', 'let A.x=2*U.x')
    assert.equal(move(10), 0)
    assert.deepEqual(trace, [0])
})

test('a refused upstream change leaves the independent part of the new answer usable', () => {
    const { A, move } = scene('let A.x<=0', 'let D.x>=U.x-A.x', 'let A.x=U.x')
    assert.equal(move(9), 9)
    assert.equal(worldOf(A)[0], 0)
})

test('subdividing a branch cannot leave a rejected mean resting at a partial value', () => {
    const direct = 'let B.x>=U.x-12\nlet B.x<=U.x+12'
    const split = 'let K\nlet K.x>=U.x-4\nlet K.x<=U.x+4\nlet B.x>=K.x-8\nlet B.x<=K.x+8'
    for (const arm of [direct, split]) {
        const { A, B, move, trace } = scene('let A.x>=U.x-4', 'let A.x<=U.x+4', arm,
            'let D.x<=20', 'let D.x=(A.x+B.x)/2')
        assert.equal(move(36), 0)
        assert.equal(worldOf(A)[0], 32)
        assert.equal(worldOf(B)[0], 24)
        assert.deepEqual(trace, [0])
    }
})

test('equal answers before and after propagation publish once, not once per queued notification', () => {
    const { s, request, D } = scene('let D.x>=U.x+A.x-B.x', 'let A.x=U.x', 'let B.x=U.x')
    request(10)
    const version = s.laws.version
    drive(s)
    assert.equal(worldOf(D)[0], 10)
    assert.equal(s.laws.version - version, 3)
})

test('waiting blocks only the dependent revision; a later wish supersedes its queued reading', () => {
    const { s, A, B, D, request, trace } = scene('let D.x>=U.x-A.x', 'let A.x=U.x/2', 'let B.x=2*U.x')
    request(10)
    s.tick(0)
    assert.deepEqual([A, B, D].map(f => worldOf(f)[0]), [5, 20, 0])
    assert.equal(s.isSettledThrough(0), false)
    request(12)
    drive(s)
    assert.ok(s.done && s.isSettledThrough(0))
    assert.deepEqual(trace, [0, 6])
})

test('a deferred revision has no authority over a new seat with the same name', () => {
    const { s, D, request } = scene('let D.x>=U.x-A.x', 'let A.x=U.x/2')
    request(10)
    s.tick(0)
    assert.equal(s.done, false)
    const next = s.hotSwapChild('host', fork('host', 'let D'), { fresh: true })
    drive(s)
    assert.notEqual(next.children.get('D'), D)
    assert.deepEqual(worldOf(next.children.get('D')), [0, 0, 0])
    assert.ok(s.done && s.isSettledThrough(0))
    assert.equal(s.laws.count(), 0)
})

test('a delayed coauthor waits for one input, not for every owner or target', () => {
    for (const withdraw of [false, true]) {
        const { s, A, B, D, request } = scene('as red do', 'let A.x=U.x/2', 'end',
            'as blue do', 'let A.x=B.x', 'end', 'let B.x=U.x/2', 'let D.x=U.x')
        const pair = s.laws.active().filter(law => law.endpoints[0] === A.id)
        request(10)
        s.tick(0)
        assert.deepEqual([A, B, D].map(p => worldOf(p)[0]), [0, 5, 10])
        if (withdraw) s.laws.retractScope(pair[0].scope)
        const version = s.laws.version
        drive(s)
        assert.equal(s.laws.version - version, 1)
        assert.equal(worldOf(A)[0], 5)
        assert.equal(s.laws.lawAt(pair[0].address)?.predicate, withdraw ? undefined : 5)
        assert.equal(s.laws.lawAt(pair[1].address).predicate, 5)
    }
})

test('defer each trigger under its own lifetime; retiring one face cannot consume the other', () => {
    const bounds = ['let A.x>=U.x+B.x-10', 'let A.x<=U.x+2']
    for (const order of [bounds, bounds.toReversed()]) {
        const { s, host, A, request } = scene(...order, 'let B.x=U.x')
        request(-6)
        s.tick(0)
        const lower = s.laws.active().find(law => law.expression.op === '>=')
        assert.ok(s.readouts.retire(host.id, lower.address))
        drive(s)
        assert.deepEqual(worldOf(A), [-4, 0, 0])
        assert.equal(s.laws.lawAt(lower.address).predicate, -10)
        assert.ok(s.done)
    }
})

const tree = ['let A.y=0', 'let A.z=0', 'jmpto -4 0', 'let F', 'let F.y=0', 'let F.z=0', 'let distance(A,F)=4']
const midpoint = ['let O=(0,0)', 'let F', 'let F.position-O.position=A.position-F.position']

test('two agreed pins have one anchor and one distance response', () => {
    const { A, host, move, trace } = scene(...tree, 'let D.x=U.x+F.x', 'let A.position=(U.x,0)',
        'as second do', 'let A.position=(U.x,0)', 'end')
    move(10)
    assert.deepEqual(worldOf(A), [10, 0, 0])
    assert.deepEqual(worldOf(host.children.get('F')), [6, 0, 0])
    assert.deepEqual(trace, [-4, 16])
})

test('a read of the midpoint height protects height, not the unrelated horizontal response', () => {
    for (const rhs of ['F.y', 'h', 'F.z+F.y', 'twice/2']) {
        const { A, host, trace, move } = scene(...midpoint, 'let h=F.y', 'let twice=h+h',
            'let D.x=U.x+F.x', 'let A.x=U.x/2', `let A.x<=${rhs}+10`)
        move(10)
        assert.deepEqual(worldOf(A), [5, 0, 0], rhs)
        assert.deepEqual(worldOf(host.children.get('F')), [2.5, 0, 0], rhs)
        assert.deepEqual(trace, [0, 12.5], rhs)
    }
})

test('a live law on the follower is not itself a read of its horizontal coordinate', () => {
    for (const extra of ['F.y=B.y', 'F.y<=B.y+100', 'F.z<=B.z+100', 'F.x<=B.x+100']) {
        const { A, host, move } = scene(...midpoint, 'let ' + extra, 'let A.x=U.x/2',
            'let A.x<=F.y+10', 'let D.x=U.x')
        assert.equal(move(10), 10)
        assert.deepEqual(worldOf(A), [5, 0, 0], extra)
        assert.deepEqual(worldOf(host.children.get('F')), [2.5, 0, 0], extra)
    }
})

test('a follower coordinate remains held even when a different projection notifies or arithmetic cancels it', () => {
    for (const [writer, rhs] of [
        ['A.x=U.x/2', 'F.x-F.x'], ['A.x=U.x/2', 'F.x+F.y'],
        ['A.position=(U.x/2,U.x,0)', 'F.y'], ['A.x=U.x/2', 'h'],
    ]) {
        const { A, host, move } = scene(...midpoint, 'let h=F.x', 'let D.x=U.x',
            'let ' + writer, `let A.x<=${rhs}+10`)
        assert.equal(move(10), 10)
        assert.deepEqual(worldOf(A), [0, 0, 0], rhs)
        assert.deepEqual(worldOf(host.children.get('F')), [0, 0, 0], rhs)
    }
})

for (const [method, relation, writer, start, end] of [
    ['affine coordinate', midpoint, 'let A.x=U.x', 0, 18],
    ['affine position', midpoint, 'let A.position=(U.x,0)', 0, 18],
    ['distance tree', tree, 'let A=(U.x,0)', -4, 32],
]) {
    test(`${method}: a bound alone can release the writer and its follower`, () => {
        const rows = [writer, 'let A.x<=U.y+1']
        for (const order of [rows, rows.toReversed()]) {
            const { s, U, A, host, trace, move } = scene(...relation, 'let D.x<=20', 'let D.x=(U.y+F.x)/2', ...order)
            const F = host.children.get('F')
            move(36)
            assert.deepEqual([worldOf(A)[0], worldOf(F)[0]], [0, start])
            assert.equal(s.requestMotion(U, at(36, 36), s.motionRevision, 'world').kind, 'accept')
            drive(s)
            assert.deepEqual([worldOf(A)[0], worldOf(F)[0]], [36, end])
            assert.deepEqual(trace, [start / 2], 'only a mean using the stale follower could land')
            assert.ok(s.done)
        }
    })

    test(`${method}: a writer cannot spend its bound’s input to repair the relation`, () => {
        const { A, host, move } = scene(...relation, writer, 'let A.x<=2*F.x+20', 'let D.x=U.x')
        assert.equal(move(3), 3)
        assert.deepEqual([worldOf(A)[0], worldOf(host.children.get('F'))[0]], [0, start])
    })
}

for (const [method, relation, writer] of [
    ['distance tree', tree, 'let A=(X.x,0)'],
    ['affine position', midpoint, 'let A=(X.x,0)'],
    ['affine coordinate', midpoint, 'let A.x=X.x'],
]) {
    test(`${method}: readers wait for the follower even before the writer queues`, () => {
        for (const indirect of [false, true]) for (const reverse of [false, true]) {
            const steps = ['let D.x=(U.x+F.x)/2', writer.replace('X.x', indirect ? 'K.x' : 'U.x')]
            const { A, host, D, trace, move } = scene(...relation, 'let D.x<=20',
                ...(indirect ? ['let K', 'let K.x=U.x'] : []), ...(reverse ? steps.toReversed() : steps))
            assert.equal(host.unresolved, null)
            const initial = worldOf(D)[0]
            assert.equal(move(36), initial)
            assert.equal(worldOf(A)[0], 36)
            assert.equal(worldOf(host.children.get('F'))[0], relation === tree ? 32 : 18)
            assert.deepEqual(trace, [initial])
        }
    })
}

test('a pair of distance neighbours do not turn two independent inequalities into a wait cycle', () => {
    const { s, request } = scene('let C', 'let distance(A,D)=4', 'let distance(B,C)=4',
        'let A.x>=U.x+C.x-30', 'let B.x>=U.x+D.x-30')
    request(1)
    s.tick(0)
    assert.ok(s.done && s.isSettledThrough(0))
})

test('a closed chain of possible responses is not an iterative solver or a reason to block an independent reader', () => {
    for (const rhs of ['2*C.x', 'U.x+2*C.x']) {
        const { s, A, B, D, request, host } = scene('let C', 'let O=(0,0)', 'let E',
            'let C.position-O.position=A.position-C.position', 'let E.position-O.position=B.position-E.position',
            'let A=(U.x+2*E.x,0)', `let B=(${rhs},0)`, 'let D.x=U.x')
        assert.equal(host.unresolved, null)
        request(1)
        s.tick(0)
        assert.deepEqual([A, B, D].map(f => worldOf(f)[0]), [0, 0, 1])
        assert.ok(s.done && s.isSettledThrough(0))
    }
})

test('a keyed figure consumes its new question before its reader can publish the old place', () => {
    const { host, move, trace } = scene('def carrier w do\n jmpto w.x 20\nend', 'let A.x=U.x',
        'let fig=carrier A', 'let D.x<=20', 'let D.x=(U.x+fig.x)/2')
    assert.equal(host.unresolved, null)
    assert.equal(move(36), 0)
    assert.equal(worldOf(host.children.get('fig'))[0], 36)
    assert.equal(move(6), 6)
    assert.deepEqual(trace, [0, 6])
})

test('a sleeping figure owes no work at the current cut, even if an old tick arrives', () => {
    for (const oldTick of [false, true]) {
        const { host, D, request, s } = scene('def carrier w do\n jmpto w.x 20\n wait 1\nend',
            'let A.x=U.x', 'let fig=carrier A', 'let D.x=(U.x+fig.x)/2')
        const cut = s.time.current
        assert.equal(cut, 1000)
        request(12)
        if (oldTick) s.tick(0)
        for (let i = 0; i < 5 && !s.isSettledThrough(cut); i++) s.tick(cut)
        const fig = host.children.get('fig')
        assert.equal(fig.done, false)
        assert.equal(fig.resumeAt, cut + 1000)
        assert.equal(worldOf(D)[0], 12)
        assert.ok(s.isSettledThrough(cut))
        s.tick(cut + 999)
        assert.equal(fig.done, false)
        s.tick(cut + 1000)
        assert.equal(fig.done, true)
    }
})

test('sharing a pinned reference is not a reason to wait for an affine response', () => {
    const { s, host, D, request } = scene(...midpoint, 'let A=(U.x,0)', 'let D.x=U.x+O.x')
    request(8)
    s.tick(0)
    assert.deepEqual([host.children.get('F'), D].map(f => worldOf(f)[0]), [4, 8])
    assert.ok(s.done)
})

test('a failed subscriber is reported after the other ready revision lands', () => {
    const { s, A, D, request } = scene('let A.x=U.x', 'let D.x=2*U.x')
    A.transform.watch('fault', () => { throw new Error('derived observer failed') })
    request(8)
    assert.throws(() => s.tick(0), /derived observer failed/)
    assert.deepEqual([A, D].map(f => worldOf(f)[0]), [8, 16])
    A.transform.unwatch('fault')
    request(9)
    drive(s)
    assert.deepEqual([A, D].map(f => worldOf(f)[0]), [9, 18])
})
