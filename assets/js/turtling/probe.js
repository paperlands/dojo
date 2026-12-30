import { frameLabel, snapshotFact } from './observation.js'
import { frameWorldTransform, worldTransform } from './frame_tree.js'
import { bindWorld, boundTerm, inputPosition } from './laws/authored.js'
import { displacement } from './laws/outcome.js'
import { startFrameTrace } from './profile/trace_spans.js'
import { startHandTrace } from './profile/hand_trace.js'
import { createInformationFlow } from './profile/information_flow.js'
import { startWorldFlow } from './profile/world_flow.js'
import { openObservatory } from './profile/observatory_panel.js'
import { inspectCapture } from './profile/observatory_report.js'
import { tracePath } from './profile/paths.js'

const LAW_FIELDS = ['address', 'feature', 'relation', 'endpoints', 'scope', 'frame', 'predicate',
    'owner', 'axis', 'expression', 'kind', 'guards', 'bounds', 'sourceIds']

const lawFact = (law, ctx, named) => {
    const fact = {}
    for (const key of LAW_FIELDS) if (key in law) fact[key] = law[key]
    const term = boundTerm(law)
    if (ctx && term?.type === 'distance' && Array.isArray(term.references)) {
        fact.radius = term.radius
        fact.observedInputs = term.references.map((input) => inputPosition(input, ctx))
    }
    if (fact.expression?.live || fact.expression?.use) {
        const { live, use, ...expression } = fact.expression
        fact.expression = expression
    }
    if (named) fact.participants = law.endpoints.map(id => frameLabel(ctx.frameOf(id), id))
    return snapshotFact(fact)
}

function lawFacts(scheduler, named) {
    if (!scheduler?.registry) return []
    const t = scheduler.lastTickTime
    const ctx = bindWorld(id => scheduler.registry.get(id), {
        live: frame => frameWorldTransform(frame, t),
        placement: frame => worldTransform(frame, t),
    })
    return (scheduler.laws?.active?.() ?? []).map(law => lawFact(law, ctx, named))
}

export const namedLaws = scheduler => lawFacts(scheduler, true)

export function pinDeltas(before, after) {
    const sameRun = (a, b) => a.frameId === b.frameId && a.runIncarnation === b.runIncarnation
    if (before?.coverage !== 'settled' || after?.coverage !== 'settled' ||
        !sameRun(before.scope, after.scope)) return null
    const prior = new Map(before.entries.map(entry => [entry.key, entry]))
    const changes = []
    for (const { key, subject, name, position } of after.entries) {
        const start = prior.get(key)
        if (!start || !sameRun(start.subject, subject)) continue
        const move = displacement(start.position, position)
        if (move.delta.some(x => x !== 0)) changes.push({ id: key, name, ...move })
    }
    return snapshotFact(changes)
}

