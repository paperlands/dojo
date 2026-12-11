import { evaluateCandidate } from "./detached_eval.js"
import { argumentRange, collectErrors, parseProgram } from "./parse.js"
import { diffTerminalPose, diffWalkCoverage } from "./walk_diff.js"
import { Versor } from "./mafs/versors.js"

const OWNED_CONDITIONS = new WeakSet()
const OWNED_SNAPSHOTS = new WeakSet()
const OWNED_EDITS = new WeakSet()
const EMPTY_LIST = Object.freeze([])
const EMPTY_OBJ = Object.freeze({})

const canonicalNumber = (n) => (Object.is(n, -0) ? 0 : n)

function readOwnData(obj, key) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) return { present: false, ok: true, value: undefined }
    const desc = Object.getOwnPropertyDescriptor(obj, key)
    if (!desc || "get" in desc || "set" in desc) return { present: true, ok: false, value: undefined }
    return { present: true, ok: true, value: desc.value }
}

function hasOnlyDataProps(obj) {
    for (const key of Object.keys(obj)) {
        const desc = Object.getOwnPropertyDescriptor(obj, key)
        if (!desc || "get" in desc || "set" in desc) return false
    }
    return true
}

function clonePureValue(value, depth = 8) {
    if (typeof value === "number") return Number.isFinite(value) ? canonicalNumber(value) : undefined
    if (typeof value === "string" || typeof value === "boolean") return value
    if (depth <= 0) return undefined
    if (Array.isArray(value)) {
        const out = []
        for (let i = 0; i < value.length; i++) {
            const prop = readOwnData(value, String(i))
            if (!prop.ok) return undefined
            const item = clonePureValue(prop.value, depth - 1)
            if (item === undefined) return undefined
            out.push(item)
        }
        return Object.freeze(out)
    }
    return undefined
}

function cloneExtra(extra) {
    if (extra == null) return null
    if (typeof extra !== "object" || Array.isArray(extra) || Object.getPrototypeOf(extra) !== Object.prototype) {
        return undefined
    }
    const out = {}
    for (const key of Object.keys(extra).sort()) {
        const prop = readOwnData(extra, key)
        if (!prop.ok) return undefined
        const cloned = clonePureValue(prop.value)
        if (cloned === undefined) return undefined
        out[key] = cloned
    }
    return Object.freeze(out)
}

function clonePose(pose) {
    if (pose == null) return null
    if (typeof pose !== "object" || Array.isArray(pose)) return undefined
    const posProp = readOwnData(pose, "position")
    const rotProp = readOwnData(pose, "rotation")
    if (!posProp.ok || !rotProp.ok) return undefined
    const pos = posProp.value
    const rot = rotProp.value
    if (!Array.isArray(pos) || pos.length !== 3) return undefined
    const p0 = readOwnData(pos, "0")
    const p1 = readOwnData(pos, "1")
    const p2 = readOwnData(pos, "2")
    if (!p0.ok || !p1.ok || !p2.ok) return undefined
    if (![p0.value, p1.value, p2.value].every(Number.isFinite)) return undefined
    if (!rot || typeof rot !== "object") return undefined
    const rw = readOwnData(rot, "w")
    const rx = readOwnData(rot, "x")
    const ry = readOwnData(rot, "y")
    const rz = readOwnData(rot, "z")
    if (!rw.ok || !rx.ok || !ry.ok || !rz.ok) return undefined
    if (![rw.value, rx.value, ry.value, rz.value].every(Number.isFinite)) return undefined
    const len = Math.hypot(rw.value, rx.value, ry.value, rz.value)
    if (!Number.isFinite(len) || !(len > 1e-6)) return undefined
    return Object.freeze({
        position: Object.freeze([canonicalNumber(p0.value), canonicalNumber(p1.value), canonicalNumber(p2.value)]),
        rotation: Object.freeze(Versor.raw(
            canonicalNumber(rw.value / len),
            canonicalNumber(rx.value / len),
            canonicalNumber(ry.value / len),
            canonicalNumber(rz.value / len),
        )),
    })
}

function cloneVars(vars) {
    if (vars == null) return EMPTY_OBJ
    if (typeof vars !== "object" || Array.isArray(vars) || Object.getPrototypeOf(vars) !== Object.prototype) {
        return undefined
    }
    const out = {}
    for (const key of Object.keys(vars).sort()) {
        if (key === "__depth__") return undefined
        const prop = readOwnData(vars, key)
        if (!prop.ok) return undefined
        const val = clonePureValue(prop.value)
        if (val === undefined) return undefined
        out[key] = val
    }
    return Object.freeze(out)
}

function cloneAmbients(ambients) {
    if (ambients == null) return EMPTY_LIST
    const pairs = []
    if (Array.isArray(ambients)) {
        for (let i = 0; i < ambients.length; i++) {
            const elem = readOwnData(ambients, String(i))
            if (!elem.ok || !elem.value || typeof elem.value !== "object") return undefined
            const nameProp = readOwnData(elem.value, "name")
            if (!nameProp.ok) return undefined
            pairs.push([nameProp.value, elem.value])
        }
    } else if (typeof ambients === "object" && Object.getPrototypeOf(ambients) === Object.prototype) {
        for (const name of Object.keys(ambients)) {
            const prop = readOwnData(ambients, name)
            if (!prop.ok) return undefined
            pairs.push([name, prop.value])
        }
    } else {
        return undefined
    }

    const seen = new Set()
    const out = []
    for (const [name, raw] of pairs) {
        if (typeof name !== "string" || name.length === 0 || seen.has(name)) return undefined
        seen.add(name)
        if (raw === false || raw == null) {
            out.push(Object.freeze({ name, present: false }))
            continue
        }
        if (typeof raw !== "object" || Array.isArray(raw) || !hasOnlyDataProps(raw)) return undefined
        if (raw.facets != null || raw.readout != null || raw.sync != null || raw.facetMeta != null) return undefined
        if (raw.detail !== undefined && raw.detail !== null && typeof raw.detail !== "string") return undefined
        if (raw.spatial !== undefined && typeof raw.spatial !== "boolean") return undefined
        if (raw.spawn !== undefined && typeof raw.spawn !== "boolean") return undefined
        const meta = {
            ...(typeof raw.detail === "string" ? { detail: raw.detail } : {}),
            ...(raw.spatial !== undefined ? { spatial: raw.spatial } : {}),
            ...(raw.spawn !== undefined ? { spawn: raw.spawn } : {}),
        }
        if (raw.present === false) {
            out.push(Object.freeze({ name, present: false, ...meta }))
            continue
        }
        const pose = clonePose(raw)
        if (!pose) return undefined
        const delegate = typeof raw.delegate === "string"
            ? raw.delegate
            : (typeof raw.delegateName === "string" ? raw.delegateName : null)
        if (raw.delegate != null && delegate === null) return undefined
        const extra = cloneExtra(raw.extra)
        if (raw.extra != null && extra === undefined) return undefined
        out.push(Object.freeze({
            name,
            present: true,
            position: pose.position,
            rotation: pose.rotation,
            delegate,
            extra,
            ...meta,
        }))
    }
    out.sort((a, b) => a.name.localeCompare(b.name))
    return Object.freeze(out)
}

