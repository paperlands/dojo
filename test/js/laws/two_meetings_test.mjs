import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { worldOf } from './harness.mjs'
import { walk } from './walk.mjs'

const original = readFileSync(new URL('../../../scripts/play/rungs/when-the-centres-meet.plang', import.meta.url), 'utf8')
const once = 'fn joined joined*(disagreement>=threshold)'
const criteria = {
    once,
    never: 'fn joined 1',
    twice: `fn agrees (disagreement<threshold)
    fn joined joined*(1-prior*agrees)
    fn prior agrees`,
    cumulative: `fn prior prior+(disagreement<threshold)
    fn joined joined*(prior<2)`,
}

function follow(start, criterion, last) {
    let i = 0
    const score = original.replace(/^jmpto seed.*$/gm, () => 'jmpto ' + start[i++].join(' '))
        .replace('fn joined 1', 'fn joined 1\n  fn prior 0').replace(once, criteria[criterion])
    assert.equal(i, 6)
    const w = walk(score)
    return Array.from({ length: last+1 }, (_, beat) => {
        w.advance(250*beat)
        return { gap: Number(w.s.readScalar('disagreement').value), points: [...'ABCDEF'].map(k => worldOf(w.point(k))) }
    })
}

test('the same walkers can heed one meeting, two meetings, or two in succession', () => {
    const start = [[65,0], [33,56], [-25,60], [-63,-16], [-16,-63], [39,-52]]
    const passive = follow(start, 'never', 19)
    assert.deepEqual(passive.flatMap(({ gap }, i) => gap < 0.25 ? [i] : []), [0, 14, 17, 18, 19])
    for (const [criterion, beat] of [['once', 0], ['cumulative', 14], ['twice', 18]]) {
        const actual = follow(start, criterion, beat+1)
        assert.deepEqual(actual.slice(0,-1), passive.slice(0,beat+1))
        const moved = actual.at(-1).points.flatMap((p,i) =>
            p.some((x,j) => x !== passive[beat+1].points[i][j]) ? ['ABCDEF'[i]] : [])
        assert.deepEqual(moved, ['C','F'])
        assert.ok(actual.at(-1).gap > 90)
    }
})

test('two successive agreements license a choice; they do not predict a third', () => {
    const start = [0,27,82,180,-82,-27].map(a => [70*Math.cos(a*Math.PI/180), 70*Math.sin(a*Math.PI/180)])
    const passive = follow(start, 'never', 2), active = follow(start, 'twice', 2)
    assert.deepEqual(passive.slice(0,2), active.slice(0,2))
    assert.ok(passive[0].gap < 1e-10 && passive[1].gap < 0.005)
    assert.ok(passive[2].gap > 5 && passive[2].gap < 6)
    assert.ok(active[2].gap > 100)
})
