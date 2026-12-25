import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { lawWorld, takeSync } from '../../../assets/js/turtling/scheduler.js'
import { lawViolation } from '../../../assets/js/turtling/laws/verdict.js'
import { at, worldOf } from './harness.mjs'
import { near, walk } from './walk.mjs'

const rung = name => readFileSync(new URL(`../../../scripts/play/rungs/${name}.plang`, import.meta.url), 'utf8')
const pegs = rung('one-peg')
const arrows = rung('a-step-apart')
const minus = p => p.map(x => -x)
const turn = (p, a) => a.map((v, i) => 2*v - p[i])

function play(source) {
    const { s, point, host, advance } = walk(source, { breathEvery: 0, trace: true })
    function check() {
        assert.equal(s.isSettledThrough(0), true)
        assert.deepEqual(takeSync(host).filter(mark => mark.type === 'vector'), [])
        for (const f of s.registry.values()) {
            assert.equal(f.error, null, f.name)
            assert.equal(f.unresolved, null, `${f.name}: ${f.unresolved?.reason}`)
        }
        const laws = s.laws.active()
        assert.equal(lawViolation(laws, new Map(), s.registry, lawWorld).status, 'valid')
        return laws
    }
    const pos = name => worldOf(point(name))
    const path = name => s.readScalar(name).value.runs[0]
    function drag(name, x, y) {
        const request = s.requestMotion(point(name), at(x, y), s.motionRevision, 'world', { drag: true })
        assert.equal(request.kind, 'accept', request.message)
        near(pos(name), [x,y,0])
    }
    function pull(name, x, y) {
        drag(name, x, y)
        advance(0)
        check()
        near(pos(name), [x,y,0])
    }
    check()
    return { pos, path, drag, pull, check, advance }
}

test('a rule returned by a recipe can be handed back to the same recipe', () => {
    const w = play(arrows + `
fn flip(p) (-p.x,p.y,p.z)
fn swap(p) (p.y,p.x,p.z)
let quarter = compose flip swap
let half = compose quarter.action quarter.action
let whole = compose half.action half.action
fn apply(f,p) f(p)
let ink = path(X.position,apply(quarter.action,X.position),apply(half.action,X.position),apply(whole.action,X.position))`)
    for (const [x,y] of [[4,7], [-3,2]]) {
        w.pull('X', x, y)
        const [p,q,r,s] = w.path('ink')
        near(q, [y,-x,0]); near(r, minus(p)); near(s, p)
    }
})

test('an extra turn about the tail leaves its landing alone but reverses the arriving arrow', () => {
    const w = play(arrows)
    for (const drag of [['X',-90,0], ['M',15,-25], ['X',-65,-20], ['M',-5,12]]) {
        w.pull(...drag)
        const a = w.path('first'), b = w.path('second')
        near(a[0], b[0])
        for (const [i,p] of w.path('question').entries()) {
            near(a[i], turn(p, w.pos('M')))
            near(b[i], turn(turn(p, w.pos('O')), w.pos('M')))
        }
    }
})

function checkPegs(w) {
    assert.equal(w.check().filter(l => l.feature === 'affine').length, 7)
    const pins = w.path('ink').map(minus)
    for (const name of ['triangle', 'trail']) {
        const stops = w.path(name)
        pins.forEach((pin, i) => near(stops[i+1], turn(stops[i], pin)))
    }
    near(w.path('triangle')[0], w.pos('M'))
    near(w.path('triangle').at(-1), w.pos('M'))
    near(w.path('trail')[0], w.pos('X'))
    near(w.path('trail').at(-1), w.pos('W'))
    near(w.path('shortcut')[1], w.pos('W'))
}

