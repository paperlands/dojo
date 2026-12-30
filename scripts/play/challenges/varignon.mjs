import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { at, buildWorld, fork } from '../../../test/js/laws/harness.mjs'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { checkAffineCombination, checkAffineCounterexample } from '../../../assets/js/turtling/laws/affine_proof.js'
import { finite3 } from '../../../assets/js/turtling/laws/vec3.js'
import { captureCut, measureAtCut } from './check.mjs'

const rung = new URL('../rungs/midpoint-parallelogram.plang', import.meta.url)
const roles = [...'ABCDMNOQ']
const corners = [...'ABCD']
const midpoints = [['M', 'A', 'B'], ['N', 'B', 'C'], ['O', 'C', 'D'], ['Q', 'D', 'A']]
const square = { A: [0, 0, 0], B: [4, 0, 0], C: [4, 4, 0], D: [0, 4, 0] }
const variants = {
    true: src => src,
    translated: src => src.replace(/^(let [MNOQ] = )\(\((.*)\)\/2, \((.*)\)\/2\)$/gm,
        '$1(($2)/2+1, ($3)/2+1)'),
    frozen: src => src.replace('((A.x+B.x)/2, (A.y+B.y)/2)', '(-85, 7.5)'),
}

export function varignonRules(ids, omit = null) {
    const equation = (names, predicate) => bindLaw({ feature: 'affine',
        endpoints: names.map(name => ids[name]), predicate })
    const goal = equation([...'MONQ'], [1, 1, -1, -1])
    const premises = midpoints.flatMap(([m, a, b], i) => m === omit ? [] : [{ role: m,
        equation: equation([m, m, a, b], [1, 1, -1, -1]), weight: i % 2 ? -1 : 1 }])
    return { goal, premises }
}

export function startRound(source, givens = null) {
    const scheduler = buildWorld()
    let now = 0
    const settle = () => {
        for (let i = 0; i < 64; i++) {
            scheduler.tick(now += 1000)
            for (const frame of scheduler.registry.values()) frame.channel.drain()
            if (scheduler.done && scheduler.isSettledThrough(now)) break
        }
    }
    const fixed = givens && Object.fromEntries(corners.map(name => {
        const point = givens[name]
        if (!finite3(point)) throw new Error(`given ${name} must be a finite point`)
        return [name, [...point]]
    }))
    const given = fixed && scheduler.hotSwapChild('given', fork('given',
        corners.map(name => `let ${name}=(${fixed[name].join(',')})`).join('\n')))
    if (given) settle()
    const anchors = given && Object.fromEntries(corners.map(name => [name, given.children.get(name)]))
    const submission = fork('host', source)
    if (anchors) Object.assign(submission.env.scope, anchors)
    const host = scheduler.hotSwapChild('host', submission)
    settle()
    const bound = Object.fromEntries(roles.map(name => [name, fixed && corners.includes(name) ? anchors[name] : host.children.get(name)]))
    const ids = Object.fromEntries(roles.map(name => [name, bound[name]?.id]))
    const observe = (omit = null) => {
        const cut = captureCut(scheduler, bound)
        if (host.error || host.unresolved) return { status: 'unknown', reason: host.error?.message ?? host.unresolved.reason }
        if (cut.status !== 'captured') return cut
        if (fixed && cut.points.some(({ role, position }) => fixed[role]?.some((x, i) => x !== position[i]))) {
            return { status: 'unknown', reason: 'the given corners changed' }
        }
        const { goal, premises } = varignonRules(ids, omit)
        const closure = measureAtCut(cut, goal)
        const checks = Object.fromEntries(premises.map(({ role, equation }) => [role, measureAtCut(cut, equation)]))
        const equations = premises.map(p => p.equation), weights = premises.map(p => p.weight)
        const implication = checkAffineCombination(goal, equations, { scale: 2, weights })
        const points = new Map(cut.points.map(point => [point.id, point.position]))
        const exact = checkAffineCounterexample(goal, equations, id => points.get(id))
        const disagreement = closure.status === 'misses' && Object.values(checks).every(q => q.status === 'holds')
        return { cut, rule: 'varignon-closure/1', closure, midpoints: checks, exact,
            ...(fixed ? { givens: Object.fromEntries(corners.map(name => [name, ids[name]])) } : {}),
            implication: { ...implication, scale: 2, weights, assumes: premises.map(p => p.role) },
            ...(exact.status === 'refuted' ? { witness: 'exact counterexample' }
                : disagreement ? { notice: 'tolerance mismatch, not a refutation' } : {}) }
    }
    const move = (name, x, y, { stage = true } = {}) => {
        if (!corners.includes(name) || ![x, y].every(Number.isFinite)) return { kind: 'invalid-move' }
        if (fixed) return { kind: 'fixed-given' }
        const reply = scheduler.requestMotion(bound[name], at(x, y), scheduler.motionRevision, 'world')
        if (stage && reply.kind === 'accept') settle()
        return reply
    }
    return { scheduler, observe, move, settle }
}

