import { collectErrors, parseProgram } from "../../turtling/parse.js"
import { makeAuditionCue } from "../../turtling/play_cue_paint.js"
import {
    applyCheckedSplice,
    argumentRangeForQuestion,
    captureConditions,
    compareOccurrences,
    compareWholeWalks,
    createOccurrenceQuestion,
    createSourceSnapshot,
    readOccurrence,
    readWholeWalk,
    createTrialFrontier,
    transportOccurrenceQuestion,
} from "../../turtling/trial_reading.js"
import { nearestSighting } from "../../turtling/witness.js"

const DEFAULT_CAPS = Object.freeze({ maxCommands: 2048, maxTicks: 128 })
const NUMERIC_LITERAL_RE = /^-?(?:\d+\.?\d*|\.\d+)$/

const roundNum = (n, decimals = 2) => {
    if (!Number.isFinite(n)) return null
    const scale = 10 ** decimals
    const rounded = Math.round(n * scale) / scale
    return Object.is(rounded, -0) ? 0 : rounded
}

const fmtNum = (n) => {
    const r = roundNum(n, 2)
    return r == null ? "?" : String(r)
}

const lineSpanAt = (source, offset) => {
    let line = 1
    let lineStart = 0
    for (let i = 0; i < offset; i++) {
        if (source.charCodeAt(i) === 10) {
            line += 1
            lineStart = i + 1
        }
    }
    const nl = source.indexOf("\n", lineStart)
    const lineEnd = nl === -1 ? source.length : nl
    return { line, lineStart, lineEnd }
}

const isBareLetNumericRhs = (source, from, to) => {
    if (typeof source !== "string") return false
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > source.length) {
        return false
    }
    const raw = source.slice(from, to)
    if (!NUMERIC_LITERAL_RE.test(raw) || !Number.isFinite(Number(raw))) return false
    const { line, lineStart, lineEnd } = lineSpanAt(source, from)
    if (to > lineEnd) return false

    let ast
    try {
        ast = parseProgram(source)
    } catch {
        return false
    }
    if (collectErrors(ast).length > 0) return false
    const decl = ast.find((node) => node?.type === "Declaration" && node.span?.line === line)
    if (!decl) return false
    const expr = typeof decl.meta?.expr === "string" ? decl.meta.expr.trim() : ""
    if (expr !== raw) return false

    const lineText = source.slice(lineStart, lineEnd)
    const eqIdx = lineText.indexOf("=")
    if (eqIdx === -1) return false
    const relFrom = from - lineStart
    const relTo = to - lineStart
    if (relFrom <= eqIdx) return false
    if (lineText.slice(eqIdx + 1, relFrom).trim() !== "") return false
    const tail = lineText.slice(relTo).trim()
    if (tail !== "" && !tail.startsWith("#")) return false
    return true
}

const pointToSegmentDist3 = (pt, from, to) => {
    const dx = to[0] - from[0]
    const dy = to[1] - from[1]
    const dz = to[2] - from[2]
    const lenSq = dx * dx + dy * dy + dz * dz
    let t = lenSq > 0
        ? ((pt[0] - from[0]) * dx + (pt[1] - from[1]) * dy + (pt[2] - from[2]) * dz) / lenSq
        : 0
    t = Math.min(1, Math.max(0, t))
    return Math.hypot(pt[0] - (from[0] + dx * t), pt[1] - (from[1] + dy * t), pt[2] - (from[2] + dz * t))
}

const hitsDrawnInk = (walk, worldPoint, maxDist) => {
    if (!walk || walk.status !== "ready") return false
    if (walk.segmentsOverflow === true || !Array.isArray(walk.segments)) return true
    for (const seg of walk.segments) {
        if (!seg?.from || !seg?.to) continue
        if (pointToSegmentDist3(worldPoint, seg.from, seg.to) <= maxDist) return true
    }
    return false
}

