import { ownedFrames } from "../frame.js"
import { AUTHORED, boundReferences, boundTerm, isLiveInput } from "./authored.js"
import { lawViolation } from "./verdict.js"

const idOf = (frameOrId) => frameOrId != null && typeof frameOrId === "object"
    ? (frameOrId.id ?? frameOrId)
    : frameOrId

const valuesOf = (iterable, note = null, where = "values") => {
    if (iterable == null) return []
    if (Array.isArray(iterable) || typeof iterable[Symbol.iterator] === "function") {
        try { return [...iterable] } catch (error) { note?.(where, error); return [] }
    }
    return []
}


export function analyzeLawReads(law, registry = null) {
    const ids = new Set()
    let uncertain = false
    const add = (value) => {
        if (value == null) return
        const id = idOf(value)
        if (id != null) ids.add(id)
    }
    try {
        for (const id of law?.endpoints ?? []) add(id)
    } catch { uncertain = true }
    try {
        for (const ref of boundReferences(law) ?? []) add(ref?.id)
    } catch { uncertain = true }
    let term = null
    try { term = law?.expression ?? null } catch { uncertain = true }
    if (term && typeof term === "object") {
        let references = null
        try { references = term.references } catch { uncertain = true }
        if (Array.isArray(references)) {
            for (const ref of references) {
                try {
                    if (isLiveInput(ref)) add(ref)
                    else if (ref && typeof ref === "object" && ref.frame != null) add(ref.frame)
                } catch { uncertain = true }
            }
        }
        try { if (term.frame != null) add(term.frame) } catch { uncertain = true }
        let live = null
        try { live = term.live ?? null } catch { uncertain = true }
        if (!live) {
            try { live = boundTerm(law)?.live ?? null } catch { uncertain = true }
        }
        if (live && typeof live === "object") {
            let saw = false
            if (typeof live.readIds === "function") {
                saw = true
                try {
                    const reads = live.readIds()
                    if (Array.isArray(reads)) for (const id of reads) add(id)
                    else if (reads != null) uncertain = true
                } catch { uncertain = true }
            }
            if (typeof live.pendingReadIds === "function") {
                saw = true
                try {
                    const pending = live.pendingReadIds()
                    if (pending === "unknown") uncertain = true
                    else if (Array.isArray(pending)) for (const id of pending) add(id)
                    else if (pending != null) uncertain = true
                } catch { uncertain = true }
            }
            if (typeof live.supportIds === "function") {
                saw = true
                try {
                    const support = live.supportIds()
                    if (Array.isArray(support)) for (const id of support) add(id)
                    else if (support != null) uncertain = true
                } catch { uncertain = true }
            }
            if (Array.isArray(live.baseFactorFrames)) {
                saw = true
                for (const frame of live.baseFactorFrames) add(frame)
            }
            if (Array.isArray(live.factors)) {
                saw = true
                for (const factor of live.factors) {
                    if (!factor) { uncertain = true; continue }
                    if (typeof factor.readIds === "function") {
                        try {
                            const reads = factor.readIds()
                            if (Array.isArray(reads)) for (const id of reads) add(id)
                            else if (reads != null) uncertain = true
                        } catch { uncertain = true }
                    } else if (factor !== null) uncertain = true
                }
            }
            if (live.unprojectable === true) uncertain = true
            if (!saw) uncertain = true
        }
        const hasPendingFn = !!(live && typeof live.pendingReadIds === "function")
        if (!hasPendingFn && law?.feature === "affine" && law?.scope != null && registry && typeof registry.get === "function") {
            for (let node = registry.get(law.scope); node; node = node.parent) {
                if (node._pendingSupportReads === "unknown") { uncertain = true; break }
                for (const id of node._pendingSupportReads ?? []) add(id)
            }
        }
    } else if (law?.expression != null) uncertain = true
    try { if (law?.frame != null) add(law.frame) } catch { uncertain = true }
    if (!AUTHORED[law?.feature]?.measure) uncertain = true
    if (AUTHORED[law?.feature]?.term) {
        try { if (boundTerm(law) == null) uncertain = true } catch { uncertain = true }
    }
    if (registry && typeof registry.get === "function") {
        for (const id of ids) {
            if (registry.get(id) == null) { uncertain = true; break }
        }
    }
    return { ids, uncertain }
}

const readingsOf = (link, note) => {
    const reading = link?.reading
    if (!reading) return []
    const out = []
    for (const key of ["frames", "baseFrames"]) {
        const list = reading[key]
        if (Array.isArray(list)) for (const frame of list) out.push(frame)
    }
    return out
}

