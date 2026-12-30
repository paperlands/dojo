import { buildWorld, fork } from './harness.mjs'
import { createEpochFlow } from '../../../assets/js/turtling/flow.js'
import { createFreeRotorSystem, createKnot, integrateRotorEpoch, measureRotor, RIGID_ROTOR_MODEL } from '../../../assets/js/turtling/dynamics.js'
import { judgeTransition, transitionLaw } from '../../../assets/js/turtling/laws/transition.js'

const rotor = Object.freeze({ ...RIGID_ROTOR_MODEL, toFlow: createEpochFlow })
const unit = createFreeRotorSystem({ inertia: [1, 1, 1] })
const whole = createFreeRotorSystem({ inertia: [2, 2, 2] })
const readers = {
    live: 'let reading = D.x\nlet C = (reading,5)',
    memory: 'let who = D\nfn past D.x\nlet reading = past\nlet C = (reading,5)',
    survivor: 'let reading = A.x\nlet C = (reading,5)',
    dormant: 'let reading = D.x',
}
const refuse = (reason, detail = {}) => ({ ok: false, reason, ...detail })

export function axle({ speeds = [4, 4], reader, pin = false, model = rotor } = {}) {
    const s = buildWorld({ clock: () => 0 })
    const seat = (name, source) => {
        const frame = s.hotSwapChild(name, fork(name, source))
        s.tick(0)
        if (s.errors.length || frame.unresolved || !frame.done) throw Error('unsettled fixture: ' + name)
        return frame
    }
    const A = seat('A', 'jmpto 4 0'), D = seat('D', 'jmpto 4 0')
    const observe = (name, kind) => seat(name, readers[kind])
    const eye = reader && observe('eye', reader)
    const owner = pin && seat('owner', 'let D.z = 0')
    for (const [i, frame] of [A, D].entries()) {
        const bound = s.carriers.bind(frame, { model, system: unit, Lb: [0, 0, speeds[i]] })
        if (!bound.ok) throw Error(bound.reason)
    }
    return { s, A, D, eye, owner, observe }
}

function support(s, A, D) {
    const held = [A, D].filter(f => s.carriers.hasStandingBalance(f))
    if (held.length) return refuse('standing-balance', { held: held.map(f => f.id) })
    const { total, rows } = s.readouts.connections(64)
    if (rows.length !== total || rows.some(r => r.omitted || r.pending || r.invalid || r.cycled || r.blocked || r.refused || !r.hasValue)) {
        return refuse('unknown-support')
    }
    const claims = [], continuing = []
    for (const law of s.laws.active()) {
        if (!['position', 'coordinate'].includes(law.feature) || !law.sourceIds || !s.registry.has(law.scope)) return refuse('unknown-support')
        const record = { scope: law.scope, feature: law.feature, endpoints: law.endpoints }
        if (law.endpoints.includes(D.id) || law.frame === D.id || law.sourceIds.includes(D.id)) {
            claims.push({ ...record,
                role: law.endpoints.includes(D.id) ? 'endpoint' : 'input' })
        } else {
            continuing.push({ ...record, sources: [...law.sourceIds] })
        }
    }
    if (claims.length) return refuse('required-participant', { claims })
    if (rows.some(r => r.frames.some(f => f.id === D.id))) return refuse('unknown-support')
    return { ok: true, continuing }
}

export function invite({ s, A, D }, outgoing = 0) {
    if (!Number.isFinite(outgoing) || outgoing < 0) return refuse('invalid-outflow')
    const members = [A, D]
    const cut = members.map(frame => s.peekReading(frame))
    if (s.time.current !== 0 || !s.isSettledThrough(0) || cut.some(r => !r.ok || r.reading.t !== 0)) return refuse('not-at-meeting')
    const pivot = cut[0].reading.position
    for (const [i, { reading }] of cut.entries()) {
        const system = s.carriers.witness(members[i])?.system
        const { w, x, y, z } = reading.rotation
        if (system?.kind !== 'free-rotor' || system.inertia.some(n => n !== 1) ||
            reading.position.some((n, j) => n !== pivot[j]) || Math.abs(w) !== 1 || x || y || z ||
            reading.phase.Ls[0] || reading.phase.Ls[1]) return refuse('unsupported-axle')
    }
    const before = cut.map(({ reading }, i) => ({ id: members[i].id, phase: reading.phase }))
    const law = transitionLaw({ before: [A.id, D.id], after: [A.id], balances: [
        { quantity: 'Ls', exchange: [0, 0, 0] }, { quantity: 'H', exchange: -outgoing },
    ] })
    const spin = before[0].phase.Ls[2] + before[1].phase.Ls[2]
    const knot = createKnot({ Lb: [0, 0, spin] })
    const phase = measureRotor({ system: whole, knot })
    const balance = judgeTransition(law, before, [{ id: A.id, phase }])
    if (!balance.ok) return balance
    const decide = () => {
        const demand = support(s, A, D)
        if (!demand.ok) return { ...demand, balance }
        if (!s.isSettledThrough(0) || s.time.current !== 0 || cut.some(r => !s.validateReadingBasis(r.basis).valid)) return refuse('stale-meeting')
        const epoch = integrateRotorEpoch({ knot, system: whole, horizonSec: 0.25 })
        return { ok: true, balance, outgoing, continuing: demand.continuing,
            successor: { id: A.id, from: law.before, pivot: [...pivot], system: whole, phase, epoch } }
    }
    const demand = support(s, A, D)
    return demand.ok ? { ok: true, balance, decide } : { ...demand, balance }
}