function cloneCaps(caps) {
    if (caps == null) return null
    if (typeof caps !== "object" || Array.isArray(caps) || Object.getPrototypeOf(caps) !== Object.prototype) {
        return undefined
    }
    const out = {}
    for (const key of Object.keys(caps).sort()) {
        const prop = readOwnData(caps, key)
        if (!prop.ok) return undefined
        const val = prop.value
        if (!Number.isSafeInteger(val) || val < 0) return undefined
        out[key] = val
    }
    return Object.freeze(out)
}

export function captureConditions(raw = {}) {
    if (raw == null || typeof raw !== "object" || Array.isArray(raw) || !hasOnlyDataProps(raw)) {
        return Object.freeze({ ok: false, reason: "invalid-conditions" })
    }
    if (raw.focus != null) {
        return Object.freeze({ ok: false, reason: "focus-forbidden-in-conditions" })
    }
    if (raw.witness != null) {
        return Object.freeze({ ok: false, reason: "witness-filter-forbidden-in-conditions" })
    }
    const ageMs = raw.ageMs ?? null
    if (ageMs !== null && (!Number.isFinite(ageMs) || ageMs < 0)) {
        return Object.freeze({ ok: false, reason: "invalid-age" })
    }
    const allowRandom = raw.allowRandom === true
    const allowSideEffects = raw.allowSideEffects === true
    const ambients = cloneAmbients(raw.ambients)
    if (ambients === undefined) return Object.freeze({ ok: false, reason: "unsupported-ambients" })
    const caps = cloneCaps(raw.caps)
    if (caps === undefined) return Object.freeze({ ok: false, reason: "invalid-caps" })

    let env = null
    if (raw.env != null) {
        if (
            typeof raw.env !== "object" ||
            Array.isArray(raw.env) ||
            Object.getPrototypeOf(raw.env) !== Object.prototype ||
            !hasOnlyDataProps(raw.env)
        ) {
            return Object.freeze({ ok: false, reason: "invalid-env" })
        }
        if (raw.env.functions != null) {
            return Object.freeze({ ok: false, reason: "unsupported-env-functions" })
        }
        const pose = clonePose(raw.env.pose ?? raw.env.transform ?? null)
        if (pose === undefined) return Object.freeze({ ok: false, reason: "invalid-pose" })
        const vars = cloneVars(raw.env.vars ?? raw.env.scope ?? null)
        if (vars === undefined) return Object.freeze({ ok: false, reason: "unsupported-vars" })
        const penDown = raw.env.penDown === undefined ? true : Boolean(raw.env.penDown)
        const loopCounter = raw.env.loopCounter === undefined ? null : raw.env.loopCounter
        if (loopCounter !== null && !Number.isFinite(loopCounter)) {
            return Object.freeze({ ok: false, reason: "invalid-loop-counter" })
        }
        const birthtime = raw.env.birthtime === undefined ? null : raw.env.birthtime
        if (birthtime !== null && !Number.isFinite(birthtime)) {
            return Object.freeze({ ok: false, reason: "invalid-birthtime" })
        }
        env = Object.freeze({
            pose,
            vars,
            penDown,
            loopCounter: loopCounter === null ? null : canonicalNumber(loopCounter),
            birthtime: birthtime === null ? null : canonicalNumber(birthtime),
        })
    }

    const conditions = Object.freeze({
        ageMs: ageMs === null ? null : canonicalNumber(ageMs),
        env,
        ambients,
        allowRandom,
        allowSideEffects,
        caps,
        comparable: !allowRandom,
    })
    OWNED_CONDITIONS.add(conditions)
    return Object.freeze({ ok: true, conditions })
}

export function createSourceSnapshot(source, { revision = 0 } = {}) {
    if (typeof source !== "string") return null
    if (!Number.isSafeInteger(revision) || revision < 0) return null
    const snapshot = Object.freeze({
        token: Symbol("source-snapshot"),
        revision,
        source,
    })
    OWNED_SNAPSHOTS.add(snapshot)
    return snapshot
}

export function applyCheckedSplice(snapshot, splice) {
    if (!OWNED_SNAPSHOTS.has(snapshot)) {
        return Object.freeze({ ok: false, reason: "invalid-snapshot" })
    }
    if (!splice || typeof splice !== "object") {
        return Object.freeze({ ok: false, reason: "invalid-edit" })
    }
    const { from, to, expectedText, insert } = splice
    if (
        !Number.isSafeInteger(from) ||
        !Number.isSafeInteger(to) ||
        from < 0 ||
        to < from ||
        to > snapshot.source.length
    ) {
        return Object.freeze({ ok: false, reason: "invalid-range" })
    }
    if (typeof expectedText !== "string" || typeof insert !== "string") {
        return Object.freeze({ ok: false, reason: "invalid-edit" })
    }
    if (snapshot.source.slice(from, to) !== expectedText) {
        return Object.freeze({ ok: false, reason: "expected-text-mismatch" })
    }
    const nextRevision = snapshot.revision + 1
    if (!Number.isSafeInteger(nextRevision)) {
        return Object.freeze({ ok: false, reason: "revision-overflow" })
    }
    const nextSource = snapshot.source.slice(0, from) + insert + snapshot.source.slice(to)
    const toSnapshot = createSourceSnapshot(nextSource, { revision: nextRevision })
    const edit = Object.freeze({
        fromSnapshot: snapshot,
        toSnapshot,
        from,
        to,
        expectedText,
        insert,
    })
    OWNED_EDITS.add(edit)
    return Object.freeze({
        ok: true,
        fromSnapshot: snapshot,
        toSnapshot,
        edit,
    })
}

function buildEvalOpts(conditions, witness) {
    const opts = {
        ageMs: conditions.ageMs,
        ambients: conditions.ambients,
        allowRandom: conditions.allowRandom,
        allowSideEffects: conditions.allowSideEffects,
        witness,
    }
    if (conditions.caps) opts.caps = conditions.caps
    if (conditions.env) {
        opts.env = {
            pose: conditions.env.pose,
            vars: conditions.env.vars,
            penDown: conditions.env.penDown,
            ...(conditions.env.loopCounter !== null ? { loopCounter: conditions.env.loopCounter } : {}),
            ...(conditions.env.birthtime !== null ? { birthtime: conditions.env.birthtime } : {}),
        }
    }
    return opts
}

