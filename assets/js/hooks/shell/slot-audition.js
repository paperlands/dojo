import { canonicalCommandName } from "../../turtling/forms.js"
import { sameViewProjection } from "../../turtling/view_snapshot.js"
import { makeAuditionCue } from "../../turtling/play_cue_paint.js"
import { solveRayOnOccurrencePose, supportsRayOccurrence } from "../../turtling/pointer_field.js"
import {
    applyCheckedSplice,
    captureConditions,
    compareWholeWalks,
    createOccurrenceQuestion,
    createSourceSnapshot,
    readWholeWalk,
    runTrial,
} from "../../turtling/trial_reading.js"
import { sightingsAtLine } from "../../turtling/witness.js"

export function walkReference(snapshot, conditions, { line, command }, occurrence = 0) {
    const baseline = runTrial(snapshot, conditions, { witness: Boolean(command) })
    const before = readWholeWalk(baseline)
    const name = canonicalCommandName(command).toLowerCase()
    const sighting = baseline.witness && sightingsAtLine(baseline.witness, line).filter(s =>
        s.nodeType === "Call" && s.callDepth === 0 && !s.callStack.length && s.frameName === "detached" &&
        canonicalCommandName(s.nodeValue).toLowerCase() === name
    )[occurrence]
    const pivotPose = sighting?.rotation
        ? Object.freeze({ position: sighting.position, rotation: sighting.rotation }) : null
    return {
        baseline, sighting, pivotPose,
        compare(trial) {
            if (before.status !== "ready" || trial.status !== "ready" || trial.conditions !== conditions) return null
            return { diff: compareWholeWalks(before, readWholeWalk(trial)), pivotPose }
        },
    }
}

const DEFAULT_CAPS = Object.freeze({ maxCommands: 2048, maxTicks: 128 })

