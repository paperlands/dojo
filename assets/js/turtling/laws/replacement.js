import { kindOf, guardsOf, boundsOf } from "./expression.js"
import { toSpace } from "../space.js"
import { valueKey } from '../mafs/value.js'
import { AUTHORED, addressShape, symmetricOf, normalizeExpression, isLiveInput, inputFrames, payloadOf, placementTerm, samePlacementFrame, indexByIdentities } from "./authored.js"
const FEATURES = {

    coincidence: { address: (endpoints) => [...endpoints], symmetric: true },
}

const tagged = (x) => {
    if (x === null || x === undefined) return ["nil"]
    if (typeof x === 'number') return ["num", Object.is(x, -0) ? 0 : x]
    if (typeof x === 'string') return ["str", x]
    if (x.frame !== undefined) return [x.relative ? "relative" : "framed", tagged(x.frame), (x.value ?? []).map((c) => (Object.is(c, -0) ? 0 : c))]
    if (Array.isArray(x.value)) return ["point", x.value.map((c) => (Object.is(c, -0) ? 0 : c))]
    return ["json", JSON.stringify(x, valueKey)]
}

export function addressOf(law) {
    if (law?.address) return law.address
    const { feature, endpoints = [], scope = null, frame = null } = law
    const shape = addressShape(feature) ?? FEATURES[feature]?.address
    if (!shape) throw new Error(`Unknown law feature: ${feature}`)

    const parts = shape(endpoints, law).map(tagged)
    const key = value => JSON.stringify(value, valueKey)
    const order = (a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0
    const canonical = AUTHORED[feature]?.spanSum
        ? parts.flatMap((a, i) => i % 2 ? [] : [[a, parts[i + 1]].sort(order)]).sort(order)
        : symmetricOf(feature) || FEATURES[feature]?.symmetric === true ? [...parts].sort(order) : parts
    return key([feature, canonical, tagged(scope), tagged(frame)])
}


export function bindLaw({ feature, endpoints, scope, frame, predicate, owner = null, axis = null, op, guards = null, bounds = null, sourceIds = [], witnesses = [], source = null, expression = null, cue = null }) {

    const raw = expression ?? normalizeExpression(feature, { endpoints, frame, axis, op, predicate, source })
    const freezeRef = (r) => (r != null && typeof r === 'object' && !Array.isArray(r))
        ? Object.freeze({ ...r, ...(Array.isArray(r.value) ? { value: Object.freeze([...r.value]) } : {}) })
        : r
    const term = raw == null ? null : Object.freeze({ ...raw,
        ...(Array.isArray(raw.references) ? { references: Object.freeze(raw.references.map(freezeRef)) } : {}),
        ...(Array.isArray(raw.value) ? { value: Object.freeze([...raw.value]) } : {}),
    })

    const references = Array.isArray(term?.references) ? term.references : endpoints
    const live = references.filter(isLiveInput)
    const liveEnds = AUTHORED[feature]?.inputs?.(term) ?? (AUTHORED[feature]?.spanSum ? [...new Set(live)] : live)
    const boundFrame = AUTHORED[feature]?.reference ? (term?.frame ?? frame) : frame
    const boundAxis = term?.axis ?? axis
    const boundPredicate = term == null ? predicate : (payloadOf(feature, term) ?? predicate)
    const law = { feature, relation: feature, endpoints: Object.freeze([...liveEnds]), scope,
        frame: boundFrame, predicate: boundPredicate, owner,
        ...(cue ? { cue } : {}),
        ...(boundAxis == null ? {} : { axis: boundAxis }),
        ...(term == null ? {} : { expression: term }),
        kind: kindOf(feature),
        guards: guards ?? guardsOf(feature),
        bounds: bounds ?? boundsOf(feature),
        ...(witnesses.length ? { witnesses: Object.freeze([...witnesses]) } : {}),
        sourceIds: [...new Set([...live, ...inputFrames({ expression: term }), ...sourceIds])] }
    law.address = addressOf(law)
    return law
}

export function installedDriver(law, readouts) {
    if (!law) return null
    const answer = readouts.drivenAnswer(law.scope, law.address)
    if (answer?.drives.kind !== 'place') return null
    const { spec } = answer.drives
    if (spec.owner !== law.owner || spec.observer.id !== law.scope || !law.endpoints.includes(spec.target.id)) return null
    return { law, spec, node: answer.id, raw: answer.value }
}

const priority = ({ law }) => law.feature === 'position' ? 0 : law.expression.op === '=' ? 1 : 2

function* placementDrivers(target, { laws, readouts, registry }) {
    for (const address of readouts.producerKeys(target)) {
        const law = laws.lawAt(address)
        if (!law || !placementTerm(law)) continue
        const driver = installedDriver(law, readouts)
        if (!driver || driver.spec.target !== target) continue
        if (registry && driver.spec.observer !== registry.get(law.scope)) continue
        yield driver
    }
}

export function awaitingPlacement(target, world) {
    if (!world.readouts?.producerKeys) return false
    for (const { law, raw } of placementDrivers(target, world)) {
        if (law.feature === 'position' ? !AUTHORED.position.agrees(law.predicate, toSpace(raw)) : raw !== law.predicate) return true
    }
    return false
}

export function placementGroups(target, world) {
    const drivers = [...placementDrivers(target, world)]
    const groups = []
    for (const driver of drivers.sort((a, b) => priority(a) - priority(b))) {
        const group = groups.find(([{ law }]) => samePlacementFrame(law, driver.law) &&
            (law.feature === 'position' || law.axis === driver.law.axis))
        if (group) group.push(driver)
        else groups.push([driver])
    }
    return groups
}
const incidence = new WeakMap()

export function incidentLaws(laws, id) {
    let index = incidence.get(laws)
    if (!index || index.version !== laws.version) {
        const byId = indexByIdentities(laws.active(), law => [
            ...law.endpoints,
            ...(law.expression?.references ?? []).filter(ref => typeof ref === 'number'),
        ])
        index = { version: laws.version, byId }
        incidence.set(laws, index)
    }
    return index.byId.get(id) ?? []
}

export function createLawStore() {
    const byAddress = new Map()
    let version = 0
    let activeCache = null
    let activeVersion = -1

    const changed = () => {
        version++
        activeCache = null
    }
    const addressOwnedBy = (owner) => {
        for (const [key, law] of byAddress) if (law.owner === owner) return key
        return null
    }

    const removeWhere = (predicate) => {
        let hit = false
        for (const [key, law] of byAddress) if (predicate(law)) { byAddress.delete(key); hit = true }
        if (hit) changed()
        return hit ? 'retracted' : 'noop'
    }

    const namesAny = (law, ids) => ids.has(law.scope) || ids.has(law.frame) ||
        (law.endpoints?.some((id) => ids.has(id)) ?? false) ||
        (law.sourceIds?.some((id) => ids.has(id)) ?? inputFrames(law).some((id) => ids.has(id)))

    const retractIdentities = (frameIds) => {
        const ids = frameIds instanceof Set ? frameIds : new Set(frameIds)
        return removeWhere((law) => namesAny(law, ids))
    }

    return {
        get version() { return version },

        apply(law) {
            const key = addressOf(law)
            byAddress.set(key, { ...law })
            changed()
            return key
        },

        applyAll(laws) {
            const records = laws.map(law => [addressOf(law), { ...law }])
            for (const [key, law] of records) byAddress.set(key, law)
            if (records.length) changed()
            return records.map(([key]) => key)
        },

        replaceAll(pairs) {
            if (!pairs.length) return true
            const oldKeys = new Set()
            const nextEntries = []
            for (const [oldLaw, nextLaw] of pairs) {
                const oldKey = addressOf(oldLaw)
                if (byAddress.get(oldKey) !== oldLaw || oldKeys.has(oldKey)) return false
                oldKeys.add(oldKey)
                nextEntries.push([addressOf(nextLaw), nextLaw])
            }
            const nextKeys = new Set()
            for (const [nextKey] of nextEntries) {
                if (nextKeys.has(nextKey)) return false
                if (byAddress.has(nextKey) && !oldKeys.has(nextKey)) return false
                nextKeys.add(nextKey)
            }
            for (const oldKey of oldKeys) byAddress.delete(oldKey)
            for (const [nextKey, nextLaw] of nextEntries) byAddress.set(nextKey, { ...nextLaw })
            changed()
            return true
        },

        edit(owner, law) {
            const owned = addressOwnedBy(owner)
            if (owned === null) return 'future'
            if (owned !== addressOf(law)) return 'fresh-play'
            byAddress.set(owned, { ...law, owner })
            changed()
            return 'revised'
        },


        retract(owner) { return removeWhere((law) => law.owner === owner) },

        retractScope(scopeId) { return removeWhere((law) => law.scope === scopeId) },

        retractIdentities(frameIds) { return retractIdentities(frameIds) },
        retractIdentity(frameId) { return retractIdentities([frameId]) },

        ownerOf(address) { return byAddress.get(address)?.owner ?? null },
        lawAt(address) { return byAddress.get(address) ?? null },

        count() { return byAddress.size },
        active() {
            if (activeVersion !== version) {
                activeCache = [...byAddress.entries()].map(([address, law]) => ({ address, ...law }))
                activeVersion = version
            }
            return activeCache
        },
        clear() {
            if (byAddress.size === 0) return
            byAddress.clear()
            changed()
        },
    }
}
