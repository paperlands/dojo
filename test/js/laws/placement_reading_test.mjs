import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createScheduler, metaRoot } from '../../../assets/js/turtling/scheduler.js'
import { at, deps, drive, fork, worldOf } from './harness.mjs'
import { walk } from './walk.mjs'

const ceilings = readFileSync(new URL('../../../scripts/play/rungs/two-ceilings.plang', import.meta.url), 'utf8')

test('a stopped diagonal asks the new ceiling, even across owners; a full trip is not two stops', () => {
    const full = walk(ceilings)
    full.advance(2000)
    const preview = name => [...full.point(name).plots][0].preview(2000)
    assert.deepEqual(preview('L').at(-1), [-150,0,0])
    assert.equal(preview('R'), null)
    full.advance(4000)
    assert.deepEqual(full.s.readScalar('blue').value.runs, [[[-270,-120,0],[-30,120,0]]])
    assert.deepEqual(full.s.readScalar('goldPath').value.runs, [[[30,-120,0]],[[270,120,0]]])

    const stop = ceilings.replace('fw 240', 'fw 120')
    for (const source of [stop, stop.replace('let R.y <= low', 'as limit do\nlet R.y <= low\nend')]) {
        const { s, point, advance } = walk(source)
        advance(2000)
        assert.equal(s.inspectPlacement(point('L')).revisions[0].status, 'satisfied')
        const reading = s.inspectPlacement(point('R'))
        assert.deepEqual(reading.accepted, [30,-120,0])
        assert.equal(reading.revisions.length, 1)
        const [{ status, terms, reason }] = reading.revisions
        assert.equal(status, 'contradiction')
        assert.match(reason, /y = 0 conflicts with y <= -60/)
        assert.deepEqual(terms.map(t => [t.name, t.installed, t.desired]), [
            ['host', [30,-120,0], [150,0,0]], [source === stop ? 'host' : 'limit', -120, -60],
        ])
        assert.ok(Object.isFrozen(terms[0].desired))
        assert.ok(Object.isFrozen(reading.accepted))
    }
})

test('three owners keep two independent questions; no stale proposal survives a missing value', () => {
    const w = walk(`let B
let A
as red do
  let A.x=B.x+0/(B.y-1)
end
as blue do
  let A.x<=B.x+2
end
as green do
  let A.y=B.x
end`)
    const A = w.point('A')
    const ask = (x, y) => {
        w.move('B', x, y)
        assert.equal(w.s.inspectPlacement(A).kind, 'unsettled')
        w.advance(0)
        return w.s.inspectPlacement(A)
    }
    const first = ask(1,0)
    const middle = ask(6,1)
    assert.deepEqual(middle.accepted, [1,6,0])
    const x = middle.revisions.find(r => r.terms[0].axis === 'x')
    assert.deepEqual(x.terms.map(t => t.name), ['red','blue'])
    assert.equal(x.status, 'relation')
    assert.match(x.reason, /finite/)
    assert.equal(x.terms[1].desired, 8)
    assert.equal(middle.revisions.find(r => r.terms[0].axis === 'y').status, 'satisfied')
    assert.deepEqual(ask(8,0).accepted, [8,8,0])
    assert.deepEqual(first.accepted, [1,1,0])
    assert.ok(first.revisions.every(r => r.status === 'satisfied' && !('propose' in r)))
    w.s.removeChild('host')
    assert.equal(w.s.inspectPlacement(A).kind, 'missing')
})

test('a missing scene point is not a geometric conflict and inspection retains the full desired point', () => {
    const w = walk('let M\nlet A=(M.x,1/(M.x-6),0,7)')
    w.move('M', 6, 0)
    w.advance(0)
    const [reading] = w.s.inspectPlacement(w.point('A')).revisions
    assert.equal(reading.status, 'unavailable')
    assert.deepEqual(reading.terms[0].desired, [6,Infinity,0,7])
    assert.deepEqual(reading.terms[0].installed, [0,-1/6,0])
})
test('removing a source changes the answer without retrying, sampling or publishing', () => {
    let samples = 0, publications = 0
    const s = createScheduler(metaRoot(), {
        createDeps() {
            const d = deps()
            d.mathEvaluator.constants.random = () => ++samples / 100
            return d
        },
        motionAdmission: ({ requested }) => ({ accepted: true, transform: requested }),
        execOpts: { breathEvery: 1, strokeMax: 1 },
    })
    const add = (name, source) => {
        const frame = s.hotSwapChild(name, fork(name, source))
        drive(s)
        return frame
    }
    const A = add('A', '')
    const owner = add('owner', 'let B\nlet A.x=B.x+5+random')
    add('cap', 'let A.x<=5.5')
    s.onAcceptedChange(() => publications++)
    const inspect = status => {
        const state = () => [worldOf(A), samples, publications, s.motionRevision, s.laws.version, s.root._derivedMoves.length]
        const before = state(), reading = s.inspectPlacement(A)
        for (let i = 0; i < 100; i++) assert.deepEqual(s.inspectPlacement(A), reading)
        assert.deepEqual(state(), before)
        const [revision] = reading.revisions
        assert.equal(revision.status, status)
        return revision.terms[0]
    }
    const move = x => {
        assert.equal(s.requestMotion(owner.children.get('B'), at(x), s.motionRevision).kind, 'accept')
        s.tick(0)
    }
    move(1)
    const blocked = inspect('contradiction')
    assert.equal(blocked.installed, 5.01)
    assert.equal(blocked.desired, 6.02)
    s.removeChild('cap')
    for (let i = 0; i < 10; i++) s.tick(i)
    assert.deepEqual(inspect('admissible'), blocked)
    assert.equal(samples, 2)
    move(2)
    assert.equal(inspect('satisfied').installed, 7.03)
    assert.equal(samples, 3)
    assert.deepEqual(s.errors, [])
})