export function runTrial(snapshot, conditions, { witness = false, maxSightings = null } = {}) {
    if (!OWNED_SNAPSHOTS.has(snapshot)) {
        return Object.freeze({ status: "unavailable", reason: "invalid-snapshot", snapshot: null, conditions: null })
    }
    if (!OWNED_CONDITIONS.has(conditions)) {
        return Object.freeze({ status: "unavailable", reason: "invalid-conditions", snapshot, conditions: null })
    }
    const witnessOpt = witness === true
        ? (Number.isSafeInteger(maxSightings) && maxSightings > 0 ? { maxSightings } : true)
        : false
    const evaluated = evaluateCandidate(snapshot.source, buildEvalOpts(conditions, witnessOpt))
    if (evaluated.status !== "ready") {
        return Object.freeze({
            status: evaluated.status,
            reason: evaluated.reason,
            error: evaluated.error ?? null,
            snapshot,
            conditions,
            basis: evaluated.basis ?? null,
            extent: null,
            cue: null,
            terminalPose: null,
            witness: null,
            epochs: EMPTY_LIST,
            witnessRequested: witness === true,
        })
    }
    return Object.freeze({
        status: "ready",
        reason: null,
        error: null,
        snapshot,
        conditions,
        basis: evaluated.basis,
        extent: evaluated.extent,
        cue: evaluated.cue,
        terminalPose: evaluated.terminalPose,
        witness: evaluated.witness,
        epochs: evaluated.epochs,
        witnessRequested: witness === true,
    })
}

export const WHOLE_WALK_QUESTION = Object.freeze({ kind: "whole-walk" })

export function readWholeWalk(trial) {
    if (!trial || trial.status !== "ready") {
        return Object.freeze({
            status: "unavailable",
            kind: "whole-walk",
            reason: trial?.reason ?? "trial-not-ready",
            trial: trial ?? null,
        })
    }
    const overflow = trial.cue.segmentsOverflow === true
    let walkLength = null
    if (!overflow && Array.isArray(trial.cue.segments)) {
        let total = 0
        for (const seg of trial.cue.segments) {
            if (seg?.from && seg?.to) total += dist3(seg.from, seg.to)
        }
        walkLength = canonicalNumber(total)
    }
    const startPos = trial.conditions?.env?.pose?.position ?? [0, 0, 0]
    const displacement = trial.terminalPose?.position
        ? canonicalNumber(dist3(startPos, trial.terminalPose.position))
        : null
    return Object.freeze({
        status: "ready",
        kind: "whole-walk",
        trial,
        extent: trial.extent,
        asOfCut: trial.extent !== "finished",
        segments: trial.cue.segments,
        segmentsOverflow: overflow,
        turns: trial.cue.turns,
        glides: trial.cue.glides,
        heads: trial.cue.heads,
        terminalPose: trial.terminalPose,
        walkLength,
        displacement,
    })
}

export function compareWholeWalks(r0, r1) {
    if (!r0 || !r1 || r0.kind !== "whole-walk" || r1.kind !== "whole-walk") {
        return Object.freeze({ status: "unavailable", kind: "whole-walk-diff", reason: "invalid-reading" })
    }
    if (r0.status !== "ready" || r1.status !== "ready") {
        return Object.freeze({ status: "unavailable", kind: "whole-walk-diff", reason: "reading-unavailable" })
    }
    if (r0.trial.conditions !== r1.trial.conditions || r0.trial.conditions.comparable !== true) {
        return Object.freeze({ status: "unavailable", kind: "whole-walk-diff", reason: "incomparable-conditions" })
    }
    const ink = (r0.segmentsOverflow || r1.segmentsOverflow || !Array.isArray(r0.segments) || !Array.isArray(r1.segments))
        ? Object.freeze({ status: "unavailable", reason: "segments-overflow" })
        : diffWalkCoverage(r0.segments, r1.segments)
    const pose = diffTerminalPose(r0.terminalPose, r1.terminalPose)
    return Object.freeze({
        status: "ready",
        kind: "whole-walk-diff",
        ink,
        pose,
        asOfCut: r0.asOfCut || r1.asOfCut,
        extents: Object.freeze([r0.extent, r1.extent]),
    })
}

function lineBounds(source) {
    const starts = [0]
    const ends = []
    for (let i = 0; i < source.length; i++) {
        const ch = source.charCodeAt(i)
        if (ch === 13) {
            ends.push(i)
            if (source.charCodeAt(i + 1) === 10) i++
            starts.push(i + 1)
        } else if (ch === 10) {
            ends.push(i)
            starts.push(i + 1)
        }
    }
    ends.push(source.length)
    return { starts, ends }
}

function lineNumberAtOffset(bounds, offset) {
    const { starts } = bounds
    let lo = 0
    let hi = starts.length - 1
    while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (starts[mid] <= offset) lo = mid + 1
        else hi = mid - 1
    }
    return hi + 1
}

function extractLeadingToken(source, bounds, line) {
    if (!Number.isInteger(line) || line < 1 || line > bounds.starts.length) return null
    const start = bounds.starts[line - 1]
    const end = bounds.ends[line - 1]
    const slice = source.slice(start, end)
    const match = /^[ \t]*([A-Za-z_][\w-]*)/.exec(slice)
    if (!match) return null
    const indent = slice.indexOf(match[1])
    const from = start + indent
    const to = from + match[1].length
    return Object.freeze({ from, to, text: match[1], line })
}

function findRootLoopNodeAtLine(ast, targetLine) {
    const found = []
    function walk(nodes, loopAncestors) {
        for (const node of nodes ?? EMPTY_LIST) {
            if (!node || !node.span) continue
            if (node.type === "Define" || node.type === "Ambient" || node.type === "When") continue
            if (node.span.line === targetLine && node.type !== "Empty" && node.type !== "Error") {
                found.push({ node, loopAncestors })
            }
            if (node.type === "Loop") {
                walk(node.children, [...loopAncestors, node])
            }
        }
    }
    walk(ast, [])
    return found.length === 1 ? found[0] : null
}

function sameLoopPath(a, b) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
        if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false
    }
    return true
}

