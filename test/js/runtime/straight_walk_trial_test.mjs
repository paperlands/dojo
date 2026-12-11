import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorld, fork, worldOf } from '../laws/harness.mjs'
import { trialStraightWalk } from '../../../probe/trial.mjs'

const score = 'speed 60\nfw 240'

test('a trial compares a partial tip and a separate finish at a declared age', () => {
    for (const [text, head, goal, extent] of [
        [score, 60, 240, 'in-flight'],
        ['speed 120\nfw 240', 120, 240, 'in-flight'],
        ['speed 120\nfw 90', 90, 90, 'finished'],
    ]) {
        const result = trialStraightWalk(text, 1000)
        assert.deepEqual(result, { status: 'ready', ageMs: 1000, basis: 'identity-start', extent,
            from: [0, 0, 0], head: [head, 0, 0], goal: [goal, 0, 0] })
        assert.ok(Object.isFrozen(result) && [result.from, result.head, result.goal].every(Object.isFrozen))
    }
    assert.deepEqual(trialStraightWalk(score, 0).head, [0, 0, 0])
    assert.equal(trialStraightWalk(score, -0).ageMs, 0)
    assert.equal(trialStraightWalk('speed(120) # faster\r\n\tfw(90)', 750).extent, 'finished')
    assert.equal(trialStraightWalk('speed 1\nfw 300', 300_000).extent, 'finished')
})

test('unsupported syntax, nondeterminism and undeclared context are refused before execution', () => {
    let draws = 0
    const random = Math.random
    Math.random = () => { draws++; return 0.25 }
    try {
        for (const text of ['speed 60\nfw', 'speed 60\nfw random', 'speed 60\nfw (0 * random)',
            'speed 60\nfw B.x', 'speed 0\nfw 240', 'speed 60\nfw 301', 'speed 601\nfw 240',
            `${score}\nshout 'draft' 1`, `${score}\nwhen 0 do\nfw random\nend`,
            `###\n\`\`\`\n${score}\n\`\`\`\n###`, `${score}\n# ${'x'.repeat(160)}`]) {
            const result = trialStraightWalk(text, 1000)
            assert.equal(result.status, 'unavailable', text)
            assert.equal('head' in result, false)
        }
        for (const age of [-1, NaN, Infinity, 300_001, '1000']) assert.equal(trialStraightWalk(score, age).status, 'unavailable')
        assert.equal(trialStraightWalk(score, 1000).status, 'ready')
        assert.equal(draws, 0)
    } finally { Math.random = random }
})

test('a trial does not borrow the original scheduler, laws, input or notifications', () => {
    let admissions = 0, notices = 0, shouts = 0
    const live = buildWorld({ clock: () => 0, onShout: () => { shouts++ },
        admit: ({ requested }) => { admissions++; return { accepted: true, transform: requested } } })
    const frame = live.hotSwapChild('original', fork('original', score), { fresh: true, deferStart: true })
    live.onAcceptedChange(() => { notices++ })
    live.tick(1000)
    const read = () => ({ pose: worldOf(frame), H: live.lastTickTime, motion: live.motionRevision, admissions, notices, shouts })
    const before = read()
    assert.equal(trialStraightWalk('speed 120\nfw 240', 1000).head[0], 120)
    assert.equal(trialStraightWalk(`${score}\nshout 'side effect' 1`, 1000).status, 'unavailable')
    assert.deepEqual(read(), before)
    assert.equal(live.root.children.get('original'), frame)
})
