import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { worldOf } from './harness.mjs'
import { walk } from './walk.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/the-keepers-wager.plang', import.meta.url), 'utf8')
const centre = [-78,0,0]

function wager(backwards, sign, retrace) {
    const angle = backwards ? '(150-a)' : 'a'
    const stroke = retrace
        ? `jmpto -78 0\n  goto rim(-78,36,${angle})\n  goto -78 0`
        : `stroke -78 ${angle} 36 0`
    const source = score.replace('stroke -78 a 36 66', stroke)
        .replace('atan2(dy,dx)', retrace ? 'atan2(p.y,p.x+78)' : 'atan2(dy,dx)')
        .replace('fn there(a) gap(a-turn,river)', `fn weight(x) (1+cos(3*x))/2
fn gain(x) weight(x)${sign}(1-weight(x))*sin(x)
fn there(a) gap(a-turn,0)*gain(a-turn-45)`)
    const log = []
    const { advance, s, point } = walk(source, { trace: true, onShout: (_, key, v) => log.push([key,Number(v)]) })
    const heard = key => log.filter(([k]) => k === key).map(([,v]) => v)
    for (let ms = 125; ms <= 1000; ms += 125) advance(ms)
    assert.deepEqual(heard('remember'), [45,105])
    assert.deepEqual(heard('predict'), [])
    assert.deepEqual(worldOf(point('pencil')), centre)
    const ink = s.readPlace(['host','pencil'], 'path').value.runs
    assert.equal(ink.length, 2)
    for (const run of ink) {
        assert.deepEqual(run.at(-1), centre)
        if (retrace) assert.deepEqual(run, run.toReversed())
    }
    const opening = log.slice()
    for (let ms = 1125; ms <= 3625; ms += 125) advance(ms)
    assert.deepEqual(heard('predict'), backwards ? [345,15] : [165,135])
    assert.deepEqual(heard('read'), [1000])
    assert.deepEqual(heard('gift'), [1000])
    const committed = log.slice()
    advance(4625)
    const result = heard('read')[1]
    assert.ok(Math.abs(Math.abs(result)-500*Math.sqrt(3)) < 1e-7)
    return { ink, opening, committed, wet: result > 0 }
}

for (const retrace of [false, true]) {
    test('same gold and resting place, opposite wagers: ' + (retrace ? 'out and back' : 'inward strokes'), () => {
        const left = wager(false, '+', retrace), right = wager(true, '+', retrace)
        const flipLeft = wager(false, '-', retrace), flipRight = wager(true, '-', retrace)
        assert.deepEqual(left.opening, right.opening)
        assert.deepEqual(left.ink, right.ink.toReversed())
        assert.notDeepEqual(left.ink, right.ink)
        assert.deepEqual(left.committed, flipLeft.committed)
        assert.deepEqual(right.committed, flipRight.committed)
        assert.deepEqual([left.wet, right.wet, flipLeft.wet, flipRight.wet], [true,false,false,true])
    })
}
