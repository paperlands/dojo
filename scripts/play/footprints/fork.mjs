import { at, buildWorld, drive, fork, worldOf } from '../../../test/js/laws/harness.mjs'
import { lawWorld } from '../../../assets/js/turtling/scheduler.js'
import { pointQuery, withPayload } from '../../../assets/js/turtling/laws/authored.js'
import { lawContext, positionPose } from '../../../assets/js/turtling/laws/candidate.js'
import { meetAll } from '../../../assets/js/turtling/laws/meet.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { lawViolation } from '../../../assets/js/turtling/laws/verdict.js'
import { createGhostLedger } from '../../../assets/js/turtling/ghost_ledger.js'
import { staticPointEpoch } from '../../../assets/js/turtling/epoch.js'

function program(length) {
    return `let P
let K = (P.x,0,0)
jmpto 18 24
let Q
let Q.y = 24
let Q.z = 0
let distance(K,Q) = 30
jmpto 3 ${24 + Math.sqrt(length**2 - 15**2)}
let R
let R.x = 3
${length === 15 ? 'let R.y = 24\n' : ''}let R.z = 0
let distance(Q,R) = ${length}`
}

function places(s, laws, parent, child, work) {
    const planes = laws.filter(l => l.feature === 'coordinate' && l.endpoints[0] === child.id)
    const link = laws.find(l => l.feature === 'distance' && l.endpoints.includes(parent.id) && l.endpoints.includes(child.id))
    const ctx = lawContext(s.registry, work, lawWorld, { writerId: child.id })
    const query = pointQuery(child.id, [...planes, link], ctx)
    if (!query.complete) throw Error('Missing geometric reading')
    const set = meetAll(query.sets)
    if (set.kind === 'empty') return []
    if (set.kind === 'point') return [set.at]
    if (set.kind === 'points') return set.at
    throw Error('Not a finite fork: ' + set.kind)
}

export function trial(x, length) {
    if (!Number.isInteger(x) || x < -30 || x > 36 || ![15,17,25].includes(length)) throw RangeError('Outside the study')
    const source = program(length)
    const s = buildWorld({ clock: () => 0 })
    const host = s.hotSwapChild('host', fork('host', source))
    drive(s)
    if (!s.done || s.errors.length || host.error) throw Error('The initial thread did not land')
    const { P, K, Q, R } = Object.fromEntries(host.children)
    if (s.requestMotion(P, at(x), s.motionRevision, 'world').kind !== 'accept') throw Error('Input declined')
    const before = s.motionRevision
    const version = s.laws.version
    const pin = s.laws.active().find(l => l.feature === 'position' && l.endpoints[0] === K.id)
    const move = s.root._derivedMoves.find(m => m.spec.target === K)
    const k = x === 0 ? worldOf(K) : move?.raw
    if (!k || k[0] !== x) throw Error('Missing pin reading')
    const candidate = bindLaw({ ...pin, expression: withPayload(pin.expression, k) })
    const laws = s.laws.active().map(l => l === pin ? candidate : l)
    const work = new Map([[K, positionPose(lawWorld, K, k)]])
    const branches = places(s, laws, K, Q, work).map(q => {
        const first = new Map(work).set(Q, positionPose(lawWorld, Q, q))
        const ends = places(s, laws, Q, R, first).filter(r => {
            const all = new Map(first).set(R, positionPose(lawWorld, R, r))
            return lawViolation(laws, all, s.registry, lawWorld).status === 'valid'
        })
        return { q, ends }
    }).sort((a, b) => a.q[0] - b.q[0])
    if (s.motionRevision !== before || s.laws.version !== version) throw Error('Inspection changed the world')
    s.tick(50000)
    if (!s.done || s.errors.length || host.error) throw Error('Incomplete trial')
    return { source, length, x, branches, accepted: [K,Q,R].map(worldOf) }
}

export function inspect(trial, branch, end) {
    const fork = trial.branches[branch]
    const r = fork?.ends[end]
    if (!r) return []
    const ghosts = createGhostLedger()
    const points = [[trial.x,0,0], fork.q, r]
    for (const [i, point] of points.entries()) {
        ghosts.add({ voice: 'potential', pick: 'inspect', group: 'fork',
            epoch: staticPointEpoch(point), meta: { name: 'KQR'[i], x: trial.x, length: trial.length, branch, end } })
    }
    return ghosts.sample(0)
}