function mapProtectedAnchor(anchor, edit) {
    const { from: eFrom, to: eTo, insert } = edit
    const delta = insert.length - (eTo - eFrom)
    if (eTo <= anchor.from) {
        return {
            ok: true,
            from: anchor.from + delta,
            to: anchor.to + delta,
        }
    }
    if (eFrom >= anchor.to) {
        return {
            ok: true,
            from: anchor.from,
            to: anchor.to,
        }
    }
    return { ok: false, reason: "anchor-overwritten" }
}

export function createOccurrenceQuestion(trial, sighting) {
    if (!trial || trial.status !== "ready" || !trial.witness) {
        return Object.freeze({ status: "unsupported", reason: "missing-witness" })
    }
    if (!trial.witness.sightings.includes(sighting)) {
        return Object.freeze({ status: "unsupported", reason: "sighting-not-owned-by-trial" })
    }
    if (sighting.callDepth !== 0 || sighting.callStack.length !== 0 || sighting.frameName !== "detached") {
        return Object.freeze({ status: "unsupported", reason: "non-root-occurrence" })
    }
    if (sighting.nodeType !== "Call" || typeof sighting.nodeValue !== "string") {
        return Object.freeze({ status: "unsupported", reason: "unsupported-statement-kind" })
    }
    let ast
    try {
        ast = parseProgram(trial.snapshot.source)
    } catch {
        return Object.freeze({ status: "unsupported", reason: "parse-error" })
    }
    if (collectErrors(ast).length > 0) {
        return Object.freeze({ status: "unsupported", reason: "parse-error" })
    }
    const located = findRootLoopNodeAtLine(ast, sighting.line)
    if (!located || located.node.type !== sighting.nodeType || located.node.value !== sighting.nodeValue) {
        return Object.freeze({ status: "unsupported", reason: "unanchored-syntax" })
    }
    if (located.loopAncestors.length !== sighting.loopPath.length) {
        return Object.freeze({ status: "unsupported", reason: "loop-ancestry-mismatch" })
    }
    for (let i = 0; i < located.loopAncestors.length; i++) {
        if (located.loopAncestors[i].span.line !== sighting.loopPath[i][0]) {
            return Object.freeze({ status: "unsupported", reason: "loop-ancestry-mismatch" })
        }
    }
    const bounds = lineBounds(trial.snapshot.source)
    const headAnchor = extractLeadingToken(trial.snapshot.source, bounds, sighting.line)
    if (!headAnchor || headAnchor.text.toLowerCase() !== sighting.nodeValue.toLowerCase()) {
        return Object.freeze({ status: "unsupported", reason: "unanchored-head-token" })
    }
    const loopAnchors = []
    for (let i = 0; i < located.loopAncestors.length; i++) {
        const loopLine = located.loopAncestors[i].span.line
        const tok = extractLeadingToken(trial.snapshot.source, bounds, loopLine)
        if (!tok || (tok.text.toLowerCase() !== "loop" && tok.text.toLowerCase() !== "repeat")) {
            return Object.freeze({ status: "unsupported", reason: "unanchored-loop-head" })
        }
        loopAnchors.push(Object.freeze({
            from: tok.from,
            to: tok.to,
            text: tok.text,
            line: loopLine,
            iteration: sighting.loopPath[i][1],
        }))
    }
    const loopPath = Object.freeze(loopAnchors.map((a) => Object.freeze([a.line, a.iteration])))
    return Object.freeze({
        status: "active",
        kind: "occurrence",
        lineageId: Symbol("question-lineage"),
        snapshot: trial.snapshot,
        headAnchor,
        nodeType: sighting.nodeType,
        nodeValue: sighting.nodeValue,
        frameName: sighting.frameName,
        loopAnchors: Object.freeze(loopAnchors),
        stmtLine: sighting.line,
        loopPath,
    })
}

export function argumentRangeForQuestion(question, argIndex = 0) {
    if (!question || question.status !== "active" || question.kind !== "occurrence") return null
    let ast
    try {
        ast = parseProgram(question.snapshot.source)
    } catch {
        return null
    }
    if (collectErrors(ast).length > 0) return null
    const located = findRootLoopNodeAtLine(ast, question.stmtLine)
    if (!located || located.node.type !== "Call") return null
    return argumentRange(ast, located.node, argIndex)
}

export function transportOccurrenceQuestion(question, edit) {
    if (!question || question.kind !== "occurrence") {
        return Object.freeze({ status: "invalid-edit", reason: "invalid-question" })
    }
    if (question.status === "broken") {
        return question
    }
    if (question.status !== "active" && question.status !== "pending") {
        return Object.freeze({ status: "invalid-edit", reason: "invalid-question" })
    }
    if (!OWNED_EDITS.has(edit) || edit.fromSnapshot !== question.snapshot || !OWNED_SNAPSHOTS.has(edit.toSnapshot)) {
        return Object.freeze({ status: "invalid-edit", reason: "snapshot-mismatch" })
    }
    const broken = (reason) => Object.freeze({
        status: "broken",
        kind: "occurrence",
        reason,
        lineageId: question.lineageId,
        snapshot: edit.toSnapshot,
    })

    const nextSource = edit.toSnapshot.source
    const mappedHead = mapProtectedAnchor(question.headAnchor, edit)
    if (!mappedHead.ok) return broken(mappedHead.reason)
    if (nextSource.slice(mappedHead.from, mappedHead.to) !== question.headAnchor.text) {
        return broken("anchor-text-mismatch")
    }

    const mappedLoops = []
    for (const anchor of question.loopAnchors) {
        const mapped = mapProtectedAnchor(anchor, edit)
        if (!mapped.ok) return broken(mapped.reason)
        if (nextSource.slice(mapped.from, mapped.to) !== anchor.text) {
            return broken("anchor-text-mismatch")
        }
        mappedLoops.push({ anchor, from: mapped.from, to: mapped.to })
    }

    const bounds = lineBounds(nextSource)
    const nextStmtLine = lineNumberAtOffset(bounds, mappedHead.from)
    const pending = (reason) => Object.freeze({
        status: "pending",
        kind: "occurrence",
        reason,
        lineageId: question.lineageId,
        snapshot: edit.toSnapshot,
        headAnchor: Object.freeze({
            from: mappedHead.from,
            to: mappedHead.to,
            text: question.headAnchor.text,
            line: nextStmtLine,
        }),
        nodeType: question.nodeType,
        nodeValue: question.nodeValue,
        frameName: question.frameName,
        loopAnchors: Object.freeze(mappedLoops.map(({ anchor, from, to }) => Object.freeze({
            from,
            to,
            text: anchor.text,
            line: lineNumberAtOffset(bounds, from),
            iteration: anchor.iteration,
        }))),
        stmtLine: nextStmtLine,
        loopPath: Object.freeze(mappedLoops.map(({ anchor, from }) => Object.freeze([
            lineNumberAtOffset(bounds, from),
            anchor.iteration,
        ]))),
    })

    let ast
    try {
        ast = parseProgram(nextSource)
    } catch {
        return pending("parse-error")
    }
    if (collectErrors(ast).length > 0) return pending("parse-error")

    const verifiedHead = extractLeadingToken(nextSource, bounds, nextStmtLine)
    if (!verifiedHead || verifiedHead.from !== mappedHead.from || verifiedHead.to !== mappedHead.to) {
        return broken("syntax-changed")
    }
    const located = findRootLoopNodeAtLine(ast, nextStmtLine)
    if (!located || located.node.type !== question.nodeType || located.node.value !== question.nodeValue) {
        return broken("syntax-changed")
    }
    if (located.loopAncestors.length !== mappedLoops.length) {
        return broken("syntax-changed")
    }

    const nextLoopAnchors = []
    for (let i = 0; i < mappedLoops.length; i++) {
        const { anchor, from, to } = mappedLoops[i]
        const loopLine = lineNumberAtOffset(bounds, from)
        const verifiedLoop = extractLeadingToken(nextSource, bounds, loopLine)
        if (!verifiedLoop || verifiedLoop.from !== from || verifiedLoop.to !== to) {
            return broken("syntax-changed")
        }
        if (located.loopAncestors[i].span.line !== loopLine) {
            return broken("syntax-changed")
        }
        nextLoopAnchors.push(Object.freeze({
            from,
            to,
            text: anchor.text,
            line: loopLine,
            iteration: anchor.iteration,
        }))
    }

    const loopPath = Object.freeze(nextLoopAnchors.map((a) => Object.freeze([a.line, a.iteration])))
    return Object.freeze({
        status: "active",
        kind: "occurrence",
        lineageId: question.lineageId,
        snapshot: edit.toSnapshot,
        headAnchor: Object.freeze({
            from: mappedHead.from,
            to: mappedHead.to,
            text: question.headAnchor.text,
            line: nextStmtLine,
        }),
        nodeType: question.nodeType,
        nodeValue: question.nodeValue,
        frameName: question.frameName,
        loopAnchors: Object.freeze(nextLoopAnchors),
        stmtLine: nextStmtLine,
        loopPath,
    })
}