const facingsOf = (root, facings, facingEdges, note) => {
    const list = Array.isArray(facings) ? facings : [facings, root?._facings].filter(Boolean)
    const reverse = new Map()
    const add = (readFrame, head) => {
        if (readFrame == null || head == null) return
        const key = idOf(readFrame)
        let heads = reverse.get(key)
        if (!heads) reverse.set(key, heads = [])
        if (!heads.some((entry) => idOf(entry) === idOf(head))) heads.push(head)
    }
    for (const map of list) {
        if (!map || typeof map.entries !== "function") continue
        try {
            for (const [head, link] of map) {
                for (const frame of readingsOf(link, note)) add(frame, head)
            }
        } catch (error) { note?.("facings", error) }
    }
    for (const edge of valuesOf(facingEdges, note, "facingEdges")) {
        const head = edge?.head
        for (const frame of valuesOf(edge?.reads ?? edge?.frames, note, "facingEdge.reads")) add(frame, head)
    }
    return reverse
}

const derivedOf = (derivedEdges, readouts, note) => {
    const reverse = new Map()
    const add = (source, target) => {
        if (source == null || target == null) return
        const key = idOf(source)
        let targets = reverse.get(key)
        if (!targets) reverse.set(key, targets = [])
        if (!targets.some((entry) => idOf(entry) === idOf(target))) targets.push(target)
    }
    for (const edge of valuesOf(derivedEdges, note, "derivedEdges")) add(edge?.from, edge?.to)
    if (readouts && typeof readouts.producedFrames === "function") {
        let produced = []
        try { produced = valuesOf(readouts.producedFrames(), note, "readouts.producedFrames") }
        catch (error) { note?.("readouts.producedFrames", error); produced = [] }
        for (const target of produced) {
            if (typeof readouts.drivenSources !== "function") break
            let sources = []
            try { sources = valuesOf(readouts.drivenSources(target), note, "readouts.drivenSources") }
            catch (error) { note?.("readouts.drivenSources", error); sources = [] }
            for (const source of sources) add(source, target)
        }
    }
    return reverse
}

const sameObservation = (a, b) => {
    if (Object.is(a, b)) return true
    if (typeof a === "number" && typeof b === "number") return Number.isNaN(a) && Number.isNaN(b)
    if (a && b && typeof a === "object" && typeof b === "object") {
        if (Array.isArray(a) || Array.isArray(b)) {
            if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
            for (let i = 0; i < a.length; i++) if (!sameObservation(a[i], b[i])) return false
            return true
        }
        if ("position" in a || "position" in b) {
            if (!sameObservation(a.position ?? null, b.position ?? null)) return false
            if ("rotation" in a || "rotation" in b) return sameObservation(a.rotation ?? null, b.rotation ?? null)
            return true
        }
        const quat = ["w", "x", "y", "z"]
        if (quat.some((key) => key in a || key in b)) {
            return quat.every((key) => sameObservation(a[key], b[key]))
        }
    }
    return false
}

const changedFrames = (registry, world, overrides, note) => {
    const out = new Set()
    if (!overrides || typeof overrides.keys !== "function" || !overrides.size) return out
    const frames = []
    if (registry && typeof registry.values === "function") {
        try { for (const frame of registry.values()) frames.push(frame) }
        catch (error) { note?.("changedFrames.registry", error) }
    }
    for (const key of overrides.keys()) if (!frames.includes(key)) frames.push(key)
    const probes = []
    for (const name of ["read", "position", "transform"]) {
        if (typeof world?.[name] === "function") probes.push([name, world[name]])
    }
    for (const frame of frames) {
        if (frame == null) continue
        for (const [name, fn] of probes) {
            try {
                const before = fn.call(world, frame, null)
                const after = fn.call(world, frame, overrides)
                if (!sameObservation(before, after)) { out.add(idOf(frame)); break }
            } catch (error) { note?.(`changedFrames.${name}`, error) }
        }
    }
    return out
}

const summarize = (result) => result?.status === "violation" || result?.status === "cannot-measure"
    ? { status: result.status, law: result.law ?? null, reason: result.reason ?? null, residual: result.residual ?? null }
    : { status: result?.status ?? "invalid", law: null, reason: null, residual: null }

const sameResult = (full, cone) => {
    const a = summarize(full), b = summarize(cone)
    if (a.status !== b.status) return { kind: "status", full: a, cone: b }
    if (a.law !== b.law) {
        return { kind: "law", full: a, cone: b }
    }
    if (!Object.is(a.residual, b.residual) && !(Number.isNaN(a.residual) && Number.isNaN(b.residual))) {
        return { kind: "residual", full: a, cone: b }
    }
    if (a.reason !== b.reason) return { kind: "reason", full: a, cone: b }
    return null
}

