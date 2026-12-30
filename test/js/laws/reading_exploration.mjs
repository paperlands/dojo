import { isDeepStrictEqual } from 'node:util'
import { compareReadingForms, readingSeed, variantsOf } from './reading_transformations.mjs'

const steps = {
    name: (e, n) => [`let v${n}=${e}`, `v${n}`],
    call: (e, n) => [`fn f${n}(x) x`, `f${n}(${e})`],
    project: (e, n) => [`fn f${n}(p) p.y`, `f${n}((mod(M.x,1),${e}))`],
    ignore: (e, n) => [`fn f${n}(x,y) x`, `f${n}(${e},mod(M.x,1))`],
    pack: (e, n) => [`let pair${n}=(${e},mod(M.x,1))`, `pair${n}.x`],
}

export function exploration(expression, xs, start) {
    const { questions, image, point, form } = readingSeed(expression, xs, start)
    const program = sequence => {
        const lines = []
        let value = image('M')
        for (const [i, step] of sequence.entries()) {
            const [declaration, result] = steps[step](value, i)
            lines.push(declaration)
            value = result
        }
        return form([...lines, point(value), 'fw Q.x'].join('\n'))
    }
    const names = Object.keys(steps)
    const sequences = [...names.map(a => [a]), ...names.flatMap(a => names.map(b => [a,b]))]
    const variants = Object.fromEntries(sequences.map(seq => [seq.join(' → '), program(seq)]))
    return { baseline: program([]), variants, questions, options: { inspect: true } }
}

export function explore(spec) {
    const result = compareReadingForms(spec)
    const count = result.variants.length
    if (result.ok) return { ok: true, count, questions: spec.questions.length }
    const first = result.diagnostic
    const witness = {
        baseline: spec.baseline,
        variants: { [first.form]: variantsOf(spec.variants).find(v => v.name === first.form) },
        questions: result.baseline.observations.slice(0, first.index + 1).map(o => o.question),
        options: spec.options,
    }
    let diagnostic = first
    for (let i = witness.questions.length - 2; i >= 0; i--) {
        const questions = witness.questions.toSpliced(i, 1)
        if (questions[0].plan === 'previous') continue
        const trial = compareReadingForms({ ...witness, questions }).diagnostic
        if (!trial || trial.index !== questions.length - 1 || !isDeepStrictEqual(trial.differing, first.differing)) continue
        witness.questions = questions
        diagnostic = trial
    }
    return { ok: false, count, diagnostic, witness }
}
