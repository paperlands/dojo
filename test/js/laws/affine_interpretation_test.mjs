import test from 'node:test'
import assert from 'node:assert/strict'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { linearForm } from '../../../assets/js/turtling/laws/linear.js'
import { exactLawWeights, exactLawWeightsEqual } from '../../../assets/js/turtling/laws/use_lamp.js'
import { rational, rationalOfNumber, exactToString, exactEquals } from '../../../assets/js/turtling/laws/exact.js'

const meta = expr => parseProgram('let ' + expr.replace(/\b[ABCM]\b/g, '$&.position'))[0].meta
const row = (expr, read) => exactLawWeights(meta(expr), read)

test('compare equations by subject, but keep every occurrence for inspection', () => {
    const third = row('M-A=(B-A)/3')
    assert.equal(exactLawWeightsEqual(third, row('M-A=(C-A)/3')), false)
    assert.equal(exactLawWeightsEqual(third, row('M-B=2*(A-B)/3')), true)
    assert.equal(exactLawWeightsEqual(third, row('M-A=(B-A)/3+(C-C)')), true)
    assert.equal(exactLawWeightsEqual(third, row('(B-A)/3=M-A'), rational(-1n)), true)
    assert.equal(exactLawWeightsEqual(row('M-M=A-A'), third, rational(0n)), false)
    assert.deepEqual(third.subjects, ['M', 'A', 'B', 'A'])
    assert.deepEqual(third.weights.map(exactToString), ['1', '-1', '-1/3', '1/3'])
})

test('one affine traversal gives the same occurrence boundaries, factors and signs in both interpretations', () => {
    for (const expr of [
        'M-A=k*(B-A)', 'M-A=+(B-A)/2', 'M-B=(1-k)*(A-B)', 'M-A=-(B-A)/k',
        'M-A=(B-A)*k+(C-B)/k', 'M-A=(B-A)*(k-k)+[0,0]',
    ]) {
        const source = meta(expr)
        const reads = [], exactReads = []
        const numeric = linearForm(source.form, name => { reads.push(name); return 0.5 })
        const exact = exactLawWeights(source, name => { exactReads.push(name); return rational(1n, 2n) })
        assert.deepEqual(exactReads, reads, expr)
        assert.deepEqual(exact.subjects, numeric.subjects, expr)
        assert.deepEqual(exact.weights, numeric.weights.map(rationalOfNumber), expr)
        assert.deepEqual(exact.sections, numeric.sections.map(({ first, end, vectors }) => ({
            first, end, vectors: vectors.map(({ index, factor }) => ({ index, factor: rationalOfNumber(factor) })),
        })), expr)
    }
})

test('a coefficient reaches the geometric solver only after its scalar operations', () => {
    for (const [factor, value] of [
        ['1/49*49', 1], ['1/10+2/10-3/10', 0], ['1e16+1-1e16', 1],
        ['9007199254740993-9007199254740992', 1], ['0.1+0.2', 0.1+0.2],
    ]) {
        const inline = meta('M-A=(' + factor + ')*(B-A)')
        const named = linearForm(meta('M-A=k*(B-A)').form, () => value)
        assert.deepEqual(inline.weights, named.weights, factor)
        assert.deepEqual(inline.sections.at(-1).vectors, named.sections.at(-1).vectors, factor)
    }
    const nested = meta('M-A=((B-A)/49)*49')
    assert.deepEqual(nested.weights, [1,-1,-1,1])
    assert.equal(nested.sections.at(-1).vectors.at(-1).factor, 1)
})
test('cancellation never erases an unavailable factor or a pole', () => {
    for (const expr of ['M-A=0*((B-A)/k)', 'M-A=(B-A)*(k/k)', 'M-A=(B-A)/(k-k)']) {
        assert.equal(row(expr), null)
        assert.equal(row(expr, () => rational(0n)), null)
        assert.equal(row(expr, () => Infinity), null)
    }
})

test('interpret stored numbers exactly; do not invent decimal evidence', () => {
    assert.deepEqual(rationalOfNumber(Number.MIN_VALUE), rational(1n, 1n << 1074n))
    assert.deepEqual(rationalOfNumber(0.1), rational(3602879701896397n, 36028797018963968n))
    const tenth = row('M-A=(B-A)/10')
    assert.ok(exactEquals(tenth.weights[3], rational(1n, 10n)))
    assert.equal(exactLawWeightsEqual(tenth, row('M-A=k*(B-A)', () => 0.1)), false)
    assert.equal(exactLawWeightsEqual(tenth, row('M-A=k*(B-A)', () => rational(1n, 10n))), true)
})
