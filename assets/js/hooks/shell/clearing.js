import { createCompletionField } from "../../editor/completion-field.js"
import { createNumberScrubExtension } from "../../editor/number-scrub-extension.js"
import { createSlotInstrumentHost } from "../../editor/slot-instrument.js"
import { createInkTrayInstrument } from "../../editor/ink-tray.js"
import { createProposalGhostText } from "../../editor/proposal-ghost-text.js"
import { buildPeerProposal } from "../../editor/proposal-splice.js"
import { createWitnessLens } from "../../editor/witness-lens.js"
import { createTermFocus, followPlay, termInspection } from "../../editor/term-focus.js"
import { functionTrial } from "../../editor/function-trial.js"
import { evaluateCandidate } from "../../turtling/detached_eval.js"
import { makeProposalCue } from "../../turtling/play_cue_paint.js"
import { nearestSightingProjected } from "../../turtling/witness.js"
import { classifyCursor, collectDocScope } from "../../turtling/vocabulary.js"
import { blockDelta, classify, ROLE, splitLines } from "../../turtling/parse.js"
import { bareCommandSlotAt, requiredSlotsOf, openSlotAt, blockHeaderJumpAt, blockOpenAt, POINT_COMMANDS } from "../../turtling/forms.js"
import { extractRhythm, solveSlotGhost, supportsPointer, supportsRayOccurrence } from "../../turtling/pointer_field.js"
import { HIT_RADIUS } from "../../turtling/laws/feel.js"
import { isTextTarget } from "../../utils/focus.js"
import { createProposalField } from "./proposal-field-bind.js"
import { createOccurrenceWatch } from "./occurrence-watch.js"
import { createSlotAudition } from "./slot-audition.js"
import { createWitnessField } from "./witness-field-bind.js"

export function resolveClearingEscapeOwner({
    target = null,
    editorDom = null,
    inEditor = false,
    isHandGrabbing = false,
    isMoonlightHeld = false,
    scrubActive = false,
    instrumentActive = false,
    completionActive = false,
    snippetActive = false,
    proposalPhase = "idle",
    witnessPhase = "idle",
} = {}) {
    if (isHandGrabbing === true) return "hand-grab"
    const insideEditor = inEditor === true || Boolean(target && editorDom && editorDom.contains?.(target))
    if (target && !insideEditor && isTextTarget(target)) return "editor-input"
    if (!insideEditor && isMoonlightHeld === true) return "moonlight"
    if (scrubActive === true) return "scrub"
    if (instrumentActive === true) return "instrument"
    if (completionActive === true) return "completion"
    if (snippetActive === true) return "snippet"
    if (proposalPhase !== "idle") return "proposal"
    if (witnessPhase !== "idle") return "witness"
    return null
}

const lineOf = (state) => {
    try {
        return state.doc.lineAt(state.selection.main.head).number
    } catch {
        return 1
    }
}

const blankLine = (docText, line) => {
    const lines = String(docText ?? "").split(/\r\n|\r|\n/)
    if (!Number.isInteger(line) || line < 1 || line > lines.length) return docText
    lines[line - 1] = ""
    return lines.join("\n")
}

const localVars = (docText, line) => {
    if (!/\blet\b/.test(docText)) return {}
    const scope = collectDocScope(blankLine(docText, line), line)
    const vars = {}
    for (const local of scope.locals) {
        const source = typeof local.source === "string" ? local.source.trim() : ""
        if (!source) continue
        if (/^-?\d+(?:\.\d+)?$/.test(source)) vars[local.name] = Number(source)
        else if (/^'.*'$/.test(source) || /^".*"$/.test(source)) vars[local.name] = source.slice(1, -1)
    }
    return vars
}

const augmentWitness = (witness, docText, line) => {
    const vars = localVars(docText, line)
    const missing = {}
    for (const [name, value] of Object.entries(vars)) {
        const known = witness?.sightings?.some(s => s.line <= line && s.vars && Object.hasOwn(s.vars, name)) === true
        if (!known) missing[name] = value
    }
    if (Object.keys(missing).length === 0) return witness
    const base = witness && Array.isArray(witness.sightings) ? witness : { sightings: [] }
    return Object.freeze({
        ...base,
        sightings: Object.freeze([
            ...base.sightings,
            Object.freeze({
                seq: Number.MAX_SAFE_INTEGER,
                line,
                endLine: line,
                vars: Object.freeze(missing),
                position: null,
                endPosition: null,
                displaced: false,
                penDown: false,
                callDepth: 0,
                callStack: Object.freeze([]),
                loopPath: Object.freeze([]),
                stmtTag: null,
                drew: false,
                omittedVars: 0,
            }),
        ]),
    })
}

const ambientExtraKey = (extra) => {
    if (extra == null) return ""
    if (typeof extra !== "object") return String(extra)
    return Object.keys(extra).sort().map((key) => `${key}=${String(extra[key])}`).join(",")
}

const ambientKey = (ambients) => {
    if (!Array.isArray(ambients) || ambients.length === 0) return ""
    let out = ""
    for (const a of ambients) {
        if (!a?.present) {
            out += `${a?.name ?? ""}:0;`
            continue
        }
        const p = a.position
        const r = a.rotation
        out += `${a.name}:1:${p ? `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)},${Math.round(p[2] * 10)}` : ""}:${r ? `${Math.round(r.w * 1000)},${Math.round(r.x * 1000)},${Math.round(r.y * 1000)},${Math.round(r.z * 1000)}` : ""}:${a.delegate ?? ""}:${ambientExtraKey(a.extra)};`
    }
    return out
}

const isLiterateDoc = (source) => classify(splitLines(source)).some(row => row.role !== ROLE.code)

const enclosingBeingAt = (docText, line) => {
    const lines = splitLines(docText)
    const limit = Math.min(Number.isInteger(line) ? line - 1 : lines.length, lines.length)
    const stack = []
    for (let i = 0; i < limit; i++) {
        const text = lines[i] ?? ""
        const delta = blockDelta(text)
        if (delta > 0) {
            const m = /^\s*as\s+([A-Za-z_][\w-]*)\s+do\b/.exec(text)
            stack.push(m ? m[1] : null)
        } else if (delta < 0 && stack.length > 0) {
            stack.pop()
        }
    }
    for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i]) return stack[i]
    }
    return null
}

