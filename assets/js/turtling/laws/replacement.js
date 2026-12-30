import { kindOf, guardsOf, boundsOf } from "./expression.js"
import { finite3 } from "./vec3.js"
import { toSpace } from "../space.js"
import { valueKey } from '../mafs/value.js'
import { methodEpoch } from './authority.js'
import { AUTHORED, addressShape, symmetricOf, normalizeExpression, isLiveInput, inputFrames, payloadOf, withPayload, nativePlacement, placementTerm, samePlacementFrame, indexByIdentities } from "./authored.js"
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


function freezeValue(input) {
    const copy = { ...input }
    const value = Object.hasOwn(copy, 'value') ? copy.value : input.value
    if (Array.isArray(value)) copy.value = Object.freeze([...value])
    return copy
}

function frozenTerm(raw) {
    if (raw == null) return null
    const term = freezeValue(raw)
    const references = Object.hasOwn(term, 'references') ? term.references : raw.references
    if (Array.isArray(references)) {
        const refs = []
        for (let i = 0, n = references.length; i < n; i++) {
            const ref = references[i]
            refs.push(ref != null && typeof ref === 'object' && !Array.isArray(ref)
                ? Object.freeze(freezeValue(ref)) : ref)
        }
        term.references = Object.freeze(refs)
    }
    return Object.freeze(term)
}