function traceLaws(activeLaws, registry, world, overrides) {
    const saved = new Map()
    const readsByLaw = new Map()
    const worldReads = new Set()
    const worldTransforms = new Set()
    const worldPositions = new Set()
    let current = null
    const record = (value) => {
        if (current == null || value == null) return
        let reads = readsByLaw.get(current)
        if (!reads) readsByLaw.set(current, reads = new Set())
        reads.add(idOf(value))
    }
    const wrapCtx = (ctx) => {
        if (!ctx || typeof ctx !== "object") return ctx
        const wrap = (name) => {
            const fn = ctx[name]
            if (typeof fn !== "function") return fn
            return function wrapped(value, ...rest) {
                record(value)
                return fn.call(this, value, ...rest)
            }
        }
        return { ...ctx, worldOf: wrap("worldOf"), livePoseOf: wrap("livePoseOf"), placementOf: wrap("placementOf"), frameOf: wrap("frameOf") }
    }
    const target = world ?? {}
    const tap = (name, set) => {
        const fn = Reflect.get(target, name, target)
        if (typeof fn !== "function") return undefined
        return function (...args) {
            if (args[0] != null && set) set.add(idOf(args[0]))
            return Reflect.apply(fn, target, args)
        }
    }
    const tracedWorld = {}
    for (const [name, set] of [["read", worldReads], ["transform", worldTransforms], ["position", worldPositions]]) {
        Object.defineProperty(tracedWorld, name, {
            enumerable: true,
            configurable: true,
            get() { return tap(name, set) },
        })
    }
    let result
    try {
        for (const row of Object.values(AUTHORED)) {
            if (!row || typeof row.measure !== "function" || saved.has(row)) continue
            const original = row.measure
            saved.set(row, original)
            row.measure = function tracedMeasure(law, ctx) {
                const previous = current
                current = law
                try { return original.call(this, law, wrapCtx(ctx)) }
                finally { current = previous }
            }
        }
        result = lawViolation(activeLaws, overrides, registry, tracedWorld)
    } finally {
        for (const [row, original] of saved) row.measure = original
    }
    return { result, readsByLaw, worldReads, worldTransforms, worldPositions }
}