const remainingSlotSeeds = (form, argIndex) => {
    const tail = requiredSlotsOf(form).slice(argIndex + 1)
    const parts = []
    for (const slot of tail) {
        const seed = slot?.seed
        if (seed !== undefined && seed !== null && seed !== "" && seed !== "?") parts.push(String(seed))
    }
    return parts.join(" ")
}

const showInlineReadout = (docText, context) => {
    if (!context || typeof docText !== "string") return true
    const lineStart = docText.lastIndexOf("\n", Math.max(0, context.from - 1)) + 1
    const lineEndIdx = docText.indexOf("\n", context.to)
    const lineEnd = lineEndIdx < 0 ? docText.length : lineEndIdx
    if (docText.slice(context.to, lineEnd).trim().length > 0) return false
    const before = docText.slice(lineStart, context.from).trimEnd()
    if (before.length === 0) return true
    return !"+-*/^%<>&|~,([".includes(before[before.length - 1])
}

const EMPTY_CACHE = Object.freeze({ docText: null, line: null, ambients: "", witness: null })

const EVAL_CAPS = Object.freeze({ maxCommands: 2048 })

export function createClearing({
    cm6,
    turtle,
    viewOf,
    bufferIdOf = null,
    readPlay = null,
    isWitnessSuppressed = null,
    onAuditionVisibilityChange = null,
    onVisitChange = null,
    visitComparison = null,
    requestFrame = null,
    cancelFrame = null,
}) {
    let alive = true
    let docRevision = 0
    let bufferId = bufferIdOf?.() ?? null
    let witnessCache = EMPTY_CACHE
    let prismWitnessCache = EMPTY_CACHE
    let proposalField = null
    let slotAudition = null
    let occurrenceWatch = null
    let witnessField = null
    let completionField = null
    let slotInstrument = null
    let numberScrub = null
    let scrubCueActive = false
    let scrubLastCue = null
    let scrubPending = null
    let scrubFrame = null
    let scrubToken = 0
    let inspectionTimer = null
    let moonChanging = false
    let lastSpatialSig = null
    let exhaledAt = null
    let pointerArmed = false
    let offAmbientChange = null

    const isHandGrabbing = () => Boolean(turtle?.moonState?.grabbing)
    const isMoonlightHeld = () => Boolean(turtle?.moonState?.comparing || turtle?.moonState?.grabbing)
    const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now())
    const isReducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true

    const getAmbients = () => turtle?.refreshAmbients?.() ?? turtle?.ambientsSnapshot?.() ?? []

    const scheduleScrubFrame = (fn) => {
        if (typeof requestFrame === "function") return requestFrame(fn)
        if (typeof requestAnimationFrame === "function") return requestAnimationFrame(fn)
        fn()
        return null
    }

    const cancelScrubFrame = (id) => {
        if (id == null) return
        if (typeof cancelFrame === "function") cancelFrame(id)
        else if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id)
    }

    const previewSeries = (candidate, site, witness) => {
        if (!visitComparison?.active) return
        const state = viewOf?.()?.state
        let changes = null
        if (candidate && site && state?.changes) {
            const { from, to } = site
            const end = candidate.length - (state.doc.length - to)
            if (from >= 0 && to >= from && to <= state.doc.length && end >= from) {
                const edit = state.changes({ from, to, insert: candidate.slice(from, end) })
                if (edit.apply(state.doc).toString() === candidate) changes = edit
            }
        }
        if (visitComparison.preview(changes ? candidate : null, witness, changes)) {
            if (witnessField.state.docRevision === docRevision) witnessField.refresh()
            onVisitChange?.()
        }
    }
    const clearScrubPreview = () => {
        previewSeries(null)
        scrubToken += 1
        scrubPending = null
        cancelScrubFrame(scrubFrame)
        scrubFrame = null
        scrubLastCue = null
        if (scrubCueActive) {
            scrubCueActive = false
            turtle?.setCue?.("number-scrub", null)
        }
    }

    const evaluateScrubCandidate = (candidateDoc) => {
        const ambients = getAmbients()
        const compare = visitComparison?.active === true
        const witness = compare && ambients.length === 0 ? termInspection.witness : null
        let res = evaluateCandidate(candidateDoc, { ambients, caps: EVAL_CAPS, witness })
        if (res.status === "unavailable" && res.reason === "nondeterministic-random") {
            res = evaluateCandidate(candidateDoc, { ambients, caps: EVAL_CAPS, allowRandom: true })
        }
        if (res.status === "unavailable" && (res.reason === "unsettled-trial" || res.reason === "age-outside-trial")) {
            const playhead = turtle?.compositor?.playhead
            const lastTick = turtle?.scheduler?.lastTickTime
            const ageMs = Number.isFinite(playhead)
                ? Math.max(0, playhead)
                : (Number.isFinite(lastTick) ? Math.max(0, lastTick) : 1000)
            res = evaluateCandidate(candidateDoc, { ambients, caps: EVAL_CAPS, ageMs })
            if (res.status === "unavailable" && res.reason === "nondeterministic-random") {
                res = evaluateCandidate(candidateDoc, { ambients, caps: EVAL_CAPS, ageMs, allowRandom: true })
            }
        }
        const comparisonWitness = compare
            ? (ambients.length === 0
                ? (res.status === "ready" ? res.witness : null)
                : evaluateCandidate(candidateDoc, { ...termInspection, caps: EVAL_CAPS }).witness ?? null)
            : null
        return { res, comparisonWitness }
    }

    const publishScrubPreview = (payload) => {
        if (!alive || !payload || typeof payload.candidateDoc !== "string") {
            clearScrubPreview()
            return
        }
        if (payload.changed === false) {
            previewSeries(null)
            scrubLastCue = null
            if (scrubCueActive) {
                scrubCueActive = false
                turtle?.setCue?.("number-scrub", null)
            }
            return
        }
        const { res, comparisonWitness } = evaluateScrubCandidate(payload.candidateDoc)
        previewSeries(payload.candidateDoc, payload.target, comparisonWitness)
        if (res.status === "ready" && res.cue) {
            scrubLastCue = res.cue
            scrubCueActive = true
            turtle?.setCue?.("number-scrub", makeProposalCue({
                cue: res.cue,
                stale: false,
                startedAt: nowMs(),
                reducedMotion: isReducedMotion(),
                immediate: true,
            }))
            return
        }
        if (scrubLastCue) {
            scrubCueActive = true
            turtle?.setCue?.("number-scrub", makeProposalCue({
                cue: scrubLastCue,
                stale: true,
                startedAt: nowMs(),
                reducedMotion: isReducedMotion(),
                immediate: true,
            }))
        }
    }

    const queueScrubPreview = (payload) => {
        if (!alive) return
        scrubPending = payload
        if (scrubFrame != null) return
        const token = scrubToken
        scrubFrame = scheduleScrubFrame(() => {
            scrubFrame = null
            if (!alive || token !== scrubToken) return
            const next = scrubPending
            scrubPending = null
            if (next) publishScrubPreview(next)
        })
    }

    const setAmbientWatch = (active) => {
        if (active) {
            if (!offAmbientChange && alive) {
                offAmbientChange = turtle?.onAmbientChange?.(() => refreshSpatialGhost()) ?? null
            }
        } else if (offAmbientChange) {
            offAmbientChange()
            offAmbientChange = null
        }
    }

    const baselineWitness = (docText, line) => {
        const active = witnessField?.state
        if (active?.phase === "active" && active.witness && active.docRevision === docRevision) return active.witness
        const blanked = blankLine(docText, line)
        const ambients = getAmbients()
        const ambKey = ambientKey(ambients)
        if (witnessCache.docText === blanked && witnessCache.line === line && witnessCache.ambients === ambKey) {
            return witnessCache.witness
        }
        const options = {
            witness: true,
            ambients,
            witnessOnly: true,
            caps: EVAL_CAPS,
        }
        let result = evaluateCandidate(blanked, options)
        if (result.status !== "ready" && blanked !== docText) result = evaluateCandidate(docText, options)
        const witness = result.status === "ready" ? augmentWitness(result.witness, docText, line) : null
        witnessCache = Object.freeze({ docText: blanked, line, ambients: ambKey, witness })
        return witness
    }

    const documentWitness = (docText, state) => {
        const ambients = getAmbients()
        const ambKey = ambientKey(ambients)
        if (prismWitnessCache.docText === docText && prismWitnessCache.ambients === ambKey) return prismWitnessCache.witness
        const options = { witness: true, witnessOnly: true, ambients, caps: EVAL_CAPS }
        let result = evaluateCandidate(docText, options)
        const blanked = blankLine(docText, lineOf(state))
        if (result.status !== "ready" && blanked !== docText) result = evaluateCandidate(blanked, options)
        const witness = result.status === "ready" ? result.witness : null
        prismWitnessCache = Object.freeze({ ...EMPTY_CACHE, docText, ambients: ambKey, witness })
        return witness
    }

    const getWitness = (docText, state) => baselineWitness(docText, lineOf(state))

    const escapeOwner = (target = null, { inEditor = false } = {}) => {
        const view = viewOf?.()
        return resolveClearingEscapeOwner({
            target,
            editorDom: view?.dom ?? null,
            inEditor,
            isHandGrabbing: isHandGrabbing(),
            isMoonlightHeld: isMoonlightHeld(),
            scrubActive: numberScrub?.isScrubbing() === true,
            instrumentActive: slotInstrument?.isOpen(view) === true,
            completionActive: completionField?.isOpen(view) === true,
            snippetActive: completionField?.isSnippetActive(view) === true,
            proposalPhase: proposalField?.state?.phase ?? "idle",
            witnessPhase: witnessField?.state?.phase ?? "idle",
        })
    }

    const focusTerm = onVisitChange ? createTermFocus() : null
    let pausedAt = null
    let released = false
    function watch(term) {
        const held = witnessField.state.watching
        if (!witnessField.watch(term)) return false
        if (held) {
            released = true
            witnessLens.exhale?.(viewOf?.(), term)
        }
        return true
    }
    function onPlay() {
        if (!alive || !focusTerm || !witnessField) return
        const play = readPlay?.()
        const now = play?.phase === 'paused' && play.authorized && play.canScrub &&
            play.caughtUp !== false ? play.tMs : null
        const moved = now !== null && now !== pausedAt
        pausedAt = now
        if (play?.phase !== "paused") released = false
        const state = witnessField.state
        if (state.watching || state.following) return followPlay(witnessField, play)
        if (released || !moved || state.question || state.caller || (state.phase !== "idle" && !state.term)) return
        const view = viewOf?.()
        if (view && !view.destroyed) focusTerm(witnessField, view.state.doc, view.state.selection.main, docRevision, play)
    }
    const inspectAtCaret = (inputs = null) => {
        if (!alive || !witnessField) return false
        const view = viewOf?.()
        if (!view || view.destroyed) return false
        const line = view.state.doc.lineAt(view.state.selection.main.head)
        const trial = functionTrial(line, null, inputs)
        return trial ? witnessField.showSeries(trial, docRevision) : false
    }

    const handleEscape = (target = null, opts = {}) => {
        if (!alive) return false
        const owner = escapeOwner(target, opts)
        const view = viewOf?.()
        if (owner === "scrub") {
            return numberScrub?.cancel(view) === true
        }
        if (owner === "instrument") {
            return slotInstrument?.close(view, { revert: true, markDismissed: true }) === true
        }
        if (owner === "completion") {
            completionField?.close(view, { dismissWrap: true })
            if (proposalField?.state?.proposal?.kind === "completion") proposalField.clear()
            return true
        }
        if (owner === "snippet") {
            const cleared = completionField?.clearSnippet(view) === true
            if (cleared) refreshSpatialGhost()
            return cleared
        }
        if (occurrenceWatch?.state?.lever) return occurrenceWatch.cancelLever() === true
        if (owner === "proposal") return proposalField?.exhale() === true
        if (owner === "witness") {
            if (witnessField.state.watching) return watch(witnessField.state.term)
            released = true
            return witnessField.clear()
        }
        if (slotAudition?.state?.armed) slotAudition.retire()
        return false
    }

    const proposeCompletion = (spliced) => {
        slotAudition?.retire()
        const view = viewOf?.()
        if (!alive || !view || view.destroyed) return
        const main = view.state.selection?.main
        const selectionSignature = main ? `${main.from}-${main.to}` : `${spliced.ghostAnchor.from}-${spliced.ghostAnchor.to}`
        const context = { docRevision, selectionSignature, bufferId }
        const id = `completion:${spliced.item.label}:${docRevision}`
        const source = view.state.doc.toString()
        const inlineReadout = showInlineReadout(source, spliced.context) ? spliced.readout : null
        const meta = { readout: inlineReadout, completionLabel: spliced.item.label, site: spliced.change ?? spliced.context }
        const proposal = {
            id,
            kind: "completion",
            anchor: spliced.ghostAnchor,
            ghostText: spliced.ghostText,
            replacement: null,
            context,
            meta,
        }
        const evalOpts = {
            witness: isLiterateDoc(source),
            ambients: getAmbients(),
            focus: spliced.focus,
            allowRandom: spliced.mentionsRandom,
            caps: EVAL_CAPS,
        }
        const reply = proposalField?.proposeCandidate(spliced.candidateDoc, evalOpts, proposal)
        if (reply?.ok === true) return
        proposalField?.propose({
            id,
            kind: "completion",
            anchor: spliced.ghostAnchor,
            ghostText: spliced.ghostText,
            replacement: null,
            epochs: [],
            context,
            meta: inlineReadout ? { witnessLabel: inlineReadout } : null,
        })
    }

    const liveCanvasPointer = () => {
        const pointer = turtle?.spatialAmbient?.() ?? null
        if (!pointer || pointer.present !== true) return null
        const zone = pointer.extra?.zone
        if (zone != null && zone !== "canvas") return null
        return pointer
    }

    const slotSupportsPointer = (open) => Boolean(
        open &&
        !open.optional &&
        supportsPointer(open.command) &&
        (open.argIndex === 0 || (POINT_COMMANDS.has(open.command) && open.argIndex === 1))
    )

    const pairBlockOpen = (view, blockOpen) => {
        if (!view || !blockOpen) return false
        const len = view.state.doc.length
        const at = Math.max(0, Math.min(len, blockOpen.at))
        view.dispatch({
            changes: { from: at, to: at, insert: blockOpen.insert },
            selection: { anchor: blockOpen.cursorOffset },
            scrollIntoView: true,
        })
        completionField?.open(view)
        return true
    }

    function refreshSpatialGhost({ allowAfterExhale = false, forceAfterAccept = false } = {}) {
        const clear = () => {
            setAmbientWatch(false)
            pointerArmed = false
            slotAudition?.retire()
            if (proposalField?.state?.proposal?.kind === "spatial") proposalField.clear()
            lastSpatialSig = null
        }
        if (!alive) return false
        const view = viewOf?.()
        if (!view || view.destroyed || view.state.readOnly) {
            setAmbientWatch(false)
            slotAudition?.retire()
            return false
        }
        if (numberScrub?.isScrubbing() === true || completionField?.isSnippetActive(view) === true) {
            clear()
            return false
        }
        const main = view.state.selection?.main
        if (!main || main.from !== main.to) {
            clear()
            return false
        }
        const head = main.head
        const docText = view.state.doc.toString()
        const open = openSlotAt(docText, head, { allowBareCommand: true })
        const bare = open?.needsLeadingSpace && !open.optional
        if (!bare && !forceAfterAccept && completionField?.isOpen(view) === true) {
            clear()
            return false
        }
        const state = proposalField?.state
        if (!state) return false
        if ((bare || forceAfterAccept) && state.proposal?.kind === "completion") proposalField.clear()
        const curState = proposalField?.state
        if (curState.phase !== "idle" && curState.proposal?.kind !== "spatial") {
            setAmbientWatch(false)
            slotAudition?.retire()
            return false
        }

        const context = classifyCursor(docText, head)
        if (context.kind === "inert") {
            clear()
            return false
        }
        if (!open) {
            const blockOpen = blockOpenAt(docText, head)
            if (blockOpen?.kind === "pair-end") {
                if (!allowAfterExhale && exhaledAt === `${docRevision}:${head}`) {
                    setAmbientWatch(false)
                    slotAudition?.retire()
                    return false
                }
                setAmbientWatch(false)
                pointerArmed = false
                slotAudition?.retire()
                const sig = `${docRevision}|${head}|block-pair|${blockOpen.insert}`
                if (sig === lastSpatialSig && proposalField?.state?.proposal?.kind === "spatial") return false
                lastSpatialSig = sig
                proposalField?.propose({
                    id: `spatial:block-pair:${docRevision}:${head}`,
                    kind: "spatial",
                    anchor: { from: head, to: head },
                    ghostText: blockOpen.ghostText,
                    replacement: blockOpen.insert,
                    context: {
                        docRevision,
                        selectionSignature: `${head}-${head}`,
                        bufferId,
                    },
                    meta: {
                        mode: "block-pair",
                        canArmPointer: false,
                        blockOpen,
                    },
                    cue: null,
                    epochs: [],
                })
                return true
            }
            clear()
            return false
        }
        if (!allowAfterExhale && exhaledAt === `${docRevision}:${head}`) {
            setAmbientWatch(false)
            slotAudition?.retire()
            return false
        }

        const supportsRayView = typeof turtle?.rayAtClient === "function"
        const raySlot = supportsRayView && open.argIndex === 0 && supportsRayOccurrence(open.command)
        let armedAudition = null
        if (raySlot) {
            if (
                slotAudition?.state?.visible === true &&
                slotAudition.state.bufferId === bufferId &&
                slotAudition.state.head === head &&
                slotAudition.state.docRevision === docRevision
            ) {
                return false
            }
            armedAudition = slotAudition?.arm({ bufferId, docRevision, head, docText, open }) ?? null
        } else {
            slotAudition?.retire()
        }

        const canUsePointerSlot = !bare && !raySlot && slotSupportsPointer(open)
        setAmbientWatch(canUsePointerSlot)
        const scope = collectDocScope(blankLine(docText, open.line), open.line)
        const beings = turtle?.liveBeings?.() ?? []
        const activeBeing = enclosingBeingAt(docText, open.line)
        const scopedPose = activeBeing ? beings.find(b => b.name === activeBeing)?.pose ?? null : null
        const anchorPose = armedAudition?.ok ? armedAudition.entryPose : (scopedPose ?? turtle?.activeAnchorPose?.() ?? null)
        const ghost = solveSlotGhost({
            form: open.form,
            argIndex: open.argIndex,
            filled: open.filled,
            anchorPose,
            pointerPose: canUsePointerSlot && pointerArmed ? liveCanvasPointer() : null,
            beings,
            docBeings: scope.beings,
            rhythm: extractRhythm(docText, open.line),
            params: scope.enclosingParams,
            optional: open.optional === true,
            needsLeadingSpace: open.needsLeadingSpace === true,
            slot: open.slot,
        })
        if (!ghost) {
            clear()
            return false
        }
        const text = bare ? ` ${ghost.text}` : ghost.text
        const optional = ghost.optional === true
        const variadic = Array.isArray(open.slot?.variadic)
        const fillsAll = ghost.fillsAll === true || open.isLastSlot
        const advance = !optional && !fillsAll
            ? "next-slot"
            : "stay"
        const isPointerDriven = ghost.mode === "pointer" || ghost.mode === "engaged"
        const showArmed = pointerArmed && isPointerDriven
        const canArmPointer = canUsePointerSlot && ghost.mode !== "param" && !isPointerDriven
        const pos = anchorPose?.position
        const rot = anchorPose?.rotation
        const posKey = pos ? `${Math.round(pos[0] * 10)},${Math.round(pos[1] * 10)},${Math.round(pos[2] * 10)}` : ""
        const rotKey = rot ? `${Math.round(rot.w * 1000)},${Math.round(rot.x * 1000)},${Math.round(rot.y * 1000)},${Math.round(rot.z * 1000)}` : ""
        const sig = `${docRevision}|${head}|${open.command}|${open.argIndex}|${advance}|${optional ? 1 : 0}|${showArmed ? 1 : 0}|${canArmPointer ? 1 : 0}|${ghost.mode}|${ghost.text}|${ghost.readout ?? ""}|${ghost.engagedName ?? ""}|${posKey}|${rotKey}`
        if (sig === lastSpatialSig && proposalField?.state?.proposal?.kind === "spatial") return false
        lastSpatialSig = sig
        const baseMeta = {
            mode: ghost.mode,
            advance,
            optional,
            variadic,
            canArmPointer,
            ...(showArmed ? { pointerArmed: true } : {}),
        }
        const meta = ghost.mode === "engaged" || (ghost.mode === "rhythm" && ghost.engagedName)
            ? { ...baseMeta, witnessLabel: ghost.readout, engagedName: ghost.engagedName }
            : baseMeta
        const proposal = {
            id: `spatial:${open.command}:${open.argIndex}:${docRevision}:${head}`,
            kind: "spatial",
            anchor: { from: head, to: head },
            ghostText: text,
            replacement: text,
            context: {
                docRevision,
                selectionSignature: `${head}-${head}`,
                bufferId,
            },
            meta,
        }
        const extraTail = fillsAll ? "" : remainingSlotSeeds(open.form, open.argIndex)
        const evalInsert = extraTail ? `${text} ${extraTail}` : text
        const candidateDoc = `${docText.slice(0, head)}${evalInsert}${docText.slice(head)}`
        const reply = proposalField?.proposeCandidate(
            candidateDoc,
            {
                ambients: getAmbients(),
                focus: { line: open.line, endLine: open.line },
                caps: EVAL_CAPS,
            },
            proposal,
        )
        if (reply?.ok === true) return true
        proposalField?.propose({ ...proposal, cue: null, epochs: [] })
        return true
    }

    const jumpIntoBlockBody = (view, jump) => {
        if (!jump) return false
        if (jump.kind === "jump") {
            if (jump.trim) {
                view.dispatch({
                    changes: { from: jump.trim.from, to: jump.trim.to, insert: "" },
                    selection: { anchor: jump.targetOffset },
                    scrollIntoView: true,
                })
            } else {
                view.dispatch({ selection: { anchor: jump.targetOffset }, scrollIntoView: true })
            }
        } else {
            const changes = jump.trim
                ? [
                    { from: jump.trim.from, to: jump.trim.to, insert: "" },
                    { from: jump.at, to: jump.at, insert: jump.insert },
                ]
                : { from: jump.at, to: jump.at, insert: jump.insert }
            view.dispatch({
                changes,
                selection: { anchor: jump.targetOffset },
                scrollIntoView: true,
            })
        }
        if (jump.bodyEmpty) completionField?.open(view)
        return true
    }

    const handleBlockOpenOrJump = (view) => {
        const main = view.state.selection?.main
        if (!main || main.from !== main.to) return false
        const docText = view.state.doc.toString()
        const blockOpen = blockOpenAt(docText, main.head)
        if (blockOpen) {
            if (blockOpen.kind === "pair-end") {
                if (exhaledAt === `${docRevision}:${main.head}`) return false
                return pairBlockOpen(view, blockOpen)
            }
            return jumpIntoBlockBody(view, blockOpen)
        }
        const jump = blockHeaderJumpAt(docText, main.head)
        return jumpIntoBlockBody(view, jump)
    }

    const handleFallbackEnter = (view) => {
        if (!alive || !view || view.destroyed || view.state.readOnly) return false
        if (bareCommandSlotAt(view.state.doc.toString(), view.state.selection.main.head)) refreshSpatialGhost()
        const state = proposalField?.state
        if (state?.phase === "proposed" && state.proposal?.kind === "spatial") {
            if (state.proposal.meta?.optional === true) {
                setAmbientWatch(false)
                proposalField.clear()
                lastSpatialSig = null
            } else {
                return proposalField.handleEnter() === true
            }
        }
        return handleBlockOpenOrJump(view)
    }

    const fallbackTab = (view) => {
        const activeView = view ?? viewOf?.()
        if (!alive || !activeView || activeView.destroyed || activeView.state.readOnly) return false
        if (bareCommandSlotAt(activeView.state.doc.toString(), activeView.state.selection.main.head)) refreshSpatialGhost()
        const state = proposalField?.state
        if (
            state?.phase === "proposed" &&
            state.proposal?.kind === "spatial" &&
            state.proposal?.meta?.canArmPointer === true &&
            !slotAudition?.state?.armed &&
            !pointerArmed
        ) {
            if (liveCanvasPointer()) {
                pointerArmed = true
                refreshSpatialGhost({ allowAfterExhale: true })
                return true
            }
        }
        if (state?.proposal?.kind !== "completion" && proposalField?.handleTab() === true) return true
        return handleBlockOpenOrJump(activeView)
    }

    slotInstrument = createSlotInstrumentHost(cm6, {
        instruments: [createInkTrayInstrument()],
        getWitness: documentWitness,
        onOpen: () => {
            slotAudition?.retire()
            completionField?.close(viewOf?.())
            if (proposalField?.state?.proposal?.kind === "completion") proposalField.clear()
        },
        onEscape: (view) => handleEscape(view?.contentDOM ?? view?.dom ?? null, { inEditor: true }),
    })

    numberScrub = createNumberScrubExtension(cm6, {
        shouldYield: () => (
            isHandGrabbing() ||
            isMoonlightHeld() ||
            slotInstrument?.isOpen(viewOf?.()) === true
        ),
        inspectedTerm: () => witnessField?.state.term,
        onScrubStart: (payload) => {
            const view = payload?.view ?? payload
            slotAudition?.retire()
            slotInstrument?.close(view, { revert: true })
            completionField?.close(view)
            if (
                proposalField?.state?.proposal?.kind === "completion" ||
                proposalField?.state?.proposal?.kind === "spatial"
            ) {
                proposalField.clear()
            }
        },
        onScrubChange: (payload) => {
            queueScrubPreview(payload)
        },
        onScrubEnd: () => {
            clearScrubPreview()
        },
    })

    completionField = createCompletionField(cm6, {
        getWitness,
        getAmbients,
        shouldYield: (docText, pos, opts) => (
            (opts?.selection && !!witnessField?.state.term) ||
            isHandGrabbing() ||
            isMoonlightHeld() ||
            numberScrub?.isScrubbing() === true ||
            slotInstrument?.isOpen(viewOf?.()) === true ||
            (!opts?.selection && slotInstrument?.claimsCursor(docText, pos) === true)
        ),
        onPreview: proposeCompletion,
        onPreviewClear: () => {
            if (proposalField?.state?.proposal?.kind === "completion") proposalField.clear()
            refreshSpatialGhost()
        },
        onSnippetClear: () => refreshSpatialGhost({ allowAfterExhale: true }),
        onAcceptForm: (view, item) => {
            if (item?.wrapControl === true) return
            if (item?.branching === true) {
                if (proposalField?.state?.proposal?.kind === "completion") proposalField.clear()
                if (slotInstrument?.syncAuto(view, { forceOpen: true }) === true) return
                completionField?.open(view)
                return
            }
            refreshSpatialGhost({ allowAfterExhale: true, forceAfterAccept: true })
        },
        onFallbackTab: fallbackTab,
        onFallbackEnter: handleFallbackEnter,
        onEscape: (view) => handleEscape(view?.contentDOM ?? view?.dom ?? null, { inEditor: true }),
    })

    const unifiedKeys = completionField.extension.length > 0
    const proposalGhost = createProposalGhostText(cm6, {
        onTab: unifiedKeys ? null : () => proposalField?.handleTab() === true,
        onEscape: unifiedKeys ? null : (view) => handleEscape(view?.contentDOM ?? view?.dom ?? null, { inEditor: true }),
    })
    const witnessLens = createWitnessLens(cm6, onVisitChange ? { watch } : undefined)
    let inspecting = false
    let stopFollowing = null

    proposalField = createProposalField({
        turtle,
        viewOf,
        ghostText: proposalGhost,
        onStateChange: (next) => {
            const candidate = next.phase === "proposed" ? next.proposal : null
            if (!numberScrub?.isScrubbing()) previewSeries(candidate?.candidateDoc, candidate?.meta?.site ?? candidate?.anchor)
            const aud = slotAudition?.state
            if (!aud?.armed) return
            const prop = next?.proposal
            if (aud.visible) {
                const matches = next?.phase === "proposed" &&
                    prop?.meta?.mode === "audition" &&
                    prop.meta.auditionGeneration === aud.generation
                if (!matches) slotAudition.retire()
                return
            }
            if (next?.phase === "proposed" && prop?.kind !== "spatial") {
                slotAudition.retire()
            }
        },
        onExhaled: (proposal) => {
            if (proposal?.kind === "spatial") {
                exhaledAt = `${docRevision}:${proposal.anchor?.from ?? ""}`
                pointerArmed = false
                setAmbientWatch(false)
                slotAudition?.retire()
            }
        },
        onCommitEdit: ({ anchor, replacement, proposal, source }) => {
            setAmbientWatch(false)
            pointerArmed = false
            const view = viewOf?.()
            if (!view || view.destroyed || !anchor || typeof replacement !== "string") {
                slotAudition?.retire()
                return
            }
            const docText = view.state.doc.toString()
            const len = docText.length
            const from = Math.max(0, Math.min(len, anchor.from))
            const to = Math.max(from, Math.min(len, anchor.to ?? from))
            if (proposal?.meta?.mode === "audition") {
                const main = view.state.selection?.main
                const editableAtHead = !view.state.readOnly &&
                    main != null &&
                    main.from === from &&
                    main.to === to
                const valid = editableAtHead && slotAudition?.validateCommit({
                    bufferId,
                    docRevision,
                    from,
                    to,
                    docText,
                    generation: proposal.meta.auditionGeneration,
                    expectedText: proposal.meta.expectedText ?? "",
                    replacement,
                }) === true
                slotAudition?.retire()
                if (!valid) return
            } else {
                slotAudition?.retire()
            }

            if (proposal?.meta?.mode === "block-pair") {
                pairBlockOpen(view, proposal.meta.blockOpen)
                return
            }

            const nextSlot = proposal?.kind === "spatial" && proposal?.meta?.advance === "next-slot"
            const insert = nextSlot ? `${replacement} ` : replacement

            view.dispatch({
                changes: { from, to, insert },
                selection: { anchor: from + insert.length },
                scrollIntoView: true,
            })
            if (nextSlot || (source === "tab" && proposal?.kind === "spatial" && proposal.meta?.variadic === true)) {
                refreshSpatialGhost({ allowAfterExhale: true })
            }
        },
    })

    slotAudition = createSlotAudition({
        turtle,
        proposalField,
        caps: EVAL_CAPS,
        onVisibilityChange: onAuditionVisibilityChange,
        shouldYield: () => (
            isHandGrabbing() ||
            isMoonlightHeld() ||
            numberScrub?.isScrubbing() === true ||
            slotInstrument?.isOpen(viewOf?.()) === true ||
            completionField?.isOpen(viewOf?.()) === true
        ),
        canPropose: (audSession) => {
            const view = viewOf?.()
            if (!view || view.destroyed || view.state.readOnly) return false
            const main = view.state.selection?.main
            return Boolean(
                main &&
                main.from === audSession.head &&
                main.to === audSession.head &&
                bufferId === audSession.bufferId &&
                docRevision === audSession.docRevision &&
                view.state.doc.toString() === audSession.snapshot.source
            )
        },
        ...(requestFrame ? { requestFrame } : {}),
        ...(cancelFrame ? { cancelFrame } : {}),
    })

    occurrenceWatch = createOccurrenceWatch({
        turtle,
        caps: EVAL_CAPS,
    })

    const holdWatchWorldPoint = (worldPoint, { maxDist = 20, reveal = true } = {}) => {
        const view = viewOf?.()
        if (!alive || !view || view.destroyed) {
            return Object.freeze({ ok: false, reason: "no-view" })
        }
        const res = occurrenceWatch.holdFromWorldPoint({
            bufferId,
            docRevision,
            docText: view.state.doc.toString(),
            worldPoint,
            maxDist,
        })
        if (res.ok && reveal && res.sourceRange) {
            view.dispatch({
                selection: { anchor: res.sourceRange.from, head: res.sourceRange.to },
                scrollIntoView: true,
            })
        }
        return res
    }

    const armWatchLever = (range = null) => {
        const view = viewOf?.()
        if (!alive || !view || view.destroyed) {
            return Object.freeze({ ok: false, reason: "no-view" })
        }
        const main = view.state.selection?.main
        const target = range ?? (main ? { from: main.from, to: main.to } : null)
        if (!target) return Object.freeze({ ok: false, reason: "no-selection" })
        return occurrenceWatch.armLiteralLever(target)
    }

    const commitWatchLever = ({ generation = null } = {}) => {
        const view = viewOf?.()
        if (!alive || !view || view.destroyed || view.state.readOnly) return false
        const edit = occurrenceWatch.validateLeverCommit({
            bufferId,
            docRevision,
            docText: view.state.doc.toString(),
            generation,
        })
        if (!edit) return false
        occurrenceWatch.cancelLever()
        view.dispatch({
            changes: { from: edit.from, to: edit.to, insert: edit.insert },
            selection: { anchor: edit.from + edit.insert.length },
            scrollIntoView: true,
        })
        return true
    }

    witnessField = createWitnessField({
        turtle,
        viewOf,
        witnessLens,
        comparison: visitComparison,
        isSuppressed: isWitnessSuppressed,
        onStateChange(next) {
            if (next.watching && next.phase === "active") {
                stopFollowing ??= turtle?.onViewFrame?.(onPlay)
            } else if (stopFollowing) {
                stopFollowing()
                stopFollowing = null
            }
            onVisitChange?.(next)
            const active = next.phase === "active" && !!next.selectedSighting
            if (active !== inspecting) {
                inspecting = active
                onAuditionVisibilityChange?.()
            }
        },
        onRevealLine: ({ line }) => {
            const view = viewOf?.()
            if (!view || view.destroyed || !Number.isInteger(line)) return
            const lines = view.state.doc.lines
            if (line < 1 || line > lines) return
            const pos = view.state.doc.line(line).from
            view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
        },
    })

    const offWitnessPick = turtle?.setGhostPickHandler?.("witness", {
        pick: (pt, radius, event) => {
            if (event?.type === "pointerdown" && event.button != null && event.button !== 0) return null
            const witness = witnessField.state.witness
            const lastView = turtle?.lastView?.()
            if (!witness || typeof lastView?.project !== "function") return null
            const found = nearestSightingProjected(
                witness,
                pt,
                world => lastView.project(world),
                { maxDistPx: radius },
            )
            if (!found?.matches?.length) return null
            return Object.freeze({
                witness,
                seqs: Object.freeze(found.matches.map(entry => entry.seq)),
                sighting: found.matches[0],
            })
        },
        onDown: (hit) => {
            if (!alive || isWitnessSuppressed?.()) return
            witnessField.selectMatches(hit.witness, hit.seqs)
        },
    }, {
        canPick: () => alive && !isWitnessSuppressed?.() && witnessField.state.phase === "active" &&
            !witnessField.state.following && !witnessField.state.watching && Boolean(witnessField.state.basisDigest),
        hitRadiusPx: HIT_RADIUS,
    }) ?? null

    const proposeFromPeer = ({ snippet, peerAddr = null, drafting = false, evalOpts = {} } = {}) => {
        const view = viewOf?.()
        if (!alive || !view || view.destroyed) {
            return Object.freeze({ ok: false, result: null, state: proposalField.state })
        }
        const coreDoc = view.state.doc.toString()
        const main = view.state.selection?.main
        const anchor = main ? { from: main.from, to: main.to } : { from: coreDoc.length, to: coreDoc.length }
        const built = buildPeerProposal({
            coreDoc,
            anchor,
            snippet,
            peerAddr,
            drafting,
            docRevision,
            selectionSignature: `${anchor.from}-${anchor.to}`,
        })
        if (!built) return Object.freeze({ ok: false, result: null, state: proposalField.state })
        return proposalField.proposeCandidate(
            built.candidateDoc,
            { witness: true, ...evalOpts, focus: built.focus },
            built.proposalMeta,
        )
    }

    return {
        extensions: [
            ...numberScrub.extension,
            ...slotInstrument.extension,
            ...completionField.extension,
            ...proposalGhost.extension,
            ...witnessLens.extension,
        ],
        onDoc(meta = null) {
            if (!alive) return
            docRevision += 1
            exhaledAt = null
            pointerArmed = false
            slotAudition.retire()
            clearScrubPreview()
            const view = viewOf?.()
            const docText = typeof meta?.text === "string"
                ? meta.text
                : (view && !view.destroyed ? view.state.doc.toString() : "")
            occurrenceWatch.onDocChange({
                bufferId,
                docRevision,
                docText,
                changes: meta?.changes ?? null,
            })
            proposalField.onContextChange({ docRevision })
            clearTimeout(inspectionTimer)
            const continued = visitComparison?.edit(witnessField, meta?.before, view?.state?.doc, docRevision,
                meta?.local === false ? null : meta?.changes, run => { inspectionTimer = setTimeout(run, 75) })
            if (!continued) witnessField.clear()
            refreshSpatialGhost()
        },
        onSelection(sel, docChanged = false) {
            if (!alive) return
            const main = sel?.main
            if (!main) return
            pointerArmed = false
            if (slotAudition.state.armed && (slotAudition.state.head !== main.head || main.from !== main.to)) {
                slotAudition.retire()
            }
            if (exhaledAt !== null) {
                const heldHead = exhaledAt.slice(exhaledAt.lastIndexOf(":") + 1)
                if (heldHead !== String(main.head)) exhaledAt = null
            }
            proposalField.onContextChange({ selectionSignature: `${main.from}-${main.to}` })
            refreshSpatialGhost()
            const view = viewOf?.()
            if (!view || view.destroyed) return
            if (docChanged && witnessField.state.question) return
            if (focusTerm) {
                released = false
                const play = readPlay?.()
                if (play?.phase === "paused") pausedAt = play.tMs
                focusTerm(witnessField, view.state.doc, main, docRevision, play)
            }
            else if (witnessField.state.phase === "active") witnessField.focusLine(view.state.doc.lineAt(main.head).number)
        },
        onPlay,
        onMoonChange() {
            if (!alive || moonChanging) return
            moonChanging = true
            try {
                proposalField.refresh()
                witnessField.refresh()
            } finally {
                moonChanging = false
            }
        },
        onBeforeBufferSwitch() {
            pausedAt = null
            released = false
            if (!alive) return
            slotAudition.retire()
            occurrenceWatch.clear()
            const view = viewOf?.()
            numberScrub?.cancel(view)
            clearTimeout(inspectionTimer)
            witnessField.clear()
            clearScrubPreview()
            slotInstrument?.close(view, { revert: true })
            completionField?.close(view)
            completionField?.clearSnippet(view)
            proposalField?.clear()
        },
        onBufferSwitch(nextBufferId) {
            if (!alive) return
            setAmbientWatch(false)
            slotAudition.retire()
            occurrenceWatch.clear()
            clearTimeout(inspectionTimer)
            clearScrubPreview()
            bufferId = nextBufferId ?? bufferIdOf?.() ?? null
            docRevision += 1
            witnessCache = EMPTY_CACHE
            prismWitnessCache = EMPTY_CACHE
            lastSpatialSig = null
            exhaledAt = null
            pointerArmed = false
            proposalField?.onContextChange({ bufferId })
            proposalField?.clear()
            witnessField?.clear()
            const view = viewOf?.()
            proposalGhost.paint(view, null)
            witnessLens.paint(view, null)
        },
        handleEscape,
        clear() {
            if (!alive) return
            setAmbientWatch(false)
            slotAudition.retire()
            occurrenceWatch.clear()
            const view = viewOf?.()
            numberScrub?.cancel(view)
            clearTimeout(inspectionTimer)
            clearScrubPreview()
            slotInstrument?.close(view, { revert: true })
            completionField?.close(view)
            proposalField.clear()
            witnessField.clear()
            witnessCache = EMPTY_CACHE
            prismWitnessCache = EMPTY_CACHE
            lastSpatialSig = null
            exhaledAt = null
            pointerArmed = false
        },
        faces: {
            scrub: {
                isActive: () => numberScrub?.isScrubbing() === true,
                cancel: () => numberScrub?.cancel(viewOf?.()) === true,
            },
            instrument: {
                isOpen: () => slotInstrument?.isOpen(viewOf?.()) === true,
                openAt: (pos = null, opts = {}) => slotInstrument?.openAt(viewOf?.(), pos, opts) === true,
                close: (opts = {}) => slotInstrument?.close(viewOf?.(), opts) === true,
            },
            completion: {
                isOpen: () => completionField?.isOpen(viewOf?.()) === true,
                isSnippetActive: () => completionField?.isSnippetActive(viewOf?.()) === true,
                open: () => completionField?.open(viewOf?.()) === true,
                close: () => completionField?.close(viewOf?.()) === true,
                clearSnippet: () => completionField?.clearSnippet(viewOf?.()) === true,
            },
            proposal: {
                propose: (p) => proposalField.propose(p),
                proposeCandidate: (src, evalOpts, meta) => proposalField.proposeCandidate(src, evalOpts, meta),
                proposeFromPeer,
                onContextChange: (ctx) => proposalField.onContextChange(ctx),
                handleTab: () => proposalField.handleTab() === true,
                handleEnter: () => proposalField.handleEnter() === true,
                clear: () => proposalField.clear(),
                read: () => proposalField.state,
            },
            audition: {
                read: () => slotAudition.state,
                sampleRay: (ray) => slotAudition.sampleRay(ray),
                sampleClient: (x, y) => slotAudition.sampleClient(x, y),
                queueClientSample: (x, y) => slotAudition.queueClientSample(x, y),
                retire: () => slotAudition.retire(),
            },
            watch: {
                read: () => occurrenceWatch.state,
                holdWorldPoint: holdWatchWorldPoint,
                armLiteralLever: armWatchLever,
                auditionLiteral: (nextValue, opts) => occurrenceWatch.auditionLiteral(nextValue, opts),
                cancelLever: () => occurrenceWatch.cancelLever(),
                commitLever: commitWatchLever,
                clear: () => occurrenceWatch.clear(),
            },
            spatial: {
                refresh: () => refreshSpatialGhost({ allowAfterExhale: true }),
            },
            witness: {
                comparison: (state) => visitComparison?.read(state),
                inspectAtCaret,
                watch,
                inspectSource: (src, line, opts) => witnessField.inspectSource(src, line, { docRevision, ...opts }),
                focusLine: (line) => witnessField.focusLine(line),
                stepVisit: (delta) => witnessField.stepVisit(delta),
                selectVisit: (seq) => witnessField.selectVisit(seq),
                pickWorldPoint: (pt, opts) => witnessField.pickWorldPoint(pt, opts),
                pickScreenPoint: (pt, project, opts) => witnessField.pickScreenPoint(pt, project, opts),
                refresh: () => witnessField.refresh(),
                clear: () => witnessField.clear(),
                read: () => witnessField.state,
            },
        },
        dispose() {
            if (!alive) return
            alive = false
            clearTimeout(inspectionTimer)
            setAmbientWatch(false)
            slotAudition.dispose()
            occurrenceWatch.dispose()
            offWitnessPick?.()
            numberScrub?.dispose()
            clearScrubPreview()
            slotInstrument?.dispose()
            completionField?.dispose()
            proposalField.dispose()
            stopFollowing?.()
            witnessField.dispose()
        },
    }
}