function dist3(a, b) {
    return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
}

function chordLengthOf(sighting) {
    if (!sighting.endPosition) return null
    return dist3(sighting.position, sighting.endPosition)
}

export function readOccurrence(trial, question) {
    if (!question || question.kind !== "occurrence") {
        return Object.freeze({ status: "unavailable", kind: "occurrence", reason: "invalid-question", question: null, trial: trial ?? null })
    }
    if (question.status === "broken") {
        return Object.freeze({ status: "broken", kind: "occurrence", reason: question.reason, question, trial: trial ?? null })
    }
    if (question.status === "pending") {
        return Object.freeze({ status: "pending", kind: "occurrence", reason: question.reason, question, trial: trial ?? null })
    }
    if (!trial || trial.snapshot !== question.snapshot) {
        return Object.freeze({ status: "unavailable", kind: "occurrence", reason: "snapshot-mismatch", question, trial: trial ?? null })
    }
    if (trial.status !== "ready") {
        return Object.freeze({ status: "unavailable", kind: "occurrence", reason: trial.reason ?? "trial-not-ready", question, trial })
    }
    if (!trial.witness) {
        return Object.freeze({ status: "unavailable", kind: "occurrence", reason: "missing-witness", question, trial })
    }
    const matches = []
    for (const s of trial.witness.sightings) {
        if (
            s.line === question.stmtLine &&
            s.nodeType === question.nodeType &&
            s.nodeValue === question.nodeValue &&
            s.frameName === question.frameName &&
            s.callDepth === 0 &&
            s.callStack.length === 0 &&
            sameLoopPath(s.loopPath, question.loopPath)
        ) {
            matches.push(s)
        }
    }
    if (matches.length > 1) {
        return Object.freeze({
            status: "ambiguous",
            kind: "occurrence",
            count: matches.length,
            matches: Object.freeze(matches),
            question,
            trial,
        })
    }
    if (trial.witness.truncated === true || trial.extent !== "finished") {
        return Object.freeze({
            status: "incomplete",
            kind: "occurrence",
            reason: trial.witness.truncated === true ? "witness-truncated" : "trial-unfinished",
            capturedCount: matches.length,
            question,
            trial,
        })
    }
    if (matches.length === 0) {
        return Object.freeze({
            status: "unreached",
            kind: "occurrence",
            question,
            trial,
        })
    }
    const sighting = matches[0]
    const pose = sighting.rotation
        ? Object.freeze({ position: sighting.position, rotation: sighting.rotation })
        : null
    return Object.freeze({
        status: "matched",
        kind: "occurrence",
        question,
        trial,
        sighting,
        position: sighting.position,
        rotation: sighting.rotation,
        pose,
        endPosition: sighting.endPosition,
        drew: sighting.drew,
        displaced: sighting.displaced,
        chordLength: chordLengthOf(sighting),
        vars: sighting.vars,
    })
}

export function compareOccurrences(r0, r1) {
    if (!r0 || !r1 || r0.kind !== "occurrence" || r1.kind !== "occurrence") {
        return Object.freeze({ status: "unavailable", kind: "occurrence-diff", reason: "invalid-reading" })
    }
    if (!r0.question?.lineageId || r0.question.lineageId !== r1.question?.lineageId) {
        return Object.freeze({ status: "unavailable", kind: "occurrence-diff", reason: "lineage-mismatch", before: r0, after: r1 })
    }
    if (r0.trial && r0.trial.conditions?.comparable !== true) {
        return Object.freeze({ status: "unavailable", kind: "occurrence-diff", reason: "incomparable-conditions", before: r0, after: r1 })
    }
    if (r0.trial && r1.trial && r0.trial.conditions !== r1.trial.conditions) {
        return Object.freeze({ status: "unavailable", kind: "occurrence-diff", reason: "incomparable-conditions", before: r0, after: r1 })
    }
    if (r0.status !== "matched") {
        return Object.freeze({ status: "unavailable", kind: "occurrence-diff", reason: `before-${r0.status}`, before: r0, after: r1 })
    }
    if (r1.status !== "matched") {
        return Object.freeze({ status: r1.status, kind: "occurrence-diff", reason: r1.reason ?? null, before: r0, after: r1 })
    }
    const entryDisplacement = dist3(r0.position, r1.position)
    const endDisplacement = (r0.endPosition && r1.endPosition) ? dist3(r0.endPosition, r1.endPosition) : null
    const chordLengthDelta = (r0.chordLength !== null && r1.chordLength !== null)
        ? r1.chordLength - r0.chordLength
        : null
    const entryPoseDiff = (r0.pose && r1.pose) ? diffTerminalPose(r0.pose, r1.pose) : null
    return Object.freeze({
        status: "ready",
        kind: "occurrence-diff",
        before: r0,
        after: r1,
        entryDisplacement,
        endDisplacement,
        chordLengthDelta,
        entryPoseDiff,
    })
}