const formatNumericLiteral = (value) => {
    if (typeof value === "number") {
        if (!Number.isFinite(value)) return null
        const clean = Object.is(value, -0) ? 0 : value
        return String(clean)
    }
    if (typeof value === "string") {
        const trimmed = value.trim()
        if (!NUMERIC_LITERAL_RE.test(trimmed)) return null
        const n = Number(trimmed)
        if (!Number.isFinite(n)) return null
        return trimmed
    }
    return null
}

const extractAtomicEdits = (changes) => {
    if (!changes) return null
    if (typeof changes.iterChanges === "function") {
        const edits = []
        changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
            edits.push({
                from: fromA,
                to: toA,
                insert: typeof inserted === "string" ? inserted : inserted.toString(),
            })
        })
        return edits
    }
    if (Array.isArray(changes)) {
        const edits = []
        for (const c of changes) {
            if (!c || !Number.isInteger(c.from) || !Number.isInteger(c.to) || typeof c.insert !== "string") {
                return null
            }
            edits.push({ from: c.from, to: c.to, insert: c.insert })
        }
        return edits
    }
    if (Number.isInteger(changes.from) && Number.isInteger(changes.to) && typeof changes.insert === "string") {
        return [{ from: changes.from, to: changes.to, insert: changes.insert }]
    }
    return null
}

const buildLeverReadout = (before, after, comparison) => {
    if (!before || before.status !== "matched" || !after || after.status !== "matched") {
        return Object.freeze({
            status: after?.status ?? "unavailable",
            before: before ?? null,
            after: after ?? null,
            fromLength: before?.status === "matched" ? before.chordLength : null,
            toLength: null,
            lengthDelta: null,
            endDisplacement: null,
            beforeEnd: before?.status === "matched" ? before.endPosition : null,
            afterEnd: null,
            label: null,
        })
    }
    const fromLength = roundNum(before.chordLength, 3)
    const toLength = roundNum(after.chordLength, 3)
    const lengthDelta = roundNum(comparison?.chordLengthDelta ?? (after.chordLength - before.chordLength), 3)
    const endDisplacement = roundNum(comparison?.endDisplacement ?? 0, 3)
    return Object.freeze({
        status: "ready",
        before,
        after,
        fromLength,
        toLength,
        lengthDelta,
        endDisplacement,
        beforeEnd: before.endPosition,
        afterEnd: after.endPosition,
        label: `${fmtNum(fromLength)} → ${fmtNum(toLength)}`,
    })
}

