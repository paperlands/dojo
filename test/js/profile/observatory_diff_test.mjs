import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { compareCaptures, formatDiff } from '../../../assets/js/turtling/profile/observatory_diff.js'
import { inspectCapture } from '../../../assets/js/turtling/profile/observatory_report.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { walk } from '../laws/walk.mjs'
import { gesture } from './scrub_gesture.mjs'

const cli = fileURLToPath(new URL('observe.mjs', import.meta.url))
const run = (input, ...args) => execFileSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' })
const score = (source, ...args) => JSON.parse(run(source, '--stdin', '--json', ...args))
const events = stages => ({ gaps: [], events: [...stages].map((stage, i) => ({ stage, seq: i + 1, lane: 'world' })) })

test('same question, same work, different supplier; perturb only the substituted source', () => {
    const flight = (source, speed) => score(`let A
let U
let B=(${source}.x,3,0)
as A do
 speed 10
 fw 10
end
as U do
 speed ${speed}
 fw 10
end
wait 2`, '--ask=B')
    const a = flight('A', 10), u = flight('U', 10)
    const match = compareCaptures(a, u, 'ask', 'ask')
    assert.equal(match.changes, 0)
    assert.equal(match.positions.status, 'same')
    assert.deepEqual(match.wiring, { removed: ['host/B ← host/A.x'], added: ['host/B ← host/U.x'] })
    const different = compareCaptures(a, flight('U', 4), 'ask', 'ask')
    assert.equal(different.changes, 0)
    assert.deepEqual(different.positions.changes, [{ name: 'host/B', before: [5, 3, 0], after: [2, 3, 0] }])
    assert.match(formatDiff(different), /host\/B \[5,3,0\] → \[2,3,0\]/)
    u.world.topology.truncated = true
    assert.equal(compareCaptures(a, u).wiring, null)
    u.observation.time++
    assert.equal(compareCaptures(a, u).positions.status, 'unmatched')
    u.observation.time--
    u.observation.positions = null
    assert.equal(compareCaptures(a, u).positions.status, 'unavailable')
})

test('CLI can revisit a single question without comparing settlement or replaying a score', () => {
    const capture = score('let A\nlet k=A.x*A.x\nlet B=(k,3,0)\nwait 2', '--move=A:2,0', '--move=A:-2,0', '--ask=B')
    const raw = JSON.stringify(capture)
    const text = run(raw, '--load=-', 'diff move1 move2')
    assert.match(text, /changed: true → false/)
    assert.match(text, /world \/ publish +1 → 0/)
    const result = JSON.parse(run(raw, '--load=-', '--json', 'diff move1 move2'))
    assert.equal(formatDiff(result), text.trimEnd())
    assert.equal(result.positions, undefined)
    const against = JSON.parse(run(raw, '--compare=-', '--json', 'diff ask ask'))
    assert.equal(against.positions.status, 'unmatched')
    assert.equal(against.hunks[0].previous?.[0].stage ?? against.hunks[0].removed.events[0].stage, 'ask')
})

function scrub(mode) {
    const trace = startObservatory({ scheduler: walk('let A').s })
    const hand = gesture(8, mode, () => 0)
    try {
        for (const angle of [39, 40, 41, 40]) hand.sample(angle)
        return trace.read()
    } finally {
        hand.dispose()
        trace.stop()
    }
}

test('zero ticks can conceal replay; the two individual returns still differ', () => {
    const a = scrub('mounted'), b = scrub('replay')
    for (const cut of [a, b]) assert.equal(cut.events.find(e => e.hand === 4 && e.stage === 'finish').ticks, 0)
    const delta = compareCaptures(a, b, 'h4', 'h4')
    assert.ok(delta.changes > 0)
    assert.ok(delta.counts.some(c => c.stage === 'hand / reuse-view' && c.before === 1 && c.after === 0))
    assert.match(formatDiff(delta), /record/)
    assert.ok(delta.hunks.flatMap(h => [...h.removed.events, ...h.added.events]).every(e => e.hand === 4))
    assert.match(inspectCapture(a, 'diff h2 h4'), /− h2 .*→  \+ h4/)
})

