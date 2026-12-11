import { createSeatCueObserver } from "../../turtling/cue_ledger.js"
import { diffWalkCoverage, diffTerminalPose } from "../../turtling/walk_diff.js"
import { makeLiveWalkLampCue, makeChangeFlashCue } from "../../turtling/play_cue_paint.js"
import { indexWalkCursor, resolveSelection } from "./walk-cursor.js"

export function liveEditorSelection(viewOf, idOf) {
    let lastDoc = null, text = ""
    return () => {
        const id = idOf(), view = viewOf()
        if (id == null || !view || view.destroyed) return null
        const { doc, selection } = view.state ?? {}
        if (typeof doc?.lineAt !== "function" || !selection) return null
        if (doc !== lastDoc) { lastDoc = doc; text = doc.toString() }
        const selections = (selection.ranges ?? [selection.main]).filter(Boolean).map((range) => {
            const from = range.from ?? range.head, to = range.to ?? from
            const line = doc.lineAt(from).number
            const end = to > from && doc.lineAt(to).from === to ? to - 1 : to
            return { line, endLine: doc.lineAt(end).number }
        })
        return { id, text, selections }
    }
}
export function createPlayCues({
    turtle, core, controls = core, treeOf, readLiveDoc, key = "core", voiceOf = () => "hearth",
    isLampSuppressed = null,
    now = () => performance.now(),
    reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true,
    scheduleTimer = (fn, ms) => {
        const id = setTimeout(fn, ms)
        return () => clearTimeout(id)
    },
}) {
    const lampKey = `${key}-walk-lamp`, flashKey = `${key}-change-flash`
    let alive = true, lamp = null, fading = false, ticket = null, cancelFlash = null
    let indexedAst = null, index = null

    const observe = (admitted, intent) => createSeatCueObserver(turtle.scheduler, admitted.slot, admitted.source, intent)
    const admittedFor = (live) => {
        const admitted = controls.admitted?.()
        return live != null && admitted?.source && admitted.addr === live.id && admitted.code === live.text ? admitted : null
    }

    function clearLamp(gentle = false) {
        if (!lamp && (!fading || gentle)) return
        const at = now(), exhaling = gentle ? lamp.cue.snapshotForExhale(at) : null
        lamp = null
        fading = exhaling != null
        turtle.setCue?.(lampKey, exhaling ? makeLiveWalkLampCue({ startedAt: at, exhaling, tone: exhaling.tone ?? voiceOf() }) : null)
    }

    function clearFlash() {
        cancelFlash?.()
        cancelFlash = null
        turtle.setCue?.(flashKey, null)
    }

    function refreshLamp() {
        if (!alive) return
        const live = readLiveDoc(), admitted = admittedFor(live)
        if (!admitted) return clearLamp()
        if (isLampSuppressed?.(admitted) === true) return clearLamp()
        const ast = treeOf(admitted.addr, admitted.place)
        if (ast !== indexedAst) { indexedAst = ast; index = ast ? indexWalkCursor(ast) : null }
        const intent = index && resolveSelection(index, live.selections?.length ? live.selections : live.line)
        if (!intent) return clearLamp(true)

        const voice = voiceOf()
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
        const coverage = before.segments && after.segments ? diffWalkCoverage(before.segments, after.segments) : null
        const pose = diffTerminalPose(before.pose, after.pose)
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
    const onLost = () => { ticket = null; clearLamp(); clearFlash() }
    return {
        onDocChange(meta) {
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
        onAdmitted() { resolveTicket(); refreshLamp() },
        onLost() { if (alive) onLost() },
        dispose() { if (alive) { alive = false; stopSettle?.(); onLost() } },
    }
}

export { createPlayCues as createCorePlayCues }
