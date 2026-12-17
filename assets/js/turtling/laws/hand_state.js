import { SE3, SO3 } from "../se3.js"
import { toLocalPose, toWorldPose, toLocalPoint, toWorldPoint } from "../localize.js"
import { freePoint } from "./batch.js"
import { pointQuery } from "./authored.js"
import { lawContext } from "./candidate.js"
import { meetAll, nearest } from "./meet.js"
import { actionBetween, interpretAction, copyAction } from "./action.js"

const identicalPosition = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
const bodyless = frame => frame.isPlace === true && frame.generator == null && frame.actorState == null

export function createHandState(registry, world) {
    const actions = new Map()
    const offered = new Map()
    let root = null
    const slots = new WeakMap()

    const slotOf = frame => {
        if (slots.has(frame)) return slots.get(frame)
        const path = []
        let node = frame
        while (node.parent?.parent) {
            if (node.parent.children.get(node.name) !== node) return null
            path.unshift(node.name)
            node = node.parent
        }
        const entry = node.parent && [...node.parent.children].find(([, child]) => child === node)
        if (!entry) return null
        root = node.parent
        const slot = JSON.stringify([entry[0], ...path])
        slots.set(frame, slot)
        return slot
    }
    const within = (key, scope) => key === scope || key.startsWith(`${scope.slice(0, -1)},`)

    const effective = (slot) => actions.has(slot) ? actions.get(slot) : offered.get(slot)

    const shouldPrune = ([key, ...names]) => {
        let node = root?.children.get(key)
        if (!node) return true
        for (const name of names) {
            const next = node.children.get(name)
            if (!next) return node.done === true && node.error == null && node.unresolved == null
            node = next
        }
        return registry.get(node.id) !== node || !bodyless(node)
    }
    const locusOf = (frame, laws, overrides) => {
        const q = pointQuery(frame.id, laws, lawContext(registry, overrides, world, { writerId: frame.id }))
        return q.complete ? meetAll(q.sets) : null
    }
    const home = frame => frame.handBase ?? frame.transform.deref()

    const eligible = entry => bodyless(entry.frame) && !(entry.stated && entry.ref !== 'world')

    function prepare(poses, laws) {
        if (!actions.size && !offered.size) return poses

        const slots = poses.map(entry => eligible(entry) ? slotOf(entry.frame) : null)
        if (!slots.some((slot) => slot !== null && effective(slot) != null)) return poses

        const sampled = poses.map((entry) => {
            const placement = world.transform(entry.frame)
            const pose = entry.stated && entry.ref === 'world' ? toLocalPose(placement, entry.pose) : entry.pose
            return { entry, placement, pose }
        })
        const overrides = new Map(sampled.map(({ entry, pose }) => [entry.frame, pose]))
        return sampled.map(({ entry, placement, pose }, i) => {
            if (slots[i] === null) return entry
            const action = effective(slots[i])
            if (action === undefined || action === null) return entry
            const basis = toWorldPose(placement, pose)
            const base = basis.position
            const locus = locusOf(entry.frame, laws, overrides)
            const wish = locus && interpretAction(action, locus, base, basis)
            const projected = wish?.ok && nearest(locus, wish.at, { keep: base })
            const placed = projected?.ok
                ? { rotation: pose.rotation, position: toLocalPoint(placement, projected.at) }
                : pose

            const handOutcome = {
                kind: action.kind,
                interpreted: wish?.ok === true,
                projected: projected?.ok === true,
                dormant: projected?.ok !== true,
                reason: wish?.ok ? (projected?.ok ? null : 'unrealized') : (wish?.reason ?? 'locus'),
            }
            return entry.stated
                ? { ...entry, pose: toWorldPose(placement, placed), handBaseWorld: basis, handOutcome }
                : { ...entry, pose: placed, handBase: SE3.clone(pose), handOutcome }
        })
    }

    return {
        get size() { return actions.size + offered.size },
        home,
        prepare,

        selectionWorld(...subjects) {
            if (!subjects.some(f => f?.handBase)) return world
            const bases = new Map()
            for (const frame of subjects) {
                if (frame?.handBase && bodyless(frame)) bases.set(frame, frame.handBase)
            }
            if (!bases.size) return world
            return { ...world, read: (f, overrides) => world.read(f,
                bases.has(f) && !overrides?.has(f) ? (overrides ? new Map([...bases, ...overrides]) : bases) : overrides) }
        },

        hasInput(frame) {
            if (!frame || (!actions.size && !offered.size) || !bodyless(frame) || !frame.handBase) return false
            const slot = slotOf(frame)
            return slot !== null && effective(slot) != null
        },
        seed(frame) {
            if ((!actions.size && !offered.size) || !bodyless(frame)) return
            const slot = slotOf(frame)
            if (slot === null || effective(slot) == null) return
            const [entry] = prepare([{ frame, pose: frame.transform.deref() }], [])
            frame.handBase = { ...entry.handBase, provisional: true }
            frame.transform.swap(() => ({ rotation: SO3.canonical(entry.pose.rotation), position: entry.pose.position }))
        },

        acceptance(request, verdict, laws, domain = null) {
            const { frame, reset = false } = request
            if (!freePoint(frame) || !frame.address) return null
            const current = frame.transform.deref(), base = home(frame)
            if (!reset && identicalPosition(current.position, verdict.pose.position)) return null
            const placement = world.transform(frame)
            const basis = toWorldPose(placement, base)
            const locus = domain ?? locusOf(frame, laws,
                new Map([[frame, verdict.pose], ...verdict.component.map(e => [e.frame, e.pose])]))
            const accepted = toWorldPoint(placement, verdict.pose.position)

            const identity = !reset && locus != null && identicalPosition(basis.position, accepted)
            const action = reset || !locus || identity ? null : actionBetween(locus, basis.position, accepted, basis)
            const slot = slotOf(frame)

            if (slot === null) return action && !reset ? { retention: "unsupported-route" } : null

            if (!action && !reset && !identity && !frame.handBase) return null
            return {
                install: () => {
                    if (action) {
                        actions.set(slot, action)
                        frame.handBase = SE3.clone(base)
                    } else if (reset || identity) {
                        actions.set(slot, null)
                        frame.handBase = null
                    } else {
                        actions.delete(slot)
                        frame.handBase = null
                    }
                },
                slot,
            }
        },
        forget(frame) {
            if (!actions.size && !offered.size) return
            const scope = slotOf(frame)
            if (scope === null) return
            for (const key of actions.keys()) if (within(key, scope)) actions.delete(key)
            for (const key of offered.keys()) if (within(key, scope)) offered.delete(key)
        },

        offerAt(key, inputs) {
            if (typeof key !== "string" || !key || !Array.isArray(inputs)) return false
            const scope = JSON.stringify([key])
            const next = []
            const seen = new Set()
            for (const entry of inputs) {
                if (!entry || !Array.isArray(entry.names) || entry.names.length === 0) return false
                if (!Array.from({ length: entry.names.length }, (_, i) => entry.names[i]).every((n) => typeof n === "string" && n.length > 0)) return false
                const action = copyAction(entry.action)
                if (!action) return false
                const slot = JSON.stringify([key, ...entry.names])
                if (seen.has(slot)) return false
                seen.add(slot)
                next.push([slot, action])
            }
            for (const slot of offered.keys()) if (within(slot, scope)) offered.delete(slot)
            for (const [slot, action] of next) offered.set(slot, action)
            return true
        },
        offer(frame, inputs) {
            const scope = slotOf(frame)
            if (scope === null) return false
            const key = JSON.parse(scope)[0]

            return root?.children.get(key) === frame ? this.offerAt(key, inputs) : false
        },

        choices(scope = null) {
            if (!actions.size && !offered.size) return []

            const keyScope = typeof scope === "string" ? scope : scope ? slotOf(scope) : null
            const prefix = keyScope ? JSON.parse(keyScope).length : 1
            if (scope && keyScope === null) return []
            const out = []
            for (const slot of new Set([...actions.keys(), ...offered.keys()])) {
                if (keyScope && !within(slot, keyScope)) continue
                const action = effective(slot)
                if (action == null) continue
                const copy = copyAction(action)
                if (!copy) continue
                const names = JSON.parse(slot).slice(prefix)
                out.push({ names, action: copy })
            }
            return out
        },

        localChoices(scope = null) {
            if (!actions.size) return []
            const keyScope = typeof scope === "string" ? scope : scope ? slotOf(scope) : null
            const prefix = keyScope ? JSON.parse(keyScope).length : 1
            if (scope && keyScope === null) return []
            const out = []
            for (const [slot, action] of actions) {
                if (keyScope && !within(slot, keyScope)) continue
                if (action != null && !copyAction(action)) continue
                out.push({
                    names: JSON.parse(slot).slice(prefix),
                    action: action == null ? null : copyAction(action),
                })
            }
            return out
        },

        prune(scope = null) {
            if (!actions.size || !root) return
            const keyScope = scope ? slotOf(scope) : null
            if (scope && keyScope === null) return
            for (const [key] of actions) {
                if (keyScope && !within(key, keyScope)) continue
                if (shouldPrune(JSON.parse(key))) actions.delete(key)
            }
        },
    }
}
