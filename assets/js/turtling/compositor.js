import {
    Group,
    Scene,
    Vector3,
} from '../utils/three-entry.js'
import { Line2 } from '../utils/three-addons/lines/Line2.js'
import { materialize, accumulateTrail, flushTrail, createLabels, syncLiveTip, hideLiveTip } from "./materializer.js"
import { exposed } from "./laws/batch.js"
import { facingOf } from './facing.js'
import { inkBasisOf, inkWorldTransform, frameWorldTransform, visitPostOrder } from "./frame_tree.js"
import { takeSync } from "./scheduler.js"
import { flowPositionAt, flowPoseAt, flowPolyline } from "./flow.js"
import { SE3 } from "./se3.js"
import { eyeCameraPose } from "./view.js"
import { rebaseEpoch, idleFloorMs } from "./timeline.js"
import { createPacer } from "./pacer.js"
import { createGuideLayer } from "./render/line/cue-guide-material.js"
import { createLabelLight } from "./render/label-light.js"

const materialDefaults = new WeakMap()

function setGroupOpacity(group, opacity, materials) {
    group.traverse(child => {
        if (!child.material) return
        const text = typeof child.text === 'string'
        if (!text) materials.bindOpacity?.(child, opacity)
        const mats = Array.isArray(child.material) ? child.material : [child.material]
        for (const mat of mats) {
            if (!mat || mat._cached) continue
            if (!materialDefaults.has(mat)) materialDefaults.set(mat, {
                transparent: mat.transparent, depthWrite: mat.depthWrite,
            })
            const defaults = materialDefaults.get(mat)
            mat.opacity = opacity
            const transparent = text || opacity < 1 || defaults.transparent
            if (mat.transparent !== transparent) {
                mat.transparent = transparent
                mat.needsUpdate = true
            }
            if (!text) mat.depthWrite = opacity < 1 ? false : defaults.depthWrite
        }
    })
}

export const STAGE_CONTRACT = Object.freeze([
    'scene',
    'camera',
    'requestRender',
    'viewOffset',
    'materials',
])

