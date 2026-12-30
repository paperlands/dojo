import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseProgram, printAST } from '../../../assets/js/turtling/parse.js'
import { checkAffineCombination, checkAffineCounterexample } from '../../../assets/js/turtling/laws/affine_proof.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { IDENT, buildWorld, fork, worldOf } from './harness.mjs'
import { near, walk } from './walk.mjs'

const third = readFileSync(new URL('../../../scripts/play/rungs/one-third.plang', import.meta.url), 'utf8')
const forms = [
    'M.position - A.position = (B.position - M.position)/2',
    '2 * (M.position - A.position) = B.position - M.position',
    'M.position - A.position = (B.position - A.position)/3',
    'M.position - A.position = (B.position - A.position) * (1/3)',
    'A.position + (B.position - A.position)/3 = M.position',
    '(M.position - A.position) + (M.position - A.position) = B.position - M.position',
]

test('the same third under translation, a change of hand and a paced turn', () => {
    for (const equation of forms) {
        const line = 'let ' + equation
        assert.equal(printAST(parseProgram(line)).trim(), line)
        const { s, point } = walk(`let A=(30,12,6)\nlet B\nlet M\n${line}`)
        const move = (name, ...position) => s.requestMotion(point(name), { ...IDENT, position }, s.motionRevision, 'world')
        assert.equal(move('B',120,42,12).kind, 'accept')
        near(worldOf(point('M')), [60,22,8])
        assert.equal(move('M',0,22,4).kind, 'accept')
        near(worldOf(point('B')), [-60,42,0])

        const w = walk(third.replace(forms[0], equation))
        for (const ms of [750,1750,3000,5500]) {
            w.advance(ms)
            const position = name => w.s.poseAt(w.point(name), ms).position
            near(position('M'), position('B').map(x => x / 3))
        }
        w.advance(6000)
        const [run] = w.s.readScalar('small').value.runs
        assert.ok(run.length > 20)
        const radius = 80 / Math.PI
        for (const [x,y] of run) assert.ok(Math.abs(Math.hypot(x, y - radius) - radius) < 1e-7)
    }
})

test('inline cancellation never nudges a distant point or changes an identity gain', () => {
    for (const [factor, x] of [['1/10+2/10-3/10', 0], ['1/49*49', 1e15], ['1e16+1-1e16', 1e15]]) {
        for (const spelling of [factor, 'k']) {
            const w = walk(`let A=(0,0)
let B=(1e15,0)
let M
let k = ${factor}
let M.position-A.position=(${spelling})*(B.position-A.position)`)
            assert.deepEqual(worldOf(w.point('M')), [x,0,0], spelling)
        }
    }
})
test('a recipe binds a signed ratio once; zero, reversal and extension need no new law', () => {
    for (const [ratio, x] of [['1/3',10], ['-0.5',-90], ['0',-30], ['1',90], ['1.5',150]]) {
        const w = walk(`def divide a m b k do
  let m.position - a.position = k * (b.position - a.position)
end
let A=(-30,0)
let B=(90,0)
let M
let bar = divide A M B ${ratio}`)
        near(worldOf(w.point('M')), [x,0,0])
    }
})

test('scale a displacement, never a point; do not install an undefined ratio', () => {
    for (const rhs of ['B.position - M.position/2', '2*B.position - M.position',
        '(B.position - A.position)/0', '2/(B.position - A.position)',
        '(B.position - A.position)*(B.position - M.position)', 'A.position + B.position']) {
        assert.equal(parseProgram('let M.position - A.position = ' + rhs)[0].type, 'Error', rhs)
    }
    for (const k of ['0','[1,2]']) {
        const s = buildWorld()
        s.hotSwapChild('host', fork('host', `let k=${k}\nlet A=(0,0)\nlet B=(90,0)\nlet M\nlet M.position-A.position=(B.position-A.position)/k`))
        s.tick(0)
        assert.match(s.errors[0].message, /finite|divide by zero/)
        assert.ok(!s.laws.active().some(law => law.feature === 'affine'))
    }
})

test('a half cancels exactly; no proof rounds away a subnormal remainder', () => {
    const equation = predicate => bindLaw({ feature: 'affine', endpoints: [1,2,3,1], predicate })
    const half = equation([1,-1,-0.5,0.5])
    const twice = equation([2,-2,-1,1])
    assert.deepEqual(checkAffineCombination(twice, [half], { weights: [2] }), { status: 'derived' })
    const read = id => [id === 3 ? Number.MIN_VALUE : 0,0,0]
    assert.equal(checkAffineCounterexample(half, [], read).status, 'refuted')
    const unbalanced = equation([1,Number.MIN_VALUE,-1,0])
    assert.equal(checkAffineCounterexample(unbalanced, [], read).status, 'unknown')
})
