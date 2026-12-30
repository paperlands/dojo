import { worldOf } from '../../../test/js/laws/harness.mjs'
import { carries } from './paper.mjs'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { checkAffineCombination } from '../../../assets/js/turtling/laws/affine_proof.js'
export { paper } from './paper.mjs'

export function whichTurn({ s, point, mark, select }) {
    const walks = ['let closed =', 'let open ='].map(line => select(line))
    const steps = ['step p a q', 'step q b r', 'step r c s'].map(line => select(line))
    const position = id => worldOf(s.registry.get(id))

    function read() {
        const laws = s.laws.active().filter(l => l.feature === 'affine')
        const columns = steps.map(step => step.read())
        return walks.map((walk,i) => {
            const { observer, inputs } = mark(i ? 'trail' : 'triangle')
            const route = walk.read(), ink = observer.read().segments
            const row = laws.filter(law => inputs.has(law.scope) && carries(law, route))
            if (row.length !== 3 || ink.length !== 3) throw Error('Expected one three-turn walk')
            return columns.map((step,j) => {
                const matches = row.filter(law => carries(law, step))
                if (matches.length !== 1) throw Error('Expected one turn at this crossing')
                const [law] = matches
                const [pin,a,b] = law.expression.references
                const {from,to} = ink[j]
                for (const [id, end] of [[a,from],[b,to]]) {
                    if (position(id).some((v,k) => Math.abs(v-end[k]) > 1e-8)) throw Error('The ink and the turn disagree')
                }
                return { i, j, law, from, to, peg: position(pin) }
            })
        })
    }

    function compose() {
        const [home, open] = read()
        const endpoints = ['M','X','W'].map(name => point(name).id)
        const [peg,from,to] = endpoints.map(position)
        const goal = bindLaw({ feature: 'affine', endpoints, predicate: [2,-1,-1] })
        const premises = open.concat(home).map(turn => turn.law)
        const proof = checkAffineCombination(goal, premises, { weights: [1,-1,1,-1,1,-1] })
        if (proof.status !== 'derived') throw Error('The two walks no longer explain this shortcut')
        const stops = walk => [walk[0].from, ...walk.map(t => t.to)]
        const fixed = stops(home)
        const jumps = stops(open).map((p,i) => i % 2
            ? { from: fixed[i], to: p, directed: true }
            : { from: p, to: fixed[i], directed: true })
        return { walks: [home,open], shortcut: { from, peg, to }, jumps }
    }
    return { walks, steps, read, compose }
}