export function attachProbe(turtle, law, { authoredOf, observe = false } = {}) {
    let stopTrace = null
    let hand = null
    let world = null
    let observatory = null
    window.__probe = {
        path(query, project) {
            const data = observatory?.read(query)
            return data ? tracePath(data, query, project) : null
        },
        inspect(query, prior) {
            const data = observatory?.read(query ?? '')
            return data ? inspectCapture(data, query, prior) : 'Start __probe.observatory(true) and wait for a world.'
        },
        observatory(enabled) {
            if (enabled === true && !observatory) {
                hand?.stop()
                world?.stop()
                hand = world = null
                stopTrace?.()
                stopTrace = null
                observatory = openObservatory(turtle, () => { observatory = null })
            }
            const snapshot = observatory?.read() ?? null
            if (enabled === false) observatory?.close()
            return snapshot
        },
        worldFlow(enabled) {
            if (enabled === true) {
                observatory?.close()
                world?.stop()
                world = turtle.scheduler && startWorldFlow(turtle.scheduler)
            }
            const snapshot = world?.read() ?? null
            if (enabled === false) {
                world?.stop()
                world = null
            }
            return snapshot
        },
        hand(enabled) {
            if (enabled === true || enabled === 'flow') {
                observatory?.close()
                hand?.stop()
                hand = startHandTrace(turtle, undefined, 256, enabled === 'flow' ? createInformationFlow : null)
            }
            const snapshot = hand?.read() ?? null
            if (enabled === false) {
                hand?.stop()
                hand = null
            }
            return snapshot
        },
        trace: enabled => {
            if (enabled) observatory?.close()
            if (enabled) stopTrace ??= startFrameTrace(turtle)
            else {
                stopTrace?.()
                stopTrace = null
            }
        },

        guideAblation: force2d => turtle.setGuideAblation(force2d),

        profileState: () => {
            const { scheduler, compositor } = turtle
            const info = turtle.stage.renderer?.info
            const lamp = turtle._cues.get('core-walk-lamp')
            const seats = [...(scheduler?.root.children.values() ?? [])]
            return {
                frame: turtle._frameSeq,
                done: scheduler?.done === true,
                idle: !turtle._keepRendering && !turtle.frameScheduled && turtle._wakeAt === Infinity && !turtle._snapOwed && !turtle.stage.hatching,
                hatching: turtle.stage.hatching === true,
                recording: turtle.stage.recorder?.isRecording === true,
                camera: turtle.stage.camera.position.toArray(),
                run: seats.map(seat => `${seat.id}:${seat.runIncarnation}`).join(','),
                frames: scheduler?.registry.size ?? 0,
                layers: compositor?.probeLayers().length ?? 0,
                turns: lamp?.turns.length ?? 0,
                cues: turtle._cues.size,
                cueKeys: [...turtle._cues.keys()],
                drawCalls: info?.render?.calls ?? null,
                guideInstances: turtle._lastGuideInstances ?? 0,
                renderer: info ? { ...info.memory, programs: info.programs?.length ?? null } : null,
            }
        },
        read: ({ named = false } = {}) => {
            const sch = turtle.scheduler
            const focus = turtle.focus
            const compositor = turtle.compositor
            const ambients = []
            if (sch?.registry) {
                for (const [id, ambient] of sch.registry) {
                    if (ambient === sch.root) continue
                    ambients.push({
                        ...frameLabel(ambient, id),
                        world: snapSE3(frameWorldTransform(ambient, sch.lastTickTime)),
                        isLens: !!ambient.isLens,
                        done: !!ambient.done,
                        transform: snapSE3(ambient.transform?.deref?.() ?? ambient.transform),
                        origin: snapSE3(ambient.origin),
                        isPlace: !!ambient.isPlace,

                        installation: ambient.installation === true,
                        receiverId: ambient.receiver?.id ?? null,
                        sourceId: ambient.installationRecord?.source?.id ?? null,
                        error: ambient.error ?? null,
                        unresolved: ambient.unresolved ?? null,
                        state: turtle._stateOf?.(ambient) ?? null,
                        resumeAt: ambient.resumeAt,
                        logicalBirth: ambient.logicalBirth,
                        elapsedTime: ambient.elapsedTime,
                    })
                }
            }
            return {
                children:   [...(sch?.root.children.keys() ?? [])],
                kindled:    focus?.kindled ?? null,
                warm:       focus?.warm ?? [],
                authored:   authoredOf?.() ?? null,
                attendance: law?.attentionAt?.() ?? null,
                leasedGhosts: sch?.ghosts ? sch.ghosts.size - sch.ghosts.ungroupedSize : 0,
                mine:       turtle._hatchMine,
                held:       turtle._handle?.grabbed?.name ?? null,
                reveal:     turtle.reveal ? { condition: turtle.reveal, revealed: turtle.hintsRevealed === true, hints: turtle._hintsVisible?.() ?? null } : null,
                handMoves:  turtle.handMoves ?? null,
                lastReadout: snapshotFact(turtle.lastReadout ?? null),
                revision:   turtle.scheduler?.motionRevision ?? null,
                simMs:      turtle.scheduler?.lastTickTime ?? null,
                observedMs: turtle.observedAt ?? null,
                done:       !!turtle.scheduler?.done,
                lastHatchAt:      turtle._lastHatchAt,
                lastReflectChange: turtle._lastReflectChange,
                ambients,
                layers: compositor?.probeLayers?.() ?? [],
                readout: sch?.readouts?.stats?.() ?? null,
                nodes: sch?.readouts?.list?.() ?? [],
                order: {
                    coreshell: law?.orderOf?.("coreshell") ?? null,
                    outershell: law?.orderOf?.("outershell") ?? null,
                },

                view: snapSE3(compositor?.viewReframe?.()),
                camera: snapCamera(turtle.stage),

                controlsEnabled: turtle.stage?.controls?.enabled ?? null,

                laws: lawFacts(sch, named),

                attempt: sch?.root?._lastAttempt ?? null,
            }
        },

        project: (world) => turtle._view?.()?.project(world) ?? null,

        look: ({ position, target } = {}) => {
            const st = turtle.stage
            if (position) st.camera.position.set(position[0], position[1], position[2])
            if (target) st.controls.target.set(target[0], target[1], target[2])
            st.camera.updateProjectionMatrix?.()
            st.controls.update()
            turtle.requestRender()
            return snapCamera(st)
        },

        fit: ({ dir = null } = {}) => {
            turtle.fit({ dir })
            return snapCamera(turtle.stage)
        },

        revealNow: () => turtle.revealNow(),
        law,

        seat: (addr, { name, doc, own = false, place, attention = null } = {}) => {
            const ans = law.observe(addr, { name, doc, own, place, attention })
            return {
                light: ans.light,
                gone: ans.gone,
                runs: (ans.runs ?? []).map((r) => ({ slot: r.slot, name: r.name, code: (r.code ?? "").slice(0, 40) })),
                hatch: ans.hatch,
                main: ans.main,
            }
        },

        paint: (ans, { witness = "self" } = {}) => {
            for (const key of ans.gone ?? []) turtle.removeAmbient(key)
            for (const r of ans.runs ?? []) {
                turtle.upsertAmbient(r.slot, r.name, r.code, {
                    hatch: false,
                    vocab: r.vocab ?? null,
                    nodes: r.nodes ?? null,
                    vocabNodes: r.vocabNodes ?? null,
                })
            }
            turtle.light(ans.light)
            if (ans.hatch != null) turtle.reflectGate?.(ans.hatch, { witness })
            return window.__probe.read()
        },
    }
    if (observe) window.__probe.observatory(true)
    return () => {
        observatory?.close()
        hand?.stop()
        world?.stop()
        stopTrace?.()
        delete window.__probe
    }
}

function snapSE3(t) {
    if (!t) return null
    const p = t.position
    const r = t.rotation
    if (!p) return null
    return {
        pos: Array.isArray(p) ? [...p] : [p.x ?? p[0], p.y ?? p[1], p.z ?? p[2]],
        rot: r ? { w: r.w, x: r.x, y: r.y, z: r.z } : null,
    }
}

function snapCamera(stage) {
    const cam = stage?.camera
    if (!cam) return null
    const t = stage.controls?.target
    return {
        pos: [cam.position.x, cam.position.y, cam.position.z],
        quat: { x: cam.quaternion.x, y: cam.quaternion.y, z: cam.quaternion.z, w: cam.quaternion.w },
        target: t ? [t.x, t.y, t.z] : null,
        fov: cam.fov ?? null,
    }
}