export function playVarignon({ variant = 'true', moves = [], omit = null, source = null, givens = null } = {}) {
    if (!Object.hasOwn(variants, variant)) throw new Error(`unknown figure: ${variant}`)
    if (omit != null && !midpoints.some(([m]) => m === omit)) throw new Error(`unknown premise: ${omit}`)
    if (source != null && moves.includes('undo')) throw new Error('undo is replay, available only for the deterministic built-in figures')
    if (givens && source == null) throw new Error('fixed givens need a submission from --file')
    const program = source ?? variants[variant](readFileSync(rung, 'utf8'))
    let round = startRound(program, givens)
    const history = [], readings = [{ action: 'start', ...round.observe(omit) }]
    for (const move of moves) {
        if (move === 'undo') {
            if (history.pop()) {
                round = startRound(program, givens)
                for (const earlier of history) round.move(...earlier)
            }
            readings.push({ action: 'undo', ...round.observe(omit) })
        } else {
            const reply = round.move(...move)
            if (reply.kind === 'accept') history.push(move)
            readings.push({ action: move, motion: reply.kind, ...round.observe(omit) })
        }
    }
    return readings
}

function describe(reading) {
    const action = Array.isArray(reading.action) ? `move ${reading.action.join(' ')}` : reading.action
    if (!reading.cut) return `${action}: unknown — ${reading.reason}`
    const mids = Object.entries(reading.midpoints).map(([role, check]) => `${role} ${check.status}`).join(', ')
    const proof = reading.implication.status === 'derived' ? 'follows from the four midpoint equations'
        : 'this combination does not derive closure'
    const motion = reading.motion && reading.motion !== 'accept' ? ` [${reading.motion}]` : ''
    return `${action}${motion}: closure ${reading.closure.status}; ${mids}; ${proof}` +
        (reading.witness ? `; ${reading.witness}` : reading.notice ? `; ${reading.notice}` : '')
}
function main(argv) {
    const options = { moves: [] }
    for (let i = 0; i < argv.length; i++) {
        switch (argv[i]) {
            case '--figure': options.variant = argv[++i]; break
            case '--file': options.source = readFileSync(argv[++i], 'utf8'); break
            case '--fixed-square': options.givens = square; break
            case '--omit': options.omit = argv[++i]; break
            case '--move': {
                const [name, x, y] = argv.slice(i + 1, i + 4)
                options.moves.push([name, Number(x), Number(y)])
                i += 3
                break
            }
            case '--undo': options.moves.push('undo'); break
            case '--json': options.json = true; break
            case '--help':
                console.log('varignon.mjs [--figure true|translated|frozen] [--file source.plang] [--fixed-square] [--omit M|N|O|Q] [--move B 8 -95] [--undo] [--json]')
                return
            default: throw new Error(`unknown option: ${argv[i]}`)
        }
    }
    for (const reading of playVarignon(options)) console.log(options.json ? JSON.stringify(reading) : describe(reading))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2))