const OWNED_RAY_QUESTIONS = new WeakSet()

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
]
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const norm3 = (v) => Math.hypot(v[0], v[1], v[2])
const normalize3 = (v) => {
    if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) return null
    const n = norm3(v)
    if (!Number.isFinite(n) || n <= 1e-12) return null
    return Object.freeze([canonicalNumber(v[0] / n), canonicalNumber(v[1] / n), canonicalNumber(v[2] / n)])
}

export function createRayCrossingQuestion({
    origin = [0, 0, 0],
    direction = [1, 0, 0],
    normal = [0, 0, 1],
    bilateral = false,
    minRadius = 0,
    tolerance = 1e-6,
} = {}) {
    if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite)) {
        return Object.freeze({ status: "invalid", kind: "ray-crossing", reason: "invalid-origin" })
    }
    const u = normalize3(direction)
    if (!u) {
        return Object.freeze({ status: "invalid", kind: "ray-crossing", reason: "invalid-direction" })
    }
    const rawN = normalize3(normal)
    if (!rawN) {
        return Object.freeze({ status: "invalid", kind: "ray-crossing", reason: "invalid-normal" })
    }
    const proj = dot3(rawN, u)
    const orthN = normalize3([rawN[0] - proj * u[0], rawN[1] - proj * u[1], rawN[2] - proj * u[2]])
    if (!orthN) {
        return Object.freeze({ status: "invalid", kind: "ray-crossing", reason: "parallel-normal" })
    }
    const v = normalize3(cross3(orthN, u))
    if (!v) {
        return Object.freeze({ status: "invalid", kind: "ray-crossing", reason: "degenerate-basis" })
    }
    if (!Number.isFinite(minRadius) || minRadius < 0) {
        return Object.freeze({ status: "invalid", kind: "ray-crossing", reason: "invalid-min-radius" })
    }
    if (!Number.isFinite(tolerance) || tolerance <= 0) {
        return Object.freeze({ status: "invalid", kind: "ray-crossing", reason: "invalid-tolerance" })
    }
    const question = Object.freeze({
        status: "active",
        kind: "ray-crossing",
        origin: Object.freeze([canonicalNumber(origin[0]), canonicalNumber(origin[1]), canonicalNumber(origin[2])]),
        direction: u,
        normal: orthN,
        sideAxis: v,
        bilateral: bilateral === true,
        minRadius: canonicalNumber(minRadius),
        tolerance: canonicalNumber(tolerance),
    })
    OWNED_RAY_QUESTIONS.add(question)
    return question
}

function classifyRuns(segments, tol) {
    const runs = []
    let current = null
    let cumulative = 0
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]
        if (!seg?.from || !seg?.to) continue
        const segLen = dist3(seg.from, seg.to)
        if (segLen <= tol) continue
        const item = { segmentIndex: i, from: seg.from, to: seg.to, segLen, pathBefore: cumulative }
        cumulative += segLen
        if (!current || dist3(current[current.length - 1].to, seg.from) > tol) {
            current = [item]
            runs.push(current)
        } else {
            current.push(item)
        }
    }
    return { runs, totalLength: cumulative }
}

function countDistinctPlaces(crossings, tol) {
    const places = []
    for (const c of crossings) {
        let seen = false
        for (const p of places) {
            if (dist3(c.at, p) <= tol * 10) {
                seen = true
                break
            }
        }
        if (!seen) places.push(c.at)
    }
    return places.length
}