test('an unsupported placement is a visible fallback, not a refusal or a raw ID change', () => {
    const plan = id => ({ gaps: [], events: [{
        lane: 'world', stage: 'plan', seq: 1, steps: 2, required: 0, unsupported: id ? [id] : [],
    }] })
    const partial = plan('f17')
    assert.equal(compareCaptures(partial, plan('f42')).changes, 0)
    assert.match(formatDiff(compareCaptures(plan(), partial)), /unsupported f17/)
    assert.match(inspectCapture(partial, 'timeline plan'), /Refusal events 0/)
})

test('stage histograms miss changed outcomes, order and sharing; clocks and arbitrary numbering do not matter', () => {
    const a = events('abc'), b = events('acb')
    let diff = compareCaptures(a, b)
    assert.equal(diff.head, 1)
    assert.deepEqual(diff.counts, [])
    assert.equal(diff.changes, 2)
    const paired = (x, y) => ({ events: [x, y].map((frame, i) => ({
        seq: i + 1, lane: 'world', stage: 'write', moved: true, at: frame, roles: { to: { frame: 'f' + frame } },
    })) })
    const original = paired(3, 3), renamed = paired(19, 19)
    diff = compareCaptures(original, renamed)
    assert.equal(diff.roles, null)
    const foreign = paired(1, 1)
    for (const e of foreign.events) e.roles.to.frame = 'station:west'
    assert.equal(compareCaptures(original, foreign).roles, null)
    foreign.events[1].roles.states = ['frame']
    assert.equal(compareCaptures(original, foreign).roles.after.seq, 2)
    assert.equal(diff.changes, 0)
    assert.equal(compareCaptures(original, paired(19, 20)).roles.after.seq, 2)
    renamed.events[1].moved = false
    diff = compareCaptures(original, renamed)
    assert.equal(diff.head, 1)
    assert.match(formatDiff(diff), /moved: true → false/)
    assert.deepEqual(diff.counts, [])
})

test('an inserted burst resynchronizes, repeated events and large changes stay bounded', () => {
    const a = events('abcde'), b = events('axxbyycde')
    const delta = compareCaptures(a, b)
    assert.equal(delta.changes, 2)
    assert.deepEqual(delta.hunks.map(h => [h.previous[0].stage, h.added.size, h.next[1].stage]), [['a', 2, 'b'], ['b', 2, 'c']])
    assert.equal(compareCaptures(events('aaa'), events('aa')).head, 2)
    const large = compareCaptures(events('α' + 'a'.repeat(3000) + 'z'), events('α' + 'b'.repeat(3000) + 'z'))
    assert.equal(large.coarse, true)
    assert.equal(large.hunks[0].removed.events.length, 4)
    assert.equal(large.hunks[0].next[0].stage, 'z')
    assert.match(formatDiff(large), /unaligned/)
})

test('marks, arbitrary ranges and absent evidence are explicit and do not mutate the cut', () => {
    const cut = { ...events('abcabc'), mark: { cursor: 3 }, dropped: 4, gaps: ['inputs-truncated'] }
    const pristine = structuredClone(cut)
    assert.match(inspectCapture(cut, 'diff'), /Left partial · inputs-truncated, ring-evicted/)
    assert.match(inspectCapture(cut, 'diff #1..3 #4..6'), /Same retained work shape/)
    assert.match(inspectCapture(cut, 'diff #1..3 #4..7'), /not fully retained/)
    assert.match(inspectCapture(cut, 'diff h2 h4'), /no retained events/)
    assert.match(inspectCapture(cut, 'diff h2'), /Use diff/)
    assert.match(inspectCapture(events('abc'), 'diff'), /Mark a baseline/)
    assert.deepEqual(cut, pristine)
})
