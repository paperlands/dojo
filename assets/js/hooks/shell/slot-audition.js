import { slotCaption } from "../../turtling/forms.js"
import { sameViewProjection } from "../../turtling/view_snapshot.js"
import { makeAuditionCue } from "../../turtling/play_cue_paint.js"
import { solveRayOnOccurrencePose, supportsRayOccurrence } from "../../turtling/pointer_field.js"
import {
    applyCheckedSplice,
    captureConditions,
    createSourceSnapshot,
    runTrial,
} from "../../turtling/trial_reading.js"
import { latestFrame, PREVIEW_CAPS, readWalkReference } from "./walk-preview.js"

export function walkReference(snapshot, conditions, open, occurrence = 0) {
    return readWalkReference(runTrial(snapshot, conditions, { witness: Boolean(open.command) }), open, occurrence)
}

export const canAim = open => open?.argIndex === 0 && supportsRayOccurrence(open.command)
export function createSlotAudition({
    turtle,
    proposalField,
    onVisibilityChange = null,
    getVisit = null,
    shouldYield = null,
    canPropose = null,
    cueKey = "slot-audition",
    caps = PREVIEW_CAPS,
    getAmbients = () => turtle?.ambientsSnapshot?.() ?? [],
    now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true,
    requestFrame,
    cancelFrame,
} = {}) {
    let alive = true
    let generation = 0
    let session = null
    let offView = null
    const frame = latestFrame(requestFrame, cancelFrame)
    let attachedCanvas = null
    let attachedWindow = null
    let lastMoveEvent = null


    const onPointerMove = (event) => {
        if (event && event === lastMoveEvent) return
        lastMoveEvent = event
        if (!alive || !session || !attachedCanvas) return
        if (!session.visible && event?.target !== attachedCanvas) return
        if ((event.buttons ?? 0) !== 0) return
        if (shouldYield?.() === true) return
        if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return
        if (session.waiting) {
            session.point = { x: event.clientX, y: event.clientY, view: displayedView() }
            return
        }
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

    const keepCaret = event => {
        if (session?.waiting) session.point = null
        if (event.button === 0 && session && !shouldYield?.() && canPropose?.(session)) event.preventDefault()
    }
    const detachCanvas = () => {
        detachWindow()
        if (!attachedCanvas) return
        attachedCanvas.removeEventListener?.("pointermove", onPointerMove)
        attachedCanvas.removeEventListener?.("mousedown", keepCaret)
        attachedCanvas = null
    }

    const attachCanvas = () => {
        const canvas = turtle?.stage?.canvas ?? turtle?.canvas ?? null
        if (!canvas || typeof canvas.addEventListener !== "function") return
        if (attachedCanvas === canvas) return
        detachCanvas()
        canvas.addEventListener("pointermove", onPointerMove, { passive: true })
        canvas.addEventListener("mousedown", keepCaret)
        attachedCanvas = canvas
    }

    const setVisible = visible => {
        if (!session || !!session.visible === visible) return
        session.visible = visible
        if (visible) attachWindow()
        else detachWindow()
        onVisibilityChange?.(Object.freeze({ visible, bufferId: session.bufferId }))
    }

    const retire = () => {
        offView?.()
        offView = null
        frame.clear()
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
    const resetAim = reference => {
        const previous = session.generation
        frame.clear()
        session.lastText = null
        session.reference = reference
        session.generation = ++generation
        setVisible(false)
        turtle?.setCue?.(cueKey, null)
        if (proposalField?.state?.proposal?.meta?.auditionGeneration === previous) proposalField.clear()
    }

    const refreshView = (projection = displayedView()) => {
        if (!session?.reference || sameViewProjection(session.view, projection)) return
        offView?.()
        offView = null
        resetAim(null)
    }

    const refreshVisit = () => {
        if (!session?.reference || !getVisit) return
        const { reference, docRevision, docText, open, occurrenceIndex } = session
        const state = getVisit()
        const matching = state?.phase === "active" && state.docRevision === docRevision &&
            state.selectedSighting?.line === open.line && state.witness?.experiment?.source === docText &&
            state.witness.basisDigest === reference.baseline.witness.basisDigest &&
            [state.witness, reference.baseline.witness].every(w => !w.filtered && !w.truncated) &&
            state.visits.length === reference.count
        const next = reference.at(matching ? state.visitIndex : occurrenceIndex)
        if (next.pivotPose && next.sighting !== reference.sighting) resetAim(next)
    }
    const armed = () => Object.freeze({
        ok: true, entryPose: session.reference.pivotPose, generation: session.generation,
    })

    const listen = (site, bufferId, docRevision) => {
        if (!alive || (session?.site === site && session.bufferId === bufferId && session.docRevision === docRevision)) return
        if (session) retire()
        session = { site, bufferId, docRevision, head: site.head, generation, waiting: true }
        attachCanvas()
    }
    const arm = ({
        site = null, bufferId = null, docRevision = 0, occurrenceIndex = 0,
        head = site?.head, open = site?.inline, docText = site?.doc.toString(),
    } = {}) => {
        if (!alive) return Object.freeze({ ok: false, reason: "disposed" })
        refreshView()
        if (!canAim(open)) {
            retire()
            return Object.freeze({ ok: false, reason: "unsupported-slot" })
        }
        if (session?.reference && session.site === site && session.bufferId === bufferId &&
            session.docRevision === docRevision && session.occurrenceIndex === occurrenceIndex &&
            session.head === head && session.docText === docText &&
            session.open.command === open.command && session.open.line === open.line) return armed()

        const point = session?.site === site && session.bufferId === bufferId && session.docRevision === docRevision
            ? session.point : null
        retire()
        const snapshot = createSourceSnapshot(docText, { revision: docRevision })
        if (!snapshot) return Object.freeze({ ok: false, reason: "invalid-snapshot" })
        const target = { site, bufferId, docRevision, head, occurrenceIndex, docText, open: Object.freeze({ ...open }) }
        const view = displayedView()
        if (view && view.status !== "ready") {
            session = { ...target, generation }
            attachCanvas()
            return Object.freeze({ ok: false, reason: "view-unavailable" })
        }
        const inputs = captureConditions({ caps, ambients: getAmbients() })
        if (!inputs.ok) return Object.freeze({ ok: false, reason: inputs.reason })
        const reference = walkReference(snapshot, inputs.conditions, open, occurrenceIndex)
        if (!reference.pivotPose) {
            return Object.freeze({ ok: false, reason: reference.baseline.reason ?? "no-reached-occurrence" })
        }

        session = { ...target, view, reference, generation: ++generation, lastText: null, visible: false }
        refreshVisit()
        const owner = session
        offView = turtle?.onViewFrame?.(({ view }) => {
            if (session === owner) refreshView(view)
        })
        attachCanvas()
        if (point && sameViewProjection(view, point.view)) queueClientSample(point.x, point.y)
        return armed()
    }

    const ready = () => {
        if (!alive || !session) return false
        if (!session.reference && !arm(session).ok) return false
        return currentView()
    }
    const current = gen => alive && session?.generation === gen && currentView() && shouldYield?.() !== true &&
        (!canPropose || canPropose(session) === true) &&
        (proposalField?.state?.phase !== "proposed" || proposalField.state.proposal?.kind === "spatial")


    const applyRay = (ray, expectedGen = session?.generation ?? -1) => {
        if (!current(expectedGen)) return false
        const solved = solveRayOnOccurrencePose({ command: session.open.command, ray, pose: session.reference.pivotPose })
        if (!solved) return false
        const { text } = solved
        const replacement = session.open.needsLeadingSpace ? ` ${text}` : text
        if (replacement === session.lastText) return false

        const { snapshot, conditions } = session.reference.baseline
        const spliced = applyCheckedSplice(snapshot, {
            from: session.head,
            to: session.head,
            expectedText: "",
            insert: replacement,
        })
        if (!spliced.ok) return false

        const candidateTrial = runTrial(spliced.toSnapshot, conditions, { witness: false })
        if (!current(expectedGen)) return false
        if (candidateTrial.status !== "ready") {
            resetAim(session.reference)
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
                    site: session.site,
                    docRevision: session.docRevision,
                    selectionSignature: `${session.head}-${session.head}`,
                    bufferId: session.bufferId,
                },
                meta: {
                    mode: "audition",
                    advance,
                    optional: false,
                    caption: slotCaption(session.open, true),
                    variadic: false,
                    pointerArmed: true,
                    auditionGeneration: session.generation,
                    expectedText: "",
                    sample: solved.readout,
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
        setVisible(true)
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
        const gen = session.generation
        return frame.queue(() => sampleClient(x, y, gen))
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
        if (!session?.visible || !current(expectedGen)) return false
        if (session.bufferId !== bufferId || session.docRevision !== docRevision) return false
        if (from !== session.head || to !== session.head) return false
        if (docText !== session.docText) return false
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
                entryPose: session?.reference?.pivotPose ?? null,
                lastText: session?.lastText ?? null,
                head: session?.head ?? null,
                docRevision: session?.docRevision ?? null,
            })
        },
        listen,
        arm,
        sampleRay: ray => ready() && applyRay(ray),
        sampleClient: (x, y) => ready() && sampleClient(x, y),
        queueClientSample,
        validateCommit,
        refreshView,
        refreshVisit,
        retire,
        dispose() {
            if (!alive) return
            retire()
            alive = false
        },
    }
}
