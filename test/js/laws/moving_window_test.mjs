import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, fork, drive, worldOf, at } from './harness.mjs'
import { walk } from './walk.mjs'
import { createReadouts } from '../../../assets/js/turtling/laws/readout.js'
import { createLawStore, bindLaw } from '../../../assets/js/turtling/laws/replacement.js'

const stops = ['let A.x>=B.x-2', 'let A.x<=B.x+2']

function scene(...lines) {
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', ['let B', 'let A', ...lines].join('\n')))
    drive(s)
    assert.deepEqual(s.errors, [])
    assert.equal(host.unresolved, null)
    const { A, B, C, D } = Object.fromEntries(host.children)
    const request = (frame, x, y = 0) => {
        const answer = s.requestMotion(frame, at(x, y), s.motionRevision, 'world')
        assert.equal(answer.kind, 'accept', answer.message)
    }
    const drain = publications => {
        const { motionRevision, laws: { version } } = s
        drive(s)
        assert.ok(s.done)
        assert.deepEqual(s.errors, [])
        assert.equal(s.motionRevision - motionRevision, publications)
        assert.equal(s.laws.version - version, publications)
    }
    const faces = (frame = A) => {
        const laws = s.laws.active().filter(l => l.endpoints[0] === frame.id && l.axis === 'x')
        return ['>=', '<='].map(op => laws.find(l => l.expression.op === op))
    }
    const check = (x, lo, hi, frame = A) => {
        assert.deepEqual(worldOf(frame), [x, 0, 0])
        assert.deepEqual(faces(frame).map(l => l?.predicate), [lo, hi])
    }
    return { s, host, A, B, C, D, request, drain, faces, check }
}

test('looking up a driven answer never invokes the reader, including before its first sample', () => {
    const r = createReadouts()
    const drives = { kind: 'place', spec: { target: {} } }
    let calls = 0
    const id = r.register('s', 'k', () => ++calls, drives)
    assert.equal(r.drivenAnswer('s', 'k'), null)
    r.produces(id, drives.spec.target)
    assert.deepEqual(r.drivenAnswer('s', 'k'), { id, drives, value: undefined })
    assert.equal(calls, 0)
    r.recompute()
    assert.deepEqual(r.drivenAnswer('s', 'k'), { id, drives, value: 1 })
    r.retire('s', 'k')
    assert.equal(r.drivenAnswer('s', 'k'), null)
    assert.equal(calls, 1)
})

test('a batch prepares all addresses before changing the store', () => {
    const s = createLawStore()
    const law = bindLaw({ feature: 'coordinate', endpoints: [1], scope: 0, frame: 0, axis: 'x', op: '>=', predicate: 4 })
    assert.deepEqual(s.applyAll([]), [])
    assert.throws(() => s.applyAll([law, { feature: 'unknown' }]), /Unknown law feature/)
    assert.equal(s.count(), 0)
    assert.equal(s.version, 0)
})

test('large jumps either way publish one interval, preserving both owners and addresses', () => {
    for (const input of ['B.x', 'offset']) {
        for (const order of [stops, stops.toReversed()]) {
            const { B, request, drain, faces, check } = scene('let offset=B.x', ...order.map(l => l.replace('B.x', input)))
            const before = faces()
            assert.notEqual(before[0].owner, before[1].owner)
            for (const x of [6, -6]) {
                request(B, x)
                drain(1)
                check(x > 0 ? 4 : -4, x - 2, x + 2)
                faces().forEach((law, i) => {
                    assert.equal(law.owner, before[i].owner)
                    assert.equal(law.address, before[i].address)
                })
            }
        }
    }
})

test('the first downstream reading sees the bead and both new faces together', () => {
    const { s, host, A, B, request, drain, faces } = scene(...stops, 'let measured = A.x')
    const readings = []
    s.readouts.watch(({ id, value }) => {
        if (id === s.bindings.readoutId(host, 'measured')) {
            readings.push([value, worldOf(A)[0], ...faces().map(l => l.predicate)])
        }
    })
    request(B, 6)
    drain(1)
    assert.deepEqual(readings, [[4, 4, 4, 8]])
})

