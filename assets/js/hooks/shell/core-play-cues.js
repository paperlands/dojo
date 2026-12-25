import { createSeatCueObserver } from "../../turtling/cue_ledger.js"
import { diffWalk } from "../../turtling/walk_diff.js"
import { makeLiveWalkLampCue, makeChangeFlashCue } from "../../turtling/play_cue_paint.js"
import { indexWalkCursor, resolveSelection } from "./walk-cursor.js"

export function createReaderSelection(viewOf, idOf) {
    let lastDoc = null, text = "", chosen = null

    function body() {
        const id = idOf(), view = viewOf()
        const doc = view?.state?.doc
        if (id == null || view?.destroyed || typeof doc?.lineAt !== "function") return null
        if (doc !== lastDoc) { lastDoc = doc; text = doc.toString() }
        return { id, doc, text }
    }

    return {
        select({ selection, doc: basis }) {
            const live = body()
            if (!live || live.doc !== basis || !selection) return
            const { doc, id } = live
            const ranges = (selection.ranges ?? [selection.main]).filter(Boolean).map((range) => {
                const from = range.from ?? range.head, to = range.to ?? from
                const start = doc.lineAt(from), line = start.number
                const end = to > from && doc.lineAt(to).from === to ? to - 1 : to
                const endLine = doc.lineAt(end).number
                if (to > from && line === endLine && start.text != null) {
                    return { line, endLine, text: start.text, column: from - start.from, endColumn: to - start.from }
                }
                return { line, endLine }
            })
            chosen = { id, doc, ranges }
        },
        read() {
            const live = body()
            if (!live) return null
            const { id, doc, text } = live
            const selections = chosen?.id === id && chosen.doc === doc ? chosen.ranges : []
            return { id, text, selections }
        },
        clear() { chosen = null },
    }
}
export function createPlayCues({
    turtle, core, controls = core, treeOf, readLiveDoc, key = "core",
    isLampSuppressed = null,
    now = () => performance.now(),
    reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true,
    scheduleTimer = (fn, ms) => {
        const id = setTimeout(fn, ms)
        return () => clearTimeout(id)
    },
}) {
    const lampKey = `${key}-walk-lamp`, flashKey = `${key}-change-flash`
    let alive = true, lamp = null, fading = false, voice = "hearth", ticket = null, cancelFlash = null
    let landing = null
    let indexedAst = null, index = null

    const observe = (admitted, intent) => createSeatCueObserver(turtle.scheduler, admitted.slot, admitted.source, intent)
    const admittedFor = (live) => {
        const admitted = controls.admitted?.(live)
        return live != null && admitted?.source && admitted.addr === live.id && admitted.code === live.text ? admitted : null
    }

    function clearLamp(gentle = false) {
        if (!lamp && (!fading || gentle)) return
        const at = now(), exhaling = gentle ? lamp.cue.snapshotForExhale(at) : null
        lamp = null
        fading = exhaling != null
        turtle.setCue?.(lampKey, exhaling ? makeLiveWalkLampCue({ startedAt: at, exhaling, tone: exhaling.tone ?? "hearth" }) : null)
    }

    function clearFlash() {
        cancelFlash?.()
        cancelFlash = null
        turtle.setCue?.(flashKey, null)
    }

    function playClock({ slot, frameId }) {
        const { scheduler } = turtle
        const frame = scheduler?.root?.children.get(slot)
        if (!frame || frame.id !== frameId) return null
        const { run } = frame
        return () => {
            if (turtle.scheduler !== scheduler || scheduler.root.children.get(slot) !== frame || frame.run !== run) return null
            return (scheduler.end ?? scheduler.lastTickTime) - (frame.logicalBirth ?? 0)
        }
    }
    function endLanding(next = null) {
        landing?.cancel()
        landing = null
        turtle.setCue?.(`${key}-landing`, next)
    }

    function refreshLamp() {
        if (!alive || landing) return
        const live = readLiveDoc(), admitted = admittedFor(live)
        if (!admitted) return clearLamp()
        if (isLampSuppressed?.(admitted) === true) return clearLamp()
        const nextVoice = live.voice ?? "hearth"
        if (nextVoice !== voice) clearLamp()
        voice = nextVoice
        const selection = live.selections?.length ? live.selections : live.line
        if (selection == null) return clearLamp(true)
        const ast = admitted.nodes ?? treeOf(admitted.addr, admitted.place)
        if (ast !== indexedAst) { indexedAst = ast; index = ast ? indexWalkCursor(ast) : null }
        const intent = index && resolveSelection(index, selection)
        if (!intent) return clearLamp(true)

        const sig = JSON.stringify([admitted.slot, admitted.source.docId, admitted.source.sourceRev, intent.signature, voice])
        if (lamp?.sig === sig && lamp.scheduler === turtle.scheduler) return
        const observer = observe(admitted, intent)
        const read = (includeSegments = !turtle.hasGpuCue) => observer.read({ includeSegments })
        const next = read()
        if (!next) return clearLamp()
        const at = now()
        const sameAdmission = lamp?.cue.sourceAdmission != null && lamp.cue.sourceAdmission === next.sourceAdmission
        const cue = makeLiveWalkLampCue({
            read, startedAt: at, reducedMotion: !!reducedMotion(), tone: voice,
            exhaling: lamp?.cue.snapshotForExhale(at, { includeSegments: !(turtle.hasGpuCue && sameAdmission) }),
        })
        lamp = { sig, cue, scheduler: turtle.scheduler }
        fading = false
        turtle.setCue?.(lampKey, cue)
    }

    function resolveTicket() {
        if (!alive || !ticket) return
        const live = readLiveDoc()
        if (live?.id !== ticket.addr) { ticket = null; return }
        const admitted = admittedFor(live)
        if (admitted?.slot !== ticket.slot) return
        const observer = observe(admitted)
        const settled = observer.settled()
        if (settled === null) { ticket = null; return }
        if (!settled) return
        const after = observer.snapshot(), before = ticket
        ticket = null
        if (!after || before.sourceRev === admitted.source.sourceRev) return
        const { ink: coverage, pose } = diffWalk(
            { segments: before.segments, terminalPose: before.pose },
            { segments: after.segments, terminalPose: after.pose },
        )
        const covChanged = coverage?.status === "ready" && coverage.changed
        const poseChanged = pose.status === "ready" && pose.changed
        if (!covChanged && !poseChanged) return
        clearFlash()
        const reduced = !!reducedMotion(), cue = makeChangeFlashCue({
            coverage: covChanged ? coverage : null, pose: poseChanged ? pose : null,
            frameId: after.frameId, startedAt: now(), reducedMotion: reduced,
        })
        turtle.setCue?.(flashKey, cue)
        if (reduced) cancelFlash = scheduleTimer(clearFlash, cue.durationMs)
    }

    const stopSettle = turtle.onPass?.(resolveTicket) ?? turtle.onAcceptedChange?.(resolveTicket)
    const onLost = () => { ticket = null; endLanding(); clearLamp(); clearFlash() }
    return {
        carryPreview(id, { source, cue }) {
            if (!alive || !cue || cue.partial || cue.stale) return
            const live = readLiveDoc()
            if (!live || live.id !== id || live.text !== source) return
            onLost()
            const cancel = scheduleTimer(() => {
                if (landing?.cancel !== cancel) return
                endLanding()
                refreshLamp()
            }, 800)
            landing = { cancel, cue, id, source }
            turtle.setCue?.(`${key}-landing`, cue)
        },
        onAttentionChange(event) {
            if (event?.visible) endLanding()
            refreshLamp()
        },
        onDocChange(meta) {
            endLanding()
            if (!alive) return
            clearLamp()
            if (!meta?.local) { ticket = null; clearFlash(); return }
            const admitted = controls.admitted?.()
            if (ticket || !admitted?.source || admitted.addr !== meta.id) return
            const before = observe(admitted).snapshot()
            if (before) ticket = { ...before, addr: admitted.addr, slot: admitted.slot, sourceRev: admitted.source.sourceRev }
        },
        onCursorChange: refreshLamp,
        refreshLamp,
        onAdmitted() {
            if (landing) {
                const { cue, id, source } = landing
                const live = readLiveDoc()
                const accepted = live?.id === id && live.text === source && admittedFor(live)
                const clock = accepted && cue.passage?.measure?.startMs != null ? playClock(accepted) : null
                endLanding(accepted ? cue.yieldLight?.(now(), clock) : null)
            } else resolveTicket()
            refreshLamp()
        },
        onLost() { if (alive) onLost() },
        dispose() { if (alive) { alive = false; stopSettle?.(); onLost() } },
    }
}

export { createPlayCues as createCorePlayCues }