export function readRayCrossings(trial, question) {
    if (!OWNED_RAY_QUESTIONS.has(question) || question.status !== "active") {
        return Object.freeze({ status: "unavailable", kind: "ray-crossing", reason: "invalid-question", trial: trial ?? null })
    }
    if (!trial || trial.status !== "ready") {
        return Object.freeze({
            status: "unavailable",
            kind: "ray-crossing",
            reason: trial?.reason ?? "trial-not-ready",
            question,
            trial: trial ?? null,
        })
    }
    if (trial.cue?.segmentsOverflow === true || !Array.isArray(trial.cue?.segments)) {
        return Object.freeze({
            status: "incomplete",
            kind: "ray-crossing",
            reason: "segments-overflow",
            complete: false,
            asOfCut: true,
            extent: trial.extent,
            question,
            trial,
            crossings: EMPTY_LIST,
            events: EMPTY_LIST,
            radii: EMPTY_LIST,
            alongs: EMPTY_LIST,
            pathLengths: EMPTY_LIST,
            differences: EMPTY_LIST,
            ratios: EMPTY_LIST,
            count: 0,
            distinctPlaces: 0,
            alongCount: 0,
            touchCount: 0,
            behindCount: 0,
        })
    }

    const { origin, direction: u, sideAxis: v, normal: n, bilateral, minRadius, tolerance: baseTol } = question
    const segments = trial.cue.segments
    let maxCoord = 1
    for (const seg of segments) {
        if (!seg?.from || !seg?.to) continue
        for (let i = 0; i < 3; i++) {
            const d0 = Math.abs(seg.from[i] - origin[i])
            const d1 = Math.abs(seg.to[i] - origin[i])
            if (d0 > maxCoord) maxCoord = d0
            if (d1 > maxCoord) maxCoord = d1
        }
    }
    const tol = Math.max(baseTol, Number.EPSILON * 64 * maxCoord)

    const coords = (pt) => {
        const rel = sub3(pt, origin)
        return { u: dot3(rel, u), v: dot3(rel, v), n: dot3(rel, n) }
    }
    const signOf = (val) => (val > tol ? 1 : val < -tol ? -1 : 0)

    const { runs, totalLength } = classifyRuns(segments, tol)
    const crossings = []
    const events = []
    let alongCount = 0
    let touchCount = 0
    let behindCount = 0

    const pushPointHit = ({ kind, seg, t, at, along, side, residual }) => {
        const radius = canonicalNumber(dist3(at, origin))
        const cleanAlong = canonicalNumber(along)
        const pathLength = canonicalNumber(seg.pathBefore + t * seg.segLen)
        const frozenAt = Object.freeze([canonicalNumber(at[0]), canonicalNumber(at[1]), canonicalNumber(at[2])])
        const passesRay = bilateral ? Math.abs(cleanAlong) >= minRadius - tol : cleanAlong >= minRadius - tol
        if (!passesRay) {
            if (!bilateral && cleanAlong < -tol) {
                behindCount += 1
                events.push(Object.freeze({
                    kind: "behind",
                    segmentIndex: seg.segmentIndex,
                    t: canonicalNumber(t),
                    at: frozenAt,
                    along: cleanAlong,
                    radius,
                    side,
                    pathLength,
                    residual: canonicalNumber(residual),
                }))
            }
            return
        }
        if (kind === "touch") {
            touchCount += 1
            events.push(Object.freeze({
                kind: "touch",
                segmentIndex: seg.segmentIndex,
                t: canonicalNumber(t),
                at: frozenAt,
                along: cleanAlong,
                radius,
                side,
                pathLength,
                residual: canonicalNumber(residual),
            }))
            return
        }
        const entry = Object.freeze({
            index: crossings.length + 1,
            kind: "cross",
            segmentIndex: seg.segmentIndex,
            t: canonicalNumber(t),
            at: frozenAt,
            along: cleanAlong,
            radius,
            side,
            pathLength,
            residual: canonicalNumber(residual),
        })
        crossings.push(entry)
        events.push(entry)
    }

    for (const run of runs) {
        for (let k = 0; k < run.length; k++) {
            const seg = run[k]
            const a = coords(seg.from)
            const b = coords(seg.to)
            const aInPlane = Math.abs(a.n) <= tol
            const bInPlane = Math.abs(b.n) <= tol
            const sA = signOf(a.v)
            const sB = signOf(b.v)

            if (aInPlane && bInPlane && sA === 0 && sB === 0) {
                const lo = Math.min(a.u, b.u)
                const hi = Math.max(a.u, b.u)
                const reachesAlong = bilateral
                    ? Math.max(Math.abs(lo), Math.abs(hi)) >= minRadius - tol
                    : hi >= minRadius - tol
                if (reachesAlong) {
                    const enterAlong = bilateral ? lo : Math.max(minRadius, lo)
                    const exitAlong = hi
                    if (exitAlong - enterAlong > tol) {
                        alongCount += 1
                        const at = [
                            origin[0] + u[0] * enterAlong,
                            origin[1] + u[1] * enterAlong,
                            origin[2] + u[2] * enterAlong,
                        ]
                        const alongResidual = Math.max(Math.abs(a.v), Math.abs(b.v), Math.abs(a.n), Math.abs(b.n))
                        events.push(Object.freeze({
                            kind: "along",
                            segmentIndex: seg.segmentIndex,
                            at: Object.freeze([canonicalNumber(at[0]), canonicalNumber(at[1]), canonicalNumber(at[2])]),
                            enterAlong: canonicalNumber(enterAlong),
                            exitAlong: canonicalNumber(exitAlong),
                            overlapLength: canonicalNumber(exitAlong - enterAlong),
                            pathLength: canonicalNumber(seg.pathBefore),
                            residual: canonicalNumber(alongResidual),
                        }))
                    }
                }
                continue
            }

            if (k === 0 && aInPlane && sA === 0 && (sB !== 0 || !bInPlane)) {
                pushPointHit({
                    kind: "cross",
                    seg,
                    t: 0,
                    at: seg.from,
                    along: a.u,
                    side: sB !== 0 ? sB : signOf(b.n),
                    residual: Math.abs(a.n),
                })
            }

            if (sA !== 0 && sB !== 0 && sA !== sB) {
                const t = -a.v / (b.v - a.v)
                const planeDist = a.n + t * (b.n - a.n)
                if (Math.abs(planeDist) <= tol) {
                    const at = [
                        seg.from[0] + t * (seg.to[0] - seg.from[0]),
                        seg.from[1] + t * (seg.to[1] - seg.from[1]),
                        seg.from[2] + t * (seg.to[2] - seg.from[2]),
                    ]
                    pushPointHit({
                        kind: "cross",
                        seg,
                        t,
                        at,
                        along: a.u + t * (b.u - a.u),
                        side: sB,
                        residual: Math.abs(planeDist),
                    })
                }
                continue
            }

            if (bInPlane && sB === 0 && sA !== 0) {
                const nextSeg = run[k + 1] ?? null
                if (!nextSeg) {
                    pushPointHit({
                        kind: "cross",
                        seg,
                        t: 1,
                        at: seg.to,
                        along: b.u,
                        side: -sA,
                        residual: Math.abs(b.n),
                    })
                } else {
                    const nextB = coords(nextSeg.to)
                    const nextInPlane = Math.abs(nextB.n) <= tol
                    const nextSign = signOf(nextB.v)
                    const nA = signOf(a.n)
                    const nextN = signOf(nextB.n)
                    const crossedPlane = !aInPlane && nA !== 0 && nextN !== nA
                    if (nextInPlane && nextSign === 0) {
                        continue
                    }
                    if (nextSign === 0 || nextSign !== sA || crossedPlane) {
                        pushPointHit({
                            kind: "cross",
                            seg,
                            t: 1,
                            at: seg.to,
                            along: b.u,
                            side: nextSign !== 0 && nextSign !== sA ? nextSign : (crossedPlane && nextN !== 0 ? nextN : -sA),
                            residual: Math.abs(b.n),
                        })
                    } else {
                        pushPointHit({
                            kind: "touch",
                            seg,
                            t: 1,
                            at: seg.to,
                            along: b.u,
                            side: 0,
                            residual: Math.abs(b.n),
                        })
                    }
                }
                continue
            }

            if (!aInPlane || !bInPlane) {
                const nA = signOf(a.n)
                const nB = signOf(b.n)
                if (bInPlane && sB === 0 && nA !== 0) {
                    const nextSeg = run[k + 1] ?? null
                    if (!nextSeg) {
                        pushPointHit({
                            kind: "cross",
                            seg,
                            t: 1,
                            at: seg.to,
                            along: b.u,
                            side: -nA,
                            residual: Math.abs(b.n),
                        })
                    } else {
                        const nextB = coords(nextSeg.to)
                        const nextInPlane = Math.abs(nextB.n) <= tol
                        const nextV = signOf(nextB.v)
                        const nextN = signOf(nextB.n)
                        if (nextInPlane && nextV === 0) {
                            continue
                        }
                        if (nextN === 0 || nextN !== nA) {
                            pushPointHit({
                                kind: "cross",
                                seg,
                                t: 1,
                                at: seg.to,
                                along: b.u,
                                side: nextN !== 0 ? nextN : -nA,
                                residual: Math.abs(b.n),
                            })
                        } else {
                            pushPointHit({
                                kind: "touch",
                                seg,
                                t: 1,
                                at: seg.to,
                                along: b.u,
                                side: 0,
                                residual: Math.abs(b.n),
                            })
                        }
                    }
                    continue
                }
                if (nA !== 0 && nB !== 0 && nA !== nB) {
                    const tN = -a.n / (b.n - a.n)
                    const vAt = a.v + tN * (b.v - a.v)
                    if (Math.abs(vAt) <= tol) {
                        const at = [
                            seg.from[0] + tN * (seg.to[0] - seg.from[0]),
                            seg.from[1] + tN * (seg.to[1] - seg.from[1]),
                            seg.from[2] + tN * (seg.to[2] - seg.from[2]),
                        ]
                        pushPointHit({
                            kind: "cross",
                            seg,
                            t: tN,
                            at,
                            along: a.u + tN * (b.u - a.u),
                            side: nB,
                            residual: Math.abs(vAt),
                        })
                    }
                }
            }
        }
    }

    const radii = Object.freeze(crossings.map((c) => c.radius))
    const alongs = Object.freeze(crossings.map((c) => c.along))
    const pathLengths = Object.freeze(crossings.map((c) => c.pathLength))
    const differences = []
    const ratios = []
    for (let i = 1; i < crossings.length; i++) {
        differences.push(canonicalNumber(crossings[i].along - crossings[i - 1].along))
        ratios.push(
            Math.abs(crossings[i - 1].radius) > tol
                ? canonicalNumber(crossings[i].radius / crossings[i - 1].radius)
                : null,
        )
    }

    const complete = trial.extent === "finished"
    return Object.freeze({
        status: "ready",
        kind: "ray-crossing",
        complete,
        asOfCut: !complete,
        extent: trial.extent,
        question,
        trial,
        crossings: Object.freeze(crossings),
        events: Object.freeze(events),
        radii,
        alongs,
        pathLengths,
        differences: Object.freeze(differences),
        ratios: Object.freeze(ratios),
        count: crossings.length,
        distinctPlaces: countDistinctPlaces(crossings, tol),
        alongCount,
        touchCount,
        behindCount,
        walkLength: canonicalNumber(totalLength),
    })
}

