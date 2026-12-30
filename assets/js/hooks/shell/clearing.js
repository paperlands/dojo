import { createCompletionField, jumpIntoBlockBody } from "../../editor/completion-field.js"
import { caretAt } from "../../editor/caret.js"
import { createNumberScrubExtension } from "../../editor/number-scrub-extension.js"
import { handTrace } from "../../turtling/profile/hand_trace.js"
import { createSlotInstrumentHost } from "../../editor/slot-instrument.js"
import { createInkTrayInstrument } from "../../editor/ink-tray.js"
import { createProposalGhostText } from "../../editor/proposal-ghost-text.js"
import { buildPeerProposal } from "../../editor/proposal-splice.js"
import { createWitnessLens } from "../../editor/witness-lens.js"
import { createTermFocus, followPlay, termInspection } from "../../editor/term-focus.js"
import { createWitnessClock } from "./witness-clock.js"
import { scrubWitness } from "../../editor/visit-comparison.js"
import { resolveTrialReceipt } from "../../editor/trial-receipt.js"
import { functionTrial } from "../../editor/function-trial.js"
import { evaluateCandidate } from "../../turtling/detached_eval.js"
import { captureAmbients, valueKey } from "../../turtling/trial_inputs.js"
import { walkOf } from "../../editor/parameter-passage.js"
import { nearestSightingProjected } from "../../turtling/witness.js"
import { snapshotViewMapping } from "../../turtling/laws/handle.js"
import { classify, ROLE, splitLines } from "../../turtling/parse.js"
import { requiredSlotsOf, POINT_COMMANDS, slotCaption } from "../../turtling/forms.js"
import { solveSlotGhost, supportsPointer } from "../../turtling/pointer_field.js"
import { HIT_RADIUS } from "../../turtling/laws/feel.js"
import { isTextTarget } from "../../utils/focus.js"
import { createProposalField } from "./proposal-field-bind.js"
import { createOccurrenceWatch } from "./occurrence-watch.js"
import { canAim, createSlotAudition } from "./slot-audition.js"
import { createWalkPreview, PREVIEW_CAPS } from "./walk-preview.js"
import { createWalkDisplay } from "./walk-display.js"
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
    leverActive = false,
    proposalPhase = "idle",
    witnessPhase = "idle",
    auditionArmed = false,
} = {}) {
    if (isHandGrabbing === true) return "hand-grab"
    const insideEditor = inEditor === true || Boolean(target && editorDom && editorDom.contains?.(target))
    if (target && !insideEditor && isTextTarget(target)) return "editor-input"
    if (!insideEditor && isMoonlightHeld === true) return "moonlight"
    if (scrubActive === true) return "scrub"
    if (instrumentActive === true) return "instrument"
    if (completionActive === true) return "completion"
    if (snippetActive === true) return "snippet"
    if (leverActive === true) return "lever"
    if (proposalPhase !== "idle") return "proposal"
    if (witnessPhase !== "idle") return "witness"
    if (auditionArmed === true) return "audition"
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


function createWitnessCache(getAmbients) {
    const entries = new Map()
    let basis
    function read(primary, fallback = primary, options = true) {
        const inputs = getAmbients()
        const ambients = captureAmbients(inputs)
        const key = ambients && JSON.stringify(ambients, valueKey)
        if (!key || key !== basis) entries.clear()
        basis = key
        const spec = options === true ? "all" : JSON.stringify(options)
        const witness = source => {
            const entryKey = `${spec}\0${source}`
            if (entries.has(entryKey)) return entries.get(entryKey)
            const result = evaluateCandidate(source, { ambients: ambients ?? inputs, witness: options, witnessOnly: true, caps: PREVIEW_CAPS })
            const value = result.status === "ready" ? result.witness : null
            if (key) {
                if (entries.size >= 4) entries.delete(entries.keys().next().value)
                entries.set(entryKey, value)
            }
            return value
        }
        return witness(primary) ?? (ambients && typeof fallback === "string" && primary !== fallback ? witness(fallback) : null)
    }
    return { read, clear() { entries.clear(); basis = null } }
}

const isLiterateDoc = (source) => classify(splitLines(source)).some(row => row.role !== ROLE.code)

function projectWhenIdle(run) {
    if (typeof requestIdleCallback === "function") {
        const id = requestIdleCallback(run, { timeout: 120 })
        return () => cancelIdleCallback(id)
    }
    if (typeof window === "undefined") return run()
    const id = setTimeout(run, 32)
    return () => clearTimeout(id)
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



export function createClearing({
    cm6,
    turtle,
    viewOf,
    bufferIdOf = null,
    readPlay = null,
    readChoices = null,
    admitted = null,
    isWitnessSuppressed = null,
    onAuditionVisibilityChange = null,
    onCommitPreview = null,
    onVisitChange = null,
    visitComparison = null,
    nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    requestFrame = null,
    cancelFrame = null,
    scheduleWorld = projectWhenIdle,
}) {
    let alive = true
    let docRevision = 0
    let bufferId = bufferIdOf?.() ?? null
    let proposalField = null
    let slotAudition = null
    let occurrenceWatch = null
    let witnessField = null
    let completionField = null
    let slotInstrument = null
    let numberScrub = null
    let scrub = null
    let inspectionTimer = null
    let cancelRest = null
    let moonChanging = false
    let pointerArmed = false
    let offAmbientChange = null

    const isHandGrabbing = () => Boolean(turtle?.moonState?.grabbing)
    const isMoonlightHeld = () => Boolean(turtle?.moonState?.comparing || turtle?.moonState?.grabbing)

    const instrumentActive = () => isMoonlightHeld() || numberScrub?.isScrubbing() === true ||
        slotInstrument?.isOpen(viewOf?.()) === true
    const getAmbients = () => turtle?.refreshAmbients?.() ?? turtle?.ambientsSnapshot?.() ?? []
    const witnesses = createWitnessCache(getAmbients)

    const playbackClock = createWitnessClock({
        turtle,
        readPlay,
        stateOf: () => witnessField?.state ?? null,
        onPlay,
    })
    let pumpingPlay = false
    const samplePlay = run => {
        const result = playbackClock.sample(run)
        witnessField?.paintReceipt?.()
        return result
    }
    const resetPlayback = () => {
        playbackClock.reset()
        witnessField?.paintReceipt?.()
    }

    const previewSeries = (candidate, change, witness, scrub = false) => {
        if (!visitComparison?.active) return
        const state = viewOf?.()?.state
        const changes = candidate && change && state?.changes ? state.changes(change) : null
        const matches = changes && changes.apply(state.doc).toString() === candidate
        if (visitComparison.preview(matches ? candidate : null, witness, matches ? changes : null, scrub ? change : null)) {
            if (witnessField.state.docRevision === docRevision) witnessField.refresh()
            onVisitChange?.()
        }
    }

    function commitPreview(view, shown) {
        if (alive && shown && shown.bufferId === bufferId && view.state.doc.toString() === shown.source) {
            onCommitPreview?.(bufferId, shown)
        }
    }

    const scrubDisplay = createWalkDisplay({
        turtle, key: "number-scrub", scrubbing: true, now: nowMs,
        onVisibilityChange: onAuditionVisibilityChange,
    })
    const scrubPreview = createWalkPreview({
        getAmbients, clock: nowMs, requestFrame, cancelFrame,
        beforeDraw: turtle?.beforeDraw?.bind(turtle),
        canPreview() {
            if (alive && numberScrub.canPreview()) return true
            numberScrub.cancel()
            return false
        },
        publish(result, edit, reference) {
            if (edit) numberScrub.present(edit, result?.status === "ready", result?.measure?.meeting?.reading)
            scrubDisplay.show(bufferId, edit?.toSnapshot.source, result, null, scrub?.priorFrameId)
            if (result?.status === "ready" && result.conditions?.comparable) {
                if (scrub?.inspectBinding && reference?.sighting?.nameRange && witnessField.state.phase === "idle") {
                    const doc = viewOf()?.state.doc
                    scrub.borrowed = focusTerm.binding(witnessField, doc, docRevision, scrub.handle, reference.baseline.witness)
                    if (scrub.borrowed) visitComparison.select(witnessField.state, doc, true)
                } else if (scrub?.inspectOrigin && !result?.measure?.meeting && reference?.baseline?.witness && witnessField.state.phase === "idle") {
                    const state = viewOf()?.state
                    const trial = scrubWitness(result)
                    const changes = state && edit?.change ? state.changes?.(edit.change) : null
                    if (state && trial && changes && resolveTrialReceipt({
                        baseline: reference.baseline.witness,
                        trial,
                        scrub: edit.change,
                        back: changes.invertedDesc,
                    })) {
                        scrub.borrowed = focusTerm.origin(witnessField, state.doc, docRevision, scrub.handle, reference.baseline.witness)
                        if (scrub.borrowed) {
                            scrub.borrowedOrigin = true
                            visitComparison.select(witnessField.state, state.doc, true)
                        }
                    }
                }
                if (scrub && visitComparison?.active && scrub.previewed !== edit) {
                    scrub.previewed = edit
                    previewSeries(edit.toSnapshot.source, edit.change, scrubWitness(result), true)
                }
            } else previewSeries(null)
        },
    })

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

    const documentWitness = (docText, state) => witnesses.read(docText, blankLine(docText, lineOf(state)))
    const getWitness = (docText, state, basis) => {
        const line = lineOf(state)
        return basis === 'condition'
            ? witnesses.read(docText, docText, { lines: [line] })
            : witnesses.read(blankLine(docText, line), null, { lines: [line], empty: true })
    }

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
            leverActive: Boolean(occurrenceWatch?.state?.lever),
            proposalPhase: proposalField?.state?.phase ?? "idle",
            witnessPhase: witnessField?.state?.phase ?? "idle",
            auditionArmed: slotAudition?.state?.armed === true,
        })
    }

    const focusTerm = onVisitChange ? createTermFocus({ readChoices }) : null
    let pausedAt = null
    let released = false
    function watch(term, dismiss = false) {
        const held = witnessField.state.watching
        const main = viewOf?.()?.state?.selection?.main
        const head = !dismiss && main?.empty ? main.head : null
        if (!witnessField.watch(term, head)) return false
        if (held && witnessField.state.phase === "idle") {
            released = true
            witnessLens.exhale?.(viewOf?.(), term)
        }
        return true
    }
    const inspectSiteAt = (view, head) => caretAt({
        doc: view.state.doc, readOnly: view.state.readOnly,
        selection: { main: { anchor: head, head }, ranges: [{ from: head, to: head }] },
    })
    function openInspectAt(view, head) {
        if (!alive || !view || view.destroyed || view.state.readOnly || view.composing || !focusTerm ||
            !witnessField || instrumentActive() || isWitnessSuppressed?.()) return false
        const doc = view.state.doc
        if (!Number.isInteger(head) || head < 0 || head > doc.length) return false
        cancelRest?.()
        const site = inspectSiteAt(view, head)
        return samplePlay(() => focusTerm.inspect(witnessField, site, docRevision)) === true
    }

    function inspectPointer(event, view) {
        if (!alive || view.destroyed || event.button !== 0 || event.ctrlKey || event.metaKey ||
            event.shiftKey || event.altKey || !view.state.selection.main.empty ||
            event.target?.closest?.('button, .cm-tooltip, .cm-slot-hint')) return false
        const head = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
        if (head == null) return false
        const caret = view.coordsAtPos(head)
        if (caret && Math.abs(caret.left - event.clientX) <= view.defaultCharacterWidth)
            openInspectAt(view, head)
        return false
    }
    const inspectClick = focusTerm && cm6.EditorView?.domEventHandlers?.({
        pointerup(event, view) {
            if (event.pointerType !== "mouse" || numberScrub?.pressed()) return false
            return inspectPointer(event, view)
        },
        click(event, view) {
            if (event.pointerType === "mouse" || event.detail > 1) return false
            return inspectPointer(event, view)
        },
    })
    function cancelInspection() {
        clearTimeout(inspectionTimer)
        cancelRest?.()
    }

    function restOnTerm(view, { step = false, scrub = null, place = null }) {
        const site = completionField.siteOf(view.state)
        if (site.phase === "inert" || site.phase === "selection") return
        const { kind } = site.context
        if (kind !== "expression" && kind !== "facet") {
            const operand = kind === "statement" && site.form?.slots.length === 1
            const header = site.form?.id === "def" || site.form?.id === "fn"
            if (!step || !(operand || header)) return
        }
        if (scrub && (site.context.line !== scrub.handleLine || site.head <= scrub.handleTo ||
            !/[)\]]/.test(site.line.lineText[site.line.col - 1]))) return
        const read = () => {
            if (!alive || view.destroyed || view !== viewOf() || view.composing || !view.hasFocus ||
                site !== completionField.siteOf(view.state) || witnessField.state.phase !== "idle" ||
                completionField.isOpen(view) || (!scrub && instrumentActive()) ||
                (completionField.isSnippetActive(view) && site.line.lineText[site.line.col - 1] !== ")") ||
                proposalField.state.phase !== "idle" || isWitnessSuppressed?.()) return
            samplePlay(play => {
                if (play?.phase === "paused") return
                const running = play?.phase === "running" ? play : null
                focusTerm.rest(witnessField, site, docRevision, running, !scrub && !(place && step))
            })
        }
        if (scrub) return read()
        const release = place && witnessLens.wait(view, place)
        const finish = () => {
            cancelRest = null
            try { read() } finally { release?.() }
        }
        if (place && step) return finish()
        const timer = setTimeout(finish, 500)
        cancelRest = () => {
            cancelRest = null
            clearTimeout(timer)
            release?.()
        }
    }

    function onPlay() {
        if (!alive || !focusTerm || !witnessField || pumpingPlay) return
        pumpingPlay = true
        try {
            samplePlay(play => {
                const now = play?.phase === 'paused' && play.authorized && play.canScrub &&
                    play.caughtUp !== false ? play.tMs : null
                const moved = now !== null && now !== pausedAt
                const justPaused = moved && pausedAt === null
                pausedAt = now
                if (justPaused) slotInstrument?.refreshDecorations(viewOf?.())
                if (play?.phase !== "paused") released = false
                const state = witnessField.state
                if (state.watching || state.following || (state.glance && play?.phase === "running"))
                    return followPlay(witnessField, play)
                if (released || !moved || state.question || state.caller || (state.phase !== "idle" && !state.term)) return
                const view = viewOf?.()
                if (view && !view.destroyed) focusTerm(witnessField, view.state.doc, view.state.selection.main, docRevision, play)
            })
        } finally {
            pumpingPlay = false
        }
    }
    const inspectAtCaret = (inputs = null) => {
        if (!alive || !witnessField) return false
        const view = viewOf?.()
        if (!view || view.destroyed) return false
        const line = view.state.doc.lineAt(view.state.selection.main.head)
        const trial = functionTrial(line, null, inputs)
        return trial ? witnessField.showSeries(trial, docRevision) : false
    }

    function retireCompletion() {
        if (pendingTrial?.kind === "completion") cancelTrial()
        if (proposalField?.state?.proposal?.kind === "completion") proposalField.clear()
    }

    function yieldToInstrument(view) {
        slotAudition?.retire()
        completionField?.close(view)
        retireCompletion()
        if (proposalField?.state?.proposal?.kind === "spatial") proposalField.clear()
    }
    const handleEscape = (target = null, opts = {}) => {
        if (!alive) return false
        const owner = escapeOwner(target, opts)
        if (!owner || owner === "hand-grab" || owner === "editor-input" || owner === "moonlight") return false
        cancelRest?.()
        const view = viewOf?.()
        if (owner === "scrub") {
            return numberScrub?.cancel(view) === true
        }
        if (owner === "instrument") {
            return slotInstrument?.close(view, { revert: true, markDismissed: true }) === true
        }
        if (owner === "completion") {
            completionField?.close(view, { dismissWrap: true })
            retireCompletion()
            return true
        }
        if (owner === "snippet") {
            const cleared = completionField?.clearSnippet(view) === true
            if (cleared) refreshSpatialGhost()
            return cleared
        }
        if (owner === "lever") return occurrenceWatch.cancelLever() === true
        if (owner === "proposal") return proposalField?.exhale() === true
        if (owner === "witness") {
            if (witnessField.state.watching) return watch(witnessField.state.term, true)
            released = true
            const term = witnessField.state.glance && witnessField.state.term
            const cleared = witnessField.clear()
            if (cleared && term) witnessLens.exhale(view, term)
            return cleared
        }
        if (owner === "audition") {
            slotAudition.retire()
            return false
        }
        return false
    }

    let pendingTrial = null

    function cancelTrial() {
        const job = pendingTrial
        pendingTrial = null
        job?.cancel?.()
    }

    function publishTrial(view, proposal, project, isCurrent = null) {
        cancelTrial()
        if (proposal.ghostText != null) {
            if (!proposalField.propose(proposal)) return false
        } else if (proposalField.state.proposal?.kind === "completion") proposalField.clear()
        const job = { kind: proposal.kind }
        pendingTrial = job
        const current = () => pendingTrial === job && alive && viewOf?.() === view && !view.destroyed &&
            proposal.context.site === completionField.siteOf(view.state) && (!isCurrent || isCurrent())
        const cancel = scheduleWorld(() => {
            if (!current()) return
            const ambients = getAmbients()
            if (!current()) return
            const trial = project()
            if (!current()) return
            pendingTrial = null
            proposalField.proposeCandidate(trial.source, {
                caps: PREVIEW_CAPS, ambients, ...trial.options,
            }, proposal)
        })
        if (typeof cancel === "function") job.cancel = cancel
        return true
    }

    const proposeCompletion = (spliced) => {
        const cur = proposalField?.state
        if (cur?.phase === "proposed" && cur.proposal?.kind !== "completion" && cur.proposal?.kind !== "spatial") return
        slotAudition?.retire()
        const view = viewOf?.()
        if (!alive || !view || view.destroyed) return
        const main = view.state.selection?.main
        const selectionSignature = main ? `${main.from}-${main.to}` : `${spliced.ghostAnchor.from}-${spliced.ghostAnchor.to}`
        const context = { site: completionField.siteOf(view.state), docRevision, selectionSignature, bufferId }
        const id = `completion:${spliced.item.label}:${docRevision}`
        const source = view.state.doc.toString()
        const inlineReadout = showInlineReadout(source, spliced.context) ? spliced.readout : null
        const meta = { readout: inlineReadout, witnessLabel: inlineReadout ?? undefined,
            caption: spliced.item.arguments?.join(" · "),
            layout: spliced.item.wrapControl ? 'wrap' : spliced.item.role === 'delimiter' ? 'suffix' : null,
            completionLabel: spliced.item.label, change: spliced.change }
        const proposal = {
            id,
            kind: "completion",
            anchor: spliced.ghostAnchor,
            ghostText: spliced.ghostText,
            replacement: null,
            context,
            meta,
        }
        publishTrial(view, proposal, () => ({
            source: spliced.candidateDoc,
            options: { witness: isLiterateDoc(source), focus: spliced.focus, allowRandom: spliced.mentionsRandom },
        }), spliced.isCurrent)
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
        }
        if (!alive) return false
        const view = viewOf?.()
        if (!view || view.destroyed || view.state.readOnly) {
            setAmbientWatch(false)
            slotAudition?.retire()
            return false
        }
        if (instrumentActive() || completionField?.isSnippetActive(view) === true) {
            clear()
            return false
        }
        if (!view.state.selection?.main || !view.state.doc.lineAt) return false
        const site = completionField.siteOf(view.state)
        const { head, inline: open, bare, block: blockOpen } = site
        if ((!open && !blockOpen) || site.dismissed) {
            clear()
            return false
        }
        if (!allowAfterExhale && site.exhaled) return false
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

        if (!open) {
            if (blockOpen?.kind === "pair-end") {
                setAmbientWatch(false)
                pointerArmed = false
                slotAudition?.retire()
                if (curState.proposal?.context?.site === site) return false
                proposalField?.propose({
                    id: `spatial:block-pair:${docRevision}:${head}`,
                    kind: "spatial",
                    anchor: { from: head, to: head },
                    ghostText: blockOpen.ghostText,
                    replacement: blockOpen.insert,
                    context: {
                        site, docRevision,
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

        const raySlot = typeof turtle?.rayAtClient === "function" && canAim(open)
        if (!raySlot) slotAudition.retire()
        else if (slotAudition.state.visible && curState.proposal?.context?.site === site) return false

        const canUsePointerSlot = !bare && !raySlot && slotSupportsPointer(open)
        setAmbientWatch(canUsePointerSlot)
        const { scope, rhythm } = site.prefix
        const beings = turtle?.liveBeings?.() ?? []
        const activeBeing = scope.being
        const scopedPose = activeBeing ? beings.find(b => b.name === activeBeing)?.pose ?? null : null
        const anchorPose = scopedPose ?? turtle?.activeAnchorPose?.() ?? null
        const ghost = solveSlotGhost({
            form: open.form,
            argIndex: open.argIndex,
            filled: open.filled,
            anchorPose,
            pointerPose: canUsePointerSlot && pointerArmed ? liveCanvasPointer() : null,
            beings,
            rhythm,
            params: scope.params,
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
        const fillsAll = ghost.fillsAll === true || open.isLastSlot
        const advance = !optional && !fillsAll
            ? "next-slot"
            : "stay"
        const isPointerDriven = ghost.mode === "pointer" || ghost.mode === "engaged"
        const showArmed = pointerArmed && isPointerDriven
        const canArmPointer = canUsePointerSlot && ghost.mode !== "param" && !isPointerDriven
        const prior = curState.proposal
        const replacement = advance === "next-slot" ? text + " " : text
        if (prior?.context?.site === site && prior.replacement === replacement &&
            prior.meta.mode === ghost.mode && prior.meta.canArmPointer === canArmPointer &&
            Boolean(prior.meta.pointerArmed) === showArmed && prior.meta.sample === ghost.readout &&
            (!raySlot || slotAudition.state.armed || pendingTrial?.kind === "spatial")) return false
        const baseMeta = {
            sample: ghost.readout,
            caption: slotCaption(open, fillsAll),
            mode: ghost.mode,
            advance,
            optional,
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
            replacement,
            context: {
                site, docRevision,
                selectionSignature: `${head}-${head}`,
                bufferId,
            },
            meta,
        }
        if (raySlot) slotAudition.listen(site, bufferId, docRevision)
        return publishTrial(view, proposal, () => {
            const docText = site.doc.toString()
            if (raySlot) slotAudition.arm({ site, bufferId, docRevision, docText })
            const extraTail = fillsAll ? "" : remainingSlotSeeds(open.form, open.argIndex)
            const evalInsert = extraTail ? text + " " + extraTail : text
            const candidateDoc = docText.slice(0, head) + evalInsert + docText.slice(head)
            return { source: candidateDoc, options: { focus: { line: open.line, endLine: open.line } } }
        })
    }


    function confirmSlot(key, view = viewOf?.()) {
        if (!alive || !view || view.destroyed || view.state.readOnly) return false
        const site = completionField.siteOf(view.state)
        if (site.bare) refreshSpatialGhost()
        const state = proposalField?.state
        const proposal = state?.phase === "proposed" ? state.proposal : null
        const spatial = proposal?.kind === "spatial"
        if (key === "enter" && spatial) {
            if (!proposal.meta?.optional) return proposalField.handleEnter() === true
            setAmbientWatch(false)
            proposalField.clear()
        } else if (key === "tab") {
            if (spatial && proposal.meta?.canArmPointer && !slotAudition?.state?.armed && !pointerArmed && liveCanvasPointer()) {
                pointerArmed = true
                refreshSpatialGhost({ allowAfterExhale: true })
                return true
            }
            if (proposal?.kind !== "completion" && proposalField?.handleTab() === true) return true
        }
        if (!site.block || site !== completionField.siteOf(view.state)) return false
        if (site.block.kind === "pair-end") return !site.exhaled && pairBlockOpen(view, site.block)
        return jumpIntoBlockBody(view, site.block, completionField.open)
    }

    slotInstrument = createSlotInstrumentHost(cm6, {
        instruments: [createInkTrayInstrument()],
        caretOf: state => completionField.siteOf(state),
        getWitness: documentWitness,
        scheduleWorld,
        onOpen: () => yieldToInstrument(viewOf?.()),
        onEscape: (view) => handleEscape(view?.contentDOM ?? view?.dom ?? null, { inEditor: true }),
    })

    numberScrub = createNumberScrubExtension(cm6, {
        shouldYield: () => (
            isMoonlightHeld() ||
            slotInstrument?.isOpen(viewOf?.()) === true
        ),
        onTap: openInspectAt,
        inspectedTerm: () => witnessField?.state.term,
        onScrubStart: ({ view, target, startX, initialDoc }) => {
            const { selectedSighting, visitIndex } = witnessField.state
            const line = target.handleLine
            const seat = admitted?.({ id: bufferId, text: initialDoc, line })
            scrubDisplay.move(startX)
            scrub = {
                priorFrameId: seat && seat.addr === bufferId && seat.code === initialDoc ? seat.frameId : null,
                line, handle: target.kind === "choice" ? null : target,
                occurrence: selectedSighting?.line === line ? visitIndex ?? 0 : 0,
            }
            if (focusTerm && witnessField.state.phase === "idle") restOnTerm(view, { scrub: target })
            const state = witnessField.state
            if (state.glance && !state.watching) {
                const term = state.term
                if (!state.family && term && term.from <= target.handleFrom && term.to >= target.handleTo)
                    visitComparison?.select(state, view.state.doc, true)
                else witnessField.clear()
            }
            scrub.inspectBinding = !!(focusTerm && visitComparison && witnessField.state.phase === "idle" &&
                target.kind === "literal" && !target.commandName && !isWitnessSuppressed?.())
            scrub.inspectOrigin = !!(focusTerm && visitComparison && witnessField.state.phase === "idle" &&
                target.kind === "literal" && target.commandName && !isWitnessSuppressed?.())
            scrub.whole = scrub.inspectBinding || witnessField.state.witness?.experiment?.extent === "finished"
            yieldToInstrument(view)
        },
        onScrubChange: ({ edit, changed, clientX }) => {
            if (!changed && handTrace) return handTrace.input('scrub-return', scrubPreview.replace, null, scrub)
            if (changed) scrubDisplay.move(clientX)
            scrubPreview.replace(changed ? edit : null, scrub,
                visitComparison?.active || scrub?.inspectBinding ? termInspection.witness : null)
        },
        onScrubEnd: event => handTrace
            ? handTrace.input(event.committed ? 'scrub-release' : 'scrub-cancel', endScrub, event, scrub)
            : endScrub(event),
    })

    function endScrub({ view, target, committed }) {
        const shown = committed && scrubDisplay.snapshot()
        const borrowed = scrub?.borrowed
        const borrowedOrigin = scrub?.borrowedOrigin
        scrub = null
        scrubPreview.clear()
        scrubDisplay.clear()
        commitPreview(view, shown)
        const state = witnessField.state
        if (borrowed && !state.watching && (borrowedOrigin || (!committed && borrowed === state.term))) witnessField.clear()
        else if (state.glance && !state.watching) visitComparison?.select(state, view.state.doc)
        else if (committed && focusTerm && state.phase === "idle") restOnTerm(view, { scrub: target })
    }

    completionField = createCompletionField(cm6, {
        getWitness,
        getAmbients,
        getBeings: () => turtle?.liveBeings?.() ?? [],
        shouldYield: (docText, pos, opts) => (
            (opts?.selection && !!witnessField?.state.term && !witnessField.state.watching) ||
            instrumentActive() ||
            (!opts?.selection && slotInstrument?.claimsCursor(docText, pos, opts?.caret) === true)
        ),
        onPreview: proposeCompletion,
        onPreviewClear: (opts) => {
            retireCompletion()
            if (!opts?.switching) refreshSpatialGhost()
        },
        onSnippetClear: () => refreshSpatialGhost({ allowAfterExhale: true }),
        onAcceptForm: (view, item) => {
            if (item?.wrapControl === true) return
            if (item?.branching === true) {
                retireCompletion()
                if (slotInstrument?.syncAuto(view, { forceOpen: true }) === true) return
                completionField?.open(view)
                return
            }
            refreshSpatialGhost({ allowAfterExhale: true, forceAfterAccept: true })
        },
        onFallbackTab: view => confirmSlot("tab", view),
        onFallbackEnter: view => confirmSlot("enter", view),
        onEscape: (view) => handleEscape(view?.contentDOM ?? view?.dom ?? null, { inEditor: true }),
    })

    const unifiedKeys = completionField.extension.length > 0
    const proposalGhost = createProposalGhostText(cm6, {
        onTab: unifiedKeys ? null : () => proposalField?.handleTab() === true,
        onEscape: unifiedKeys ? null : (view) => handleEscape(view?.contentDOM ?? view?.dom ?? null, { inEditor: true }),
    })
    const witnessLens = createWitnessLens(cm6, onVisitChange ? {
        watch, roll: (delta, grip) => witnessField.stepVisit(delta, grip),
        focusVisit: (term, index) => witnessField.focusVisit(term, index),
        previewVisit: (term, index, source) => witnessField.previewVisit(term, index, source),
        jumpVisit: (seq, witness) => witnessField.selectVisit(seq, { direct: true, witness }),
        transfer(term, witness) {
            const state = witnessField.state
            if (state.watching && state.witness === witness && state.docRevision === docRevision)
                witnessField.rewatch(witness, term.line, docRevision, term)
        },
    } : undefined)
    let inspecting = false

    proposalField = createProposalField({
        turtle,
        viewOf,
        ghostText: proposalGhost,
        onStateChange: (next) => {
            cancelTrial()
            if (next.phase === "proposed" && next.proposal?.kind !== "completion") {
                completionField?.cancelPreview?.()
            }
            const candidate = next.phase === "proposed" ? next.proposal : null
            if (!numberScrub?.isScrubbing()) previewSeries(candidate?.candidateDoc, candidate?.change)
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
                completionField?.exhale(viewOf?.(), proposal.context?.site)
                pointerArmed = false
                setAmbientWatch(false)
                slotAudition?.retire()
            }
        },
        onCommitEdit: ({ anchor, replacement, proposal }) => {
            setAmbientWatch(false)
            pointerArmed = false
            const view = viewOf?.()
            if (!view || view.destroyed || !anchor || typeof replacement !== "string") {
                slotAudition?.retire()
                return
            }
            if (view.state.readOnly || (proposal.context?.site && proposal.context.site !== completionField.siteOf(view.state))) return
            const len = view.state.doc.length
            const from = Math.max(0, Math.min(len, anchor.from))
            const to = Math.max(from, Math.min(len, anchor.to ?? from))
            let shown = null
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
                    docText: view.state.doc.toString(),
                    generation: proposal.meta.auditionGeneration,
                    expectedText: proposal.meta.expectedText ?? "",
                    replacement,
                }) === true
                if (valid && onCommitPreview) shown = slotAudition.releasePreview()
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
            const patch = proposal.patch
            if (!patch || patch.from !== from || patch.to !== to) return
            view.dispatch({
                changes: patch,
                selection: { anchor: from + patch.insert.length },
                scrollIntoView: true,
            })
            commitPreview(view, shown)
            if (nextSlot) {
                refreshSpatialGhost({ allowAfterExhale: true })
            }
        },
    })

    slotAudition = createSlotAudition({
        getAmbients,
        getVisit: () => witnessField?.state,
        turtle,
        proposalField,
        now: nowMs, onVisibilityChange: onAuditionVisibilityChange,
        shouldYield: () => (
            instrumentActive() ||
            completionField?.isOpen(viewOf?.()) === true
        ),
        canPropose: (audSession) => {
            const view = viewOf?.()
            if (!view || view.destroyed || view.hasFocus === false || view.state.readOnly) return false
            return bufferId === audSession.bufferId && docRevision === audSession.docRevision &&
                completionField.siteOf(view.state) === audSession.site
        },
        requestFrame, cancelFrame,
    })

    occurrenceWatch = createOccurrenceWatch({
        getAmbients,
        turtle,
        caps: PREVIEW_CAPS,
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
        admitted,
        readCut: playbackClock.cut,
        turtle,
        viewOf,
        witnessLens,
        comparison: visitComparison,
        isSuppressed: isWitnessSuppressed,
        onPreviewChange: onVisitChange,
        onStateChange(next, guideLight) {
            playbackClock.sync()
            slotAudition.refreshVisit()
            onVisitChange?.(next)
            const active = !!(next.following || (next.phase === "active" && (next.glance || next.selectedSighting)))
            if (active !== inspecting) {
                inspecting = active
                onAuditionVisibilityChange?.(active && guideLight ? { guideLight } : undefined)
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

    function otherVisit(hit) {
        const { passage, visitIndex } = witnessField.state
        if (!passage || hit?.witness !== passage.ink) return null
        if (hit.seqs.some(seq => passage.indicesOf(seq)?.includes(visitIndex))) return null
        return passage.indexOf(hit.seqs[0])
    }
    const offWitnessPick = turtle?.setGhostPickHandler?.("witness", {
        pick: (pt, radius, event) => {
            if (event?.type === "pointerdown" && event.button != null && event.button !== 0) return null
            const witness = witnessField.state.passage?.ink ?? witnessField.state.witness
            const lastView = turtle?.lastView?.()
            if (!witness || !lastView) return null
            const view = lastView.project ? lastView : snapshotViewMapping(lastView, turtle.stage)
            const found = nearestSightingProjected(
                witness,
                pt,
                world => view.project(world),
                { projectSegment: view.projectSegment, maxDistPx: radius, tipRadius: walkOf(witnessField.state) ? 6 : 0 },
            )
            if (!found?.matches?.length) return null
            return Object.freeze({
                witness,
                seqs: Object.freeze(found.matches.map(entry => entry.seq)),
                sighting: found.matches[0],
            })
        },
        onHover(hit) {
            const { passage, term } = witnessField.state
            if (passage) witnessField.previewVisit(term, otherVisit(hit), "canvas")
        },
        onDown: (hit) => {
            if (!alive || isWitnessSuppressed?.()) return
            witnessField.selectMatches(hit.witness, hit.seqs)
        },
        onMove(hit, _event, origin) {
            if (!alive || witnessField.state.following || isWitnessSuppressed?.() ||
                hit.witness !== origin.witness || otherVisit(hit) == null) return
            witnessField.selectMatches(hit.witness, hit.seqs)
        },
    }, {
        drag: hit => hit.witness === witnessField.state.passage?.ink,
        dragRadiusPx: HIT_RADIUS,
        canPick: () => alive && !isWitnessSuppressed?.() && witnessField.state.phase === "active" &&
            !witnessField.state.following && (!witnessField.state.watching || !!witnessField.state.passage) &&
            Boolean(witnessField.state.basisDigest),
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
            ...(inspectClick ? [inspectClick] : []),
            ...numberScrub.extension,
            ...slotInstrument.extension,
            ...completionField.extension,
            ...proposalGhost.extension,
            ...witnessLens.extension,
        ],
        onDoc(meta = null) {
            if (!alive) return
            numberScrub?.cancel(null, true)
            docRevision += 1
            pointerArmed = false
            slotAudition.retire()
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
            cancelInspection()
            const changes = meta?.local === false ? null : meta?.changes
            const evidence = visitComparison?.advance(meta?.before, changes)
            const continued = focusTerm?.edit(witnessField, meta?.before, view?.state?.doc, docRevision,
                changes, run => { inspectionTimer = setTimeout(run, 75) }, evidence)
            if (!continued) witnessField.clear()
            refreshSpatialGhost()
        },
        onSelection(sel, docChanged = false, intent = "passive") {
            const step = intent === "inspect"
            const place = alive && focusTerm && (docChanged || step) ? witnessLens.place?.(viewOf?.(), sel?.main) : null
            cancelRest?.()
            if (!alive) return
            const main = sel?.main
            if (!main) return
            pointerArmed = false
            if (slotAudition.state.armed && (slotAudition.state.head !== main.head || main.from !== main.to)) {
                slotAudition.retire()
            }
            proposalField.onContextChange({ selectionSignature: `${main.from}-${main.to}` })
            refreshSpatialGhost()
            const view = viewOf?.()
            if (!view || view.destroyed) return
            if (docChanged && witnessField.state.question) {
                if (witnessField.state.watching || main.from === main.to || !completionField.isSnippetActive(view)) return
                cancelInspection()
                witnessField.clear()
            }
            if (focusTerm) {
                if (step) {
                    released = false
                    samplePlay(play => {
                        if (play?.phase === "paused") pausedAt = play.tMs
                        focusTerm(witnessField, view.state.doc, main, docRevision, play)
                    })
                } else if (!witnessField.state.watching && witnessField.state.phase !== "idle") {
                    const { term, line } = witnessField.state
                    if (!docChanged && main.empty && !term && view.state.doc.lineAt(main.head).number === line) return
                    witnessField.clear({ exhale: !docChanged })
                }
                if (main.from === main.to && witnessField.state.phase === "idle")
                    restOnTerm(view, { step, place })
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
            resetPlayback()
            slotAudition.retire()
            occurrenceWatch.clear()
            const view = viewOf?.()
            numberScrub?.cancel(view)
            cancelInspection()
            witnessField.clear()
            slotInstrument?.close(view, { revert: true })
            const passage = completionField?.leave(view)
            proposalField?.clear()
            return passage
        },
        onBufferSwitch(nextBufferId) {
            if (!alive) return
            resetPlayback()
            setAmbientWatch(false)
            slotAudition.retire()
            occurrenceWatch.clear()
            cancelInspection()
            numberScrub?.cancel(null, true)
            bufferId = nextBufferId ?? bufferIdOf?.() ?? null
            docRevision += 1
            witnesses.clear()
            pointerArmed = false
            proposalField?.onContextChange({ bufferId })
            proposalField?.clear()
            witnessField?.clear()
            const view = viewOf?.()
            proposalGhost.paint(view, null)
            witnessLens.paint(view, null)
        },
        handleEscape,
        onReturn(id, passage) {
            const view = viewOf?.()
            if (!alive || !view || view.destroyed || id !== bufferId) return
            completionField?.resume(view, passage)
            this.onSelection(view.state.selection)
        },
        clear() {
            if (!alive) return
            resetPlayback()
            setAmbientWatch(false)
            slotAudition.retire()
            occurrenceWatch.clear()
            const view = viewOf?.()
            numberScrub?.cancel(view)
            cancelInspection()
            slotInstrument?.close(view, { revert: true })
            completionField?.close(view, { leaving: true })
            proposalField.clear()
            witnessField.clear()
            witnesses.clear()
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
                draftLine() {
                    const view = viewOf?.()
                    const p = proposalField.state.proposal
                    if (view?.hasFocus && p?.kind === "spatial" && proposalField.state.phase === "proposed" &&
                        !p.meta?.optional && p.context?.site === completionField.siteOf(view.state)) return p.context.site.context.line
                    return completionField.draftLine(view)
                },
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
                suppressesLamp: addr => {
                    const slot = slotAudition.state
                    return (scrubDisplay.visible && bufferId === addr) || (slot.visible && slot.bufferId === addr)
                },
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
                probe: witnessField.probe,
                inspectAtCaret,
                inspectAt: (head) => openInspectAt(viewOf?.(), head),
                watch,
                inspectSource: (src, line, opts) => witnessField.inspectSource(src, line, { docRevision, ...opts }),
                focusLine: (line) => witnessField.focusLine(line),
                stepVisit: (delta, grip) => witnessField.stepVisit(delta, grip),
                follow: (index, play) => witnessField.follow(index, play),
                selectVisit: (seq) => witnessField.selectVisit(seq),
                pickWorldPoint: (pt, opts) => witnessField.pickWorldPoint(pt, opts),
                pickScreenPoint: (pt, project, opts) => witnessField.pickScreenPoint(pt, project, opts),
                refresh: () => witnessField.refresh(),
                clear: () => witnessField.clear(),
                suppressesLamp: () => inspecting,
                read: () => witnessField.state,
                observe: () => witnessField.observe(),
            },
        },
        dispose() {
            if (!alive) return
            alive = false
            cancelTrial()
            cancelInspection()
            setAmbientWatch(false)
            slotAudition.dispose()
            occurrenceWatch.dispose()
            offWitnessPick?.()
            numberScrub?.dispose()
            slotInstrument?.dispose()
            completionField?.dispose()
            proposalField.dispose()
            resetPlayback()
            witnessField.dispose()
        },
    }
}
