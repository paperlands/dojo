import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { worldOf } from './harness.mjs'
import { distance, settle, walk } from './walk.mjs'

const story = readFileSync(new URL('../../../scripts/play/rungs/same-or-together.plang', import.meta.url), 'utf8')
const source = story.split('color gold')[0].replace('let C = (A.x,A.y)\nlet old = C\n', '')
const pairs = ['AB', 'BA', 'AA', 'BB']
const bind = ([a, b], score) => score.replace('thisOne = A', 'thisOne = ' + a).replace('thatOne = B', 'thatOne = ' + b)
const handles = s => ['thisOne', 'thatOne'].map(name => s.boundSubject(name, 'host'))
const drawing = s => ['across', 'upright', 'thread'].map(k => s.readScalar(k).value.runs)
const span = s => distance(...s.readScalar('thread').value.runs[0])

test('one cross, two bindings: separate, self-distance, or a pair pinned together', () => {
    const opening = drawing(walk(source).s)
    for (const pair of pairs) for (const pinned of [false, true]) {
        const score = pinned ? source.replace('let A\nlet B', 'let A = (0,0)\nlet B = (0,0)') : source
        const { s, host, point, advance } = walk(bind(pair, score))
        const held = handles(s)
        const law = () => s.laws.active().filter(l => l.feature === 'distance')
        const initial = law()
        assert.deepEqual(drawing(s), opening)
        assert.equal(initial.length, 1)
        assert.equal(initial[0].predicate, 0)
        assert.equal(held[0], point(pair[0]))
        assert.equal(held[1], point(pair[1]))
        const same = pair[0] === pair[1]
        if (same || pinned) {
            const { errors } = settle(s, 1000)
            assert.equal(errors.length, 1)
            assert.match(errors[0].message, same ? /self-distance/ : /fixed length/)
            assert.deepEqual(drawing(s), opening)
            assert.equal(law()[0], initial[0])
        } else {
            advance(1000)
            assert.equal(span(s), 120)
            assert.equal(law().length, 1)
            assert.equal(law()[0].address, initial[0].address)
            advance(2000)
            assert.deepEqual(drawing(s), opening)
            assert.equal(law()[0].predicate, 0)
        }
        assert.ok(!host.unresolved)
        for (const [i, now] of handles(s).entries()) assert.equal(now, held[i])
    }
})

function reunion(old, question, pair = 'AB') {
    const prefix = bind(pair, source.replace('let thisOne', 'let C\nlet old = ' + old + '\nlet thisOne'))
    const { s, advance, host } = walk(prefix + '\nwait 1\n' + question)
    const history = [0, 120, 0].map((width, i) => {
        advance(i * 1000)
        assert.equal(span(s), width)
        return drawing(s)
    })
    const { errors } = settle(s, 3000)
    assert.ok(!host.unresolved)
    return { s, history, errors: errors.map(e => e.message) }
}

test('the cross can stay shut even when separation succeeds', () => {
    const question = 'let distance(old,thisOne) = 60'
    const worlds = ['A', 'B', 'C'].map(old => reunion(old, question))
    for (const w of worlds) assert.deepEqual(w.history, worlds[0].history)
    const cuts = worlds.map(({ s }) => {
        const prior = s.boundSubject('old', 'host')
        return [distance(worldOf(prior), worldOf(handles(s)[0])), span(s), s.laws.active().length]
    })
    assert.match(worlds[0].errors[0], /self-distance/)
    assert.deepEqual(worlds.slice(1).map(w => w.errors), [[], []])
    assert.deepEqual(cuts, [[0, 0, 1], [60, 60, 1], [60, 0, 2]])
})

test('first consult the old binding only after reopening, never use it to move a point', () => {
    const question = `let distance(thisOne,thatOne) = 60
let toFirst = path(old.position,thisOne.position)
let toSecond = path(old.position,thatOne.position)`
    for (const pair of ['AB', 'BA']) {
        const worlds = [...pair].map(old => reunion(old, question, pair))
        assert.deepEqual(worlds[0].history, worlds[1].history)
        assert.deepEqual(drawing(worlds[0].s), drawing(worlds[1].s))
        const answers = worlds.map(({ s, errors }) => {
            assert.deepEqual(errors, [])
            return ['toFirst', 'toSecond'].map(name => distance(...s.readScalar(name).value.runs[0]))
        })
        assert.deepEqual(answers, [[0, 60], [60, 0]])
    }
})

test('a moving copy defeats the two-candidate test until its own placement changes', () => {
    const worlds = ['A', 'C'].map(name => walk(story.replace('let old = C', 'let old = ' + name)))
    const [a, c] = worlds.map(w => w.s)
    const mark = s => s.readScalar('sign').value.runs[0][1][0]
    const copy = worlds[1].point('C')
    for (const t of [0, 1000, 2000, 3000, 4000]) {
        for (const w of worlds) w.advance(t)
        assert.deepEqual(drawing(a), drawing(c))
        assert.equal(worlds[1].point('C'), copy)
        assert.equal(c.boundSubject('old', 'host'), copy)
        if (t < 3000) continue
        const [first, second] = handles(c).map(f => worldOf(f)[0])
        assert.equal(Math.abs(first - second), 60)
        assert.equal(mark(a), first)
        assert.equal(mark(c), t === 3000 ? first : second)
    }
})

function revise(pair, edits) {
    const start = bind(pair, source.split('let distance')[0])
    const { s, host, advance } = walk(start + 'wait 1\n' + edits.join('\nwait 1\n'))
    const poses = () => handles(s).map(f => worldOf(f).slice(0, 2))
    assert.deepEqual(poses(), [[0, 0], [0, 0]])
    const journey = []
    for (const i of [1, 2]) {
        advance(i * 1000)
        assert.ok(!host.unresolved)
        journey.push(poses())
    }
    return { journey, laws: s.laws.active().length }
}

test('the order of revisions detects interference, not identity', () => {
    for (const pair of pairs) {
        const same = pair[0] === pair[1]
        const first = 'let thisOne.x = 3'
        const second = 'let thatOne.x = 6'
        for (const next of [second, 'let thatOne.y = 6']) {
            const ab = revise(pair, [first, next]), ba = revise(pair, [next, first])
            const shared = same && next === second
            assert.equal(ab.laws, shared ? 1 : 2)
            assert.equal(ba.laws, ab.laws)
            assert.notDeepEqual(ab.journey[0], ba.journey[0])
            if (shared) {
                assert.deepEqual(ab.journey[1], [[6, 0], [6, 0]])
                assert.deepEqual(ba.journey[1], [[3, 0], [3, 0]])
            } else assert.deepEqual(ab.journey[1], ba.journey[1])
        }
    }
})

test('revisions can interfere through a shared law or a sample without aliasing', () => {
    for (const pair of ['AB', 'BA']) {
        const one = 'let distance(thisOne,thatOne) = 6'
        const two = 'let distance(thatOne,thisOne) = 8'
        for (const [steps, expected] of [[[one, two], 8], [[two, one], 6]]) {
            const { journey, laws } = revise(pair, steps)
            assert.equal(laws, 1)
            assert.equal(distance(...journey[1]), expected)
        }
        const a = 'fn u thatOne.x+1\nlet thisOne.x = u'
        const b = 'fn v thisOne.x+1\nlet thatOne.x = v'
        const ab = revise(pair, [a, b]), ba = revise(pair, [b, a])
        assert.equal(ab.laws, 2)
        assert.equal(ba.laws, 2)
        assert.deepEqual(ab.journey[1], [[1, 0], [2, 0]])
        assert.deepEqual(ba.journey[1], [[2, 0], [1, 0]])
    }
})
