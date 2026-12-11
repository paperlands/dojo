import { canonicalCommandName } from "../../turtling/forms.js"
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

const DEFAULT_CAPS = Object.freeze({ maxCommands: 2048, maxTicks: 128 })

export function createSlotAudition({
    turtle,
    proposalField,
    onVisibilityChange = null,
    shouldYield = null,
    canPropose = null,
    cueKey = "slot-audition",
    caps = DEFAULT_CAPS,
    now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true,
    requestFrame = (fn) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(fn) : null),
    cancelFrame = (id) => { if (id != null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(id) },
} = {}) {
    let alive = true
    let generation = 0
    let session = null
    let rafId = null
    let rafTicket = 0
    let pendingPoint = null
    let attachedCanvas = null
    let attachedWindow = null
    let lastMoveEvent = null

    const clearFrame = () => {
        rafTicket += 1
        if (rafId != null) {
            cancelFrame(rafId)
            rafId = null
        }
        pendingPoint = null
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

    const arm = ({
        bufferId = null,
        docRevision = 0,
        head = 0,
        docText = "",
        open = null,
        occurrenceIndex = 0,
    } = {}) => {
        if (!alive) return Object.freeze({ ok: false, reason: "disposed" })
        if (!open || open.argIndex !== 0 || !supportsRayOccurrence(open.command)) {
            retire()
            return Object.freeze({ ok: false, reason: "unsupported-slot" })
        }
        if (
            session &&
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

        const cond = captureConditions({ caps })
        if (!cond.ok) return Object.freeze({ ok: false, reason: cond.reason })
        const snapshot = createSourceSnapshot(docText, { revision: docRevision })
        if (!snapshot) return Object.freeze({ ok: false, reason: "invalid-snapshot" })

        const baselineTrial = runTrial(snapshot, cond.conditions, { witness: true })
        if (baselineTrial.status !== "ready" || !baselineTrial.witness) {
            return Object.freeze({ ok: false, reason: baselineTrial.reason ?? "baseline-unavailable" })
        }
        const expectedCmd = canonicalCommandName(String(open.command)).toLowerCase()
        const matches = sightingsAtLine(baselineTrial.witness, open.line).filter((s) => (
            s.nodeType === "Call" &&
            s.callDepth === 0 &&
            s.callStack.length === 0 &&
            s.frameName === "detached" &&
            typeof s.nodeValue === "string" &&
            canonicalCommandName(s.nodeValue).toLowerCase() === expectedCmd
        ))
        const sighting = matches[occurrenceIndex] ?? null
        if (!sighting || !sighting.rotation) {
            return Object.freeze({ ok: false, reason: "no-reached-occurrence" })
        }
        const question = createOccurrenceQuestion(baselineTrial, sighting)
        if (question.status !== "active") {
            return Object.freeze({ ok: false, reason: question.reason ?? "unsupported-occurrence" })
        }
        const baselineWalk = readWholeWalk(baselineTrial)
        if (baselineWalk.status !== "ready") {
            return Object.freeze({ ok: false, reason: baselineWalk.reason ?? "baseline-unavailable" })
        }

        const entryPose = Object.freeze({
            position: sighting.position,
            rotation: sighting.rotation,
        })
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
                indent: open.indent ?? 0,
                isLastSlot: open.isLastSlot === true,
                inBlockHeader: open.inBlockHeader === true,
            }),
            snapshot,
            conditions: cond.conditions,
            baselineTrial,
            baselineWalk,
            question,
            entryPose,
            lastText: null,
            visible: false,
        }
        attachCanvas()
        return Object.freeze({
            ok: true,
            entryPose,
            question,
            generation: session.generation,
        })
    }

    const applyRay = (ray, expectedGen = session?.generation ?? -1) => {
        if (!alive || !session || session.generation !== expectedGen) return false
        if (shouldYield?.() === true) return false
        if (canPropose && canPropose(session) !== true) return false
        if (proposalField?.state?.phase === "proposed" && proposalField.state.proposal?.kind !== "spatial") {
            return false
        }
        const solved = solveRayOnOccurrencePose({
            command: session.open.command,
            ray,
            pose: session.entryPose,
        })
        if (!solved) return false
        if (solved.text === session.lastText) return false

        const spliced = applyCheckedSplice(session.snapshot, {
            from: session.head,
            to: session.head,
            expectedText: "",
            insert: solved.text,
        })
        if (!spliced.ok) return false

        const candidateTrial = runTrial(spliced.toSnapshot, session.conditions, { witness: false })
        if (!alive || !session || session.generation !== expectedGen) return false
        if (shouldYield?.() === true) return false
        if (canPropose && canPropose(session) !== true) return false
        if (proposalField?.state?.phase === "proposed" && proposalField.state.proposal?.kind !== "spatial") {
            return false
        }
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

        const candidateWalk = readWholeWalk(candidateTrial)
        const diff = compareWholeWalks(session.baselineWalk, candidateWalk)
        const cue = makeAuditionCue({
            candidate: candidateWalk,
            diff,
            pivotPose: session.entryPose,
            startedAt: now(),
            reducedMotion: Boolean(reducedMotion()),
            immediate: session.visible,
        })

        const advance = !session.open.isLastSlot
            ? "next-slot"
            : session.open.inBlockHeader ? "body" : "newline"

        const proposed = proposalField
            ? proposalField.propose({
                id: `spatial:${session.open.command}:${session.open.argIndex}:${session.docRevision}:${session.head}`,
                kind: "spatial",
                anchor: { from: session.head, to: session.head },
                ghostText: solved.text,
                replacement: solved.text,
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
                    indent: session.open.indent,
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
            proposalField.state.proposal.replacement === solved.text
        )
        if (!proposed || !resident || !alive || !session || session.generation !== expectedGen) return false
        session.lastText = solved.text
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

    const queueClientSample = (clientX, clientY) => {
        if (!alive || !session) return false
        pendingPoint = { x: clientX, y: clientY }
        if (rafId != null) return true
        const scheduledGen = session.generation
        const ticket = ++rafTicket
        const id = requestFrame(() => {
            if (ticket !== rafTicket) return
            rafId = null
            const pt = pendingPoint
            pendingPoint = null
            if (!pt || !alive || !session || session.generation !== scheduledGen) return
            sampleClient(pt.x, pt.y, scheduledGen)
        })
        if (id == null) {
            if (ticket !== rafTicket) return false
            const pt = pendingPoint
            pendingPoint = null
            return sampleClient(pt.x, pt.y, scheduledGen)
        }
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
        if (!alive || !session || !session.visible) return false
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
        sampleRay: (ray) => applyRay(ray),
        sampleClient: (x, y) => sampleClient(x, y),
        queueClientSample,
        validateCommit,
        retire,
        dispose() {
            if (!alive) return
            retire()
            alive = false
        },
    }
}
