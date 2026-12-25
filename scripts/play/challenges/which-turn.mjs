import { at, buildWorld, fork, worldOf } from '../../../test/js/laws/harness.mjs'
import { createSeatCueObserver } from '../../../assets/js/turtling/cue_ledger.js'
import { indexWalkCursor, resolveSelection } from '../../../assets/js/turtling/walk_cursor.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { checkAffineCombination } from '../../../assets/js/turtling/laws/affine_proof.js'

export function paper(code) {
    const s = buildWorld({ trace: true, clock: () => 0, breathEvery: 0 })
    const source = { docId: 'paper', sourceRev: 1 }
    const page = { ...fork('host', code), source }
    const host = s.hotSwapChild('host', page)
    const index = indexWalkCursor(page.code.ast)
    const rows = code.split('\n')
    const point = name => host.children.get(name)
    const observe = query => createSeatCueObserver(s, 'host', source, resolveSelection(index, query))

    function select(phrase, part) {
        const matches = rows.flatMap((text,i) => text.includes(phrase) ? [i+1] : [])
        if (matches.length !== 1) throw Error(`Expected one line for ${phrase}`)
        const [line] = matches, text = rows[line-1]
        const column = part && text.indexOf(part)
        if (column === -1) throw Error(`Missing term: ${part}`)
        const observer = observe(part ? { line, text, column, endColumn: column + part.length } : line)
        return { text: text.trim(), read: observer.read }
    }

    function mark(name) {
        const m = [...host.cueMarks.values()].find(m => m.name === name)
        const observer = observe(m.tagSpace.ownLineOf(m.tag))
        if (observer.read()?.provenance !== m.tagSpace) throw Error(`Retired mark: ${name}`)
        const inputs = s.readouts.framesOf(s.bindings.readoutId(host, name))
        return { observer, inputs: new Set(inputs.map(f => f.id)) }
    }

    function settle(t = 0) {
        for (let i = 0; i < 32; i++) {
            s.tick(t)
            for (const f of s.registry.values()) f.channel.drain()
            if (s.isSettledThrough(t)) break
        }
        if (s.errors.length || !s.isSettledThrough(t) || [...s.registry.values()].some(f => f.unresolved)) {
            throw Error(s.errors[0]?.message ?? 'The paper could not settle')
        }
    }

    function pull(name, x, y) {
        const f = point(name)
        const move = s.requestMotion(f, at(x,y), s.motionRevision, 'world', { drag: true })
        if (move.kind !== 'accept') throw Error(move.message ?? move.kind)
        settle()
        if (Math.hypot(...worldOf(f).map((v,i) => v - [x,y,0][i])) > 1e-8) throw Error(`Missed ${name}`)
    }

    settle()
    return { s, point, select, mark, pull, settle }
}

const carries = ({cue}, reading) => cue?.tagSpace === reading.provenance && reading.matchMask[cue.tag]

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
