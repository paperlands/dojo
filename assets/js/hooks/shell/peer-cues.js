import { createSeatCueObserver } from "../../turtling/cue_ledger.js"
import { contiguousRuns, polylineEpoch, staticPointEpoch } from "../../turtling/epoch.js"
import { createGhostLease } from "../../turtling/ghost_lease.js"
import { indexWalkCursor, resolveSelection } from "./walk-cursor.js"

const RUN_SECONDS = 1

export function peerGhostSpecs(read, { addr, line, name = null }) {
    if (!read) return []
    const walks = contiguousRuns(read.segments ?? []).concat(
        (read.segments ?? []).length ? [] : contiguousRuns(read.glides ?? []),
    )
    const steady = read.segmentsOverflow !== true && walks.length > 0
    if (steady) {
        const built = walks
            .map(points => polylineEpoch(points, { t0Sec: 0, durationSec: RUN_SECONDS }))
            .filter(epoch => epoch !== null)
        if (built.length > 0) return built.map((epoch, index) => ({
            epoch,
            origin: index === built.length - 1 ? "peer" : "trace",
            meta: { addr, line, name },
        }))
    }
    const heads = read.heads ?? []
    const turns = read.turns ?? []
    const at = heads[heads.length - 1]?.position ?? turns[turns.length - 1]?.position
    if (!Array.isArray(at)) return []
    return [{ epoch: staticPointEpoch(at), origin: "point", anchor: "from-here", meta: { addr, line, name } }]
}

export function createPeerCues({ turtle, controls, treeOf, addr, readPeerAttend, onInspect }) {
    const lease = createGhostLease(turtle, `peer:${addr}`)
    let alive = true
    let indexedAst = null
    let index = null
    let offPick = null
    let observer = null
    let observed = null

    const admittedFor = () => {
        const admitted = controls?.admitted?.()
        return admitted?.source && admitted.addr === addr ? admitted : null
    }

    const observeOnce = (scheduler, admitted, intent) => {
        const key = `${admitted.slot}|${admitted.source.docId}|${admitted.source.sourceRev}|${intent.signature}`
        if (observed && observed.key === key && observed.scheduler === scheduler) return observer
        observer = createSeatCueObserver(scheduler, admitted.slot, admitted.source, intent)
        observed = { key, scheduler }
        return observer
    }

    function clear() {
        lease.clear()
    }

    function refresh() {
        if (!alive) return
        const attend = readPeerAttend?.() ?? null
        const line = attend?.line
        const admitted = admittedFor()
        const scheduler = turtle.scheduler
        if (!Number.isFinite(line) || !admitted || attend?.drafting === true || !scheduler?.ghosts) return clear()
        const ast = treeOf(admitted.addr, admitted.place)
        if (ast !== indexedAst) {
            indexedAst = ast
            index = ast ? indexWalkCursor(ast) : null
        }
        const intent = index && resolveSelection(index, { line, endLine: line })
        if (!intent) return clear()
        const read = observeOnce(scheduler, admitted, intent).read({ includeSegments: true })
        if (!read) return clear()
        const sig = JSON.stringify([
            admitted.slot, admitted.source.docId, admitted.source.sourceRev,
            intent.signature, read.version, line, attend?.name ?? null,
        ])
        const specs = peerGhostSpecs(read, { addr, line, name: attend?.name ?? null })
            .map(spec => ({ ...spec, voice: "peer", pick: "inspect", mode: "detached" }))
        return lease.publish(sig, specs).length
    }

    const stopSettle = turtle.onPass?.(refresh) ?? turtle.onAcceptedChange?.(refresh)

    offPick = turtle.setGhostPickHandler?.("peer", {
        onDown: hit => {
            if (!alive || hit?.meta?.addr !== addr || hit.meta.line == null) return
            onInspect?.({ addr, line: hit.meta.line, name: hit.meta.name ?? null })
        },
    }) ?? null

    return {
        refresh,
        onPeerAttend: refresh,
        onAdmitted: refresh,
        onLost: clear,
        dispose() {
            if (!alive) return
            alive = false
            lease.dispose()
            observer = null
            observed = null
            offPick?.()
            offPick = null
            stopSettle?.()
        },
    }
}