test('the closed journey finds the peg; either end of the open journey can lead without pulling the sender', () => {
    const w = play(pegs)
    checkPegs(w)
    const original = w.path('trail')
    for (const drag of [['A',-115,10], ['C',-90,30]]) {
        w.pull(...drag)
        checkPegs(w)
        near(w.pos('X'), original[0]); near(w.pos('W'), original[3])
        assert.notDeepEqual(w.path('trail')[1], original[1])
    }
    w.pull('B', -110, 30)
    checkPegs(w)
    near(w.pos('M'), [90,30,0])
    const sent = w.path('ink')
    for (const drag of [['X',105,5], ['W',75,40], ['X',90,30]]) {
        w.pull(...drag)
        checkPegs(w)
        assert.deepEqual(w.path('ink'), sent)
    }
    w.path('triangle').forEach((p,i) => near(w.path('trail')[i], p))
})

test('pulling the old copy before the new letter arrives differs from pulling its replacement', () => {
    const w = play(pegs)
    w.drag('B', -110, 30)
    near(w.pos('M'), [100,40,0])
    w.drag('W', 75, 40)
    w.advance(0)
    checkPegs(w)
    near(w.pos('M'), [90,30,0])
    near(w.pos('W'), [55,20,0])
    w.pull('W', 75, 40)
    checkPegs(w)
    near(w.pos('X'), [105,20,0])
})

test('three questions do not identify a four-visit letter', () => {
    const w = play(pegs.replace('let ink = path(A.position,B.position,C.position)',
        'let D\nlet ink = path(D.position,A.position,B.position-D.position,C.position)') +
        '\nlet extra = path((0,0),away(-1/2))')
    const trial = w.path('extra')[1], before = w.path('trail')
    w.pull('D', 24, 16)
    assert.equal(w.check().filter(l => l.feature === 'affine').length, 7)
    near(w.path('ink')[0], [24,16,0])
    near(w.path('ink')[2], [-124,24,0])
    before.forEach((p,i) => near(w.path('trail')[i], p))
    near(w.path('extra')[1], [trial[0]-9,trial[1]-6,0])
})

const seam = rung('the-seam')
const offset = (p, q) => p.map((x, i) => x - q[i])

function checkSeam(w) {
    const stops = w.path('fence')
    near(stops[0], w.pos('X'))
    for (const [i, name] of ['A', 'B', 'C', 'D'].entries()) {
        near(stops[i+1], turn(stops[i], w.pos(name)))
    }
    const gap = offset(stops[4], stops[0])
    near(gap, offset(w.pos('G'), w.pos('O')))
    near(gap, offset(w.path('opening')[1], w.path('opening')[0]))
    return gap
}

test('watch, share and close start alike but answer the same lift differently', () => {
    for (const [seamType, north, gap] of [['watch',60,20], ['share',52,4], ['close',50,0]]) {
        const w = play(seam.replace('walk share', `walk ${seamType}`))
        near(checkSeam(w), [0,0,0])
        w.pull('D', 0, -50)
        near(checkSeam(w), [0,gap,0])
        near(w.pos('B'), [0,north,0])
    }
})

test('another hand can undo the lift by repeating it on the opposite peg', () => {
    for (const [dx,dy] of [[0,25], [-13,7]]) {
        const w = play(seam)
        const before = w.path('fence')
        w.pull('D', dx, -60 + dy)
        const mark = checkSeam(w)
        if (dx === 0) near(w.pos('G'), [0,w.path('target')[0][1],0])
        w.pull('G', 0, -110)
        near(checkSeam(w), [0,0,0])
        near(w.pos('D'), [0.9*dx,-60 + 0.9*dy,0])
        const [x,y] = w.pos('B')
        w.pull('B', x + dx, y + dy)
        near(checkSeam(w), mark)
        w.pull('G', 0, -110)
        near(checkSeam(w), [0,0,0])
        before.forEach((p,i) => near(w.path('fence')[i], p))
        near(w.pos('B'), [0,60,0])
        near(w.pos('D'), [0,-60,0])
    }
})

test('returning the same peg to its old place does not undo the lift', () => {
    const w = play(seam)
    w.pull('D', 0, -50)
    w.pull('G', 0, -110)
    w.pull('D', 0, -60)
    w.pull('G', 0, -110)
    near(checkSeam(w), [0,0,0])
    near(w.pos('D'), [0,-59.1,0])
    near(w.pos('B'), [0,59.1,0])
})
