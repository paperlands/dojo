import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fork, worldOf } from './harness.mjs'
import { axle, invite } from './reunion.mjs'
import { near, settle, walk } from './walk.mjs'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const score = rung('the-keepers-question')
const part = (start, end) => {
    const a = score.indexOf(start), b = score.indexOf(end, a)
    assert.ok(a >= 0 && b > a)
    return score.slice(a, b)
}
const close = (a, b) => assert.ok(Math.abs(a-b) < 1e-7, `${a} vs ${b}`)
const permission = (src, rule) => src.replace('fn permit 1', 'fn permit ' + rule)
const strict = 'slowest>=1'

function through(s, time) {
    for (let i = 0; i < 12; i++) {
        const { settled, errors } = settle(s, time)
        assert.deepEqual(errors, [])
        if (settled) return
    }
    assert.fail('unsettled at ' + time)
}

function visit(source) {
    const letters = []
    const w = walk(source, { onShout: (...args) => letters.push(args) })
    const { s, point } = w
    const keeper = point('keeper'), C = keeper.children.get('C')
    const cursor = s.bindings.readoutId(keeper, 'cursor')
    const placement = () => s.laws.active().find(l => l.endpoints.includes(C.id))
    const read = name => s.readScalar(name).value
    function check(provider) {
        assert.equal(keeper.children.get('C'), C)
        assert.equal(s.bindings.raw(keeper, 'old'), C)
        assert.equal(s.bindings.readoutId(keeper, 'cursor'), cursor)
        assert.equal(placement().scope, keeper.id)
        assert.deepEqual(placement().sourceIds, [C.id, point(provider).id])
        const x = worldOf(point(provider))[0]
        near(worldOf(C), [x, -86, 0], 'keeper position')
        const [p, q] = s.readouts.value(cursor).runs[0]
        near(p, [x-4, -86, 0], 'left tip')
        near(q, [x+4, -86, 0], 'right tip')
    }
    check('blue')
    return { ...w, read, letters, C, placement, check }
}

function overlapAtFour(w, bias, carry) {
    const square = ([x,y]) => x*x + y*y
    const outside = w.read('fringe').runs[0], inside = w.read('hem').runs[0]
    assert.equal(outside.length, 73)
    const lower = Number(w.read('inner')), upper = Number(w.read('outer'))
    const widths = outside.slice(0,-1).map((p, i) => {
        const shift = 1000*(1 + bias*Math.sin(i*Math.PI/36))
        close(square(p), 4100-shift)
        close(square(inside[i]), 3100-shift)
        return Math.max(0, Math.min(upper, square(p)) - Math.max(lower, square(inside[i])))
    })
    const fraction = widths.reduce((a,b) => a+b, 0) / 72000
    const exact = carry ? 1-2*bias/Math.PI : bias/Math.PI
    assert.ok(Math.abs(fraction - exact) < 0.0005)
}

test('equal flux and an identical blue journey can conceal different occupants; a moving boundary can hide counterflow', () => {
    let reference
    for (const [bias, carry] of [[0,0], [1,0], [0,1], [1,1]]) {
        const w = visit(permission(score, strict).replace('bias = 1', 'bias = ' + bias).replace('carry = 0', 'carry = ' + carry))
        const track = []
        for (let i = 0; i <= 32; i++) {
            w.advance(125*i)
            track.push(worldOf(w.point('blue')))
            close(Number(w.read('crossing')), -250*Math.PI*(1-carry))
        }
        reference ??= track
        assert.deepEqual(track, reference)
        near(track[32], [60,0,0], 'meeting')
        close(Number(w.read('turns')), 1-carry)
        overlapAtFour(w, bias, carry)
        w.check('blue')
        w.advance(4062.5)
        const accepted = !carry && !bias
        const expected = [['herald','tide',0]]
        if (!carry) expected.push(['herald','tide',1])
        if (accepted) expected.push(['keeper','accepted',4])
        assert.deepEqual(w.letters, expected)
        w.check(accepted ? 'buoy' : 'blue')
    }
})

test('same offer and same position: only the keeper changes its provider; a perpendicular pulse cannot tell', () => {
    for (const rule of ['1', strict]) {
        const w = visit(permission(score, rule))
        through(w.s, 4000)
        const prior = w.placement()
        near(worldOf(w.C), [60,-86,0], 'before')
        through(w.s, 4062.5)
        const after = w.placement(), yes = rule === '1'
        assert.equal(prior.address, after.address)
        assert.equal(prior.scope, after.scope)
        assert.equal(prior.owner.line !== after.owner.line, yes)
        assert.deepEqual(w.letters.slice(0,2), [['herald','tide',0], ['herald','tide',1]])
        for (const [x,y] of [[0,0],[0,8],[7,0],[-7,0],[0,0]]) {
            w.move('anchor', x, y)
            w.advance(4062.5)
            w.check(yes ? 'buoy' : 'blue')
            near(worldOf(w.C), [60 + (yes ? x : 0),-86,0], 'pulse')
        }
        through(w.s, 6062.5)
        assert.equal(w.letters.length, yes ? 3 : 2)
        w.check(yes ? 'buoy' : 'blue')
        assert.equal(worldOf(w.C)[0] > 0, yes)
    }
})

test('the invitation cannot make the mark jump to a different abscissa', () => {
    const w = visit(score)
    through(w.s, 4000)
    w.move('anchor', 7, 0)
    through(w.s, 4062.5)
    assert.deepEqual(w.letters, [['herald','tide',0], ['herald','tide',1]])
    w.check('blue')
    near(worldOf(w.C), [60,-86,0], 'the two offers do not agree here')
})
test('the inherited watcher works on the original river without changing the river score', () => {
    const tail = part('jmpto 0 0\nlet anchor', 'as clock do')
    const w = visit(rung('one-river') + '\n' + tail)
    through(w.s, 4000)
    w.check('blue')
    through(w.s, 4062.5)
    w.check('buoy')
    assert.deepEqual(w.letters.at(-1), ['keeper','accepted',4])
})

test('on the axle the same listener can surrender only its own need for D; no wheel is removed', () => {
    const listener = part('let keeper = when', 'as herald do')
    for (const [rule, pin] of [['0',false], ['1',false], ['1',true]]) {
        const world = axle({ pin }), { s, A, D, owner } = world
        function send(name, source) {
            const f = s.hotSwapChild(name, fork(name, source), { fresh: true })
            through(s, 0)
            return f
        }
        const eye = send('eye', 'let blue = D\nlet buoy = A\nfn t 0\n' + permission(listener, rule))
        const keeper = eye.children.get('keeper')
        send('start', 'shout "tide" 0')
        const C = keeper.children.get('C')
        const old = invite(world)
        assert.ok(old.claims.some(c => c.scope === keeper.id && c.role === 'input'))
        send('offer', 'shout "tide" 1')
        assert.equal(keeper.children.get('C'), C)
        assert.equal(s.bindings.raw(keeper, 'old'), C)
        near(worldOf(C), [4,-86,0], 'unchanged reading')
        const next = invite(world)
        if (rule === '0') assert.deepEqual(next.claims, old.claims)
        else {
            if (pin) {
                assert.deepEqual(next.claims.map(c => c.scope), [owner.id])
                s.removeChild('owner')
            }
            const future = invite(world).decide()
            assert.ok(future.ok)
            assert.deepEqual(future.continuing.map(c => c.sources), [[C.id, A.id]])
            assert.deepEqual(future.successor.from, [A.id, D.id])
        }
        assert.ok(s.carriers.has(A) && s.carriers.has(D))
    }
})
