import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildWorld, fork, worldOf } from './harness.mjs'
import { settle, walk } from './walk.mjs'

const names = ['A', 'B']
const choose = (first, second) => `when tag == 0 do
  let old = ${first}
end
when tag == 1 do
  let old = ${second}
end`

function question(mode, tag, exchange) {
    const roles = choose('pilot', 'other')
    const late = mode === 'role' ? roles : choose('A', 'B')
    return `fn tag ${tag}
let pilot = A
let other = B
${mode === 'early' ? roles : ''}
wait 1
let pilot = ${exchange ? 'B' : 'A'}
let other = ${exchange ? 'A' : 'B'}
${mode === 'early' ? '' : late}
wait 1
jmpto old.x 7`
}

function play({ mode, tag, exchange, ends, replace, at }) {
    const s = buildWorld({ clock: () => 0 })
    const seat = (name, code) => s.hotSwapChild(name, fork(name, code), { fresh: true })
    const supply = i => seat(names[i], 'jmpto 4 0\nwait 1.5\njmpto ' + ends[i] + ' 0')
    const current = [supply(0), supply(1)]
    const reader = seat('reader', question(mode, tag, exchange))
    for (const t of [0, 500, 999, 1000, 1499, 1500, 1999, 2000]) {
        assert.ok(settle(s, t).settled)
        if (t === at) {
            const prior = current[replace]
            assert.equal(worldOf(prior)[0], t < 1500 ? 4 : ends[replace])
            current[replace] = supply(replace)
            assert.notEqual(current[replace], prior)
            assert.ok(settle(s, t).settled)
        }
        assert.deepEqual(current.map(f => worldOf(f)[0]), t < 1500 ? [4, 4] : ends)
        if (t < 2000) {
            assert.deepEqual(s.errors, [])
            assert.deepEqual(worldOf(reader), [0, 0, 0])
        }
    }
    return { landed: worldOf(reader), errors: s.errors.map(e => e.message) }
}

test('a delayed choice can reproduce the entire drawing without an opening binding to old', () => {
    const score = readFileSync(new URL('../../../scripts/play/rungs/same-or-together.plang', import.meta.url), 'utf8')
    for (const who of ['A', 'C']) {
        const early = walk(score.replace('let old = C', 'let old = ' + who))
        const late = walk(score.replace('let old = C', '')
            .replace('= 120', '= 120\nfn tag ' + (who === 'A' ? 'A' : 'B') + '.x')
            .replace('let sign', `when tag < 0 do
  let old = A
end
when tag > 0 do
  let old = C
end
let sign`))
        for (const t of [0, 1000, 2000, 3000, 4000]) {
            early.advance(t)
            late.advance(t)
            assert.equal(early.s.boundSubject('old', 'host'), early.point(who))
            assert.equal(late.s.boundSubject('old', 'host'), t < 3000 ? null : late.point(who))
            for (const k of ['thread', 'across', 'upright', 'sign']) {
                const expected = k === 'sign' && t < 3000 ? 'missing' : 'value'
                const a = early.s.readScalar(k), b = late.s.readScalar(k)
                assert.equal(a.kind, expected)
                assert.equal(b.kind, expected)
                if (expected === 'value') assert.deepEqual(b.value.runs, a.value.runs)
            }
        }
    }
})

test('the time of selection matters when the role or its occupant changes', () => {
    const changes = [{}, ...[500, 1500].flatMap(at => [0, 1].map(replace => ({ at, replace })))]
    for (const ends of [[19, 19], [9, -9]]) for (const tag of [0, 1]) for (const exchange of [false, true]) {
        for (const mode of ['early', 'role', 'name']) for (const change of changes) {
            const spec = { mode, tag, exchange, ends, ...change }
            const selected = mode === 'role' && exchange ? 1 - tag : tag
            const boundAt = mode === 'early' ? 0 : 1000
            const retired = selected === change.replace && boundAt < change.at
            assert.deepEqual(play(spec), retired
                ? { landed: [0, 0, 0], errors: ['retired subject: ' + names[selected]] }
                : { landed: [ends[selected], 7, 0], errors: [] }, JSON.stringify(spec))
        }
    }
})

test('A can keep its identity while its x provider changes; agreement with the old feed can end later', () => {
    for (const [replacement, expected] of [['X.x,0', 9], ['X.x,7', 9], ['Y.x,0', -9], ['(X.x+Y.x)/2,0', 0]]) {
        const w = walk(`let X
let Y
let A = (X.x,0)
let who = A
let direct = who.x
let relay = X.x
wait 1
let A = (${replacement})
wait 1
let answered = (direct,relay)`)
        const original = w.point('A')
        for (const [t, x, y] of [[200, 8, 8], [500, 4, 4], [1000, 4, 4], [1500, 9, -9]]) {
            w.move('X', x, 0)
            w.move('Y', y, 0)
            w.advance(t)
            assert.equal(w.point('A'), original)
            assert.equal(w.s.readScalar('direct').value, t < 1500 ? x : expected)
            assert.equal(w.s.readScalar('relay').value, x)
        }
        w.advance(2000)
        assert.deepEqual(worldOf(w.point('answered')), [expected, 9, 0])
    }
})
