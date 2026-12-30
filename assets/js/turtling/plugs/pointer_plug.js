import { experience } from "../profile/world_flow.js"
import { ambientFacets } from "../ambient_facets.js"
import { resolvePointerPose } from "../pointer_field.js"
import { hitTest } from "../laws/handle.js"
import { HIT_RADIUS } from "../laws/feel.js"

const readout = (state) => {
    if (!state?.present) return "= false"
    return state.delegate ? `= ${state.delegate} (engaged)` : null
}

const engagedReadout = (state) => {
    if (!state?.present || !state.delegate) return "= false"
    return `= ${state.delegate} (engaged)`
}

const descriptor = (detail) => Object.freeze({
    detail,
    spatial: true,
    facets: ambientFacets.pointer,
    facetMeta: Object.freeze([
        Object.freeze({
            label: "engaged",
            detail: "engaging hand",
            boost: 11,
            readout: engagedReadout,
        }),
    ]),
    readout,
})

const clock = () => globalThis.performance?.now?.() ?? Date.now()

const freezePose = (pose) => pose && Object.freeze({
    position: Object.freeze([...pose.position]),
    rotation: pose.rotation,
    ...(pose.engaged ? {
        engaged: Object.freeze({
            name: pose.engaged.name ?? null,
            frame: pose.engaged.frame ?? null,
        }),
    } : {}),
})

const zoneOf = (canvas, target) => {
    if (target === canvas) return "canvas"
    if (target?.closest?.("#commanddeck")) return "deck"
    if (target?.closest?.(".cm-editor")) return "editor"
    return "screen"
}

export function createPointerPlug({ name = "pointer", detail = "ambient pointer", hitRadiusPx = HIT_RADIUS } = {}) {
    return (host) => {
        const surface = globalThis.window ?? host.canvas ?? null
        const document = surface?.document ?? globalThis.document ?? null
        const leaveTarget = document?.documentElement ?? host.canvas ?? null
        let onScreen = false
        let hidden = false
        let lastX = 0
        let lastY = 0
        let dirty = false
        let rafId = null
        let zone = "outside"
        let source = "mouse"
        let pose = null
        let lastPose = null
        let phase = "absent"
        let since = clock()

        const snapshot = () => Object.freeze({
            phase,
            present: phase === "live",
            pose: freezePose(pose),
            lastPose: freezePose(lastPose),
            zone,
            source,
            since,
        })
        let state = snapshot()

        const cancelFrame = () => {
            if (rafId == null) return
            if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafId)
            rafId = null
        }

        const ambient = host.mountAmbient(name, {
            ...descriptor(detail),
            sync: () => {
                if (!dirty) return
                cancelFrame()
                resolveNow()
            },
        })

        const deliver = () => {
            ambient.update(phase === "live" && pose ? {
                position: pose.position,
                rotation: pose.rotation,
                delegate: pose.engaged?.frame ?? pose.engaged?.name ?? null,
                extra: { zone, source },
            } : false)
        }

        const publish = () => {
            const input = experience(host.scheduler)
            if (input) input.pointer(phase, zone, source, deliver)
            else deliver()
            state = snapshot()
        }

        const latch = (nextZone = zone) => {
            if (pose) lastPose = pose
            pose = null
            phase = lastPose ? "latched" : "absent"
            zone = nextZone
            since = clock()
            publish()
        }

        const resolveNow = () => {
            dirty = false
            if (!onScreen || hidden) {
                latch(onScreen ? zone : "outside")
                return
            }
            try {
                const view = host.view()
                let engaged = host.handFocus?.(lastX, lastY, hitRadiusPx) ?? null
                if (!engaged) {
                    const pt = { x: lastX, y: lastY }
                    for (const being of host.beings?.() ?? []) {
                        const at = view?.project?.(being.pose.position)
                        if (at && hitTest(pt, at, hitRadiusPx)) {
                            engaged = being
                            break
                        }
                    }
                }
                const next = resolvePointerPose({
                    ray: view?.rayAt?.(lastX, lastY),
                    eyeFacing: view?.facing?.(),
                    anchorPose: host.activePose?.(),
                    engaged,
                    onCanvas: true,
                })
                if (!next) {
                    latch(zone)
                    return
                }
                pose = freezePose(next)
                lastPose = pose
                phase = "live"
                since = clock()
                publish()
            } catch {
                latch(zone)
            }
        }

        const schedule = () => {
            if (typeof requestAnimationFrame !== "function") {
                resolveNow()
                return
            }
            if (rafId != null) return
            rafId = requestAnimationFrame(() => {
                rafId = null
                if (dirty) resolveNow()
            })
        }

        host.arena.add(cancelFrame)

        if (surface) {
            host.arena.on(surface, "pointermove", (event) => {
                onScreen = true
                hidden = false
                lastX = event.clientX
                lastY = event.clientY
                zone = zoneOf(host.canvas, event.target)
                source = event.pointerType || "mouse"
                dirty = true
                experience(host.scheduler)?.move(deliver, zone, source)
                if (ambient.isObserved() || host.hasAmbientWatchers?.()) schedule()
            }, { passive: true })
            host.arena.on(surface, "blur", () => {
                hidden = true
                cancelFrame()
                onScreen = false
                dirty = false
                latch("outside")
            })
        }

        if (leaveTarget) {
            host.arena.on(leaveTarget, "pointerleave", () => {
                cancelFrame()
                onScreen = false
                dirty = false
                latch("outside")
            })
        }

        if (document?.addEventListener) {
            host.arena.on(document, "visibilitychange", () => {
                hidden = document.hidden === true
                if (!hidden) return
                cancelFrame()
                dirty = false
                latch(zone)
            })
        }

        return {
            name,
            get state() {
                if (dirty) {
                    cancelFrame()
                    resolveNow()
                }
                return state
            },
        }
    }
}
