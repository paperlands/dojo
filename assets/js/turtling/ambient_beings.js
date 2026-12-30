import { worldFlow } from './profile/world_flow.js'
import { Versor } from "./mafs/versors.js"
import { SE3, SO3 } from "./se3.js"

const NAME = /^[A-Za-z_][\w-]*$/
const RESERVED_NAMES = new Set(["world", "origin"])

const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)

const validRotation = (r) => r != null &&
    Number.isFinite(r.w) && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.z)

const identicalPose = (a, b) => a && b &&
    a.position[0] === b.position[0] && a.position[1] === b.position[1] && a.position[2] === b.position[2] &&
    SO3.eq(a.rotation, b.rotation)

const sameShallow = (a, b) => {
    if (a === b) return true
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false
    const ak = Object.keys(a)
    const bk = Object.keys(b)
    if (ak.length !== bk.length) return false
    return ak.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]))
}

const mergeDescriptor = (current, next) => {
    if (next == null) return current
    return {
        ...current,
        ...(next.detail !== undefined ? { detail: next.detail } : {}),
        ...(next.spatial !== undefined ? { spatial: Boolean(next.spatial) } : {}),
        ...(next.spawn !== undefined ? { spawn: next.spawn !== false } : {}),
        ...(next.facets !== undefined ? { facets: next.facets } : {}),
        ...(next.facetMeta !== undefined ? { facetMeta: next.facetMeta } : {}),
        ...(next.readout !== undefined ? { readout: next.readout } : {}),
        ...(next.sync !== undefined ? { sync: next.sync } : {}),
    }
}

const applyDescriptor = (frame, descriptor) => {
    frame.facets = descriptor.facets ?? null
    frame.ambientSpawn = descriptor.spawn !== false
}

export function formatAmbientSnapshot(name, descriptor, state) {
    const present = state?.present === true && finite3(state?.position) && validRotation(state?.rotation)
    const desc = descriptor ?? {}
    return Object.freeze({
        name,
        detail: desc.detail ?? "ambient",
        spatial: desc.spatial === true,
        spawn: desc.spawn !== false,
        present,
        position: present ? Object.freeze([state.position[0], state.position[1], state.position[2]]) : null,
        rotation: present ? state.rotation : null,
        delegate: present ? (state.delegate ?? state.delegateName ?? null) : null,
        extra: present ? (state.extra ?? null) : null,
        facets: desc.facets ?? null,
        facetMeta: desc.facetMeta ?? null,
        readout: desc.readout ?? null,
    })
}

