import test from 'node:test'
import assert from 'node:assert/strict'
import { at, buildWorld, drive, fork, settleThrough, worldOf } from './harness.mjs'
import { createReadouts } from '../../../assets/js/turtling/laws/readout.js'
import { createValueBindings } from '../../../assets/js/turtling/value_bindings.js'

function scene(source) {
    const s = buildWorld({ clock: () => 0, capacity: 512 })
    const host = s.hotSwapChild('host', fork('host', source), { deferStart: true })
    return { s, host, point: name => host.children.get(name) }
}

function nested(start, body, param = 'n') {
    const w = scene(`${start}
def inner n do
  fw r
end
def middle n do
  let tip=inner n
end
def outer ${param} do
  wait 3
  ${body}
end
let a=outer 22
wait 1
let r=91`)
    drive(w.s)
    const a = w.point('a'), b = a.children.get('b')
    return { s: w.s, a, tip: b.children.get('tip') ?? b }
}

test('a second boundary inherits both the sampled scalar and the original binding lifetime', () => {
    for (const body of ['let b=inner 0', 'let b=middle 0', 'as b do\n fw r\nend']) {
        const { s, a, tip } = nested('let r=7', body)
        assert.deepEqual(s.errors, [])
        assert.deepEqual(worldOf(tip), [7,0,0], body)
        const { token } = a.capture.binding('r')
        assert.equal(tip.capture.binding('r').token, token)
        assert.equal(token.alive, false)
    }
})

test('a later introduction cannot fill a hole in a closed question', () => {
    const { s, tip } = nested('', 'let b=middle 0')
    assert.equal(tip.capture.has('r'), false)
    assert.ok(s.errors.some(e => /Undefined variable: r/.test(e.message)))
})

test('nearer bindings and declared arguments still shadow an inherited sample', () => {
    for (const [body, param, x] of [['let r=33\n let b=middle 0', 'n', 33], ['let b=inner 0', 'r', 22]]) {
        const { s, tip } = nested('let r=7', body, param)
        assert.deepEqual(s.errors, [])
        assert.deepEqual(worldOf(tip), [x,0,0])
    }
})

test('a moving source changes a fresh sibling but not a late descendant', () => {
    const { s, point } = scene(`let A
let r=A.x+7
def inner n do
  fw r
end
def outer n do
  wait 3
  let b=inner n
end
let a=outer 0
wait 2
let c=inner 0`)
    assert.ok(settleThrough(s, 0).settled)
    assert.equal(s.requestMotion(point('A'), at(84), s.motionRevision).kind, 'accept')
    for (const t of [1000,2000,3000]) assert.ok(settleThrough(s, t).settled)
    assert.deepEqual(s.errors, [])
    assert.deepEqual(worldOf(point('c')), [91,0,0])
    assert.deepEqual(worldOf(point('a').children.get('b')), [7,0,0])
})

test('independent sibling questions share the same settled scalar samples, not their arguments', t => {
    const many = f => Array.from({length: 16}, (_, i) => f(i)).join('\n')
    const { s, point } = scene(`let A
${many(i => `let dim${i}=A.x+${i}`)}
def dot d do
  fw d
end
${many(i => `let fig${i}=dot ${i}`)}`)
    const lookup = t.mock.method(s.root._readouts, 'value')
    drive(s)
    assert.deepEqual(s.errors, [])
    for (let i = 0; i < 16; i++) assert.deepEqual(worldOf(point(`fig${i}`)), [i,0,0])
    assert.ok(lookup.mock.callCount() <= 16, `${lookup.mock.callCount()} lookups for 16 scalar values`)
})

test('a definition unused by the drawing can still be a public question about the drawing', () => {
    const { s } = scene(`def draw n do
  fw n
end
let a=draw 1
wait 1
let offset=91
fn reveal(k) offset+k
let a=draw 1
let result=a.reveal(2)`)
    drive(s)
    assert.deepEqual(s.errors, [])
    assert.equal(s.readScalar('result').value, 93)
})

test('a later builder in the same drain sees the settled value, without filling an earlier capture', () => {
    const r = createReadouts(), b = createValueBindings(r, () => {}), owner = { id: 1 }
    const capture = () => ['waiting']
    b.bindReadout(owner, 'r', { capture, build: () => 91 })
    let during
    r.register(2, 'next', { capture, build: () => { during = b.capture(owner); return 1 } })
    r.recompute()
    const before = b.capture(owner)
    r.drain()
    assert.equal(before.get('r'), undefined)
    assert.equal(during.get('r'), 91)
})
