import { add, scale, sub } from '../../../assets/js/turtling/laws/vec3.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { checkAffineCombination } from '../../../assets/js/turtling/laws/affine_proof.js'
import { captureCut, measureAtCut } from './check.mjs'
import { carries } from './paper.mjs'

export const tie = source => source.replace('bisect c q d', 'bisect c p d').replace('  let q\n', '')

export function carry({ s, select, point }) {
    const calls = [select('bisect a p b'), select('bisect c ')]
    const premises = calls.map(call => {
        const reading = call.read()
        const rows = s.laws.active().filter(law => law.feature === 'affine' && carries(law, reading))
        if (rows.length !== 1 || rows[0].witnesses?.length !== 1) throw Error('Expected one middle per thread')
        return s.laws.lawAt(rows[0].address)
    })
    const [p,q] = premises.map(law => s.registry.get(law.witnesses[0]))
    const roles = { A: point('A'), B: point('B'), C: point('C'), D: point('D'), p, q }
    const equation = (names, predicate) => bindLaw({ feature: 'affine', predicate,
        endpoints: Array.from(names, name => roles[name].id) })
    const jump = equation('CABD', [1,-1,-1,1])
    const twice = equation('CABDqp', [1,-1,-1,1,-2,2])
    const prove = goal => checkAffineCombination(goal, premises, { weights: [1,-1] }).status === 'derived'
    if (!prove(twice)) throw Error('These two calls do not explain the gap')
    const necessary = prove(jump)

    function read() {
        if (premises.some(law => s.laws.lawAt(law.address) !== law)) return null
        const cut = captureCut(s, roles)
        if (cut.status !== 'captured' || premises.some(law => measureAtCut(cut, law).status !== 'holds')) return null
        const at = Object.fromEntries(cut.points.map(({role,position}) => [role,position]))
        const step = sub(at.q, at.p), jumpBy = sub(at.C, at.A)
        const landing = add(at.D, jumpBy)
        const half = add(at.B, step)
        const meets = measureAtCut(cut, jump).status === 'holds'
        return { at, landing, half, meets, necessary }
    }
    return { read, lines: calls.map(call => call.text) }
}

export function slide({ at: { A, C, D }, landing }, fraction) {
    if (fraction === 1) return { from: D, to: landing }
    const offset = scale(sub(D, A), fraction)
    return { from: add(A, offset), to: add(C, offset) }
}
