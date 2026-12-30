import { SE3 } from '../se3.js'
import { toWorldPose, toWorldPoint } from '../localize.js'
import { actionBetween, interpretAction } from './action.js'
import { positionPose } from './candidate.js'

export function foldActions(fold, registry, world) {
    const { ring, rail } = fold
    const poseAt = (id, at) => positionPose(world, registry.get(id), at)
    const basisAt = (id, at) => toWorldPose(world.transform(registry.get(id)), poseAt(id, at))

    function apply(id, action, state, opposite = false) {
        if (!action || !state) return state
        const at = state.get(id)
        const wish = interpretAction(action, fold.locus(id), at, basisAt(id, at))
        return wish.ok ? fold.project(id, wish.at, state.get(ring), opposite) : null
    }

    function picture(origin, inputs) {
        const slide = inputs.get(ring)?.slide
        const [a,b] = slide === 'first' ? [rail, ring] : [ring, rail]
        const start = fold.pair(origin)
        const first = apply(a, inputs.get(a), start)
        const both = apply(b, inputs.get(b), first, slide === 'opposite')
        if (!both) return null
        const bases = new Map()
        for (const id of inputs.keys()) {
            const alone = id === a ? apply(b, inputs.get(b), start) : first
            if (!alone) return null
            const base = SE3.snapshot(poseAt(id, alone.get(id)))
            const saved = Object.freeze({ ring, rail, source: fold.phase(origin),
                without: fold.phase(alone.get(ring)), opposite: slide === 'opposite' })
            bases.set(id, Object.freeze({ ...base, fold: saved }))
        }
        return { both, bases }
    }

    function change(frame, verdict, reset, before) {
        const id = frame.id, other = id === ring ? rail : ring
        const saved = fold.baseline(frame) ?? fold.baseline(registry.get(other))
        const origin = saved ? fold.point(saved.source) : world.read(registry.get(ring), null).position
        const alone = apply(other, before.get(other), fold.pair(origin))
        if (!alone) return null
        const inputs = new Map(before)
        const from = alone.get(id)
        const accepted = toWorldPoint(world.transform(frame), verdict.pose.position)
        const action = reset ? null : actionBetween(fold.locus(id), from, accepted, basisAt(id, from))
        if (action) inputs.set(id, action)
        else inputs.delete(id)

        const turn = inputs.get(ring)
        if (turn) {
            let slide
            if (inputs.has(rail) && id === ring) slide = 'first'
            if (inputs.has(rail) && id === rail) {
                const member = verdict.component.find(e => e.frame.id === ring)
                if (!member) return null
                const at = toWorldPoint(world.transform(member.frame), member.pose.position)
                const prior = fold.atPole(at) ? world.read(member.frame, null).position : at
                if (fold.sheet(prior) !== fold.sheet(alone.get(ring))) slide = 'opposite'
            }
            inputs.set(ring, { kind: 'circle', phaseVector: turn.phaseVector, ...(slide ? { slide } : {}) })
        }
        const result = picture(origin, inputs)
        return result && { inputs, bases: result.bases }
    }

    return { picture, change }
}