export function createCompositor(scheduler, stage, opts = {}) {
    for (const name of STAGE_CONTRACT) {
        if (!stage || !(name in stage)) {
            throw new TypeError(`compositor: stage is missing \`${name}\` (STAGE_CONTRACT)`)
        }
    }
    let epoch = null
    let lastWallT = null
    let lastNow = null
    let H = 0

    let sample = {}
    let pumping = false
    const held = () => scheduler.held === true

    let holder = null

    const putHeld = (next) => {
        if (disposed || next === held()) return false
        if (!next) holder = null
        scheduler.held = next

        lastNow = frameStart = null
        sample = {}
        stage.requestRender()
        return true
    }

    const verifyHold = () => {
        if (holder != null && holder.witness() !== true) putHeld(false)
        return held()
    }

    const focus = opts.focus
    if (!focus) {
        throw new TypeError('compositor: opts.focus is required (turtle-owned register)')
    }
    const createHead = opts.createHead || null
    const createShapist = opts.createShapist || null

    const controls = opts.controls ?? null

    const onBeat = opts.onBeat ?? null
    const onPass = opts.onPass ?? null

    const catchHandles = new Set()
    const activeCatch = () => catchHandles.values().next().value ?? null

    const pacer = opts.pacer || createPacer()
    let frameStart = null

    const FRAME_MS = opts.frameMs ?? (1000 / 60)
    const IDLE_GAP_MS = idleFloorMs(FRAME_MS)

    const ambientLayers = new Map()
    const labelLight = createLabelLight()
    let disposed = false
    let deliveringBeats = null
    let opacityByFrame = new WeakMap()
    let defaultOpacity = 1
    let inkRevision = 0

    function opacityOf(frame) {
        for (let f = frame; f; f = f.parent) {
            if (opacityByFrame.has(f)) return opacityByFrame.get(f)
        }
        return defaultOpacity
    }

    function getOrCreateLayer(id, makeHead = true) {
        const existing = ambientLayers.get(id)
        if (existing) {

            if (makeHead && !existing.head && createHead) existing.head = createHead(existing.group)
            return existing
        }

        const group = new Group()
        const labels = createLabels(group, { createText: opts.createText, light: labelLight })
        stage.scene.add(group)

        const head = (createHead && makeHead) ? createHead(group) : null
        const shapist = createShapist ? createShapist(group) : null

        const layer = { group, head, shapist, labels, trails: new Map(), vectors: new Map(), paths: new Map(), tip: null }
        ambientLayers.set(id, layer)
        return layer
    }

    function disposeMesh(c) {
        if (c.geometry) c.geometry.dispose()
        stage.materials.release?.(c)
        for (const mat of Array.isArray(c.material) ? c.material : [c.material]) {
            if (mat && !mat._cached) mat.dispose?.()
        }
    }

    function clearChildLayer(layer, { keepLabels = false } = {}) {
        layer.shapist?.clear()
        const headGroup = layer.head?.turtleGroup
        for (const child of [...layer.group.children]) {
            if (child === headGroup || child._label) continue
            child.traverse(disposeMesh)
            layer.group.remove(child)
        }

        if (keepLabels) layer.labels.rewrite()
        else layer.labels.hide()
        layer.trails.clear()
        layer.vectors.clear()

        layer.paths?.clear()
        layer.tip = null
        inkRevision += 1
    }

    function removeVector(layer, name) {
        const entry = layer.vectors?.get(name)
        if (!entry) return
        for (const obj of [entry.line, entry.head]) {
            if (!obj) continue
            obj.traverse?.(disposeMesh)
            obj.parent?.remove?.(obj)
        }
        layer.vectors.delete(name)
    }

    function removePathMark(layer, key) {
        const entry = layer.paths?.get(key)
        if (!entry) return
        const lines = entry.tip ? [...entry.lines, entry.tip.mesh] : entry.lines
        for (const line of lines) {
            line.traverse?.(disposeMesh)
            line.parent?.remove?.(line)
        }
        layer.paths.delete(key)
    }

    function disposeLayer(id, layer) {
        if (layer.head) layer.head.hide()
        if (layer.shapist) layer.shapist.dispose()
        layer.labels.dispose()
        layer.group.traverse(disposeMesh)
        stage.scene.remove(layer.group)
        layer.tip = null
        ambientLayers.delete(id)
        inkRevision += 1
    }

    const inFocusedSubtree = (ambient) => focus.inFocusedSubtree(ambient)

    function drainAndMaterialize(beats, { quiet = false } = {}) {
        if (disposed) return false
        let produced = false
        for (const [id, ambient] of scheduler.registry) {
            const events = ambient.channel.drain()

            const poses = takeSync(ambient)

            const isRoot = ambient === scheduler.root
            const isPlace = !isRoot && exposed(ambient)
            if (events.length === 0 && poses.length === 0) continue

            const visibleHead = poses.some(p => p.type === 'head' && p.headSize)
                || events.some(e => e.type === 'head' && e.headSize)
            const layer = getOrCreateLayer(id, !isRoot && (!isPlace || visibleHead))
            layer.sourceAdmission = (ambient.batch ?? ambient.actorState)?.sourceAdmission ?? null

            const camOn = ambient.isLens ? inFocusedSubtree(ambient) : focus.isFocused(ambient)
            const childCtx = {
                layer,
                materials: stage.materials,
                shapist: layer.shapist,
                labels: layer.labels,
                head: layer.head,
                vectors: layer.vectors,
                paths: layer.paths,
                camera: camOn ? stage.camera : null,
                controls: camOn ? controls : null,
                frame: ambient,

                requestRender: stage.requestRender
            }
            const childGroups = { pathGroup: layer.group, gridGroup: layer.group }

            const willPrint = events.some((e) => e.type === 'label')
            for (const event of events) {
                if (event.type === 'error') continue
                if (event.type === 'breakpoint') {
                    if (!quiet) for (const handle of catchHandles) {
                        try { handle.sink(ambient, event) } catch {  }
                    }
                    continue
                }
                if (event.type === 'beat') {
                    if (!quiet) for (const handle of catchHandles) {
                        try { handle.sink(ambient, event) } catch {  }
                    }
                    if (onBeat) beats.push({ ambient, event })
                    continue
                }
                if (event.type === 'clear') {
                    clearChildLayer(layer, { keepLabels: willPrint })
                } else if (event.type === 'path') {
                    const ownerFrame = typeof event.sourceId === 'number'
                        ? scheduler.registry.get(event.sourceId)
                        : ambient
                    const tagSpace = event.tagSpace ?? (ownerFrame?.batch ?? ownerFrame?.actorState)?.sourceAdmission?.provenance
                        ?? (ownerFrame === ambient ? layer.sourceAdmission?.provenance : null)
                        ?? null
                    accumulateTrail(event, layer, stage.materials, tagSpace)
                    inkRevision += 1
                } else {
                    materialize(event, childGroups, childCtx)
                    if (event.type === 'face') inkRevision += 1
                }
            }
            if (willPrint) layer.labels.trim()

            for (const pose of poses) {

                if (pose.type === 'vector' && pose.removed) { removeVector(layer, pose.name); continue }
                if (pose.type === 'pathmark' && pose.removed) { removePathMark(layer, pose.key); continue }
                materialize(pose, childGroups, childCtx)
            }

            flushTrail(layer)
            setGroupOpacity(layer.group, opacityOf(ambient), stage.materials)
            produced = true
        }
        return produced
    }

    function frameDepth(frame) {
        let d = 0
        let f = frame
        while (f && f !== scheduler.root) { d++; f = f.parent }
        return d
    }

    function isIdentitySE3(t) {
        const r = t.rotation, p = t.position
        return Math.abs(r.x) < 1e-9 && Math.abs(r.y) < 1e-9 && Math.abs(r.z) < 1e-9 &&
            Math.abs(p[0]) < 1e-9 && Math.abs(p[1]) < 1e-9 && Math.abs(p[2]) < 1e-9
    }

    function setOpacityByAddress(address, opacity) {
        if (address == null) return
        for (const ambient of scheduler.registry.values()) {
            if (ambient.address === address) {
                visitPostOrder(ambient, (frame) => {
                    opacityByFrame.set(frame, opacity)
                    const layer = ambientLayers.get(frame.id)
                    if (layer) setGroupOpacity(layer.group, opacity, stage.materials)
                })
                inkRevision += 1
                break
            }
        }
    }

    function focusedEyeReframe(t) {
        if (!focus.kindled) return null
        let eye = null
        let deepest = -1
        for (const [id, ambient] of scheduler.registry) {
            if (ambient.isLens && inFocusedSubtree(ambient)) {
                const d = frameDepth(ambient)
                if (d > deepest) { deepest = d; eye = ambient }
            }
        }
        if (!eye) return null
        const eyeInv = SE3.invert(eyeCameraPose(frameWorldTransform(eye, t)))
        return isIdentitySE3(eyeInv) ? null : eyeInv
    }

    function viewReframe(t = H) {
        const eyeInv = focusedEyeReframe(t)
        const offset = stage.viewOffset()
        if (isIdentitySE3(offset)) return eyeInv
        const offsetInv = SE3.invert(offset)
        return eyeInv ? SE3.compose(offsetInv, eyeInv) : offsetInv
    }


    function updateTraceTips(paper, layer, t) {
        for (const trace of paper.papers) {
            if (!trace.markKey) continue
            const mark = layer?.paths.get(trace.markKey)
            if (!mark) continue
            const points = trace.previewOnPaper(t)
            if (!points) {
                hideLiveTip(mark)
                continue
            }
            const { color, thickness, tag, tagSpace } = mark.event
            syncLiveTip(mark, points[0], points.at(-1), color, thickness, stage.materials, tag, tagSpace, points)
            if (mark.tip) setGroupOpacity(mark.tip.mesh, opacityOf(paper), stage.materials)
        }
    }
    function updateInFlightVisuals(t) {
        let anyFlying = false
        for (const [id, ambient] of scheduler.registry) {
            if (ambient.papers?.size) updateTraceTips(ambient, ambientLayers.get(id), t)
            const flow = ambient.inFlight
            if (!flow) {
                const existing = ambientLayers.get(id)
                if (existing?.tip?.mesh?.visible) {
                    hideLiveTip(existing)
                    inkRevision += 1
                }
                continue
            }
            anyFlying = true
            const isRoot = ambient === scheduler.root
            const isPlace = !isRoot && exposed(ambient)
            const layer = getOrCreateLayer(id, !isRoot && (!isPlace || Boolean(flow.headSize)))
            const owner = flow.owner ?? ambient
            const tagSpace = (owner.batch ?? owner.actorState)?.sourceAdmission?.provenance ?? null
            const clampedT = Math.min(t, flow.t1)
            if (flow.draw) {
                let projection = flow.frameTransform
                if (flow.frameTarget && inkBasisOf(ambient) !== inkBasisOf(flow.frameTarget)) {
                    projection = SE3.compose(SE3.compose(SE3.invert(inkWorldTransform(ambient, t)),
                        inkWorldTransform(flow.frameTarget, t)), projection)
                }
                if (flow.kind === 'linear') {
                    const pos = flowPositionAt(flow, clampedT)
                    const p0 = projection ? SE3.apply(projection, flow.q0) : flow.q0
                    const p1 = projection ? SE3.apply(projection, pos) : pos
                    syncLiveTip(layer, p0, p1, flow.color, flow.thickness, stage.materials, flow.tag ?? 0, tagSpace)
                } else {
                    const rawPts = flowPolyline(flow, clampedT)
                    const pts = projection ? rawPts.map(p => SE3.apply(projection, p)) : rawPts
                    syncLiveTip(layer, pts[0], pts[pts.length - 1], flow.color, flow.thickness, stage.materials, flow.tag ?? 0, tagSpace, pts)
                }
                inkRevision += 1
            } else if (layer.tip?.mesh?.visible) {
                hideLiveTip(layer)
                inkRevision += 1
            } else {
                hideLiveTip(layer)
            }
            const pose = flowPoseAt(flow, clampedT)
            const headPos = flow.frameTarget ? SE3.apply(flow.frameTransform, pose.position) : pose.position
            const headRot = flow.frameTarget ? flow.frameTransform.rotation.multiply(pose.rotation) : pose.rotation
            const camOn = ambient.isLens ? inFocusedSubtree(ambient) : focus.isFocused(ambient)
            const headEvent = ambient.isLens
                ? { type: 'view', position: frameWorldTransform(ambient, clampedT).position, rotation: frameWorldTransform(ambient, clampedT).rotation }
                : { type: 'head', position: headPos, rotation: headRot, color: flow.color, headSize: flow.headSize }
            materialize(headEvent, { pathGroup: layer.group, gridGroup: layer.group }, {
                materials: stage.materials,
                shapist: layer.shapist,
                labels: layer.labels,
                head: layer.head,
                vectors: layer.vectors,
                paths: layer.paths,
                camera: camOn ? stage.camera : null,
                controls: camOn ? controls : null,
                frame: ambient,
                requestRender: stage.requestRender,
            })
            setGroupOpacity(layer.group, opacityOf(ambient), stage.materials)
        }
        if (anyFlying) stage.requestRender()
    }

    function updateGroupPositions(t) {
        for (const [id, ambient] of scheduler.registry) {
            const layer = ambientLayers.get(id)
            if (!layer) continue
            const basis = inkWorldTransform(ambient, t)
            const { position: pos, rotation: r } = basis
            const head = layer.head?.turtleGroup
            const directed = facingOf(ambient) != null
            if (head && (directed || layer.directed)) {
                const rotation = frameWorldTransform(ambient, t).rotation
                head.quaternion.copy(SE3.invert(basis).rotation.multiply(rotation))
                layer.directed = directed
            }
            const p = layer.group.position, q = layer.group.quaternion
            if (p.x === pos[0] && p.y === pos[1] && p.z === pos[2]
                && q.x === r.x && q.y === r.y && q.z === r.z && q.w === r.w) continue
            p.set(pos[0], pos[1], pos[2])
            q.set(r.x, r.y, r.z, r.w)
        }
    }

    function reclaimDeposits(layer, deadIds) {
        let removed = false
        for (const [src, run] of layer.trails) {
            if (deadIds.has(src)) {
                if (run.line) { disposeMesh(run.line.mesh); layer.group.remove(run.line.mesh) }
                layer.trails.delete(src)
                removed = true
            }
        }

        for (const child of [...layer.group.children]) {
            if (child._sourceId !== undefined && deadIds.has(child._sourceId)) {
                if (layer.shapist?.removeMesh(child)) continue
                child.traverse(disposeMesh)
                layer.group.remove(child)
                removed = true
            }
        }
        if (removed) inkRevision += 1
    }

    function cleanupOrphanedLayers() {
        let deadIds = null
        for (const [id, layer] of ambientLayers) {
            if (!scheduler.registry.has(id)) {
                (deadIds ||= new Set()).add(id)
                disposeLayer(id, layer)
            }
        }

        for (const layer of ambientLayers.values()) {
            for (const child of layer.group.children) {
                const source = child._sourceId
                if (typeof source === 'number' && !scheduler.registry.has(source))
                    (deadIds ||= new Set()).add(source)
            }
        }
        if (!deadIds) return
        for (const [, layer] of ambientLayers) {
            reclaimDeposits(layer, deadIds)
        }
    }

    const ARROW_ON_SCREEN = 8
    const _scratchHeadPos = new Vector3()
    const _scratchEyePos = new Vector3()
    function effectiveObserverWorld() {
        const cam = stage.camera?.position
        if (!cam) return null
        const reframe = viewReframe(H)
        if (!reframe) return _scratchEyePos.set(cam.x, cam.y, cam.z)
        const [x, y, z] = SE3.apply(SE3.invert(reframe), [cam.x, cam.y, cam.z])
        return _scratchEyePos.set(x, y, z)
    }
    function scaleChildHeads(observerWorld = null) {
        const eye = observerWorld
            ? _scratchEyePos.set(observerWorld[0], observerWorld[1], observerWorld[2])
            : effectiveObserverWorld()
        if (!eye) return
        for (const [, layer] of ambientLayers) {
            const headPos = layer.head?.position?.()
            if (headPos) {
                _scratchHeadPos.set(headPos.x, headPos.y, headPos.z)
                    .applyQuaternion(layer.group.quaternion)
                    .add(layer.group.position)
            } else {
                _scratchHeadPos.copy(layer.group.position)
            }
            const dist = eye.distanceTo(_scratchHeadPos)
            for (const entry of layer.vectors?.values?.() ?? []) {
                entry.head?.scale?.setScalar(dist / 250 * ARROW_ON_SCREEN)
            }
            if (!layer.head) continue
            layer.head.scale(dist / 250)
        }
    }

    const MAX_OVERRUN_TICKS = 64

    function driveToRest(beats, outOfTime, now = scheduler.lastTickTime || 0, eligible = now, force = false, quiet = false) {
        let left = MAX_OVERRUN_TICKS

        const wasPumping = pumping
        pumping = true
        try {
            while ((force || !held()) && !disposed) {
                const progress = scheduler.tick(now, eligible)
                if (scheduler.done || scheduler.timeYield === 'ambient-turn') break
                if (outOfTime() && !scheduler.atCut) {

                    if (--left <= 0) break

                    if (!progress && !drainAndMaterialize(beats, { quiet })) {
                        if (!scheduler.timeYield || outOfTime(FRAME_MS / 2)) break
                    }
                    continue
                }
                if (outOfTime()) break
                if (!progress && (!scheduler.building || !drainAndMaterialize(beats, { quiet }))) break
            }
        } finally { pumping = wasPumping }
    }

    function driveCatch(beats, outOfTime, now = H, force = false, quiet = false) {
        let left = MAX_OVERRUN_TICKS
        const wasPumping = pumping
        pumping = true
        try {
            while ((force || !held()) && !disposed && activeCatch()) {
                const handle = activeCatch()
                const next = handle.eligible

                if (!Number.isFinite(next) || next > now) break
                const progress = scheduler.tick(now, next)
                const produced = drainAndMaterialize(beats, { quiet })
                const after = activeCatch()
                if (after?.breakpointHit) break
                if (after && after.instant != null && scheduler.isSettledThrough(after.instant) && scheduler.atCut) break

                if (outOfTime()) {
                    if (!scheduler.atCut) { if (--left <= 0) break; continue }
                    break
                }
                if (!progress && !produced) break
            }
        } finally { pumping = wasPumping }
    }

    function settleCatches() {
        for (const handle of catchHandles) {
            try { handle.settle?.() } catch {  }
        }
    }

    function finishPass(beats, scaleHeads = false, { publish = true, quiet = false } = {}) {
        if (!disposed) {
            if (scheduler.hasInFlight?.()) scheduler.syncDisplayAt?.(H)
            drainAndMaterialize(beats, { quiet })
            updateInFlightVisuals(H)
            updateGroupPositions(H)
            cleanupOrphanedLayers()
            if (scaleHeads) scaleChildHeads()
        }
        const done = scheduler.done
        if (publish) {
            publishBeats(beats)
            if (!disposed && onPass) {
                try { onPass(done) } catch (error) { console.error('Pass observer error:', error) }
            }
        }
        return done
    }

    function publishBeats(beats) {
        if (disposed || !beats.length) return
        if (deliveringBeats) {
            for (const beat of beats) deliveringBeats.push(beat)
            return
        }
        deliveringBeats = beats
        try {
            for (const { ambient, event } of beats) {
                if (scheduler.registry.get(ambient.id) !== ambient) continue
                try { onBeat(event) } catch (error) { console.error('Beat observer error:', error) }
            }
        } finally {
            deliveringBeats = null
        }
    }

    const cueScene = new Scene()
    cueScene.matrixWorldAutoUpdate = false
    const cueWrappers = new WeakMap()

    function clearCueScene() {
        cueScene.children.length = 0
    }

    function prepareCueScene(gpuState, palette, haloRgb = null) {
        const targetSpace = gpuState?.provenance ?? gpuState?.sourceAdmission?.provenance ?? null
        if (!gpuState || !targetSpace) {
            clearCueScene()
            return null
        }
        const cueMat = stage.materials.getCue?.()
        if (!cueMat) return null
        clearCueScene()
        let opacity = 0
        for (const [id, layer] of ambientLayers) {
            if (!layer.group.visible) continue
            const ambient = scheduler.registry.get(id)
            const layerOpacity = ambient ? opacityOf(ambient) : defaultOpacity
            if (layerOpacity <= 1e-3) continue
            let worldUpdated = false
            for (const child of layer.group.children) {
                if (!child.isLine2 || !child.visible) continue
                if (child._tagSpace !== targetSpace) continue
                const geom = child.geometry
                if (!geom?.attributes?.instanceTag || !(geom.instanceCount > 0)) continue
                if (!worldUpdated) {
                    layer.group.updateMatrixWorld(false)
                    worldUpdated = true
                }
                if (layerOpacity > opacity) opacity = layerOpacity
                let wrapper = cueWrappers.get(child)
                if (!wrapper) {
                    wrapper = new Line2(geom, cueMat)
                    wrapper.frustumCulled = false
                    wrapper.matrixAutoUpdate = false
                    cueWrappers.set(child, wrapper)
                }
                if (wrapper.geometry !== geom) wrapper.geometry = geom
                if (wrapper.material !== cueMat) wrapper.material = cueMat
                wrapper.matrixWorld.copy(child.matrixWorld)
                wrapper.parent = cueScene
                cueScene.children.push(wrapper)
            }
        }
        if (cueScene.children.length === 0) return null
        cueMat.syncMask(gpuState.activeMask, gpuState.exhaleMask, targetSpace.size ?? 0)
        cueMat.syncStyle({
            activeIntensity: gpuState.activeIntensity * opacity,
            exhaleIntensity: gpuState.exhaleIntensity * opacity,
            palette,
            haloRgb,
            sunRgb: gpuState.sunRgb ?? null,
        })
        return cueScene
    }

    let guideLayer = null

    function beginGuideCue(fallback = null) {
        if (disposed) return null
        guideLayer ??= createGuideLayer()
        guideLayer.reset()
        return guideLayer.createSink(fallback)
    }

    function prepareGuideScene(viewInfo) {
        if (disposed || !guideLayer) return null
        return guideLayer.sync(viewInfo)
    }

    function clearGuideScene() {
        guideLayer?.reset()
    }

    return {
        scheduler,
        lightLabels: labelLight.update,

        prepareCueScene,
        clearCueScene,
        beginGuideCue,
        prepareGuideScene,
        clearGuideScene,
        get guideInstances() { return guideLayer?.count ?? 0 },

        *inkLayersOf(roots) {
            for (const [id, layer] of ambientLayers) {
                let frame = scheduler.registry.get(id)
                while (frame && !roots.has(frame)) frame = frame.parent
                if (!frame || !layer.group.visible) continue
                for (const child of layer.group.children) {
                    if (child !== layer.head?.turtleGroup) yield child
                }
            }
        },
        get budgetMs() { return pacer.budgetMs },

        get light() { return focus },

    renderOf(id) {
        const head = ambientLayers.get(id)?.head
        return {
            visible: !!head?.turtleGroup?.visible,
            ink: head?.colors?.headkey ?? null,
            headScale: head?.current?.scale > 0 ? head.current.scale * 0.9 : null,
        }
    },

        vectorNames() {
            const out = []
            for (const [id, layer] of ambientLayers) {
                if (!layer.vectors || layer.vectors.size === 0) continue
                const ambient = scheduler.registry.get(id)
                if (!ambient) continue
                const wt = inkWorldTransform(ambient, H)
                for (const entry of layer.vectors.values()) {
                    const e = entry.event
                    if (!e?.from || !e?.to) continue
                    out.push({ name: e.name, color: e.color,
                        from: SE3.apply(wt, e.from), to: SE3.apply(wt, e.to) })
                }
            }
            return out
        },

        visibleInkSignature() {
            if (disposed || ambientLayers.size === 0) return `0|${inkRevision}`
            let sig = `${inkRevision}|${scheduler.spatialRevision}`
            for (const [id, layer] of ambientLayers) {
                const ambient = scheduler.registry.get(id)
                if (!ambient || layer.group.visible === false) continue
                const wt = inkWorldTransform(ambient, H)
                if (!isIdentitySE3(wt)) {
                    const p = wt.position, r = wt.rotation
                    sig += `|${id}:${p[0]},${p[1]},${p[2]},${r.w},${r.x},${r.y},${r.z}`
                }
            }
            return sig
        },

        visibleInkSegments() {
            if (disposed || ambientLayers.size === 0) return []
            const out = []
            for (const [id, layer] of ambientLayers) {
                const ambient = scheduler.registry.get(id)
                if (!ambient || layer.group.visible === false) continue
                const wt = inkWorldTransform(ambient, H)
                const idXform = isIdentitySE3(wt)
                for (const child of layer.group.children) {
                    if (!child || (child._inkStroke !== true && child._ephemeralTip !== true)) continue
                    if (child.visible === false) continue
                    const mat = child.material
                    if (mat && (mat.visible === false || (typeof mat.opacity === 'number' && mat.opacity <= 1e-3))) continue
                    const geom = child.geometry
                    const start = geom?.attributes?.instanceStart
                    const end = geom?.attributes?.instanceEnd
                    if (!start || !end) continue
                    const count = Number.isFinite(geom.instanceCount)
                        ? Math.min(geom.instanceCount, start.count)
                        : start.count
                    for (let i = 0; i < count; i++) {
                        const a = [start.getX(i), start.getY(i), start.getZ(i)]
                        const b = [end.getX(i), end.getY(i), end.getZ(i)]
                        out.push(idXform ? [a, b] : [SE3.apply(wt, a), SE3.apply(wt, b)])
                    }
                }
            }
            return out
        },

        viewReframe,
        scaleChildHeads,
        get playhead() { return H },

        probeLayerFor(id) {
            const layer = ambientLayers.get(id)
            if (!layer) return null
            const meshInfo = (c) => ({
                type: c.type, visible: c.visible, renderOrder: c.renderOrder,
                parentIsGroup: c.parent === layer.group,
                groupInScene: stage.scene.children.includes(layer.group),
                instanceCount: c.geometry?.instanceCount ?? null,
                startCount: c.geometry?.attributes?.instanceStart?.count ?? null,
                boundingSphere: c.geometry?.boundingSphere
                    ? [c.geometry.boundingSphere.center.x, c.geometry.boundingSphere.center.y,
                       c.geometry.boundingSphere.center.z, c.geometry.boundingSphere.radius] : null,
                material: c.material ? {
                    type: c.material.type, visible: c.material.visible,
                    opacity: c.material.opacity, transparent: c.material.transparent,
                    linewidth: c.material.linewidth, resolution: c.material.resolution
                        ? [c.material.resolution.x, c.material.resolution.y] : null,
                    color: c.material.color?.getHex?.() ?? null,
                } : null,
            })
            return {
                groupInScene: stage.scene.children.includes(layer.group),
                children: layer.group.children.map(meshInfo),
                trails: [...layer.trails.keys()].map((k) => ({
                    key: String(k), segs: layer.trails.get(k).line?.segmentCount ?? null,
                    synced: layer.trails.get(k).line?._synced ?? null,
                    sameGeom: layer.trails.get(k).line
                        ? layer.trails.get(k).line.mesh.geometry === layer.trails.get(k).line.geometry : null,
                    geomInstanceCount: layer.trails.get(k).line?.geometry?.instanceCount ?? null,
                    hasLine: !!layer.trails.get(k).line,
                    meshVisible: layer.trails.get(k).line?.mesh?.visible ?? null,
                    groupHas: layer.trails.get(k).line?.mesh
                        ? layer.group.children.includes(layer.trails.get(k).line.mesh) : null,
                })),
                tip: layer.tip?.mesh?.visible ? layer.tip.active : null,
                head: layer.head ? 'present' : null,
            }
        },

        probeLayers() {
            const out = []
            for (const [id, layer] of ambientLayers) {
                const ambient = scheduler.registry.get(id)
                const headPos = layer.head?.position?.()
                let opacity = null
                layer.group.traverse((c) => {
                    if (opacity == null && c.material && typeof c.material.opacity === "number"
                        && typeof c.text !== "string") {
                        opacity = c.material.opacity
                    }
                })
                out.push({
                    id,
                    address: ambient?.address ?? null,
                    name: ambient?.name ?? null,
                    group: {
                        pos: [layer.group.position.x, layer.group.position.y, layer.group.position.z],
                        quat: {
                            x: layer.group.quaternion.x, y: layer.group.quaternion.y,
                            z: layer.group.quaternion.z, w: layer.group.quaternion.w,
                        },
                    },
                    headLocal: headPos
                        ? [headPos.x, headPos.y, headPos.z]
                        : null,
                    headVisible: layer.head?.turtleGroup?.visible ?? null,
                    trailRuns: layer.trails?.size ?? 0,
                    childMeshes: layer.group.children.length,
                    opacity,
                })
            }
            return out
        },

        projectLight(degree = { kindled: 1.0, warm: 0.4 }) {
            const { kindled, warm } = focus.light
            for (const addr of warm) {
                if (addr !== kindled) setOpacityByAddress(addr, degree.warm)
            }
            setOpacityByAddress(kindled, degree.kindled)
        },

        get held() { return held() },

        watchCatch(handle) { if (handle) catchHandles.add(handle); return () => catchHandles.delete(handle) },
        unwatchCatch(handle) { return catchHandles.delete(handle) },

        setHeld: putHeld,

        hold(token) {
            if (disposed || held() || !token || typeof token.witness !== 'function') return false
            if (token.witness() !== true || !putHeld(true)) return false
            holder = token
            return true
        },
        releaseHold(token) {
            if (token == null || token !== holder) return false
            return putHeld(false)
        },

        get holdOwner() { return holder },
        get caughtUp() { return scheduler.done || scheduler.isSettledThrough(H) },
        verifyHold,

        beginPlay() {
            scheduler.held = false
            scheduler.done = false
            holder = null
            epoch = null
            lastWallT = null
            H = 0
            lastNow = null
            sample = {}

            frameStart = null
            scheduler.lastTickTime = 0
            inkRevision += 1
        },

        scrubTo(to) {
            if (disposed || pumping || !Number.isFinite(to) || !(to > H)) return false
            sample = {}
            lastNow = null
            H = to
            scheduler.lastTickTime = H
            stage.requestRender()
            return true
        },

        seekTo(to, { budgetMs = 50, settle = true, publish = settle, lease = null, quiet = false } = {}) {
            if (disposed || pumping || !Number.isFinite(to) || !(to >= H)) return false
            if (quiet) {
                settle = false
                publish = false
            }
            verifyHold()
            if (lease != null && (!holder || holder.id !== lease)) return false
            sample = {}
            lastNow = null
            H = to
            scheduler.lastTickTime = H
            stage.requestRender()

            const beats = []
            const force = lease != null
            const drive = outOfTime => (settle && activeCatch())
                ? driveCatch(beats, outOfTime, H, force, quiet)
                : driveToRest(beats, outOfTime, H, H, force, quiet)
            const mayDrive = () => lease != null || !held()
            const unsettled = () => mayDrive() && !disposed && !scheduler.done &&
                !scheduler.isSettledThrough(H)
            const run = () => {
                if (!unsettled()) return
                scheduler.withSlice(budgetMs, (outOfTime) => {
                    if (unsettled()) drive(outOfTime)
                    if (settle && activeCatch()?.breakpointHit) settleCatches()
                    if (mayDrive()) scheduler.readouts.drain()
                    if (unsettled()) drive(outOfTime)
                })
            }

            if (lease != null) scheduler.withDrivePermit(run)
            else run()
            if (settle) settleCatches()
            finishPass(beats, false, { publish, quiet })
            if (lease != null) verifyHold()
            return true
        },

        flush() {
            if (disposed) return scheduler.done
            verifyHold()
            const beats = []
            const drive = outOfTime => activeCatch() ? driveCatch(beats, outOfTime, H) : driveToRest(beats, outOfTime)
            if (!held()) scheduler.withSlice(pacer.budgetMs, drive)
            if (activeCatch()?.breakpointHit) settleCatches()

            if (!held()) scheduler.readouts.drain()
            if (!held()) scheduler.withSlice(pacer.budgetMs, drive)
            settleCatches()
            return finishPass(beats)
        },

        advance(t) {
            if (disposed) return
            verifyHold()
            const beats = []

            const rebased = rebaseEpoch(epoch, lastWallT, t, FRAME_MS, IDLE_GAP_MS)
            const idledOut = rebased !== epoch
            epoch = rebased
            lastWallT = t
            if (epoch === null) epoch = t
            const now = t - epoch
            const claim = sample
            const allowance = lastNow === null ? 0 : Math.max(0, now - lastNow)
            lastNow = now

            if (!held()) scheduler.readouts.drain()

            if (!held() && claim === sample && scheduler.isSettledThrough(H)) H += allowance
            scheduler.lastTickTime = H

            if (frameStart !== null) {
                if (held() || idledOut) pacer.skip()
                else pacer.observe(t - frameStart)
            }
            frameStart = t
            const building = scheduler.timeYield === 'ambient-turn' && !activeCatch()
            const budget = building ? pacer.buildMs ?? pacer.budgetMs : pacer.budgetMs
            if (!held()) scheduler.withSlice(budget, outOfTime =>
                activeCatch() ? driveCatch(beats, outOfTime, H) : driveToRest(beats, outOfTime, H))
            settleCatches()
            finishPass(beats, true)
        },

        setOpacityByAddress,

        setOpacity(opacity) {
            defaultOpacity = opacity
            opacityByFrame = new WeakMap()
            for (const [id, layer] of ambientLayers) {
                setGroupOpacity(layer.group, opacity, stage.materials)
            }
            inkRevision += 1
        },

        dispose() {
            if (disposed) return
            disposed = true
            inkRevision += 1
            holder = null

            clearCueScene()
            guideLayer?.dispose()
            guideLayer = null
            scheduler.held = false
            if (deliveringBeats) deliveringBeats.length = 0
            for (const [id, layer] of ambientLayers) {
                disposeLayer(id, layer)
            }
            ambientLayers.clear()

            stage.materials.clear()
        }
    }
}