test('a coupled change, two queued inputs and a widening after refusal read the current pair', () => {
    const pair = scene('let C', 'let distance(B,C)=4', 'let A.x>=B.x-1', 'let A.x<=C.x+1')
    pair.request(pair.C, 10)
    pair.drain(1)
    pair.check(5, 5, 11)
    for (const settleBetween of [false, true]) {
        const { B, C, request, drain, check } = scene('let C', 'let A.x>=B.x-2', 'let A.x<=C.x+2')
        request(B, 6)
        if (settleBetween) {
            drain(0)
            check(0, -2, 2)
        }
        request(C, 6)
        drain(1)
        check(4, 4, 8)
    }
})

test('independent axes stay separate, but an equality joins its limits', () => {
    const axes = scene(stops[0], 'let A.y<=B.x+2')
    axes.request(axes.B, 6)
    axes.drain(2)
    axes.check(4, 4, undefined)
    const equality = scene(stops[0], 'let A.x=B.x')
    equality.request(equality.B, 6)
    equality.drain(1)
    equality.check(6, 4, undefined)
})

test('the same world window keeps both local readings in either declaration order', () => {
    const ends = ['as lower do\nlet k=2\nlet A.x>=B.x-k\nend', 'as upper do\nlet k=4\nlet A.x<=B.x+k\nend']
    for (const order of [ends, ends.toReversed()]) {
        const { B, request, drain, check } = scene(...order)
        request(B, 6)
        drain(1)
        check(4, 4, 10)
        request(B, -6)
        drain(1)
        check(-2, -8, -2)
    }
})

test('two separately owned copies of a moving window do not immobilize each other', () => {
    const { s, A, B, request, drain } = scene('def slab do', ...stops, 'end',
        'as red do', 'slab', 'end', 'as blue do', 'slab', 'end')
    request(B, 6)
    drain(1)
    assert.deepEqual(s.laws.active().map(l => l.predicate), [4, 8, 4, 8])
    assert.equal(worldOf(A)[0], 4)
})

test('a frozen ceiling stays a gate; a withdrawn ceiling stays gone', () => {
    for (const frozen of [false, true]) {
        const { s, B, request, drain, faces, check } = scene('as lower do', stops[0], 'end', 'as upper do', stops[1], 'end')
        const [, upper] = faces()
        request(B, 6)
        if (frozen) s.readouts.retire(upper.scope, upper.address)
        else s.laws.retractScope(upper.scope)
        drain(frozen ? 0 : 1)
        if (frozen) check(0, -2, 2)
        else check(4, 4, undefined)
    }
})

test('two instances of a recipe revise the same exact world coordinate without sharing ownership', () => {
    const { s, A, B, request, drain } = scene('def half do', 'let A.x=B.x/2', 'let A.x<=B.x/2+1', 'end',
        'as red do', 'half', 'end', 'as blue do', 'half', 'end')
    const before = s.laws.active()
    assert.equal(new Set(before.map(l => l.scope)).size, 2)
    const seen = []
    A.transform.watch('both', () => seen.push([worldOf(A)[0], ...before.map(l => s.laws.lawAt(l.address)?.predicate)]))
    request(B, 10)
    drain(1)
    assert.deepEqual(seen, [[5, 5, 6, 5, 6]])
    for (const law of before) assert.equal(s.laws.lawAt(law.address).owner, law.owner)
    request(B, -6)
    s.laws.retractScope(before[0].scope)
    drain(1)
    assert.deepEqual(worldOf(A), [-3, 0, 0])
    assert.deepEqual(s.laws.active().map(l => l.scope), [before[2].scope, before[2].scope])
})

test('repeating a point name in two local declarations does not create coauthors', () => {
    const { host, A, B, request, drain } = scene('as red do', 'let A=(B.x,0)', 'end',
        'as blue do', 'let A=(2*B.x,0)', 'end')
    request(B, 5)
    drain(2)
    const local = name => host.children.get(name).children.get('A')
    assert.deepEqual([A, local('red'), local('blue')].map(p => worldOf(p)[0]), [0, 5, 10])
})