export function createOccurrenceWatch({
    turtle,
    cueKey = "occurrence-watch",
    caps = DEFAULT_CAPS,
    getAmbients = () => turtle?.ambientsSnapshot?.() ?? [],
    now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true,
} = {}) {
    let alive = true
    let generation = 0
    let leverGeneration = 0
    let session = null

    const clearCue = () => {
        turtle?.setCue?.(cueKey, null)
    }

    const publishAuthoredCue = () => {
        if (!session || session.status !== "active" || session.current?.status !== "matched") {
            clearCue()
            return
        }
        const pivotPose = Object.freeze({
            position: session.current.position,
            rotation: session.current.rotation,
        })
        const cue = makeAuditionCue({
            candidate: {
                status: "ready",
                segments: [],
                glides: [],
                turns: [],
                heads: [],
                segmentsOverflow: false,
            },
            diff: null,
            pivotPose,
            startedAt: now(),
            reducedMotion: Boolean(reducedMotion()),
            immediate: true,
        })
        turtle?.setCue?.(cueKey, cue)
    }

    const clear = () => {
        generation += 1
        leverGeneration += 1
        session?.frontier.close()
        session = null
        clearCue()
    }

    const holdFromWorldPoint = ({
        bufferId = null,
        docRevision = 0,
        docText = "",
        worldPoint = null,
        maxDist = 20,
    } = {}) => {
        if (!alive) return Object.freeze({ ok: false, reason: "disposed" })
        if (!Array.isArray(worldPoint) || worldPoint.length !== 3 || !worldPoint.every(Number.isFinite)) {
            return Object.freeze({ ok: false, reason: "invalid-point" })
        }
        const cond = captureConditions({ caps, ambients: getAmbients() })
        if (!cond.ok) return Object.freeze({ ok: false, reason: cond.reason })
        const snapshot = createSourceSnapshot(docText, { revision: docRevision })
        if (!snapshot) return Object.freeze({ ok: false, reason: "invalid-snapshot" })

        const frontier = createTrialFrontier(cond.conditions)
        const trial = frontier.read(snapshot, { witness: true })
        if (trial.status !== "ready" || !trial.witness) {
            return Object.freeze({ ok: false, reason: trial.reason ?? "trial-unavailable" })
        }

        const baselineWalk = readWholeWalk(trial)
        if (!hitsDrawnInk(baselineWalk, worldPoint, maxDist)) {
            return Object.freeze({ ok: false, reason: "no-drawn-ink" })
        }

        const picked = nearestSighting(trial.witness, worldPoint, { maxDist })
        if (!picked || !Array.isArray(picked.matches) || picked.matches.length === 0) {
            return Object.freeze({ ok: false, reason: "no-hit" })
        }
        if (picked.matches.length > 1) {
            return Object.freeze({ ok: false, reason: "ambiguous", matchCount: picked.matches.length })
        }

        const question = createOccurrenceQuestion(trial, picked.matches[0])
        if (question.status !== "active") {
            return Object.freeze({ ok: false, reason: question.reason ?? "unsupported" })
        }

        const reference = readOccurrence(trial, question)
        if (reference.status !== "matched") {
            return Object.freeze({ ok: false, reason: reference.reason ?? reference.status })
        }
        const sourceRange = argumentRangeForQuestion(question, 0)

        generation += 1
        leverGeneration += 1
        session = {
            generation,
            bufferId,
            docRevision,
            frontier,
            snapshot,
            trial,
            baselineWalk,
            question,
            sourceRange,
            reference,
            current: reference,
            comparison: compareOccurrences(reference, reference),
            status: "active",
            reason: null,
            lever: null,
        }
        publishAuthoredCue()
        return Object.freeze({
            ok: true,
            generation: session.generation,
            lineageId: question.lineageId,
            sourceRange,
            reference,
        })
    }

    const markUnsupported = (reason, nextRevision) => {
        if (!session) return
        session.docRevision = nextRevision
        session.status = "unsupported"
        session.reason = reason
        session.current = null
        session.comparison = null
        session.sourceRange = null
        session.lever = null
        clearCue()
    }

    const onDocChange = ({
        bufferId = null,
        docRevision = 0,
        docText = "",
        changes = null,
    } = {}) => {
        if (!alive || !session) return false
        if (bufferId !== session.bufferId) {
            clear()
            return false
        }
        session.lever = null
        leverGeneration += 1

        if (session.status === "unsupported" || session.status === "broken") {
            session.docRevision = docRevision
            clearCue()
            return true
        }

        const edits = extractAtomicEdits(changes)
        if (!edits) {
            if (docText === session.snapshot.source) {
                session.docRevision = docRevision
                return true
            }
            markUnsupported("unknown-change", docRevision)
            return true
        }
        if (edits.length === 0) {
            if (docText === session.snapshot.source) {
                session.docRevision = docRevision
                return true
            }
            markUnsupported("unknown-change", docRevision)
            return true
        }
        if (edits.length > 1) {
            markUnsupported("compound-edit", docRevision)
            return true
        }

        const [{ from, to, insert }] = edits
        const expectedText = session.snapshot.source.slice(from, to)
        const spliced = applyCheckedSplice(session.snapshot, {
            from,
            to,
            expectedText,
            insert,
        })
        if (!spliced.ok || spliced.toSnapshot.source !== docText) {
            markUnsupported("desynced-change", docRevision)
            return true
        }

        const transported = transportOccurrenceQuestion(session.question, spliced.edit)
        session.snapshot = spliced.toSnapshot
        session.docRevision = docRevision
        session.question = transported

        if (transported.status === "pending") {
            session.status = "pending"
            session.reason = transported.reason ?? "parse-error"
            session.current = null
            session.comparison = null
            session.sourceRange = null
            clearCue()
            return true
        }
        if (transported.status !== "active") {
            session.status = "broken"
            session.reason = transported.reason ?? transported.status
            session.current = null
            session.comparison = null
            session.sourceRange = null
            clearCue()
            return true
        }

        const nextTrial = session.frontier.read(session.snapshot, { witness: true })
        const nextReading = readOccurrence(nextTrial, transported)
        const comparison = compareOccurrences(session.reference, nextReading)
        session.trial = nextTrial
        session.baselineWalk = nextTrial.status === "ready" ? readWholeWalk(nextTrial) : null
        session.sourceRange = argumentRangeForQuestion(transported, 0)
        session.current = nextReading
        session.comparison = comparison
        session.status = nextReading.status === "matched" ? "active" : nextReading.status
        session.reason = nextReading.status === "matched" ? null : (nextReading.reason ?? nextReading.status)
        publishAuthoredCue()
        return true
    }

    const armLiteralLever = ({ from, to } = {}) => {
        if (!alive || !session) return Object.freeze({ ok: false, reason: "no-watch" })
        if (session.status !== "active" || session.current?.status !== "matched") {
            return Object.freeze({ ok: false, reason: session.reason ?? session.status })
        }
        const source = session.snapshot.source
        if (!isBareLetNumericRhs(source, from, to)) {
            return Object.freeze({ ok: false, reason: "not-let-numeric-literal" })
        }
        const originalText = source.slice(from, to)
        leverGeneration += 1
        session.lever = {
            generation: leverGeneration,
            from,
            to,
            originalText,
            originalValue: Number(originalText),
            candidateText: null,
            candidateReading: null,
            comparison: null,
            vsReference: null,
            readout: null,
        }
        publishAuthoredCue()
        return Object.freeze({
            ok: true,
            generation: session.lever.generation,
            from,
            to,
            originalText,
            originalValue: session.lever.originalValue,
        })
    }

    const clearLeverCandidate = (lever, reading = null, comparison = null, vsReference = null, readout = null) => {
        lever.candidateText = null
        lever.candidateReading = reading
        lever.comparison = comparison
        lever.vsReference = vsReference
        lever.readout = readout
        publishAuthoredCue()
    }

    const auditionLiteral = (nextValue, { generation: expectedLeverGen = null } = {}) => {
        if (!alive || !session || !session.lever) {
            return Object.freeze({ ok: false, reason: "no-lever" })
        }
        const lever = session.lever
        if (expectedLeverGen != null && lever.generation !== expectedLeverGen) {
            return Object.freeze({ ok: false, reason: "stale-lever" })
        }
        if (session.status !== "active" || session.current?.status !== "matched") {
            clearLeverCandidate(lever)
            return Object.freeze({ ok: false, reason: session.reason ?? session.status })
        }
        const candidateText = formatNumericLiteral(nextValue)
        if (candidateText == null) {
            clearLeverCandidate(lever)
            return Object.freeze({ ok: false, reason: "invalid-literal" })
        }
        const spliced = applyCheckedSplice(session.snapshot, {
            from: lever.from,
            to: lever.to,
            expectedText: lever.originalText,
            insert: candidateText,
        })
        if (!spliced.ok) {
            clearLeverCandidate(lever)
            return Object.freeze({ ok: false, reason: spliced.reason ?? "splice-failed" })
        }

        const candQuestion = transportOccurrenceQuestion(session.question, spliced.edit)
        const candTrial = session.frontier.read(spliced.toSnapshot, { witness: true })
        const candReading = candQuestion.status === "active"
            ? readOccurrence(candTrial, candQuestion)
            : Object.freeze({ status: candQuestion.status, reason: candQuestion.reason ?? null })
        const comparison = compareOccurrences(session.current, candReading)
        const vsReference = compareOccurrences(session.reference, candReading)
        const readout = buildLeverReadout(session.current, candReading, comparison)

        if (candTrial.status !== "ready" || candReading.status !== "matched") {
            const reason = candTrial.status !== "ready"
                ? (candTrial.reason ?? candTrial.status)
                : (candReading.status === "unreached" ? "no-captured-occurrence" : (candReading.reason ?? candReading.status))
            clearLeverCandidate(lever, candReading, comparison, vsReference, readout)
            return Object.freeze({
                ok: false,
                reason,
                candidateReading: candReading,
                comparison,
                vsReference,
                readout,
            })
        }

        lever.candidateText = candidateText
        lever.candidateReading = candReading
        lever.comparison = comparison
        lever.vsReference = vsReference
        lever.readout = readout

        const candWalk = readWholeWalk(candTrial)
        const walkDiff = session.baselineWalk?.status === "ready"
            ? compareWholeWalks(session.baselineWalk, candWalk)
            : null
        const pivotPose = Object.freeze({
            position: candReading.position,
            rotation: candReading.rotation,
        })
        const cue = makeAuditionCue({
            candidate: candWalk,
            diff: walkDiff,
            pivotPose,
            startedAt: now(),
            reducedMotion: Boolean(reducedMotion()),
            immediate: true,
        })
        turtle?.setCue?.(cueKey, cue)

        return Object.freeze({
            ok: true,
            generation: lever.generation,
            candidateText,
            candidateReading: candReading,
            comparison,
            vsReference,
            readout,
        })
    }

    const cancelLever = () => {
        if (!alive || !session || !session.lever) return false
        session.lever = null
        leverGeneration += 1
        publishAuthoredCue()
        return true
    }

    const validateLeverCommit = ({
        bufferId = null,
        docRevision = 0,
        docText = "",
        generation: expectedLeverGen = null,
    } = {}) => {
        if (!alive || !session || !session.lever) return null
        const lever = session.lever
        if (expectedLeverGen != null && lever.generation !== expectedLeverGen) return null
        if (lever.candidateText == null || lever.candidateReading?.status !== "matched") return null
        if (session.bufferId !== bufferId || session.docRevision !== docRevision) return null
        if (docText !== session.snapshot.source) return null
        if (docText.slice(lever.from, lever.to) !== lever.originalText) return null
        return Object.freeze({
            from: lever.from,
            to: lever.to,
            expectedText: lever.originalText,
            insert: lever.candidateText,
        })
    }

    return {
        get state() {
            if (!session) {
                return Object.freeze({
                    active: false,
                    status: "idle",
                    reason: null,
                    bufferId: null,
                    docRevision: null,
                    generation,
                    lineageId: null,
                    sourceRange: null,
                    reference: null,
                    current: null,
                    comparison: null,
                    lever: null,
                })
            }
            const lever = session.lever
                ? Object.freeze({
                    generation: session.lever.generation,
                    from: session.lever.from,
                    to: session.lever.to,
                    originalText: session.lever.originalText,
                    originalValue: session.lever.originalValue,
                    candidateText: session.lever.candidateText,
                    candidateReading: session.lever.candidateReading,
                    comparison: session.lever.comparison,
                    vsReference: session.lever.vsReference,
                    readout: session.lever.readout,
                })
                : null
            return Object.freeze({
                active: true,
                status: session.status,
                reason: session.reason,
                bufferId: session.bufferId,
                docRevision: session.docRevision,
                generation: session.generation,
                lineageId: session.question.lineageId ?? null,
                sourceRange: session.sourceRange,
                reference: session.reference,
                current: session.current,
                comparison: session.comparison,
                lever,
            })
        },
        holdFromWorldPoint,
        onDocChange,
        armLiteralLever,
        auditionLiteral,
        cancelLever,
        validateLeverCommit,
        clear,
        dispose() {
            if (!alive) return
            clear()
            alive = false
        },
    }
}
