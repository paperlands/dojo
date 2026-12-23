import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { exploration, explore } from './reading_exploration.mjs'
import { compareReadingForms, formatDiagnostic, readingTransformationExperiment } from './reading_transformations.mjs'

const readingsCli = fileURLToPath(new URL('../../../scripts/play/readings.mjs', import.meta.url))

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

test('independent start keeps question order while distinguishing failed setup from a denied query', () => {
    assert.throws(
        () => compareReadingForms(exploration('1/x', [0, -1, 1])),
        error => !(error instanceof assert.AssertionError) && error.code === 'READING_SETUP_FAILED'
    )

    const spec = exploration('1/x', [0, -1, 1], 1)
    assert.deepEqual(spec.questions.map(q => q.supplied.M[0]), [0, -1, 1])
    const result = explore(spec)
    assert.equal(result.ok, true, formatDiagnostic(result.diagnostic))
    assert.equal(result.count, 30)
    assert.equal(result.questions, 3)

    const forms = compareReadingForms(readingTransformationExperiment('1/x', [0, -1, 1], 1))
    assert.equal(forms.ok, true)
    assert.deepEqual(forms.baseline.observations.map(o => o.answers.Q), [null, [-1, 3, 0], [1, 3, 0]])
    assert.equal(forms.baseline.observations[0].denied.Q, false)

    const failed = spawnSync(process.execPath, [readingsCli, '--explore', '1/x', '0', '-1', '1'], { encoding: 'utf8' })
    assert.equal(failed.status, 2)
    assert.match(failed.stderr, /setup failed for baseline/i)
    assert.match(failed.stderr, /--start=/)
    assert.doesNotMatch(failed.stderr, /deep-equal/)

    const passed = execFileSync(process.execPath, [readingsCli, '--explore', '--start=1', '1/x', '0', '-1', '1'], { encoding: 'utf8' })
    assert.match(passed, /Agree: 30 variants × 3 questions/)

    const delayed = 'let M\nas M do\n  jmpto (1,1,0)\nend\nlet Q=(1/M.x,3,0)\nwait 1\nlet Q=(1/0,3,0)'
    assert.throws(
        () => compareReadingForms({
            baseline: delayed,
            variants: { same: delayed },
            questions: [
                { name: 't0', supplied: { M: [1, 1] }, targets: ['Q'] },
                { name: 't1', time: 1000, supplied: { M: [1, 1] }, targets: ['Q'] },
            ],
        }),
        error => error.code !== 'READING_SETUP_FAILED'
    )
})