test('different exact answers do not elect a winner; either author can restore agreement', () => {
    for (const [left, right] of [
        ['A.x=B.x', 'A.x=C.x'], ['A.position=(B.x,0)', 'A.x=C.x'], ['A.position=(B.x,0)', 'A.position=(C.x,0)'],
    ]) {
        const { s, A, B, C, request, drain } = scene('let C', 'as red do', 'let ' + left, 'end',
            'as blue do', 'let ' + right, 'end')
        const before = s.laws.active()
        request(B, 6)
        drain(0)
        assert.equal(s.laws.active(), before)
        request(C, 6)
        drain(1)
        assert.deepEqual(worldOf(A), [6, 0, 0])
        request(C, -2)
        drain(0)
        request(B, -2)
        drain(1)
        assert.deepEqual(worldOf(A), [-2, 0, 0])
    }
})

test('separate authority over a ceiling cannot change a determined result by running first', () => {
    const rows = ['as red do\nlet A.x=B.x/2\nend', 'as blue do\nlet A.x<=C.x+1\nend']
    for (const order of [rows, rows.toReversed()]) {
        const { s, A, B, C, request, drain, check } = scene('let C', ...order)
        request(B, 10)
        drain(0)
        request(C, 7)
        drain(1)
        check(5, undefined, 8)
        const law = s.laws.active().find(l => l.expression.op === '=')
        request(B, 12)
        request(C, 10)
        s.readouts.retire(law.scope, law.address)
        drain(1)
        assert.equal(s.laws.lawAt(law.address).predicate, 5)
        assert.deepEqual(worldOf(A), [5, 0, 0])
    }
})

test('the midpoint and its two redundant limits land as one revision in all six orders', () => {
    for (const order of ['ELU', 'EUL', 'LEU', 'LUE', 'UEL', 'ULE']) {
        const rows = { E: 'let A.x=h', L: 'let A.x>=h-1', U: 'let A.x<=h+1' }
        const { s, A, B, request, drain, check } = scene('let h=B.x/2', ...Array.from(order, k => rows[k]))
        const initial = s.laws.active()
        const publications = []
        A.transform.watch('joint', () => publications.push([worldOf(A)[0], ...initial.map(l => s.laws.lawAt(l.address).predicate)]))
        for (const h of [5, -4, 0]) {
            request(B, h * 2)
            drain(1)
            check(h, h-1, h+1)
            const expected = { E: h, L: h-1, U: h+1 }
            assert.deepEqual(publications.splice(0), [[h, ...Array.from(order, k => expected[k])]], order)
            for (const law of initial) {
                const revised = s.laws.lawAt(law.address)
                assert.equal(revised.owner, law.owner)
                assert.deepEqual(revised.sourceIds, law.sourceIds)
                assert.equal(revised.expression.source, law.expression.source)
            }
        }
    }
})

test('a refused equality waits for a changed sibling, never a partial installation', () => {
    const { s, A, B, request, drain, check } = scene('let A.x=B.x', 'let A.x>=B.x-1', 'let A.x<=B.y+1')
    const before = s.laws.active()
    request(B, 6)
    drain(0)
    check(0, -1, 1)
    assert.equal(s.laws.active(), before)
    request(B, 6, 6)
    drain(1)
    check(6, 5, 7)
    assert.equal(s.handHome(A).position[0], 6)
})

test('one live point and its moving ceiling publish once, regardless of spelling or order', () => {
    for (const point of ['A', 'A.position']) {
        const rows = [`let ${point}=(B.x/2,0,0,7)`, 'let A.x<=B.x']
        for (const order of [rows, rows.toReversed()]) {
            const { s, B, host, request, drain, check } = scene(...order)
            const pin = s.laws.active().find(l => l.feature === 'position')
            request(B, 10)
            drain(1)
            check(5, undefined, 10)
            assert.deepEqual([...s.readouts.drivenAnswer(host.id, pin.address).value], [5, 0, 0, 7])
            assert.deepEqual(s.laws.lawAt(pin.address).predicate, [5, 0, 0])
        }
    }
})