export function readNthRayCrossing(reading, index) {
    if (!reading || reading.kind !== "ray-crossing") {
        return Object.freeze({ status: "unavailable", kind: "nth-ray-crossing", reason: "invalid-reading" })
    }
    if (!Number.isSafeInteger(index) || index < 1) {
        return Object.freeze({ status: "unavailable", kind: "nth-ray-crossing", reason: "invalid-index" })
    }
    if (reading.status === "incomplete") {
        return Object.freeze({
            status: "not-observed-yet",
            kind: "nth-ray-crossing",
            index,
            observedCount: reading.count ?? 0,
            alongCount: reading.alongCount ?? 0,
            touchCount: reading.touchCount ?? 0,
            asOfCut: true,
            reason: reading.reason ?? "incomplete",
        })
    }
    if (reading.status !== "ready") {
        return Object.freeze({
            status: "unavailable",
            kind: "nth-ray-crossing",
            index,
            reason: reading.reason ?? "reading-unavailable",
        })
    }
    const crossing = reading.crossings[index - 1] ?? null
    if (crossing) {
        return Object.freeze({
            status: "observed",
            kind: "nth-ray-crossing",
            index,
            crossing,
            radius: crossing.radius,
            along: crossing.along,
            pathLength: crossing.pathLength,
            asOfCut: reading.asOfCut,
        })
    }
    const finishedReason = reading.count === 0 && reading.alongCount > 0
        ? "walk-ran-along-ray"
        : "walk-finished-before-crossing"
    return Object.freeze({
        status: reading.complete ? "not-observed" : "not-observed-yet",
        kind: "nth-ray-crossing",
        index,
        observedCount: reading.count,
        alongCount: reading.alongCount,
        touchCount: reading.touchCount,
        asOfCut: !reading.complete,
        reason: reading.complete ? finishedReason : "trial-unfinished",
    })
}

export function compareRayCrossings(r0, r1) {
    if (!r0 || !r1 || r0.kind !== "ray-crossing" || r1.kind !== "ray-crossing") {
        return Object.freeze({ status: "unavailable", kind: "ray-crossing-diff", reason: "invalid-reading" })
    }
    if (r0.question !== r1.question) {
        return Object.freeze({ status: "unavailable", kind: "ray-crossing-diff", reason: "question-mismatch", before: r0, after: r1 })
    }
    if (!r0.trial || !r1.trial || r0.trial.conditions !== r1.trial.conditions || r0.trial.conditions.comparable !== true) {
        return Object.freeze({ status: "unavailable", kind: "ray-crossing-diff", reason: "incomparable-conditions", before: r0, after: r1 })
    }
    if (r0.status !== "ready" || r1.status !== "ready") {
        return Object.freeze({
            status: "unavailable",
            kind: "ray-crossing-diff",
            reason: r0.status !== "ready" ? (r0.reason ?? r0.status) : (r1.reason ?? r1.status),
            before: r0,
            after: r1,
        })
    }
    const maxCount = Math.max(r0.count, r1.count)
    const tol = r0.question.tolerance
    const entries = []
    for (let i = 1; i <= maxCount; i++) {
        const a = readNthRayCrossing(r0, i)
        const b = readNthRayCrossing(r1, i)
        if (a.status === "observed" && b.status === "observed") {
            entries.push(Object.freeze({
                index: i,
                status: "compared",
                before: a.crossing,
                after: b.crossing,
                radiusDelta: canonicalNumber(b.radius - a.radius),
                alongDelta: canonicalNumber(b.along - a.along),
                radiusRatio: Math.abs(a.radius) > tol ? canonicalNumber(b.radius / a.radius) : null,
                pathLengthDelta: canonicalNumber(b.pathLength - a.pathLength),
                sideChanged: a.crossing.side !== b.crossing.side,
            }))
        } else {
            entries.push(Object.freeze({
                index: i,
                status: b.status !== "observed" ? b.status : a.status,
                before: a.status === "observed" ? a.crossing : null,
                after: b.status === "observed" ? b.crossing : null,
                radiusDelta: null,
                alongDelta: null,
                radiusRatio: null,
                pathLengthDelta: null,
            }))
        }
    }
    return Object.freeze({
        status: "ready",
        kind: "ray-crossing-diff",
        before: r0,
        after: r1,
        countDelta: r1.count - r0.count,
        distinctPlacesDelta: r1.distinctPlaces - r0.distinctPlaces,
        asOfCut: r0.asOfCut || r1.asOfCut,
        entries: Object.freeze(entries),
    })
}