export function shadowCheck({
    activeLaws,
    registry,
    world,
    overrides = null,
    changed = [],
    candidateLaws = [],
    rebindings = [],
    unverified = [],
    root = null,
    facings = null,
    facingEdges = null,
    derivedEdges = null,
    readouts = null,
    dependencyOverride = null,
    trace = true,
} = {}) {
    const diagnostics = []
    const note = (where, error) => diagnostics.push({ where, message: String(error?.message ?? error) })
    const active = Array.isArray(activeLaws) ? activeLaws : []
    const analyses = new Map()
    const forced = new Set()
    for (const law of unverified ?? []) forced.add(law)
    for (const law of candidateLaws ?? []) forced.add(law)
    for (const pair of rebindings ?? []) {
        const next = Array.isArray(pair) ? pair[1] : pair
        if (next) forced.add(next)
    }
    const lawReverse = new Map()
    const ensureAnalysis = (law) => {
        let analysis = analyses.get(law)
        if (analysis) return analysis
        analysis = analyzeLawReads(law, registry)
        if (dependencyOverride != null) {
            const custom = typeof dependencyOverride === "function"
                ? dependencyOverride(law, analysis)
                : dependencyOverride.get?.(law)
            if (custom != null) {
                analysis = { ids: new Set([...custom].map(idOf)), uncertain: analysis.uncertain }
            }
        }
        analyses.set(law, analysis)
        if (analysis.uncertain) forced.add(law)
        for (const id of analysis.ids) {
            let rows = lawReverse.get(id)
            if (!rows) lawReverse.set(id, rows = [])
            rows.push(law)
        }
        return analysis
    }
    for (const law of active) ensureAnalysis(law)
    for (const law of candidateLaws ?? []) if (!analyses.has(law)) ensureAnalysis(law)
    for (const pair of rebindings ?? []) {
        const list = Array.isArray(pair) ? pair : [pair]
        for (const law of list) if (law && !analyses.has(law)) ensureAnalysis(law)
    }

    const frames = new Map()
    const W = new Map()
    const queue = []
    const enqueue = (frameOrId, hint = null) => {
        const key = idOf(frameOrId)
        if (key == null) return
        const frame = hint ?? (typeof frameOrId === "object" ? frameOrId : null)
        if (frame) frames.set(key, frame)
        if (!W.has(key)) {
            W.set(key, frame ?? frames.get(key) ?? registry?.get?.(key) ?? null)
            queue.push(key)
        } else if (!W.get(key) && frame) W.set(key, frame)
    }
    const frameOf = (key) => frames.get(key) ?? registry?.get?.(key) ?? (typeof key === "object" ? key : null)

    for (const frame of changed ?? []) enqueue(frame, typeof frame === "object" ? frame : null)
    if (overrides && typeof overrides.keys === "function") {
        for (const key of overrides.keys()) enqueue(key, typeof key === "object" ? key : null)
    }
    for (const law of candidateLaws ?? []) {
        for (const id of analyses.get(law)?.ids ?? []) enqueue(id, registry?.get?.(id) ?? null)
    }
    for (const pair of rebindings ?? []) {
        const list = Array.isArray(pair) ? pair : [pair]
        for (const law of list) for (const id of analyses.get(law)?.ids ?? []) enqueue(id, registry?.get?.(id) ?? null)
    }

    const facingReverse = facingsOf(root, facings, facingEdges, note)
    const derivedReverse = derivedOf(derivedEdges, readouts, note)
    const coneSet = new Set()
    const expanded = new Set()
    const expandedOwned = new Set()
    while (queue.length > 0) {
        const key = queue.shift()
        const frame = W.get(key) ?? frameOf(key)
        if (frame && !expandedOwned.has(key)) {
            expandedOwned.add(key)
            let children = []
            try { children = [...ownedFrames(frame)] } catch (error) { note("ownedFrames", error); children = [] }
            for (const child of children) enqueue(child, child)
        }
        for (const head of facingReverse.get(key) ?? []) {
            enqueue(head, typeof head === "object" ? head : registry?.get?.(head) ?? null)
        }
        for (const target of derivedReverse.get(key) ?? []) {
            enqueue(target, typeof target === "object" ? target : registry?.get?.(target) ?? null)
        }
        if (!expanded.has(key)) {
            expanded.add(key)
            for (const law of lawReverse.get(key) ?? []) coneSet.add(law)
        }
    }
    for (const law of forced) if (active.includes(law)) coneSet.add(law)
    const coneLaws = active.filter((law) => coneSet.has(law))
    const forcedNotActive = [...forced].filter((law) => !active.includes(law))
    if (forcedNotActive.length) {
        note("forcedNotActive", new Error(`${forcedNotActive.length} forced law(s) are not in activeLaws`))
    }

    const actualChanged = changedFrames(registry, world, overrides, note)
    const missedChangedFrames = [...actualChanged].filter((key) => !W.has(key))

    const full = lawViolation(active, overrides, registry, world)
    const traceRun = trace ? traceLaws(active, registry, world, overrides) : null
    const traceMismatch = traceRun ? sameResult(full, traceRun.result) : null
    const fullTrace = traceRun ?? { readsByLaw: new Map(), worldReads: new Set(), worldTransforms: new Set(), worldPositions: new Set() }
    const cone = lawViolation(coneLaws, overrides, registry, world)
    const mismatch = sameResult(full, cone)

    const missedLaws = []
    const unrecordedReads = []
    for (const [law, reads] of fullTrace.readsByLaw) {
        const analysis = analyses.get(law) ?? ensureAnalysis(law)
        for (const id of reads) {
            const inCone = coneSet.has(law)
            if (!inCone && (W.has(id) || actualChanged.has(id))) {
                missedLaws.push({ law, address: law?.address ?? null, read: id })
            }
            if (!analysis.ids.has(id)) {
                unrecordedReads.push({ law, address: law?.address ?? null, read: id })
            }
        }
    }
    const incomplete = diagnostics.length > 0
    const sound = mismatch === null && traceMismatch === null && missedLaws.length === 0 &&
        missedChangedFrames.length === 0 && unrecordedReads.length === 0 && !incomplete
    return {
        activeCount: active.length,
        coneCount: coneLaws.length,
        coneLaws,
        worklist: [...W.keys()],
        actualChanged: [...actualChanged],
        forcedNotActive,
        equivalent: mismatch === null,
        traceEquivalent: traceMismatch === null,
        traceMismatch,
        incomplete,
        diagnostics,
        sound,
        mismatch,
        missedLaws,
        missedChangedFrames,
        unrecordedReads,
        uncertainLaws: [...forced].filter((law) => active.includes(law) && analyses.get(law)?.uncertain),
        full: summarize(full),
        cone: summarize(cone),
        reads: {
            byLaw: fullTrace.readsByLaw,
            worldReads: fullTrace.worldReads,
            worldTransforms: fullTrace.worldTransforms,
            worldPositions: fullTrace.worldPositions,
        },
    }
}
