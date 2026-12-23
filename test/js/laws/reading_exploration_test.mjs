import test from 'node:test'
import assert from 'node:assert/strict'
import { exploration, explore } from './reading_exploration.mjs'
import { compareReadingForms, formatDiagnostic } from './reading_transformations.mjs'

test('every ordered pair of scalar rewrites preserves smooth, jumping and partial readings', () => {
    const xs = [-0.3, 0, 0.7, 1.3, -0.3]
    for (const expression of ['x', 'mod(x,1)', '1/x']) {
        const result = explore(exploration(expression, xs))
        assert.equal(result.ok, true, formatDiagnostic(result.diagnostic))
        assert.equal(result.count, 30)
        assert.equal(result.questions, xs.length)
    }
})

test('a numeric disagreement needs one question; a boundary disagreement needs both sides', () => {
    const spec = exploration('x', [0.1, 0.2, 0.3, 1.3, 0.4])
    for (const [name, expr, length] of [['wrong', '-M.x', 1], ['cut', 'M.x+0*mod(M.x,1)', 2]]) {
        const source = spec.baseline.replace('(M.x,3,0)', `(${expr},3,0)`)
        const result = explore({ ...spec, variants: { call: spec.variants.call, [name]: source } })
        assert.equal(result.ok, false)
        assert.deepEqual(Object.keys(result.witness.variants), [name])
        assert.equal(result.witness.questions.length, length)
        const { diagnostic } = compareReadingForms(JSON.parse(JSON.stringify(result.witness)))
        assert.deepEqual(diagnostic, result.diagnostic)
        if (name === 'cut') {
            assert.deepEqual(diagnostic.differing, ['boundary'])
            assert.deepEqual(diagnostic.answers.baseline, diagnostic.answers.variant)
        }
    }
})