export function bindLaw({ feature, endpoints, scope, frame, predicate, owner = null, axis = null, op, guards = null, bounds = null, sourceIds = [], witnesses = [], source = null, expression = null, cue = null }) {

    const raw = expression ?? normalizeExpression(feature, { endpoints, frame, axis, op, predicate, source })
    const term = frozenTerm(raw)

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

const placements = new WeakSet()
export const ownedPlacement = law => placements.has(law)

function ownPlacement(row) {
    placements.add(row)
    return Object.freeze(row)
}

function finiteValue(feature, value) {
    return feature === 'position' ? finite3(value) : Number.isFinite(value)
}

export function positionSample(law) {
    return placements.has(law) && law.feature === 'position' ? law.expression : null
}

export function fixedPosition(law) {
    return positionSample(law)?.references[0] ?? null
}

export function bindDeclaration(binding) {
    const feature = Object.getOwnPropertyDescriptor(binding, 'feature')?.value
    if (!nativePlacement(feature)) return bindLaw(binding)
    const epoch = methodEpoch
    const law = bindLaw(binding)
    const row = canonicalRow(law, law.address)
    const term = row.expression
    if (row.feature !== feature || methodEpoch !== epoch || term?.type !== feature ||
        !Object.hasOwn(term, 'type') || !Object.hasOwn(term, 'references') || !Object.hasOwn(term, 'value') ||
        !Array.isArray(term.references) || term.references.length !== 1 || !isLiveInput(term.references[0]) ||
        row.endpoints.length !== 1 || row.endpoints[0] !== term.references[0] ||
        !isLiveInput(row.scope) || !isLiveInput(row.frame) || !finiteValue(feature, term.value) ||
        (row.axis != null && typeof row.axis !== 'string') || (term.op != null && typeof term.op !== 'string') ||
        row.predicate !== term.value || row.address !== addressOf({ ...row, address: null })) return law
    return ownPlacement(row)
}

function revisionSources(law, frames) {
    const prior = law.sourceIds
    if (!frames || (!placements.has(law) && prior != null)) return prior
    if (prior?.length === frames.length + 1 && prior[0] === law.endpoints[0] &&
        frames.every((frame, i) => prior[i + 1] === frame.id)) return prior
    return Object.freeze([...new Set([...law.endpoints, ...frames.map(frame => frame.id)])])
}

export function reviseLaw(law, value, frames) {
    const epoch = methodEpoch
    const shared = placements.has(law) && nativePlacement(law.feature, true)
    const expression = withPayload(law.expression, value)
    if (!expression) return null
    const sourceIds = revisionSources(law, frames)
    if (!shared) return bindDeclaration({ ...law, sourceIds, expression })
    const predicate = Array.isArray(value) ? Object.freeze([...value]) : value
    expression.value = predicate
    if (epoch !== methodEpoch || !finiteValue(law.feature, predicate)) return bindLaw({ ...law, sourceIds, expression })
    return ownPlacement({ ...law, sourceIds, predicate, expression: Object.freeze(expression) })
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

export function* pendingPlacements(target, world) {
    if (!world.readouts?.producerKeys) return
    for (const driver of placementDrivers(target, world)) {
        const { law, raw } = driver
        const agrees = law.feature === 'position' ? AUTHORED.position.agrees(law.predicate, toSpace(raw)) : raw === law.predicate
        if (!agrees) yield driver
    }
}

export const awaitingPlacement = (target, world) =>
    world.readouts?.isDriven?.(target) !== false && !pendingPlacements(target, world).next().done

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

const PRESERVE = new Set(["owner", "source", "use", "live", "cue"])
const isForeignEntity = (value) => value != null && typeof value === "object" &&
    (typeof value.id === "number" || typeof value.id === "string") &&
    (value.transform !== undefined || value.children !== undefined ||
        (value.parent !== undefined && value.name !== undefined))

function snapshotPayload(value, seen, key) {
    if (value === null || typeof value !== "object") return value
    if (PRESERVE.has(key)) return value
    if (key === "frame" && typeof value === "object") return value
    if (isForeignEntity(value)) return value
    if (seen.has(value)) return seen.get(value)
    if (Array.isArray(value)) {
        const out = []
        seen.set(value, out)
        for (let i = 0; i < value.length; i++) out.push(snapshotPayload(value[i], seen, null))
        return Object.freeze(out)
    }
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return value
    const out = {}
    seen.set(value, out)
    for (const key of Object.keys(value)) {
        const desc = Object.getOwnPropertyDescriptor(value, key)
        if (desc.get || desc.set) {
            Object.defineProperty(out, key, { get: desc.get, set: desc.set, enumerable: true, configurable: true })
        } else {
            out[key] = PRESERVE.has(key) ? desc.value : snapshotPayload(desc.value, seen, key)
        }
    }
    return Object.freeze(out)
}

function canonicalRow(law, key) {
    if (placements.has(law)) return ownPlacement({ ...law })
    const seen = new WeakMap()
    const row = {}
    for (const name of Object.keys(law)) {
        if (name === "address") continue
        const desc = Object.getOwnPropertyDescriptor(law, name)
        if (desc.get || desc.set) {
            Object.defineProperty(row, name, { get: desc.get, set: desc.set, enumerable: true, configurable: true })
            continue
        }
        row[name] = PRESERVE.has(name) ? desc.value
            : name === "frame" && typeof desc.value === "object" ? desc.value
                : snapshotPayload(desc.value, seen, name)
    }
    row.address = key
    return Object.freeze(row)
}

const EMPTY = Object.freeze([])
const idsOf = (law, selector, cache) => {
    if (!law) return EMPTY
    if (placements.has(law)) return law.endpoints
    let ids = cache.get(law)
    if (!ids) {
        ids = Object.freeze([...new Set(selector(law))])
        cache.set(law, ids)
    }
    return ids
}

const endpointIds = (law) => Array.isArray(law.endpoints) ? law.endpoints : []
const incidentIds = (law) => [
    ...endpointIds(law),
    ...((Array.isArray(law.expression?.references) ? law.expression.references : []).filter(ref => typeof ref === "number")),
]

function offsets(layout) {
    if (!layout.offsets) {
        const index = new Map()
        for (let i = 0; i < layout.keys.length; i++) index.set(layout.keys[i], i)
        layout.offsets = index
    }
    return layout.offsets
}

function bucketSnapshot(layout, pages) {
    const { keys, width } = layout
    const at = i => pages[Math.floor(i / width)][i % width]
    function* entries() {
        for (let i = 0; i < keys.length; i++) yield [keys[i], at(i)]
    }
    const view = Object.freeze({
        size: keys.length,
        get(id) {
            const i = offsets(layout).get(id)
            return i === undefined ? undefined : at(i)
        },
        has: id => offsets(layout).has(id),
        keys: () => keys.values(),
        *values() { for (const page of pages) yield* page },
        entries,
        [Symbol.iterator]: entries,
        forEach(fn, receiver) {
            if (typeof fn !== 'function') throw new TypeError('expected a callback')
            for (let i = 0; i < keys.length; i++) Reflect.apply(fn, receiver, [at(i), keys[i], view])
        },
    })
    return view
}

function createIndex(selector) {
    const cache = new WeakMap()
    const buckets = new Map()
    let layout, pages, view

    const insert = (list, law, ord, orderOf) => {
        if (!list.length || orderOf(list.at(-1)) < ord) return [...list, law]
        let lo = 0, hi = list.length
        while (lo < hi) {
            const mid = (lo + hi) >> 1
            if (orderOf(list[mid]) < ord) lo = mid + 1
            else hi = mid
        }
        return list.toSpliced(lo, 0, law)
    }
    const put = (id, list) => {
        if (!list.length || !buckets.has(id)) layout = pages = null
        else if (layout) pages[Math.floor(offsets(layout).get(id) / layout.width)] = null
        if (list.length) buckets.set(id, Object.freeze(list))
        else buckets.delete(id)
        view = null
    }

    return {
        get: id => buckets.get(id),
        update(oldRow, newRow, ord, orderOf) {
            const oldIds = idsOf(oldRow, selector, cache)
            const newIds = idsOf(newRow, selector, cache)
            if (oldIds !== newIds && oldIds.length) {
                const keep = new Set(newIds)
                for (const id of oldIds) {
                    if (keep.has(id)) continue
                    const list = buckets.get(id) ?? EMPTY
                    const at = list.indexOf(oldRow)
                    if (at >= 0) put(id, list.toSpliced(at, 1))
                }
            }
            for (const id of newIds) {
                const list = buckets.get(id) ?? EMPTY
                const at = oldRow ? list.indexOf(oldRow) : -1
                put(id, at < 0 ? insert(list, newRow, ord, orderOf) : list.with(at, newRow))
            }
        },
        snapshot() {
            if (view) return view
            layout ??= { keys: [...buckets.keys()], width: Math.ceil(Math.sqrt(buckets.size)) }
            const { keys, width } = layout
            pages ??= []
            for (let i = 0, p = 0; i < keys.length; i += width, p++)
                pages[p] ??= keys.slice(i, i + width).map(id => buckets.get(id))
            return view = bucketSnapshot(layout, pages.slice())
        },
    }
}

const incidentMap = list => indexByIdentities(list, incidentIds)

export function activeLawIndex(active, kind) {
    return activeIndexCache.get(active)?.[kind] ?? null
}

export function incidentLaws(laws, id) {
    if (typeof laws?.incidentAt === 'function') return laws.incidentAt(id) ?? []
    if (laws && typeof laws === "object" && typeof laws.incidentSnapshot === "function") {
        return laws.incidentSnapshot().get(id) ?? []
    }
    if (Array.isArray(laws)) {
        if (!Object.isFrozen(laws)) return incidentMap(laws).get(id) ?? []
        const indexed = activeLawIndex(laws, "incident")
        if (indexed) return indexed.get(id) ?? []
        let cached = frozenIncidentCache.get(laws)
        if (!cached) {
            cached = incidentMap(laws)
            frozenIncidentCache.set(laws, cached)
        }
        return cached.get(id) ?? []
    }
    if (laws && typeof laws === "object" && typeof laws.active === "function") {
        const version = laws.version
        if (typeof version !== "number") return incidentMap(laws.active()).get(id) ?? []
        let entry = incidentCache.get(laws)
        if (!entry || entry.version !== version) {
            entry = { version, byId: incidentMap(laws.active()) }
            incidentCache.set(laws, entry)
        }
        return entry.byId.get(id) ?? []
    }
    return incidentMap(laws ?? []).get(id) ?? []
}
const incidentCache = new WeakMap()
const frozenIncidentCache = new WeakMap()
const activeIndexCache = new WeakMap()
export function createLawStore({ onChange } = {}) {
    const byAddress = new Map()
    const orderByAddress = new Map()
    const owners = new Map()
    const endpoints = createIndex(endpointIds)
    const incidenceIndex = createIndex(incidentIds)
    const indexes = [endpoints, incidenceIndex]
    let version = 0
    let nextOrder = 0
    let activeCache = null

    const orderOf = (law) => orderByAddress.get(law.address) ?? Infinity
    const ownerAdd = (owner, key) => {
        let keys = owners.get(owner)
        if (!keys) owners.set(owner, keys = new Set())
        keys.add(key)
    }
    const ownerRemove = (owner, key) => {
        const keys = owners.get(owner)
        if (!keys) return
        keys.delete(key)
        if (!keys.size) owners.delete(owner)
    }
    const addressOwnedBy = (owner) => {
        const keys = owners.get(owner)
        if (!keys?.size) return null
        let best = null, bestOrder = Infinity
        for (const key of keys) {
            const ord = orderByAddress.get(key)
            if (ord !== undefined && ord < bestOrder) { best = key; bestOrder = ord }
        }
        return best
    }
    const finish = address => {
        version++
        activeCache = null
        onChange?.(address)
    }

    const write = (key, row) => {
        const old = byAddress.get(key)
        if (!old && !row) return
        if (!old || !row || old.owner !== row.owner) {
            if (old) ownerRemove(old.owner, key)
            if (row) ownerAdd(row.owner, key)
        }

        const ord = old ? orderByAddress.get(key) : nextOrder++
        if (row) {
            byAddress.set(key, row)
            if (!old) orderByAddress.set(key, ord)
        } else {
            byAddress.delete(key)
            orderByAddress.delete(key)
        }
        for (const index of indexes) index.update(old, row, ord, orderOf)
    }
    const removeKeys = keys => {
        if (!keys.length) return "noop"
        for (const key of keys) write(key, null)
        finish()
        return "retracted"
    }
    const removeWhere = (predicate) => {
        const keys = []
        for (const [key, law] of byAddress) if (predicate(law)) keys.push(key)
        return removeKeys(keys)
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
            write(key, canonicalRow(law, key))
            finish(key)
            return key
        },

        applyAll(laws) {
            if (!laws.length) return []
            const records = laws.map(law => {
                const key = addressOf(law)
                return [key, canonicalRow(law, key)]
            })
            for (const [key, row] of records) write(key, row)
            finish()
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
                const nextKey = addressOf(nextLaw)
                nextEntries.push([nextKey, canonicalRow(nextLaw, nextKey)])
            }
            const nextKeys = new Set()
            for (const [nextKey] of nextEntries) {
                if (nextKeys.has(nextKey)) return false
                if (byAddress.has(nextKey) && !oldKeys.has(nextKey)) return false
                nextKeys.add(nextKey)
            }
            for (const key of oldKeys) write(key, null)
            for (const [key, row] of nextEntries) write(key, row)
            finish()
            return true
        },

        edit(owner, law) {
            const owned = addressOwnedBy(owner)
            if (owned === null) return 'future'
            if (owned !== addressOf(law)) return 'fresh-play'
            write(owned, canonicalRow({ ...law, owner }, owned))
            finish()
            return 'revised'
        },

        retract(owner) {
            const keys = owners.get(owner)
            if (!keys?.size) return 'noop'
            return removeKeys([...keys])
        },

        retractScope(scopeId) { return removeWhere((law) => law.scope === scopeId) },

        retractIdentities(frameIds) { return retractIdentities(frameIds) },
        retractIdentity(frameId) { return retractIdentities([frameId]) },

        ownerOf(address) { return byAddress.get(address)?.owner ?? null },
        lawAt(address) { return byAddress.get(address) ?? null },

        count() { return byAddress.size },
        active() {
            if (activeCache === null) {
                activeCache = Object.freeze([...byAddress.values()])
                activeIndexCache.set(activeCache, { endpoint: endpoints.snapshot(), incident: incidenceIndex.snapshot() })
            }
            return activeCache
        },
        endpointSnapshot() { return endpoints.snapshot() },
        incidentSnapshot() { return incidenceIndex.snapshot() },
        incidentAt: incidenceIndex.get,
        clear() {
            if (byAddress.size === 0) return
            removeKeys([...byAddress.keys()])
        },
    }
}