test('one changed limit can release an entire refused position without a partial update', () => {
    const rows = ['let A.x=B.x', 'let A.y>=2*B.x-1', 'let A.z<=1-B.x',
        'let A.position=(B.x,2*B.x,-B.x)', 'let A.x<=B.y+1']
    for (const order of [rows, rows.toReversed()]) {
        const { s, A, B, request, drain } = scene(...order)
        const before = s.laws.active()
        request(B, 10)
        drain(0)
        assert.equal(s.laws.active(), before)
        request(B, 10, 10)
        drain(1)
        assert.deepEqual(worldOf(A), [10, 20, -10])
        for (const law of before) {
            const next = s.laws.lawAt(law.address)
            assert.equal(next.owner, law.owner)
            assert.deepEqual(next.predicate, law.feature === 'position' ? [10, 20, -10] :
                { x: { '=': 10, '<=': 11 }, y: { '>=': 19 }, z: { '<=': -9 } }[law.axis][law.expression.op])
        }
    }
})

test('without a live position an impossible y window cannot withhold x', () => {
    for (const initial of [[], ['let A=(B.x,B.y,0)']]) {
        const { s, A, B, request, drain } = scene(...initial, 'let A.x=B.x', 'let A.y>=B.x-1', 'let A.y<=B.y+1')
        request(B, 10)
        if (initial.length) s.laws.retract(s.laws.active().find(l => l.feature === 'position').owner)
        drain(1)
        assert.deepEqual(worldOf(A), [10, 0, 0])
        assert.equal(s.laws.count(), 3)
    }
})

test('a missing point interrupts both pencils even when the bound notifies first', () => {
    const w = walk('let B\nlet A\nlet A.x<=B.x+10\nlet A=(B.x,1/(B.x-2),0)\nlet ink=trace A\nlet Q=(A.x,A.y,0)\nlet image=trace Q')
    const prior = w.s.laws.active()
    w.move('B', 2, 0)
    w.advance(0)
    assert.equal(w.s.laws.active(), prior)
    w.move('B', 4, 0)
    w.advance(0)
    for (const name of ['ink', 'image']) {
        assert.deepEqual(w.s.readScalar(name).value.runs, [[[0, -0.5, 0]], [[4, 0.5, 0]]])
    }
})

test('a refused point leaves no mark; an absent point also breaks contact across a later release', () => {
    for (const [x, runs] of [['B.x', [[0, 1, 4, 5]]], ['B.x+0/(B.x-2)', [[0, 1], [4, 5]]]]) {
        const w = walk(`let B
let A
let A.x<=B.y+1
let A=(${x},0,0)
let ink=trace A
let Q=(A.x,0,0)
let image=trace Q`)
        for (const [u, v] of [[1,0], [2,0], [4,0], [4,4], [5,4]]) {
            w.move('B', u, v)
            w.advance(0)
        }
        for (const name of ['ink', 'image']) {
            assert.deepEqual(w.s.readScalar(name).value.runs.map(run => run.map(p => p[0])), runs)
        }
    }
})

test('cutting and immediately releasing a paced step cannot choose the final answer', () => {
    for (const period of [Infinity, 100, 200]) {
        const w = walk('let B\nlet A\nlet A.x=B.x\nlet A.x<=B.x+1\nas B do\nspeed 10\nfw 10\nend')
        for (let t = 100; t < 1000; t += 100) {
            w.advance(t)
            if (t % period === 0) {
                w.cut('B', t)({ armed: false })
                w.advance(t)
            }
        }
        w.advance(1000)
        assert.deepEqual(['A', 'B'].map(name => worldOf(w.point(name))[0]), [10, 10])
    }
})

test('a live but undefined equality blocks both limits; recovery uses their latest answers', () => {
    const { B, request, drain, check } = scene(...stops, 'let A.x=B.x+0/(B.y-1)')
    request(B, 6, 1)
    drain(0)
    check(0, -2, 2)
    request(B, 6)
    drain(1)
    check(6, 4, 8)
})

test('a new reader at the same address cannot borrow the old installation through a sibling', () => {
    const { s, host, A, B, request } = scene('let A.x=B.x/2', 'let A.x<=B.x/2+1')
    request(B, 10)
    const law = s.laws.active().find(l => l.expression.op === '=')
    const { id, drives } = s.readouts.drivenAnswer(host.id, law.address)
    const fresh = { ...drives, spec: { ...drives.spec } }
    assert.equal(s.readouts.register(host.id, law.address, () => 2, fresh), id)
    s.readouts.recompute()
    drive(s)
    assert.ok(s.done)
    assert.equal(s.laws.lawAt(law.address).predicate, 0)
    assert.equal(worldOf(A)[0], 0)
})