export function createAmbientStore({
    command = fn => fn,
    onPresence,
    beforeSample,
    observesName = () => false,
    root,
    registry,
    frameOpts,
    createFrame,
    metaRoot,
    bumpTree,
    wake,
    retire,
    findFrame,
    isLiveBeing,
}) {
    const entries = new Map()
    let consultations = 0

    function get(name) {
        const entry = entries.get(name)
        if (entry) consultations++
        return entry ?? null
    }

    const noted = (entry, from = null) => {
        onPresence?.()
        worldFlow(root)?.experience?.ambient(entry.frame, entry.observed)
        if (!entry.observed) return
        bumpTree(root)
        wake(entry.frame, from)
    }

    const resolveDelegate = (frame, raw, fallbackName = null) => {
        const named = typeof raw === "string" ? raw
            : typeof fallbackName === "string" ? fallbackName
                : typeof raw?.name === "string" ? raw.name : null
        let found = null
        if (isLiveBeing(raw, registry)) found = raw
        else if (isLiveBeing(raw?.frame, registry)) found = raw.frame
        else if (typeof raw === "string") found = findFrame(root, raw, "world")
        else if (typeof raw?.name === "string") found = findFrame(root, raw.name, "world")
        else if (typeof fallbackName === "string") found = findFrame(root, fallbackName, "world")
        if (!isLiveBeing(found, registry) || found === frame) found = null
        const name = found?.name ?? (named === frame.name ? null : named)
        return { frame: found, name: name ?? null }
    }

    const delegateOf = (frame) => {
        if (!frame?.isAmbient) return null
        consultations++
        return resolveDelegate(frame, frame.delegate, frame.delegateName).frame
    }

    const handle = (entry) => Object.freeze({
        name: entry.name,
        frame: entry.frame,
        update(stateOrFalse, descriptor = null) {
            return entries.get(entry.name) === entry && store.update(entry.name, stateOrFalse, descriptor)
        },
        read() {
            return entries.get(entry.name) === entry ? read(entry.name) : false
        },
        unmount() {
            return entries.get(entry.name) === entry && store.unmount(entry.name)
        },
    })

    const mount = (name, descriptor = {}) => {
        if (typeof name !== "string" || !NAME.test(name) || RESERVED_NAMES.has(name)) {
            throw new Error(`invalid ambient name: ${String(name)}`)
        }
        const held = entries.get(name)
        if (held) {
            held.descriptor = mergeDescriptor(held.descriptor, descriptor)
            applyDescriptor(held.frame, held.descriptor)
            return handle(held)
        }
        const frame = createFrame(name, metaRoot(), frameOpts)
        frame.parent = root
        frame.origin = SE3.identity()
        frame.done = true
        frame.isAmbient = true
        frame.present = false
        frame.delegate = null
        frame.delegateName = null
        frame.extra = null
        frame.facets = null
        frame.ambientSpawn = true
        const entry = {
            name,
            frame,
            descriptor: mergeDescriptor({}, descriptor ?? {}),
            observed: observesName(name),
        }
        applyDescriptor(frame, entry.descriptor)
        entries.set(name, entry)
        if (entry.observed) noted(entry)
        return handle(entry)
    }

    const update = (name, stateOrFalse, descriptor = null) => {
        let entry = entries.get(name)
        if (!entry) {
            mount(name, descriptor ?? {})
            entry = entries.get(name)
        } else if (descriptor != null) {
            entry.descriptor = mergeDescriptor(entry.descriptor, descriptor)
            applyDescriptor(entry.frame, entry.descriptor)
        }
        const frame = entry.frame
        if (stateOrFalse === false || stateOrFalse == null || stateOrFalse.present === false) {
            if (!frame.present) return false
            beforeSample?.(frame, false)
            frame.present = false
            frame.delegate = null
            frame.delegateName = null
            frame.extra = null
            registry.delete(frame.id)
            noted(entry)
            return true
        }
        const position = stateOrFalse.position
        const rotation = stateOrFalse.rotation
        if (!finite3(position) || !validRotation(rotation)) return false
        const nextPose = {
            position: Object.freeze([position[0], position[1], position[2]]),
            rotation: Versor.raw(rotation.w, rotation.x, rotation.y, rotation.z),
        }
        const nextExtra = stateOrFalse.extra == null ? null : Object.freeze({ ...stateOrFalse.extra })
        const delegate = resolveDelegate(frame, stateOrFalse.delegate, stateOrFalse.delegateName)
        if (frame.present && frame.delegate === delegate.frame &&
            frame.delegateName === delegate.name &&
            identicalPose(frame.transform.deref(), nextPose) &&
            sameShallow(frame.extra, nextExtra)) return false
        const from = frame.present && frame.delegate === delegate.frame && frame.delegateName === delegate.name
            ? frame.transform.deref().position : null
        beforeSample?.(frame, true)
        frame.present = true
        frame.delegate = delegate.frame
        frame.delegateName = delegate.name
        frame.extra = nextExtra
        frame.transform.swap(() => nextPose)
        registry.set(frame.id, frame)
        noted(entry, from)
        return true
    }

    const read = (name) => {
        const entry = get(name)
        if (!entry || !entry.frame.present) return false
        const pose = entry.frame.transform.deref()
        return Object.freeze({
            name: entry.name,
            present: true,
            position: Object.freeze([pose.position[0], pose.position[1], pose.position[2]]),
            rotation: pose.rotation,
            delegate: entry.frame.delegate?.name ?? entry.frame.delegateName ?? null,
            extra: entry.frame.extra,
        })
    }

    const snapshot = () => Object.freeze([...entries.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((entry) => {
            const frame = entry.frame
            const pose = frame.present ? frame.transform.deref() : null
            return formatAmbientSnapshot(entry.name, entry.descriptor, frame.present ? {
                present: true,
                position: pose.position,
                rotation: pose.rotation,
                delegate: frame.delegate?.name ?? frame.delegateName ?? null,
                extra: frame.extra,
            } : null)
        }))

    const unmount = (name) => {
        const entry = entries.get(name)
        if (!entry) return false
        const frame = entry.frame
        const present = frame.present
        if (present) {
            beforeSample?.(frame, false)
            frame.present = false
            frame.delegate = null
            frame.delegateName = null
            frame.extra = null
            registry.delete(frame.id)
        }
        entries.delete(name)
        if (present || entry.observed) noted(entry)
        retire?.(frame)
        return true
    }

    const observe = (name) => {
        const entry = get(name)
        if (!entry) return null
        entry.observed = true
        return entry.frame
    }

    const forEachPresent = (fn) => {
        for (const entry of entries.values()) {
            if (!entry.frame.present) continue
            consultations++
            fn(entry.frame)
        }
    }

    const list = () => Object.freeze([...entries.keys()].sort())
    const isObserved = (name) => entries.get(name)?.observed === true

    const store = Object.freeze({
        get consultations() { return consultations },
        mount: command(mount, null),
        unmount: command(unmount),
        update: command(update),
        read,
        list,
        snapshot,
        isObserved,
        observe,
        delegateOf,
        forEachPresent,
        get,
    })
    root._ambients = store
    return store
}
