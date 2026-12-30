import { AUTHORED, bindWorld, makeAffineTerm } from '../../../assets/js/turtling/laws/authored.js'
import { bindLaw } from '../../../assets/js/turtling/laws/replacement.js'
import { checkAffineCombination } from '../../../assets/js/turtling/laws/affine_proof.js'
import { parseProgram } from '../../../assets/js/turtling/parse.js'
import { finite3 } from '../../../assets/js/turtling/laws/vec3.js'
import { snapshotFact } from '../../../assets/js/turtling/observation.js'
import { frameWorldTransform } from '../../../assets/js/turtling/scheduler.js'

// The caller binds role identities once per round. Never resolve them by name again.
export function captureCut(scheduler, roles) {
    const instant = scheduler.lastTickTime, revision = scheduler.motionRevision
    if (!scheduler.isSettledThrough(instant)) return { status: 'unknown', reason: 'the figure has not settled' }
    const points = []
    for (const [role, frame] of Object.entries(roles)) {
        if (!frame || scheduler.registry.get(frame.id) !== frame || frame.error || frame.unresolved) {
            return { status: 'unknown', reason: `${role} is missing, retired, or unresolved` }
        }
        const position = frameWorldTransform(frame).position
        if (!finite3(position)) return { status: 'unknown', reason: `${role} has no finite position` }
        points.push({ role, id: frame.id, position })
    }
    return snapshotFact({ status: 'captured', instant, revision, points })
}

export function readEquality(text, cut) {
    const rows = parseProgram(text)
    const [node] = rows
    if (cut.status !== 'captured' || rows.length !== 1 || node.type !== 'Law' || node.value !== 'affine' ||
        node.meta.factors?.length) throw Error('Expected one static affine equality on a captured paper')
    const { subjects, weights, sections } = node.meta
    const ids = new Map(cut.points.map(({role,id}) => [role,id]))
    const refs = subjects.map(name => {
        if (!ids.has(name)) throw Error('Unknown point: ' + name)
        return ids.get(name)
    })
    const expression = makeAffineTerm(refs, weights, text, sections)
    return bindLaw({feature:'affine', expression, owner:node.span})
}

export function minimalChoices(byMask) {
    const masks = [...byMask.keys()]
    return masks.filter(m => !masks.some(n => n!==m && (m & n)===n)).map(m => byMask.get(m))
}

export function signedSupports(goal, premises) {
    if (premises.length > 4) throw Error('At most four premises on this paper')
    const found = new Map()
    for (const scale of [1,2]) for (let n = 0; n < 3 ** premises.length; n++) {
        const weights = premises.map((_,i) => [0,1,-1][Math.floor(n / 3 ** i) % 3])
        const mask = weights.reduce((m,w,i) => w ? m | 1<<i : m,0)
        if (found.has(mask)) continue
        if (checkAffineCombination(goal,premises,{weights,scale}).status==='derived')
            found.set(mask,{ weights, scale })
    }
    return minimalChoices(found)
}

export function measureAtCut(cut, law) {
    if (cut.status !== 'captured') return cut
    const points = new Map(cut.points.map(point => [point.id, point]))
    const ctx = bindWorld(id => points.get(id), { live: point => point, placement: () => null })
    const result = AUTHORED[law?.feature]?.measure?.(law, ctx)
    if (result?.status === 'valid') return { status: 'holds' }
    if (result?.status === 'violation') return { status: 'misses', residual: result.residual }
    return { status: 'unknown', reason: result?.reason ?? 'this rule cannot be measured at this cut' }
}