test('a retired equality stays fixed; a retracted one cannot return through its neighbours', () => {
    for (const retire of [true, false]) {
        const { s, host, B, request, drain, check } = scene(...stops, 'let A.x=B.x')
        const eq = s.laws.active().find(l => l.expression.op === '=')
        request(B, 6)
        if (retire) s.readouts.retire(host.id, eq.address)
        else s.laws.retract(eq.owner)
        drain(retire ? 0 : 1)
        if (retire) check(0, -2, 2)
        else check(4, 4, 8)
        assert.equal(s.laws.count(), retire ? 3 : 2)
    }
})

test('a blocked window does not veto its neighbour on another bead', () => {
    const { B, D, request, drain, check } = scene('let D', 'let D.x=0', ...stops, 'let D.x>=B.x-2', 'let D.x<=B.x+2')
    request(B, 6)
    drain(1)
    check(4, 4, 8)
    check(0, -2, 2, D)
})

test('obstruction, crossed limits and undefined answers preserve the entire accepted pair', () => {
    for (const [prefix, pair] of [
        [['let A.x=0'], stops],
        [['let D=(0,0,0)', 'let distance(A,D)=1'], stops],
        [[], ['let A.x>=B.x*2', stops[1]]],
        [[], [stops[0], 'let A.x<=1/(B.x-6)+10']],
        [[], [stops[0], 'let A.x<=0/(B.x-6)+10']],
    ]) {
        for (const order of [pair, pair.toReversed()]) {
            const { A, B, request, drain, faces } = scene(...prefix, ...order)
            const before = faces(), prior = worldOf(A)
            assert.ok(before.every(Boolean))
            request(B, 6)
            drain(0)
            assert.deepEqual(worldOf(A), prior)
            faces().forEach((law, i) => assert.equal(law, before[i]))
        }
    }
})

test('a still undefined upper answer is not a retired upper driver', () => {
    const { B, request, drain, faces } = scene(stops[0], 'let A.x<=1/(B.y-6)+10')
    const before = faces()
    for (const x of [0, 3]) {
        request(B, x, 6)
        drain(0)
        faces().forEach((law, i) => assert.equal(law, before[i]))
    }
})

test('the retained hand survives narrowing, refusal and reopening on the revised baseline', () => {
    const walls = ['let A.x>=B.x', 'let A.x<=B.x+B.y+10']
    for (const order of [walls, walls.toReversed()]) {
        const { s, host, A, B, request, drain, check } = scene(...order, 'let A.y=0', 'let A.z=0')
        assert.equal(s.requestMotion(A, at(9), s.motionRevision).kind, 'accept')
        const input = s.handChoices(host)
        for (const [x, y, expected, lo, hi, commits] of [
            [5, 0, 14, 5, 15, 1], [5, -6, 9, 5, 9, 1], [5, 0, 14, 5, 15, 1],
            [10, -20, 14, 5, 15, 0], [0, 0, 10, 0, 10, 1],
        ]) {
            request(B, x, y)
            drain(commits)
            check(expected, lo, hi)
            assert.deepEqual(s.handHome(A).position, [5, 0, 0])
            assert.deepEqual(s.handChoices(host), input)
        }
    }
})

test('supersession and ABA publish only the current pair once', () => {
    for (const path of [[6, 0], [6, 0, 6]]) {
        const { B, request, drain, check } = scene(...stops)
        for (const x of path) request(B, x)
        drain(1)
        const x = path.at(-1)
        check(Math.max(0, x - 2), x - 2, x + 2)
    }
})

test('retiring a reader freezes its face; retracting the law removes it without resurrection', () => {
    const frozen = scene(...stops)
    frozen.request(frozen.B, 6)
    frozen.s.readouts.retire(frozen.host.id, frozen.faces()[0].address)
    frozen.drain(1)
    frozen.check(0, -2, 8)
    const removed = scene(...stops)
    removed.request(removed.B, 6)
    removed.s.laws.retract(removed.faces()[1].owner)
    removed.drain(1)
    removed.check(4, 4, undefined)
})