export function createSlotAudition({
    turtle,
    proposalField,
    onVisibilityChange = null,
    shouldYield = null,
    canPropose = null,
    cueKey = "slot-audition",
    caps = DEFAULT_CAPS,
    getAmbients = () => turtle?.ambientsSnapshot?.() ?? [],
    now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true,
    requestFrame = (fn) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(fn) : null),
    cancelFrame = (id) => { if (id != null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(id) },
} = {}) {
    let alive = true
    let generation = 0
    let session = null
    let offView = null
    let rafId = null
    let rafTicket = 0
    let pendingSample = null
    let attachedCanvas = null
    let attachedWindow = null
    let lastMoveEvent = null

    const clearFrame = () => {
        rafTicket += 1
        if (rafId != null) {
            cancelFrame(rafId)
            rafId = null
        }
        pendingSample = null
    }

    const onPointerMove = (event) => {
        if (event && event === lastMoveEvent) return
        lastMoveEvent = event
        if (!alive || !session || !attachedCanvas) return
        if (!session.visible && event?.target !== attachedCanvas) return
        if ((event.buttons ?? 0) !== 0) return
        if (shouldYield?.() === true) return
        if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return
        queueClientSample(event.clientX, event.clientY)
    }

    const onWindowPointerDown = (event) => {
        if (!alive || !session?.visible) return
        if (event?.target === attachedCanvas) return
        retire()
        if (proposalField?.state?.proposal?.meta?.mode === "audition") {
            proposalField.clear()
        }
    }

    const detachWindow = () => {
        if (!attachedWindow) return
        attachedWindow.removeEventListener?.("pointermove", onPointerMove)
        attachedWindow.removeEventListener?.("pointerdown", onWindowPointerDown, true)
        attachedWindow = null
    }

    const attachWindow = () => {
        const win = attachedCanvas?.ownerDocument?.defaultView ?? globalThis.window ?? null
        if (!win || typeof win.addEventListener !== "function") return
        if (attachedWindow === win) return
        detachWindow()
        win.addEventListener("pointermove", onPointerMove, { passive: true })
        win.addEventListener("pointerdown", onWindowPointerDown, true)
        attachedWindow = win
    }

    const detachCanvas = () => {
        detachWindow()
        if (!attachedCanvas) return
        attachedCanvas.removeEventListener?.("pointermove", onPointerMove)
        attachedCanvas = null
    }

    const attachCanvas = () => {
        const canvas = turtle?.stage?.canvas ?? turtle?.canvas ?? null
        if (!canvas || typeof canvas.addEventListener !== "function") return
        if (attachedCanvas === canvas) return
        detachCanvas()
        canvas.addEventListener("pointermove", onPointerMove, { passive: true })
        attachedCanvas = canvas
    }

    const setVisible = (nextVisible, bufferId) => {
        if (!session && nextVisible) return
        const prev = session?.visible === true
        if (session) session.visible = nextVisible
        if (nextVisible) attachWindow()
        else detachWindow()
        if (prev !== nextVisible) {
            onVisibilityChange?.(Object.freeze({ visible: nextVisible, bufferId: bufferId ?? null }))
        }
    }

    const retire = () => {
        offView?.()
        offView = null
        clearFrame()
        detachCanvas()
        lastMoveEvent = null
        generation += 1
        const prev = session
        session = null
        turtle?.setCue?.(cueKey, null)
        if (prev?.visible) {
            onVisibilityChange?.(Object.freeze({ visible: false, bufferId: prev.bufferId ?? null }))
        }
    }

    const displayedView = () => {
        const last = turtle?.lastView?.()
        return last?.projection || last?.status === "unavailable" ? last : turtle?.viewSnapshot?.()
    }
    const currentView = () => session?.reference &&
        sameViewProjection(session.view, turtle?.viewSnapshot?.() ?? displayedView())
    const refreshView = (projection = displayedView()) => {
        if (!session?.reference || sameViewProjection(session.view, projection)) return
        offView?.()
        offView = null
        clearFrame()
        const { bufferId, docRevision, head, occurrenceIndex, open, snapshot } = session
        setVisible(false, bufferId)
        session = { bufferId, docRevision, head, occurrenceIndex, open, snapshot, generation: ++generation }
        turtle?.setCue?.(cueKey, null)
        if (proposalField?.state?.proposal?.meta?.mode === "audition") proposalField.clear()
    }
    const arm = ({
        bufferId = null,
        docRevision = 0,
        head = 0,
        docText = "",
        open = null,
        occurrenceIndex = 0,
    } = {}) => {
        if (!alive) return Object.freeze({ ok: false, reason: "disposed" })
        refreshView()
        if (!open || open.argIndex !== 0 || !supportsRayOccurrence(open.command)) {
            retire()
            return Object.freeze({ ok: false, reason: "unsupported-slot" })
        }
        if (
            session?.reference &&
            session.bufferId === bufferId &&
            session.docRevision === docRevision &&
            session.head === head &&
            session.snapshot.source === docText &&
            session.open.command === open.command &&
            session.open.line === open.line &&
            session.occurrenceIndex === occurrenceIndex
        ) {
            attachCanvas()
            return Object.freeze({
                ok: true,
                entryPose: session.entryPose,
                question: session.question,
                generation: session.generation,
            })
        }

        retire()

        const snapshot = createSourceSnapshot(docText, { revision: docRevision })
        if (!snapshot) return Object.freeze({ ok: false, reason: "invalid-snapshot" })
        const projection = displayedView()
        if (projection && projection.status !== "ready") {
            session = { bufferId, docRevision, head, occurrenceIndex, open, snapshot, generation }
            attachCanvas()
            return Object.freeze({ ok: false, reason: "view-unavailable" })
        }
        const cond = captureConditions({ caps, ambients: getAmbients() })
        if (!cond.ok) return Object.freeze({ ok: false, reason: cond.reason })

        const reference = walkReference(snapshot, cond.conditions, open, occurrenceIndex)
        const { baseline, sighting, pivotPose: entryPose } = reference
        if (baseline.status !== "ready" || !baseline.witness) {
            return Object.freeze({ ok: false, reason: baseline.reason ?? "baseline-unavailable" })
        }
        if (!entryPose) {
            return Object.freeze({ ok: false, reason: "no-reached-occurrence" })
        }
        const question = createOccurrenceQuestion(baseline, sighting)
        if (question.status !== "active") {
            return Object.freeze({ ok: false, reason: question.reason ?? "unsupported-occurrence" })
        }
        generation += 1
        session = {
            generation,
            bufferId,
            docRevision,
            head,
            occurrenceIndex,
            open: Object.freeze({
                command: open.command,
                argIndex: open.argIndex,
                line: open.line,
                isLastSlot: open.isLastSlot === true,
                needsLeadingSpace: open.needsLeadingSpace === true,
            }),
            snapshot,
            conditions: cond.conditions,
            view: projection,
            reference,
            question,
            entryPose,
            lastText: null,
            visible: false,
        }
        const owner = session
        offView = turtle?.onViewFrame?.(({ view }) => {
            if (session === owner) refreshView(view)
        })
        attachCanvas()
        return Object.freeze({
            ok: true,
            entryPose,
            question,
            generation: session.generation,
        })
    }

    const ready = () => {
        if (!alive || !session) return false
        if (!session.reference && !arm({ ...session, docText: session.snapshot.source }).ok) return false
        return currentView()
    }
    const current = gen => alive && session?.generation === gen && currentView() && shouldYield?.() !== true &&
        (!canPropose || canPropose(session) === true) &&
        (proposalField?.state?.phase !== "proposed" || proposalField.state.proposal?.kind === "spatial")


    const applyRay = (ray, expectedGen = session?.generation ?? -1) => {
        if (!current(expectedGen)) return false
        const solved = solveRayOnOccurrencePose({ command: session.open.command, ray, pose: session.entryPose })
        if (!solved) return false
        const { text } = solved
        const replacement = session.open.needsLeadingSpace ? ` ${text}` : text
        if (replacement === session.lastText) return false

        const spliced = applyCheckedSplice(session.snapshot, {
            from: session.head,
            to: session.head,
            expectedText: "",
            insert: replacement,
        })
        if (!spliced.ok) return false

        const candidateTrial = runTrial(spliced.toSnapshot, session.conditions, { witness: false })
        if (!current(expectedGen)) return false
        if (candidateTrial.status !== "ready") {
            session.lastText = null
            turtle?.setCue?.(cueKey, null)
            const wasVisible = session.visible
            setVisible(false, session.bufferId)
            if (wasVisible && proposalField?.state?.proposal?.meta?.mode === "audition") {
                proposalField.clear()
            }
            return false
        }

        const cue = makeAuditionCue({
            candidate: candidateTrial.cue,
            ...session.reference.compare(candidateTrial),
            startedAt: now(),
            reducedMotion: Boolean(reducedMotion()),
            immediate: session.visible,
        })

        const advance = !session.open.isLastSlot
            ? "next-slot"
            : "stay"

        const proposed = proposalField
            ? proposalField.propose({
                id: `spatial:${session.open.command}:${session.open.argIndex}:${session.docRevision}:${session.head}`,
                kind: "spatial",
                anchor: { from: session.head, to: session.head },
                ghostText: replacement,
                replacement,
                cue: null,
                epochs: [],
                context: {
                    docRevision: session.docRevision,
                    selectionSignature: `${session.head}-${session.head}`,
                    bufferId: session.bufferId,
                },
                meta: {
                    mode: "audition",
                    advance,
                    optional: false,
                    variadic: false,
                    pointerArmed: true,
                    auditionGeneration: session.generation,
                    expectedText: "",
                    witnessLabel: solved.readout,
                },
            }) === true
            : true

        const resident = !proposalField || (
            proposalField.state?.phase === "proposed" &&
            proposalField.state.proposal?.meta?.mode === "audition" &&
            proposalField.state.proposal.meta.auditionGeneration === expectedGen &&
            proposalField.state.proposal.replacement === replacement
        )
        if (!proposed || !resident || !alive || !session || session.generation !== expectedGen) return false
        session.lastText = replacement
        turtle?.setCue?.(cueKey, cue)
        setVisible(true, session.bufferId)
        return true
    }

    const sampleClient = (clientX, clientY, expectedGen = session?.generation ?? -1) => {
        if (!alive || !session || session.generation !== expectedGen) return false
        const ray = turtle?.rayAtClient?.(clientX, clientY) ?? null
        if (!ray) return false
        return applyRay(ray, expectedGen)
    }

    const queueClientSample = (x, y) => {
        if (!ready()) return false
        pendingSample = { x, y }
        if (rafId != null) return true
        const gen = session.generation
        const ticket = ++rafTicket
        const flush = () => {
            if (ticket !== rafTicket) return false
            rafId = null
            const latest = pendingSample
            pendingSample = null
            return latest ? sampleClient(latest.x, latest.y, gen) : false
        }
        const id = requestFrame(flush)
        if (id == null) return flush()
        rafId = id
        return true
    }

    const validateCommit = ({
        bufferId = null,
        docRevision = 0,
        from = -1,
        to = -1,
        docText = "",
        generation: expectedGen = -1,
        expectedText = "",
        replacement = null,
    } = {}) => {
        if (!alive || !session?.visible || !currentView()) return false
        if (shouldYield?.() === true || (canPropose && canPropose(session) !== true)) return false
        if (session.generation !== expectedGen) return false
        if (session.bufferId !== bufferId || session.docRevision !== docRevision) return false
        if (from !== session.head || to !== session.head) return false
        if (docText !== session.snapshot.source) return false
        if (docText.slice(from, to) !== expectedText) return false
        if (typeof replacement !== "string" || replacement !== session.lastText) return false
        return true
    }

    return {
        get state() {
            return Object.freeze({
                armed: session !== null,
                visible: session?.visible === true,
                bufferId: session?.bufferId ?? null,
                generation: session?.generation ?? generation,
                entryPose: session?.entryPose ?? null,
                lastText: session?.lastText ?? null,
                head: session?.head ?? null,
                docRevision: session?.docRevision ?? null,
            })
        },
        arm,
        sampleRay: ray => ready() && applyRay(ray),
        sampleClient: (x, y) => ready() && sampleClient(x, y),
        queueClientSample,
        validateCommit,
        refreshView,
        retire,
        dispose() {
            if (!alive) return
            retire()
            alive = false
        },
    }
}
