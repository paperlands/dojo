import { Parser } from "./mafs/parse.js"
import { parseProgram, reparseProgram } from "./parse.js"
import { ailmentsFor, standingAilments, verdict } from "../weave/queries.js"
import { drainNamespace } from "./executor.js"
import { Evaluator } from "./mafs/evaluate.js"
import Render from "./render/index.js"
import { INK } from "./ink.js"
import { bridged } from "../bridged.js"
import { createStage } from "./stage.js"
import { witnessDraw } from "./draw-witness.js"
import { createViewFan } from "./view_fan.js"
import { createViewSnapshot, pointProjector, segmentProjector, reframeCamera, reframeView, applyViewToCamera } from "./view_snapshot.js"
import { createObservation, reflectView } from "./optics.js"
import { planeOf } from "./laws/relationships.js"
import { createSightCue } from "./sight_cue.js"
import { createScheduler, metaRoot, sumCounts, frameWorldTransform, worldTransform, localPoseAt } from "./scheduler.js"

import { formatAmbientSnapshot } from "./ambient_beings.js"
import { SE3 } from "./se3.js"
import { DESK_DISTANCE } from "./camera_command.js"
import { eyeCameraPose } from "./view.js"
import { createPointReadCache } from "./laws/point_state.js"
import { createCompositor } from "./compositor.js"
import { observationTime } from "./playback.js"
import { labInputs } from "./lab.js"
import { createFocus, resolveAddress, resolveBeing } from "./focus.js"
import { isBeing } from "./frame.js"
import { hatchVerdict, NOTHING } from "./hatch.js"
import { handTrace } from "./profile/hand_trace.js"
import { experience } from "./profile/world_flow.js"
import { createGesture, moveGesture } from "./laws/gesture.js"
import { exposed, pointCandidates } from "./laws/batch.js"
import { viewMapping, snapshotViewMapping, hitTest } from "./laws/handle.js"
import { verdictFade, OUTCOME, gestureCue } from "./laws/outcome.js"
import { VERDICT_DECAY_MS, HIT_RADIUS } from "./laws/feel.js"
import { pinOf, drawPin, pinLabelGeometry, nameBox, drawTrace, drawRim, drawGhostMark, drawAxis, drawCurve, drawSpan, drawHeldSpokes, nameAnchor, drawName } from "./laws/pin.js"
import { axesOf, marksOf, boundsOf, fixedDistanceSpans } from "./laws/constraints.js"
import { unionBounds, viewDirection, viewTargets } from "./laws/fit.js"
import { hintsVisible, normalizeReveal, movedEnough } from "./laws/reveal.js"
import { createOverlay } from "./overlay.js"
import { worldProgress } from "./vitals.js"
import { ColorConverter } from "../utils/color.js"
import { canvas2dSink, readCuePalette } from "./cue_primitives.js"
import { makeGhostCue } from "./ghost_cue.js"
import { createHandPreview } from "./hand_preview.js"
import { captureHandHoldGhosts, collectFlowContinuations, endHandHoldGhosts } from "./hand_ghost.js"
import { createMoonlight } from "./moonlight.js"
import { createCuePick } from "./cue_pick.js"
import { createClearance } from "./clearance.js"
import { isTextTarget } from "../utils/focus.js"
import { canUseGpuGuides } from "./render/line/cue-guide-material.js"

import { createArena } from "../kernel/arena.js"
import { SELF } from "../kernel/witness.js"

const FRAME_MS = 1000 / 60

const PROGRESS_FLOOR_MS = 100

const FACING_STEP = 20

function bindEye(turtle, spec, mirror = spec?.mirror) {
    if (typeof spec === 'string') spec = resolveBeing(turtle, spec) ?? { being: null }
    if (spec == null || (isBeing(spec) && !mirror)) return spec
    const eye = isBeing(spec) ? { being: spec } : { ...spec }
    eye.kind ??= eye.pinhole != null && eye.paper != null ? 'window' : 'being'
    if (eye.kind === 'parallel') eye.paper ??= eye.being
    for (const key of ['being', 'pinhole', 'paper']) {
        if (typeof eye[key] === 'string') eye[key] = resolveBeing(turtle, eye[key])
    }
    eye.mirror = mirror?.being != null ? { being: resolveBeing(turtle, mirror.being) } : mirror
    return eye
}

const deskHome = SE3.translateLocal(SE3.identity(), 0, 0, DESK_DISTANCE)

function fixedOptics(eye) {
    return eye != null && !isBeing(eye) && (eye.kind === 'window' || eye.kind === 'parallel' || !!eye.mirror)
}

function deskReframe(stage) {
    const offset = stage.viewOffset?.()
    return offset ? SE3.compose(SE3.invert(offset), deskHome) : deskHome
}

function workbenchCamera(turtle) {
    const camera = turtle.stage.camera
    if (turtle._activeEye != null) {
        return applyViewToCamera(turtle.lastView(), turtle._workbenchCamera ??= camera.clone(false))
    }
    const reframe = turtle.compositor?.viewReframe?.()
    if (!reframe) return camera
    return reframeCamera(camera, reframe, turtle._workbenchCamera ??= camera.clone(false))
}

export class Turtle {
    constructor(canvas, options = {}) {
        this._arena = createArena()
        this._session = null
        this._hand = null
        this._caps = options.caps ?? null
        this._handRequested = options.interactive === true
        this._foreignFocus = options.foreignFocus ?? isTextTarget
        this._schedulerWatchers = new Set()
        this._ambients = new Map()
        this._ambientWatchers = new Set()

        this._law = options.law ?? null
        this.bridge = bridged("turtle")

        this._reveal = normalizeReveal(options.reveal)
        this._hintsRevealed = false
        this._guideAblated = false

        this._handMoves = { accepted: 0, displaced: 0 }

        const stage = createStage(canvas, this.bridge, options.instruments, options.input)
        this.stage = stage
        this._arena.add(() => this.stage.dispose())

        stage.fitTargets = () => this._fitTargets()
        this.renderstate = stage.renderstate

        stage.requestRender = () => this.requestRender('stage')
        stage.reflectChanged = () => this.reflectChanged()

        this._renderRequested = false
        this._keepRendering = false
        this._framePending = false
        this._inFrame = false
        this._frameBase = null
        this._clockUntil = 0
        this._wake = this._arena.child()
        this._wakeAt = Infinity
        this._pinsFading = false
        this._lastRefusal = null
        this._ghost = null
        this._ghostCue = null
        this._handFlash = null
        this._cues = new Map()
        this._activeGrabHeld = false
        this._activeGrabPendingSeats = null
        this._acceptedWatchers = new Set()
        this._passWatchers = new Set()
        this._moonlight = createMoonlight({
            scheduler: () => this.scheduler,
            compositor: () => this.compositor,
            ghostCue: () => this._ghostCue,
            handGrabbing: () => this.handGrabbing,
            grabbed: () => this._handle?.grabbed ?? null,
            isDisposed: () => this._disposed,
            onHandInput: (slot) => this._onHandInput?.(slot),
            clearHandFlash: () => { this._handFlash = null },
            requestRender: () => this.requestRender(),
        })
        this._cuePick = createCuePick({
            pickTime: (pt, maxDistPx, filter) => this.pickGhostTime(pt, maxDistPx, filter),
            hasGhosts: () => (this.scheduler?.ghosts?.size ?? 0) > 0,
            isHeld: () => this.compositor?.held === true,
            isHandGrabbing: () => this.handGrabbing,
            setGhostHover: (tMs) => this.setGhostHover(tMs),
        })

        this.color = INK

        this.onBeat = null

        this._beforeDraw = createViewFan(() => this.requestRender('beforeDraw'))
        this._viewFan = createViewFan(() => this.requestRender('view'))
        this._frameSeq = 0
        this._lastView = null
        this._activeEye = null
        this._eyeOverride = null
        this._arena.add(() => {
            this._beforeDraw.clear()
            this._viewFan.clear()
            this._lastView = null
        })

        this.scheduler = null
        this.compositor = null

        this.focus = createFocus(null)
        this._arena.add(() => {
            this.focus.bind(null)
            this.onBeat = null
        })
        this._overlayDirty = false
        this._arena.add(() => {
            this._overlay?.dispose()
            this._overlay = null
            this._overlayDirty = false
        })

        this._onControlsActive = event => {
            experience(this.scheduler)?.controls(event.type, stage.controls)
            this.requestRender('controls')
        }
        for (const ev of ['start', 'change', 'end']) {
            this._arena.on(stage.controls, ev, this._onControlsActive)
        }

        this._hatchMine = true

        this._lastReflectChange = 0
        this._lastHatchAt = 0
        this._firstDrawAt = 0
        this._walking = false
        this._snapOwed = false

        this._heartbeat = this._arena.child()
        this._heartbeatArmed = false
        this._onVisibilityChange = () => {
            if (document.visibilityState === 'visible') {

                this.requestRender()
                this._scheduleHeartbeat()
            } else {
                this._stopHeartbeat()
            }
        }

        this._arena.on(document, 'visibilitychange', this._onVisibilityChange)
        this._scheduleHeartbeat()
    }

    get _disposed() {
        return !this._arena.alive
    }

    get frameScheduled() {
        return this._framePending
    }

    _scheduleFrame() {
        if (!this._arena.alive || this._framePending || this._inFrame) return
        this._framePending = true
        this._arena.raf((timestamp) => {
            this._framePending = false
            if (!this._arena.alive) return
            if (this._frameBase === null) this._frameBase = timestamp
            const t = timestamp - this._frameBase
            this._inFrame = true
            try {
                if (this._beforeDraw.size) {
                    try { this._beforeDraw.notify() }
                    catch (e) { console.error('Before draw error:', e) }
                    if (!this._arena.alive) return
                }
                if (!this._advanceWait(t)) this.onFrame(t)
            } catch (e) {
                console.error('Render loop error:', e)
            } finally {
                this._inFrame = false
            }
            if (this._arena.alive && (this._renderRequested || this._keepRendering || this._beforeDraw.size)) {
                this._scheduleFrame()
            }
        })
    }

    _advanceWait(t) {
        if (!this._clockUntil || this._renderRequested || this._beforeDraw.size || this._snapOwed ||
            this._seatDraw || this._activeEye || this.handGrabbing || this._ghost || this._handFlash ||
            this.stage.recorder?.isRecording || this.stage.controls.autoRotate ||
            this._cues.size !== 1 || this._cues.get('ghosts') !== this._ghostCue) return false
        const now = performance.now()
        if (now >= this._clockUntil || !this.compositor?.advanceWait?.(t)) return false
        if (!this._disposed && now - (this._lastProgressAt || 0) >= PROGRESS_FLOOR_MS) this._sayProgress(now)
        return true
    }
    requestRender(source) {
        if (!this._arena.alive) return
        experience(this.scheduler)?.requestDraw(source)
        this._renderRequested = true
        this._scheduleFrame()
    }

    _wakeFrameAt(at) {
        if (this._disposed || at === this._wakeAt) return
        if (this._wakeAt !== Infinity) this._wake.clear()
        this._wakeAt = at
        if (at === Infinity) return
        this._wake.timer(() => {
            this._wakeAt = Infinity
            this.requestRender('alarm')
        }, Math.max(0, Math.ceil(at - performance.now())))
    }
    _scheduleHeartbeat() {
        if (!this._arena.alive || this._heartbeatArmed) return
        this._heartbeatArmed = true
        const delay = 5 * 60_000 + Math.random() * 60_000
        this._heartbeat.timer(() => {
            this._heartbeatArmed = false
            if (this._arena.alive && document.visibilityState === 'visible') {
                this.reflectChanged()
                this._scheduleHeartbeat()
            }
        }, delay)
    }

    _stopHeartbeat() {
        if (this._heartbeat.alive) this._heartbeat.clear()
        this._heartbeatArmed = false
    }

    _closeSession() {
        this._clockUntil = 0
        this._wakeFrameAt(Infinity)
        this._session?.destroy()
        this._session = null
        this._hand = null
        this._handle = null
        this._pinCandidates = []
        this._lastRefusal = null
        this._ghost = null
        this._ghostCue = null
        this._handFlash = null
        this._moonlight?.reset()
        this._cuePick?.clear()
        this._pointReads?.clear()
        this._activeGrabHeld = false
        this._activeGrabPendingSeats = null
        this._cues?.clear()
        if (this._activeEye != null) this.setEye(null)
        this._lastView = null
    }

    dispose() {
        if (!this._arena.alive) return
        this._handRequested = false
        this._framePending = false
        this._seatDraw = null
        this._arena.destroy()
        this._session = null
        this._hand = null
        this._handle = null
        this._pinCandidates = []
        this._lastRefusal = null
        this._ghost = null
        this._ghostCue = null
        this._handFlash = null
        this._moonlight?.reset()
        this._cuePick?.clear()
        this._pointReads?.clear()
        this._activeGrabHeld = false
        this._activeGrabPendingSeats = null
        this._cues?.clear()
        this._activeEye = null
        this._eyeOverride = null
        this._acceptedWatchers?.clear()
        this._passWatchers?.clear()
        this._schedulerWatchers?.clear()
        this._ambients?.clear()
        this._ambientWatchers?.clear()
    }

    _view() {
        if (this._activeEye != null) return snapshotViewMapping(this.lastView(), this.stage)
        return viewMapping(this.compositor?.viewReframe?.() ?? null, this.stage)
    }

    get observedAt() {
        return observationTime(this)
    }
    activeAnchorPose() {
        const root = this.scheduler?.root
        if (!root) return SE3.identity()
        const t = this.observedAt
        const focused = this.focus?.subject
        if (focused && !focused.isLens && !focused.isAmbient && this.scheduler.registry.get(focused.id) === focused) {
            return frameWorldTransform(focused, t)
        }
        const primary = [...root.children.values()].find(frame => !frame.isLens && !frame.isAmbient)
        return primary ? frameWorldTransform(primary, t) : SE3.identity()
    }

    liveBeings() {
        const scheduler = this.scheduler
        if (!scheduler?.root) return []
        const t = this.observedAt
        const skip = new Set(['world', 'origin'])
        const out = []
        const visit = (node) => {
            for (const frame of node.children.values()) {
                const hidden = frame.isLens || frame.isAmbient || skip.has(frame.name)
                if (!hidden && scheduler.registry.get(frame.id) === frame) {
                    out.push({ name: frame.name, frame, pose: frameWorldTransform(frame, t) })
                }
                visit(frame)
            }
        }
        visit(scheduler.root)
        return out
    }

    _handFocusAt(clientX, clientY, radius = HIT_RADIUS) {
        if (!this._handLive) return null
        const grabbed = this._handle?.grabbed
        if (grabbed?.frame) {
            return {
                name: grabbed.name ?? grabbed.frame.name,
                frame: grabbed.frame,
                pose: frameWorldTransform(grabbed.frame),
            }
        }
        const pt = { x: clientX, y: clientY }
        if (this._handle?.hoveredAt?.(pt) !== true) return null
        const pin = (this._pinCandidates ?? []).find(candidate => candidate.at && hitTest(pt, candidate.at, radius))
        return pin?.frame
            ? { name: pin.name ?? pin.frame.name, frame: pin.frame, pose: frameWorldTransform(pin.frame) }
            : null
    }

    _notifyAmbientWatchers(name, snapshot) {
        for (const fn of [...this._ambientWatchers]) {
            try { fn(name, snapshot) } catch (error) { console.error('ambient watcher error:', error) }
        }
    }

    _mountHostAmbient(name, descriptor, arena, onScheduler) {
        const entry = {
            name,
            descriptor: descriptor ?? {},
            state: false,
            mounted: null,
        }
        this._ambients.set(name, entry)

        const syncToScheduler = (scheduler) => {
            entry.mounted = scheduler?.ambients?.mount(name, entry.descriptor) ?? null
            if (entry.mounted) entry.mounted.update(entry.state)
        }
        onScheduler(syncToScheduler)

        const snapshotOf = () => {
            const live = entry.mounted?.read?.()
            if (live) return formatAmbientSnapshot(name, entry.descriptor, live)
            const st = entry.state
            return formatAmbientSnapshot(name, entry.descriptor, st ? {
                present: true,
                position: st.position,
                rotation: st.rotation,
                delegate: typeof st.delegate === 'string' ? st.delegate : st.delegate?.name ?? st.delegateName ?? null,
                extra: st.extra ?? null,
            } : null)
        }

        const unmount = () => {
            entry.mounted?.unmount?.()
            entry.mounted = null
            if (this._ambients.get(name) === entry) this._ambients.delete(name)
        }
        arena.add(unmount)

        return Object.freeze({
            name,
            isObserved: () => this.scheduler?.ambients?.isObserved(name) === true,
            read: snapshotOf,
            update: (next) => {
                const prev = entry.state
                const normalized = next || false
                entry.state = normalized
                const changed = entry.mounted?.update(normalized) === true
                if (changed && this.scheduler?.ambients?.isObserved(name)) this.requestRender('ambient')
                if (prev === false && normalized === false) return false
                this._notifyAmbientWatchers(name, snapshotOf())
                return true
            },
            unmount,
        })
    }

    plug(factory) {
        const arena = this._arena.child()
        const onScheduler = (fn) => {
            if (typeof fn !== 'function') return () => {}
            const watcher = (scheduler) => fn(scheduler)
            this._schedulerWatchers.add(watcher)
            arena.add(() => this._schedulerWatchers.delete(watcher))
            if (this.scheduler) fn(this.scheduler)
            return () => this._schedulerWatchers.delete(watcher)
        }
        const self = this
        const host = Object.freeze({
            get canvas() { return self.stage?.canvas ?? null },
            arena,
            view: () => self._view(),
            viewSnapshot: () => self.viewSnapshot(),
            onViewFrame: fn => self.onViewFrame(fn),
            get scheduler() { return self.scheduler },
            onScheduler,
            activePose: () => self.activeAnchorPose(),
            beings: () => self.liveBeings(),
            handFocus: (x, y, radius) => self._handFocusAt(x, y, radius),
            mountAmbient: (name, descriptor) => self._mountHostAmbient(name, descriptor, arena, onScheduler),
            hasAmbientWatchers: () => self._ambientWatchers.size > 0,
            requestRender: () => self.requestRender(),
        })
        let api = null
        try {
            api = factory(host)
        } catch (error) {
            arena.destroy()
            throw error
        }
        if (typeof api?.dispose === 'function') arena.add(() => api.dispose())
        const dispose = () => arena.destroy()
        if (api && typeof api === 'object') {
            const handle = Object.defineProperties({}, Object.getOwnPropertyDescriptors(api))
            handle.dispose = dispose
            return handle
        }
        return { dispose }
    }

    onAmbientChange(fn) {
        if (typeof fn !== 'function') return () => {}
        this._ambientWatchers.add(fn)
        return () => this._ambientWatchers.delete(fn)
    }

    _syncHostAmbients() {
        for (const entry of this._ambients.values()) {
            try { entry.descriptor?.sync?.() } catch {}
        }
    }

    refreshAmbients() {
        this._syncHostAmbients()
        return this.ambientsSnapshot()
    }

    ambientsSnapshot() {
        if (this.scheduler?.ambients?.snapshot) return this.scheduler.ambients.snapshot()
        const rows = [...this._ambients.values()]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((entry) => {
                const st = entry.state
                return formatAmbientSnapshot(entry.name, entry.descriptor, st ? {
                    present: true,
                    position: st.position,
                    rotation: st.rotation,
                    delegate: typeof st.delegate === 'string' ? st.delegate : st.delegate?.name ?? st.delegateName ?? null,
                    extra: st.extra ?? null,
                } : null)
            })
        return Object.freeze(rows)
    }

    spatialAmbient() {
        const snapshots = this.refreshAmbients()
        return snapshots.find((entry) => entry.spatial === true && entry.present === true) ?? null
    }

    beforeDraw(fn) {
        if (!this._arena.alive) return () => {}
        const cancel = this._beforeDraw.watch(() => {
            cancel()
            fn()
        })
        return cancel
    }
    onViewFrame(fn) {
        return this._viewFan.watch(fn)
    }

    onPass(fn) {
        if (typeof fn !== 'function') return () => {}
        this._passWatchers.add(fn)
        return () => this._passWatchers.delete(fn)
    }

    setCue(key, cue = null) {
        const previous = this._cues.get(key)
        if (cue == null) {
            if (!this._cues.delete(key)) return
        } else {
            if (previous === cue) return
            this._cues.set(key, cue)
        }
        handTrace?.cue(this, key, cue, previous)
        this.requestRender('cue')
    }

    onMoonChange(fn) {
        return this._moonlight.onChange(fn)
    }

    get handGrabbing() {
        return Boolean(this._handle?.grabbed)
    }

    get moonState() {
        return this._moonlight.state
    }

    _handInput(slot) {
        this._moonlight.handInput(slot, {
            activeGrabHeld: this._activeGrabHeld,
            activeGrabPendingSeats: this._activeGrabPendingSeats,
        })
    }

    admitPauseComparison() {
        return this._moonlight.admitPauseComparison()
    }

    revertPauseComparison() {
        return this._handLive && this._moonlight.revertPauseComparison()
    }

    dismissMoonlight(mode) {
        return this._moonlight.dismiss(mode)
    }

    exhaleMoonlight() {
        this._moonlight.clear()
    }

    freezeMoonlight(opts) {
        return this._moonlight.freeze(opts)
    }

    setGhostPickHandler(voice, handler, opts) {
        return this._cuePick.setHandler(voice, handler, opts)
    }

    setMoonScrubHandler(fn, opts) {
        return this._cuePick.setMoonScrubHandler(fn, opts)
    }

    setGhostHover(tMs) {
        return this._moonlight.setHover(tMs)
    }

    pickGhostTime(screenPt, maxDistPx, filter) {
        if (!this._ghostCue) return null
        const pt = Array.isArray(screenPt)
            ? screenPt
            : (screenPt && Number.isFinite(screenPt.x) && Number.isFinite(screenPt.y) ? [screenPt.x, screenPt.y] : null)
        return pt ? this._ghostCue.pickTime(pt, maxDistPx, filter) : null
    }

    lastView() {
        return this._lastView ?? this.viewSnapshot()
    }

    rayAtClient(clientX, clientY) {
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null
        return this._view()?.rayAt?.(clientX, clientY) ?? null
    }

    get activeEye() {
        if (this.handGrabbing) return this._activeEye
        return this._eyeOverride ?? this.focus?.boundSubject('eye') ?? null
    }

    setEye(spec = null) {
        if (this.handGrabbing) {
            experience(this.scheduler)?.eye('held')
            return this.activeEye
        }
        experience(this.scheduler)?.eye(spec == null ? 'clear' : 'select')
        this._eyeOverride = spec
        this._lastView = null
        this._syncEye()
        this.requestRender()
        return this.activeEye
    }

    _syncEye() {
        if (this.handGrabbing) return
        const eye = bindEye(this, this.activeEye)
        const controls = this.stage.controls
        const fixed = fixedOptics(eye)
        if (controls && fixed !== fixedOptics(this._activeEye)) {
            if (fixed) this._deskControls = controls.enabled
            controls.enabled = fixed ? false : this._deskControls
        }
        this._activeEye = eye
    }

    observeView(spec, opts = {}) {
        return this._readEye(bindEye(this, spec, opts.mirror), opts)
    }

    _displayEye(eye, frame) {
        return this._readEye(eye, { frame }, fixedOptics(eye) ? null : deskReframe(this.stage))
    }

    _readEye(eye, opts, reframe = null) {
        const normalized = isBeing(eye) ? { being: eye } : eye
        if (!this.scheduler || !normalized) {
            return createViewSnapshot({
                status: 'unavailable', reason: 'no-eye-spec',
                frame: opts.frame ?? null, time: opts.time ?? null,
            })
        }
        const base = (opts.width == null || opts.height == null || opts.dpr == null)
            ? this.stage.viewSnapshot({ reframe })
            : null
        if (base && base.status !== 'ready') return base
        const width = opts.width ?? normalized.width ?? base?.width ?? 0
        const height = opts.height ?? normalized.height ?? base?.height ?? 0
        const dpr = opts.dpr ?? normalized.dpr ?? base?.dpr ?? 1
        const at = opts.time ?? this.observedAt
        const instant = createObservation(this.scheduler, at, this.compositor)
        const viewOpts = { ...normalized, ...opts, width, height, dpr, time: at }
        const { kind, pinhole, paper, being, mirror } = normalized
        let view
        if (kind === 'window') view = instant.window(pinhole, paper, viewOpts)
        else if (kind === 'parallel') view = instant.parallel(paper, viewOpts)
        else view = instant.being(being, viewOpts)
        if (mirror && view.status === 'ready') {
            const plane = Object.hasOwn(mirror, 'being')
                ? planeOf(instant.pose(mirror.being))
                : { point: mirror.origin, normal: mirror.normal }
            view = reflectView(view, plane?.point, plane?.normal)
        }
        return reframe && base?.worldToView && view.status === 'ready' ? reframeView(view, base) : view
    }


    renderEye(spec, opts = {}) {
        const view = this.observeView(spec, opts)
        const ok = view.status === 'ready' && this.stage.renderView(view, opts)
        return { ok, view }
    }

    showSight(id, spec = null, opts = {}) {
        const key = `sight:${id}`
        if (!spec) {
            this.setCue(key, null)
            return
        }
        this.setCue(key, createSightCue(() => this.observeView(spec, opts), opts))
    }

    viewSnapshot({ frame = null, time = null } = {}) {
        const eye = this.activeEye
        if (eye != null) return this._displayEye(bindEye(this, eye), frame)
        return this.stage.viewSnapshot({
            reframe: this.compositor?.viewReframe?.() ?? null, frame, time,
        })
    }

    _pointRead(t, scheduler = this.scheduler) {
        return (this._pointReads ??= createPointReadCache()).read(scheduler, t)
    }

    _stateOf(frame) {
        return this._pointRead(this.observedAt)(frame)
    }

    _inkOf(frame) {
        for (let f = frame; f; f = f.parent) {
            const ink = this.compositor?.renderOf?.(f.id)?.ink
            if (ink) return ink
        }
        return this.color
    }

    _fitTargets() {
        const scheduler = this.scheduler
        if (!scheduler) return null
        const read = this._pointRead(undefined, scheduler)
        const spheres = []
        let primary = null
        for (const frame of scheduler.registry.values()) {
            if (frame === scheduler.root || frame.isLens || !exposed(frame)) continue
            const state = read(frame)
            if (state.private) continue
            spheres.push({ center: frameWorldTransform(frame).position, radius: 0 })
            const bounds = boundsOf(state.locus, state.at)
            if (bounds) spheres.push(bounds)

            if (bounds && state.locus?.normal && bounds.radius > (primary?.radius ?? -1)) {
                primary = { normal: state.locus.normal, radius: bounds.radius }
            }
        }
        const bounds = unionBounds(spheres)
        if (!bounds) return null

        const eye = bindEye(this, this.activeEye)
        let reframe
        if (eye && !fixedOptics(eye)) {
            const instant = createObservation(scheduler, this.observedAt, this.compositor)
            const pose = instant.pose(isBeing(eye) ? eye : eye.being)
            if (!pose) return null
            reframe = SE3.compose(deskReframe(this.stage), SE3.invert(eyeCameraPose(pose)))
        } else reframe = this.compositor?.viewReframe?.() ?? null
        return viewTargets(bounds, {
            dir: viewDirection(primary?.normal ?? null),
            reframe,
        })
    }

    readPlace(name, property, ownerKey = 'host') {
        return this.scheduler?.readPlace(name, property, ownerKey) ?? { kind: 'missing' }
    }

    readScalar(name, ownerKey = 'host') {
        return this.scheduler?.readScalar(name, ownerKey) ?? { kind: 'missing' }
    }

    proposePlace(name, position, ownerKey = 'host') {
        if (!this.scheduler) return { kind: 'missing' }
        if (!this._handLive) return { kind: 'busy', message: 'the visible instant is not the live frontier' }
        const verdict = this.scheduler.proposePlace(name, position, this.scheduler.motionRevision, ownerKey)
        if (verdict.kind === 'accept') this.requestRender()
        return verdict
    }

    onAcceptedChange(fn) {
        if (typeof fn !== 'function') return () => {}
        this._acceptedWatchers.add(fn)
        return () => this._acceptedWatchers.delete(fn)
    }

    fit({ dir = null } = {}) {
        const target = this._fitTargets()
        if (!target) return null
        return this.stage.fitTo(target.bounds, { dir: dir ?? target.dir })
    }

    get _handLive() {
        return this.compositor?.handBasis !== null && !this.compositor?.observing
    }
    _touchable(frame) {
        return this._handLive && this._stateOf(frame).interaction.offered
    }

    _drawPins(now = performance.now()) {
        const clearance = this._clearance ??= createClearance()
        clearance.reset()
        const overlay = this._overlay
        if (!overlay) {
            this._pinCandidates = []
            return
        }
        const scheduler = this.scheduler
        if (!scheduler) {
            this._pinCandidates = []
            if (this._overlayDirty) {
                overlay.begin()
                this._overlayDirty = false
            }
            return
        }
        const observation = this.compositor?.observation
        const t = observationTime(this, observation)
        const handLive = observation == null

        const frames = []
        for (const frame of scheduler.registry.values()) {
            if (frame === scheduler.root || !exposed(frame)) continue
            frames.push(frame)
        }
        const showHints = this._hintsVisible()
        const guides = showHints ? (scheduler.contradictionGuides ?? []) : []
        const vectors = this.compositor?.vectorNames?.() ?? []

        const pinLamps = new Map()
        for (const cue of this._cues?.values() ?? []) cue.lightPins?.(pinLamps, now)
        const lampPalette = pinLamps.size ? readCuePalette() : null
        let drew = false
        const drawCtx = () => {
            if (!drew) {
                overlay.begin()
                drew = true
                this._overlayDirty = true
            }
            return overlay.ctx
        }
        let view = null
        const getView = () => (view ??= this._view())
        let read = null
        const getRead = () => (read ??= this._pointRead(t, scheduler))

        let heldFrame = this._handle?.grabbed?.frame ?? null
        if (heldFrame && (!handLive || !getRead()(heldFrame).interaction.offered
            || scheduler.registry.get(heldFrame.id) !== heldFrame)) {
            this._handle?.cancel()
            heldFrame = null
        }

        const offerable = []
        const reserveRing = (pts) => {
            let sx = 0, sy = 0, n = 0, r = 0
            for (const p of pts) {
                if (!p) continue
                sx += p.x
                sy += p.y
                n += 1
            }
            if (!n) return
            const cx = sx / n, cy = sy / n
            for (const p of pts) {
                if (p) r = Math.max(r, Math.hypot(p.x - cx, p.y - cy))
            }
            clearance.reserveCircle({ x: cx, y: cy, r, kind: 'guide' })
        }

        for (const [a, b] of guides) {
            const v = getView()
            drawSpan(drawCtx(), v.project(a), v.project(b), { alpha: 0.9, ink: '255,105,105' })
        }
        if (showHints && frames.length > 0) {
            const v = getView()
            const r = getRead()
            const facing = v.facing()
            const eye = v.eye()
            const cp = { x: eye[0], y: eye[1], z: eye[2] }
            const fixedSpans = new Set()
            for (const frame of frames) {
                const state = r(frame)
                for (const [a, b] of fixedDistanceSpans(state)) {
                    const key = [a.join(','), b.join(',')].sort().join(';')
                    if (fixedSpans.has(key)) continue
                    fixedSpans.add(key)
                    drawSpan(drawCtx(), v.project(a), v.project(b), { alpha: 0.3 })
                }
                if (state.tag !== 'free' && !state.truth.locus) continue
                const at = state.at

                const dist = Math.hypot(at[0] - cp.x, at[1] - cp.y, at[2] - cp.z)
                const fov = ((this.stage.camera?.fov ?? 60) * Math.PI) / 180
                const perPixel = (2 * dist * Math.tan(fov / 2)) / (overlay.height || 600)
                const shade = (worlds) => {
                    const pts = worlds.map((p) => {
                        const s = v.project(p)
                        return s ? { x: s.x, y: s.y,
                            depth: Math.hypot(p[0] - cp.x, p[1] - cp.y, p[2] - cp.z) } : null
                    })
                    const ds = pts.filter(Boolean).map((p) => p.depth)
                    const min = Math.min(...ds), max = Math.max(...ds)
                    for (const p of pts) if (p) p.t = max > min ? (p.depth - min) / (max - min) : 0
                    return pts
                }

                const marks = marksOf(state.truth.locus, { at, size: perPixel * 90, viewDir: facing, eye })
                for (const c of marks.curves) drawCurve(drawCtx(), shade(c))
                for (const tr of marks.traces) drawTrace(drawCtx(), tr.map((p) => v.project(p)))
                for (const [a, b] of marks.axes) drawAxis(drawCtx(), v.project(a), v.project(b), { strong: false })
                for (const p of marks.ghosts) {
                    if (Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]) <= 1e-6) continue
                    const s = v.project(p)
                    if (s) {
                        clearance.reserveCircle({ x: s.x, y: s.y, r: 5, kind: 'guide' })
                        drawGhostMark(drawCtx(), s.x, s.y)
                    }
                }
                for (const ring of marks.rings) {
                    const pts = ring.map((p) => v.project(p))
                    reserveRing(pts)
                    drawRim(drawCtx(), pts)
                }

                for (const [a, b] of [...marks.spokes, ...(state.truth.lengthSpans ?? [])]) drawSpan(drawCtx(), v.project(a), v.project(b), { alpha: 0.34 })

                const axes = axesOf(state)

                if (axes && marks.spokes.length === 0) {
                    const scale = perPixel * 60
                    const along = (d) => [at[0] + d[0] * scale, at[1] + d[1] * scale, at[2] + d[2] * scale]
                    drawAxis(drawCtx(), v.project(along(axes.normal.map((n) => -n))),
                        v.project(along(axes.normal)), { strong: true })
                }
            }
        }
        for (const frame of frames) {
            const state = getRead()(frame)
            if (state.private) continue

            const v = getView()
            const measured = getRead().head(frame)
            const head = measured ?? SE3.compose(worldTransform(frame, t), localPoseAt(frame, t))
            const visibleHead = this.compositor?.renderOf(frame.id)?.visible ?? false
            const world = frame.profile === 'derived' ? worldTransform(frame, t) : null
            const pin = pinOf(frame, { world, head, withHead: visibleHead })
            const at = v.project(pin.pose.position)
            if (!at) continue

            const [fx, fy, fz] = head.rotation.rotateVec(FACING_STEP, 0, 0)
            const facing = measured ? v.project([
                head.position[0] + fx, head.position[1] + fy, head.position[2] + fz,
            ]) : null
            const touchable = handLive && state.interaction.offered

            if (touchable) offerable.push({ name: frame.name, frame, at: v.project(state.at) })
            const held = touchable && heldFrame === frame
            const readout = held && this.lastReadout?.id === frame.id ? this.lastReadout : null
            const ghost = this._ghost?.id === frame.id
                ? { ...this._ghost, fade: verdictFade(now - this._ghost.at) } : null

            if (held) drawHeldSpokes(drawCtx(), v.project, state.truth.spokes,
                worldTransform(frame.parent, t).position, pin.pose.position)
            const ctx = drawCtx()
            const piece = {
                cx: at.x, cy: at.y, right: overlay.right, name: frame.name,
                ink: this._inkOf(frame),
                lampIntensity: pinLamps.get(frame.id), palette: lampPalette,
                kind: pin.kind, active: frame.done !== true,
                withHead: visibleHead,
                touchable, held, accepted: frame.transform.deref().position,
                facing: facing ? { x: facing.x - at.x, y: facing.y - at.y } : null,
                cue: gestureCue(readout ?? undefined),
                ghost: held ? null : ghost,
            }
            const label = pinLabelGeometry(piece)
            const box = nameBox(ctx, {
                cx: at.x, cy: label.cy, right: overlay.right, lines: label.lines, gap: label.gap,
            })
            const labelDy = clearance.freeSlot(box, { step: 13, tries: 2, kinds: ['guide', 'pin', 'pin-label'] })
            drawPin(ctx, { ...piece, labelDy }, label, box)
            if (piece.ghost && label.lines.length > 1) this._pinsFading = true
            clearance.reserveCircle({ x: at.x, y: at.y, r: label.radius, kind: 'pin' })
            clearance.reserveBox(
                { x0: box.x0, y0: box.y0 + labelDy, x1: box.x1, y1: box.y1 + labelDy },
                'pin-label',
            )

            const flash = this._handFlash
            if (flash?.id === frame.id && flash.landed && flash.requested) {
                const landed = v.project(flash.landed), wish = v.project(flash.requested)
                const alpha = held ? 0.65 : 0.65 * verdictFade(now - flash.at)
                if (drawSpan(drawCtx(), landed, wish, { alpha, mark: true }) && !held) this._pinsFading = true
            }
        }

        for (const mark of vectors) {
            const v = getView()
            const tip = v.project(mark.to)
            if (!tip) continue
            const anchor = nameAnchor(v.project(mark.from), tip)
            const ctx = drawCtx()
            const lines = [{ text: mark.name }]
            const box = nameBox(ctx, { cx: anchor.x, cy: anchor.y, right: overlay.right, lines })
            const dy = clearance.freeSlot(box, { step: 13, tries: 2, kinds: ['guide', 'pin-label', 'vector-label'] })
            drawName(ctx, { cx: anchor.x, cy: anchor.y, right: overlay.right, dy, lines, box,
                ink: mark.color ?? this.color })
            clearance.reserveBox({ x0: box.x0, y0: box.y0 + dy, x1: box.x1, y1: box.y1 + dy }, 'vector-label')
        }

        const flash = this._handFlash
        if (flash && scheduler.ghosts.ungroupedSize === 0) for (const { id, landed } of flash.followed) {
            const follower = scheduler.registry.get(id)
            if (!follower) continue
            const at = getView().project(landed)
            if (at) {
                drawGhostMark(drawCtx(), at.x, at.y, 10, verdictFade(now - flash.at))
                this._pinsFading = true
            }
        }
        if (!drew && this._overlayDirty) {
            overlay.begin()
            this._overlayDirty = false
        }
        this._pinCandidates = offerable
        return drew
    }

    get hasGpuCue() {
        const renderer = this.stage?.renderer
        return Boolean(this.compositor?.prepareCueScene && renderer && (renderer.capabilities?.maxVertexTextures ?? 0) > 0)
    }

    get hasGpuGuides() {
        if (this._guideAblated) return false
        return Boolean(this.compositor?.beginGuideCue && canUseGpuGuides(this.stage?.renderer))
    }

    setGuideAblation(force2d) {
        this._guideAblated = force2d === true
        this.requestRender()
    }

    _prepareGpuCues(now) {
        const gpuStates = new Map()
        if (!this.hasGpuCue) return gpuStates
        const candidates = []
        for (const cue of this._cues.values()) {
            if (typeof cue.gpuState !== 'function') continue
            const state = cue.gpuState(now)
            if (state) candidates.push([cue, state])
        }
        if (candidates.length === 0) return gpuStates
        const scheduler = this.scheduler
        const renderer = this.stage.renderer
        const camera = workbenchCamera(this)
        if (!camera) return gpuStates
        const palette = readCuePalette()
        const prevAutoClear = renderer.autoClear
        try {
            renderer.autoClear = false
            for (const [cue, state] of candidates) {
                let haloRgb = null
                if (state.frameId != null) {
                    const frame = scheduler.registry.get(state.frameId)
                    const strokeInk = frame ? this._inkOf(frame) : null
                    if (strokeInk && strokeInk !== 'silver') {
                        const rgb = ColorConverter.toRGBArray(strokeInk)
                        if (rgb) haloRgb = [Math.round(rgb[0] * 255), Math.round(rgb[1] * 255), Math.round(rgb[2] * 255)]
                    }
                }
                const cueScene = this.compositor.prepareCueScene(state, palette, haloRgb)
                if (!cueScene) continue
                renderer.render(cueScene, camera)
                gpuStates.set(cue, state)
            }
        } finally {
            renderer.autoClear = prevAutoClear
            this.compositor.clearCueScene?.()
        }
        return gpuStates
    }

    _drawCues(now = performance.now(), pinsDrew = false, clearance = null) {
        this._lastGuideInstances = 0
        const scheduler = this.scheduler
        if (!scheduler || this._cues.size === 0) return
        this._moonlight.reconcileEdge()

        const renderer = this.stage?.renderer
        const gpuStates = this._prepareGpuCues(now)

        const overlay = this._overlay
        if (!overlay) return
        let drew = pinsDrew
        const drawCtx = () => {
            if (!drew) {
                overlay.begin()
                drew = true
            }
            this._overlayDirty = true
            return overlay.ctx
        }
        const view = this._lastView
        const useGpuGuides = this.hasGpuGuides && view?.status === 'ready' && view.width > 0 && view.height > 0
        const guideSink = useGpuGuides ? this.compositor.beginGuideCue(canvas2dSink(drawCtx)) : null
        const envSink = guideSink ?? (useGpuGuides ? null : canvas2dSink(drawCtx))
        let segProj = null, pointProj = null
        const ox = overlay.left, oy = overlay.top
        const visibleHeadAt = (frameId, worldPos) => {
            if (frameId == null || !worldPos) return null
            const info = this.compositor?.renderOf?.(frameId)
            if (!info?.visible || !(info.headScale > 0)) return null
            const frame = scheduler.registry.get(frameId)
            if (!frame) return null
            const live = frameWorldTransform(frame, this.observedAt)
            if (!live?.position) return null
            const [x, y, z] = live.position
            const d2 = (x - worldPos[0]) ** 2 + (y - worldPos[1]) ** 2 + (z - worldPos[2]) ** 2
            return d2 <= 1e-4 ? { scale: info.headScale, rotation: live.rotation } : null
        }
        const baseEnv = {
            scheduler,
            overlay,
            view,
            now,
            drawCtx,
            clearance,
            ...(envSink ? { sink: envSink } : {}),
            inkOf: (frameId) => {
                const frame = frameId != null ? scheduler.registry.get(frameId) : null
                return frame ? this._inkOf(frame) : null
            },
            visibleHeadAt,
            headScaleOf: (id, at) => visibleHeadAt(id, at)?.scale ?? null,
            project: (from, to) => (segProj ??= segmentProjector(view, overlay))(from, to),
            projectPoint: (world) => {
                const pt = (pointProj ??= pointProjector(view))(world)
                return pt ? [pt.x + ox, pt.y + oy] : null
            },
        }
        try {
            const cues = [...this._cues.entries()]
            const visitsCovered = cues.some(([, cue]) => cue.coversVisits && cue.active(now))
            for (const [key, cue] of cues) {
                if (cue.active && !cue.active(now)) {
                    if (cue.persistent !== true) this._cues.delete(key)
                    continue
                }
                if (key === 'witness' && visitsCovered) continue
                const gpuState = gpuStates.get(cue)
                const env = gpuState
                    ? {
                        ...baseEnv,
                        gpuStrokesActive: true,
                        gpuActiveStrokes: gpuState.activeIntensity > 1e-3,
                        gpuExhaleStrokes: gpuState.exhaleIntensity > 1e-3,
                    }
                    : baseEnv
                cue.paint(env)
            }
            if (visitsCovered) this._cues.get('witness')?.paintCallout?.(baseEnv)
            if (guideSink) {
                const guideScene = this.compositor.prepareGuideScene({
                    width: view.width,
                    height: view.height,
                    dpr: renderer.getPixelRatio?.() || view.dpr || 1,
                    ox,
                    oy,
                })
                if (guideScene) {
                    this._lastGuideInstances = this.compositor.guideInstances ?? 0
                    const { camera } = this.stage
                    const prevAutoClear = renderer.autoClear
                    try {
                        renderer.autoClear = false
                        renderer.render(guideScene, camera)
                    } finally {
                        renderer.autoClear = prevAutoClear
                    }
                }
            }
        } finally {
            if (guideSink) this.compositor.clearGuideScene?.()
        }
    }

    _ensureHandle() {
        if (this._handle || !this.scheduler) return
        const scheduler = this.scheduler
        const stage = this.stage
        const canvas = stage.canvas
        const controls = stage.controls
        let captured = null
        let damping = null
        let handGhost = null
        let handBasis = null
        const currentGrab = frame => scheduler.registry.get(frame.id) === frame &&
            (!handGhost || (handGhost.frame === frame && handGhost.run === frame.runIncarnation &&
                handBasis === this.compositor?.handBasis && this._handLive))
        let cancelling = false
        const playhead = () => scheduler.time.current
        const preview = createHandPreview({
            scheduler, current: frame => !!handGhost && currentGrab(frame),
            beforeDraw: fn => this.beforeDraw(fn),
            publish: cue => this.setCue('hand-proposal', cue),
        })
        const handle = createGesture({
            candidates: () => {
                if (!this._handLive) return []
                const read = this._pointRead(playhead(), scheduler)
                return pointCandidates(scheduler.registry.values(), frame =>
                    exposed(frame) && read(frame).interaction.offered)
                    .map(frame => ({ name: frame.name, frame }))
            },
            canTouch: frame => this._touchable(frame),

            hoverCandidates: () => this._handLive ? this._pinCandidates ?? [] : [],
            anchorOf: frame => scheduler.poseAt(frame, playhead()),
            poseOf: frame => localPoseAt(frame, playhead()),
            birthOf: frame => worldTransform(frame, playhead()),
            registered: currentGrab,
            requestMotion: (frame, pose, revision, ref, intent) => {
                if (!currentGrab(frame) || !this._handLive) return { kind: 'stale' }
                const input = experience(scheduler)
                return input ? input.motion(() => scheduler.requestMotion(frame, pose, revision, ref, intent))
                    : scheduler.requestMotion(frame, pose, revision, ref, intent)
            },
            homeOf: frame => scheduler.handHome(frame),
            onAccepted: ({ frame, from, to }) => {
                this._recordAcceptedHandMove(from, to)
                preview.move(frame)
            },
            revision: () => scheduler.motionRevision,
            wake: () => this.requestRender('hand'),
            view: () => this._view(),

            locusOf: frame => this._stateOf(frame).locus,
            originOf: frame => this._moonlight.departureOriginOf(frame) ?? handGhost?.origin,

            detents: { paper: true, poles: true, origin: true },
            capture: ({ pointerId, frame }) => {
                captured = pointerId
                experience(scheduler)?.capture(frame)
                this._moonlight.setHandFocus(frame.id)
                this._activeGrabHeld = this.compositor?.held === true
                this._activeGrabPendingSeats = new Set()
                try { canvas.setPointerCapture?.(pointerId) } catch {  }
                damping = controls.enableDamping
                controls.enableDamping = false
                handBasis = this.compositor?.handBasis
                const t = playhead()
                const fallbackSpecs = this._activeGrabHeld ? this._moonlight.cachedPauseSpecs(frame, t) : null
                handGhost = captureHandHoldGhosts(scheduler, frame, t, { fallbackSpecs })
                if (!currentGrab(frame)) return null
                const close = scheduler.defer(frame)
                scheduler.cutEpochAt(frame, t)
                if (this._activeGrabHeld && handGhost.promoteSpecs.length > 0) {
                    this._moonlight.rememberPauseSpecs(frame, t, handGhost.promoteSpecs)
                }
                return close
            },
            release: ({ pointerId, armed, docked }) => {
                preview.clear(!cancelling && armed && !docked && !!handGhost && currentGrab(handGhost.frame))
                if (captured === pointerId) {
                    try { canvas.releasePointerCapture?.(pointerId) } catch {  }
                    captured = null
                }
                if (damping !== null) { controls.enableDamping = damping; damping = null }
                const wasHeld = this._activeGrabHeld
                const pendingSeats = this._activeGrabPendingSeats ?? new Set()
                this._activeGrabHeld = false
                this._activeGrabPendingSeats = null
                if (handGhost) {
                    const current = handGhost
                    const valid = currentGrab(current.frame)
                    experience(scheduler)?.release(cancelling || !valid, armed, docked)
                    handGhost = handBasis = null
                    const promoted = endHandHoldGhosts(scheduler, current, { cancelled: cancelling || !valid, armed, docked })
                    if (wasHeld && valid) {
                        this._moonlight.recordHandRelease({
                            frame: current.frame,
                            prePose: current.prePose,
                            origin: current.origin,
                            run: current.run,
                            promoted,
                            pendingSeats,
                            docked,
                            armed,
                            cancelling,
                        })
                    }
                } else experience(scheduler)?.release(cancelling, armed, docked)
            },
            setControls: enabled => { controls.enabled = enabled },
            controlsEnabled: () => controls.enabled,
            onReadout: line => {
                this.lastReadout = line
                experience(scheduler)?.landing(line)
                if (line.outcome === OUTCOME.accepted) {
                    this._lastRefusal = null
                    this._ghost = null
                    if (line.followed.length || movedEnough(line.requested, line.landed)) {
                        this._handFlash = { ...line, at: performance.now() }
                    } else if (this._handFlash?.id === line.id) {
                        this._handFlash.requested = null
                    }
                } else {
                    this._handFlash = null
                    const cue = gestureCue(line)
                    if (cue) {
                        const mark = { id: line.id, ...cue }
                        if (this._handle?.grabbed) this._lastRefusal = mark
                        else this._ghost = { ...mark, at: performance.now() }
                    }
                }
                this.requestRender('hand')
            },
        })

        const shape = cursor => {
            if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor
        }
        const capturePointer = (pointerId) => {
            try { canvas.setPointerCapture?.(pointerId) } catch {}
        }
        const releasePointer = (pointerId) => {
            try { canvas.releasePointerCapture?.(pointerId) } catch {}
        }
        const hover = event => {
            if (this._cuePick.activePointerId !== null) return
            if (!this._handRequested) {
                this._cuePick.leave(event)
                return shape('default')
            }
            if (handle.grabbed) {
                this._cuePick.leave(event)
                return shape('grabbing')
            }
            if (event.target !== canvas) {
                this._cuePick.leave(event)
                return shape('default')
            }
            const overPin = handle.hoveredAt({ x: event.clientX, y: event.clientY })
            if (overPin) {
                shape('grab')
                this._cuePick.leave(event)
                return
            }
            const res = this._cuePick.hover([event.clientX, event.clientY], event)
            if (res) shape(res.cursor)
        }
        const leave = event => {
            if (!this._cuePick.leave(event)) return
            shape('default')
        }
        const down = event => {
            if (!this._handRequested || event.target !== canvas) return
            const answer = handle.pointerDown({ pointerId: event.pointerId, x: event.clientX, y: event.clientY })
            if (answer.claimed) {
                shape('grabbing')
                event.stopImmediatePropagation()
                event.preventDefault()
                this._lastRefusal = null
                this._ghost = null
                this._handFlash = null
                this._cuePick.leave(event)
                this.requestRender()
                return
            }
            const picked = this._cuePick.pointerDown([event.clientX, event.clientY], event, { capturePointer })
            if (picked.claimed) {
                shape(picked.cursor)
                event.stopImmediatePropagation()
                event.preventDefault()
            }
        }

        const move = event => {
            if (this._cuePick.pointerMove([event.clientX, event.clientY], event)) return
            if (event.target !== canvas && captured !== event.pointerId) return
            moveGesture(handle, event)
        }
        const end = event => {
            if (this._cuePick.pointerUp(event.pointerId, event, { releasePointer })) {
                hover(event)
                return
            }
            if (captured !== event.pointerId) return
            handle.pointerUp({ pointerId: event.pointerId, x: event.clientX, y: event.clientY })
            if (this._lastRefusal) {
                this._ghost = { ...this._lastRefusal, at: performance.now() }
                this._lastRefusal = null
            }
            hover(event)
            this.requestRender()
        }
        const cancelGrab = () => {
            if (captured === null) return
            cancelling = true
            this._moonlight.withRevertGuard(() => {
                try {
                    if (handGhost?.prePose && currentGrab(handGhost.frame) && handle.grabbed?.frame === handGhost.frame) {
                        const input = experience(scheduler)
                        const revert = () => scheduler.requestMotion(handGhost.frame, handGhost.prePose, scheduler.motionRevision)
                        if (input) input.motion(revert)
                        else revert()
                    }
                    handle.pointerCancel({ pointerId: captured })
                } finally {
                    cancelling = false
                }
            })
            shape('default')
            this.requestRender()
        }
        const cancel = event => {
            if (this._cuePick.pointerCancel(event.pointerId, event, { releasePointer })) {
                shape('default')
                return
            }
            if (captured !== event.pointerId) return
            cancelGrab()
        }
        const onKey = event => {
            if (event.key !== 'Escape') return
            if (captured !== null) {
                event.preventDefault()
                cancelGrab()
                return
            }
            if (!this._moonlight.hasStage || event.defaultPrevented) return
            if (this._foreignFocus(event.target)) return
            event.preventDefault()
            this.revertPauseComparison()
        }
        const handArena = this._hand = this._session.child()
        const api = this._handle = {
            get grabbed() { return handle.grabbed },
            hoveredAt: (pt) => handle.hoveredAt(pt),
            cancel: () => {
                cancelGrab()
                this._lastRefusal = null
                this._ghost = null
                this._handFlash = null
            },
            dispose: () => {
                handArena.destroy()
            },
        }
        handArena.add(() => {
            if (this._hand === handArena) this._hand = null
            if (this._handle === api) this._handle = null
        })
        handArena.add(() => {
            cancelling = true
            try { handle.dispose() } finally { cancelling = false }
        })
        handArena.add(() => shape(''))
        handArena.on(window, 'pointerdown', down, { capture: true })
        handArena.on(window, 'pointermove', move, { capture: true })
        handArena.on(window, 'pointerup', end, { capture: true })
        handArena.on(window, 'pointercancel', cancel, { capture: true })
        handArena.on(window, 'keydown', onKey, { capture: true })
        handArena.on(canvas, 'pointermove', hover)
        handArena.on(canvas, 'pointerleave', leave)
        handArena.on(canvas, 'lostpointercapture', cancel)
    }

    attachHand() {
        this._handRequested = true
        this._ensureHandle()
        const bound = this._handle
        return () => {
            this._handRequested = false
            if (!bound || this._handle === bound) {
                this._handle?.dispose()
                this._handle = null
            } else {
                bound.dispose()
            }
            this._pinCandidates = []
            this._heldFrame = null
            this._lastRefusal = null
            this._ghost = null
            this._handFlash = null
        }
    }

    _ensureScheduler() {
        if (this.scheduler || !this._arena.alive) return
        const session = this._session = this._arena.child()
        const scheduler = this.scheduler = createScheduler(metaRoot(), {

            rootHears: [],
            createDeps: () => ({
                mathParser: new Parser(),
                mathEvaluator: new Evaluator()
            }),
            execOpts: {
                ...(this._caps ?? {}),
                commandCeiling: this._caps?.maxCommands,
                recurseCeiling: this._caps?.maxRecurseDepth,
                color: this.color,

                reuseStrokes: true,
                traceGeometry: this._caps?.traceGeometry ?? true,
                traceMax: this._caps?.traceMax,
            },

            onShout: (sourceName, msg, payload) => {
                this._onShout?.(sourceName, msg, payload)
            },

            onHandInput: (slot) => this._handInput(slot),

            ...labInputs(this._law),
        })
        for (const fn of [...this._schedulerWatchers]) {
            try { fn(scheduler) } catch (error) { console.error('scheduler watcher error:', error) }
        }
        session.add(() => {
            let err = null
            for (const key of [...scheduler.root.children.keys()]) {
                try { scheduler.removeChild(key) } catch (e) { err ??= e }
            }
            for (const fn of [...this._schedulerWatchers]) {
                try { fn(null) } catch (error) { console.error('scheduler watcher error:', error) }
            }
            if (this.scheduler === scheduler) this.scheduler = null
            this.focus.bind(null)
            if (err) throw err
        })
        session.add(scheduler.onAcceptedChange(() => {
            for (const fn of [...this._acceptedWatchers]) {
                try { fn() } catch (error) { console.error('accepted observer error:', error) }
            }
        }))
        this.focus.bind(scheduler)

        this._overlay ||= createOverlay({ onResize: () => this.requestRender(), space: this.stage.space, canvas: this.stage.canvas })

        this.stage.attachOverlay(() => this._overlay?.canvas ?? null)
        const compositor = this.compositor = createCompositor(scheduler,
            this.stage,
            {
                focus: this.focus,
                onBeat: (beat) => this.onBeat?.(beat),
                onPass: (done) => {
                    for (const fn of [...this._passWatchers]) {
                        try { fn(done) } catch (error) { console.error('pass observer error:', error) }
                    }
                },
                createHead: (parent) => new Render.Head(parent),
                createShapist: (parent) => new Render.Shape(parent, {
                    layerMethod: 'renderOrder',
                    polygonOffset: { factor: -0.1, units: -1 }
                }),
                createText: () => new Render.Text(),
                frameMs: FRAME_MS,
                controls: this.stage.controls,
            }
        )
        session.add(() => {
            if (this.compositor === compositor) this.compositor = null
            compositor.dispose()
        })
        const playheadNow = () => this.observedAt ?? 0
        const ghostCue = this._ghostCue = makeGhostCue({
            ghosts: scheduler.ghosts,
            readContinuations: (focusFrameId) => collectFlowContinuations(scheduler, playheadNow(), { focusId: focusFrameId }),
            readLiveInk: {
                signature: () => compositor.visibleInkSignature(),
                segments: () => compositor.visibleInkSegments(),
            },
            readClock: () => {
                const grabbed = this._handle?.grabbed ?? null
                const held = compositor.held === true
                const continuationRev = scheduler.continuationRevision
                const handFocusId = this._moonlight.focusId(continuationRev, { held, grabbed })
                return {
                    nowMs: playheadNow(),
                    held,
                    motionRevision: scheduler.motionRevision,
                    continuationRevision: continuationRev,
                    lawRevision: scheduler.laws.version,
                    focusFrameId: grabbed?.frame?.id ?? handFocusId ?? null,
                    dockedFrameId: grabbed?.docked ? grabbed.frame.id : null,
                    heldFrameId: grabbed?.frame?.id ?? null,
                }
            },
            readSubject: (frameId) => {
                const f = scheduler.registry.get(frameId)
                if (!f) return null
                return scheduler.poseAt(f, playheadNow())?.position ?? null
            },
            reducedMotion: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true,
        })
        const syncGhostCue = () => {
            if (scheduler.ghosts.ungroupedSize === 0) this._ghostCue?.setHoverMs(null)
            this._moonlight.notify()
            this.requestRender()
        }
        session.add(scheduler.ghosts.watch(syncGhostCue))
        session.add(() => {
            if (this._ghostCue === ghostCue) this._ghostCue = null
            if (this._cues.get('ghosts') === ghostCue) this._cues.delete('ghosts')
        })
        this._cues.set('ghosts', ghostCue)
        if (this._handRequested) this._ensureHandle()

        this.stage.head.hide()

    }

    watchSeatDraw(seats, drawn) {
        if (this._disposed) return null
        const children = this.scheduler?.root.children
        const plays = seats.flatMap(seat => {
            const frame = children?.get(seat)
            return frame ? [{ seat, frame, run: frame.run }] : []
        })
        if (!plays.length) return null
        const watch = this._seatDraw = { plays, drawn }
        this.requestRender()
        return () => { if (this._seatDraw === watch) this._seatDraw = null }
    }

    _renderCompositorFrame() {
        this.compositor?.syncScene?.()
        const { renderer, scene } = this.stage
        const camera = workbenchCamera(this)
        if (this._activeEye != null && !camera) {
            renderer.clear()
            return
        }
        const watch = this._seatDraw
        if (watch) {
            const roots = new Set()
            const children = this.scheduler?.root.children
            for (const { seat, frame, run } of watch.plays) {
                if (children?.get(seat) === frame && frame.run === run) roots.add(frame)
            }
            if (roots.size) {
                const drew = witnessDraw(this.compositor.inkLayersOf(roots), renderer,
                    () => renderer.render(scene, camera))
                if (drew && this._seatDraw === watch) {
                    this._seatDraw = null
                    watch.drawn()
                }
                return
            }
        }
        this._seatDraw = null
        renderer.render(scene, camera)
    }
    onFrame(t) {
        this._renderRequested = false
        let controlsChanged = false
        let labelsBreathing = false
        const now = performance.now()
        const walking = !!this.scheduler && !this.scheduler.done
        const input = experience(this.scheduler)
        const since = input?.cursor(), previous = this._lastView
        const arrivals = input?.arrivals()

        if (this.compositor) {
            try {
                this.compositor.advance(t)
            } catch (error) {
                console.error('Compositor advance error:', error)
            }

            if (this._disposed) return
            this._syncEye()
            controlsChanged = !fixedOptics(this._activeEye) && this.stage.controls.update()
            if (this._activeEye) this._lastView = this._displayEye(this._activeEye, ++this._frameSeq)
            labelsBreathing = this.compositor.lightLabels?.(this._cues, now) === true
            this._renderCompositorFrame()

            const rec = this.stage.recorder
            if (rec?.isRecording) rec.captureFrame()

            this._firstDrawAt ||= now

            if (this._walking && !walking) this._lastReflectChange = now
            this._walking = walking
        } else {

            const { head, camera, controls, renderer, scene } = this.stage
            const scaleFactor = camera.position.distanceTo(head.position()) / 250
            head.scale(scaleFactor)
            controlsChanged = controls.update()
            renderer.render(scene, camera)
        }

        if (this._activeEye == null) this._lastView = this.viewSnapshot({ frame: ++this._frameSeq, time: t })
        if (input) {
            const origin = this._eyeOverride != null ? 'override' : this._activeEye ? 'authored' : 'desk'
            input.view(this._frameSeq, this._activeEye, fixedOptics(this._activeEye), previous, this._lastView, since, origin, this.handGrabbing)
        }
        const unavailable = this._activeEye != null && this._lastView?.status !== 'ready'

        if (this._ghost && now - this._ghost.at >= VERDICT_DECAY_MS) this._ghost = null
        if (this._handFlash && now - this._handFlash.at >= VERDICT_DECAY_MS) this._handFlash = null
        this._pinsFading = false
        let pinsDrew = false
        try {
            if (unavailable) {
                this._pinCandidates = []
                this._overlay?.begin()
            } else pinsDrew = this._drawPins(now) === true
        } catch (error) {
            console.error('overlay draw error:', error)
        }

        const verdict = this._snapOwed ? NOTHING : hatchVerdict({
            now,
            present: !!this.compositor,
            mine: this._hatchMine,
            walking,
            changedAt: this._lastReflectChange,
            lastHatchAt: this._lastHatchAt,
            firstDrawAt: this._firstDrawAt,
        })

        if (this._snapOwed || verdict.reason) {
            if (!this.stage.hatching) this._snapOwed = false
            this.hatch()
        }

        try {
            if (!unavailable) {
                this._drawCues(now, pinsDrew, this._clearance)
                handTrace?.submitted(this)
            }
        } catch (error) {
            console.error('cue draw error:', error)
        }

        const recording = !!this.stage.recorder?.isRecording
        let cueAnimating = false
        for (const cue of this._cues.values()) {
            if (!cue.animating?.(now)) continue
            cueAnimating = true
            break
        }

        const animating = recording || controlsChanged || labelsBreathing || this._pinsFading || cueAnimating
        this._keepRendering = (walking && !this.compositor?.held) || animating

        let wakeAt = Infinity
        if (!this._keepRendering && !this._renderRequested) {
            if (verdict.owed && !verdict.reason) wakeAt = verdict.dueAt
            if (this._handFlash) wakeAt = Math.min(wakeAt, this._handFlash.at + VERDICT_DECAY_MS)
            if (this._ghost) wakeAt = Math.min(wakeAt, this._ghost.at + VERDICT_DECAY_MS)
        }
        this._wakeFrameAt(wakeAt)
        this._clockUntil = this._keepRendering && !animating
            ? (verdict.owed && !verdict.reason ? verdict.dueAt : Infinity) : 0

        this._sayProgress(now)

        if (!this._disposed && this._viewFan.size > 0) {
            try {
                this._viewFan.notify(Object.freeze({ view: this._lastView }))
            } catch (error) {
                console.error('view observer error:', error)
            }
        }
        if (input && !this._disposed) input.cadence(this._frameSeq, arrivals, {
            walk: walking && !this.compositor?.held, recording, controls: controlsChanged,
            labels: labelsBreathing, fade: this._pinsFading, cue: cueAnimating,
            request: this._renderRequested, beforeDraw: this._beforeDraw.size > 0,
        }, {
            alarm: Number.isFinite(wakeAt) ? Math.max(0, wakeAt - now) : null,
            reflection: verdict.reason ?? (verdict.owed ? 'later' : null),
            flash: !!this._handFlash, capture: this.stage.hatching, snap: this._snapOwed,
        })
    }

    _sayProgress(now) {
        if (!this.onProgress) return
        const p = worldProgress(this.scheduler)
        const edge = p.phase !== this._lastProgressPhase || p.run !== this._lastProgressRun
        if (!edge && now - (this._lastProgressAt || 0) < PROGRESS_FLOOR_MS) return
        this._lastProgressPhase = p.phase
        this._lastProgressRun = p.run
        this._lastProgressAt = now
        this.onProgress(p)
    }

    hatch() {
        const joining = this.stage.hatching
        if (!joining) this._lastHatchAt = performance.now()
        const pending = this.stage.hatch(this.bridge, () => this.lendCut?.() ?? null)
        if (joining && this._waitingForHatch !== pending) {
            this._waitingForHatch = pending
            pending.then(() => {
                if (this._waitingForHatch !== pending) return
                this._waitingForHatch = null
                if (this._snapOwed || (this.compositor && this._hatchMine && this._lastReflectChange > this._lastHatchAt)) {
                    this.requestRender('capture')
                }
            })
        }
        return pending
    }

    snap() {
        this.compositor?.syncScene?.()
        this._snapOwed = true
        this.requestRender('snap')
        return this.stage.picture()
    }

    reflectChanged() {
        this._lastReflectChange = performance.now()
        this.requestRender('reflect')
    }

    scrub(to) {
        if (this._disposed || !this.compositor) return false
        this._moonlight.clearCutSpecs()
        if (!this.compositor.scrubTo(to)) return false
        this.compositor.flush()
        return true
    }

    attentionMoved() {
        this.reflectChanged()
    }

    rehearseVocab(vocab, vocabNodes = null) {
        this._vocabCache ??= new Map()
        if (this._vocabCache.has(vocab)) return this._vocabCache.get(vocab)
        let ns = null
        try {
            const deps = { mathParser: new Parser(), mathEvaluator: new Evaluator() }
            ns = drainNamespace(vocabNodes ?? parseProgram(vocab), deps)

            if (!vocabNodes && ns?.error?.span) ns.error = { ...ns.error, span: null }
        } catch (error) {

            ns = { functions: null, userspace: null, error }
        }
        if (this._vocabCache.size >= 32) this._vocabCache.clear()
        this._vocabCache.set(vocab, ns)
        return ns
    }

    get ailments() {
        return standingAilments({
            frames: this.scheduler?.errors,
            seats: this._seatFaults?.values(),
            rehearsals: this._rehearsalDiagnostics?.values(),
        })
    }

    upsertAmbient(key, displayName, code, { hatch = true, vocab = null, nodes = null, vocabNodes = null, fresh = false, choices, preparePlay, source = null, holdAt = null } = {}) {
        try {

            let instructions = nodes
            if (!instructions) {
                this._parseMemo ??= new Map()
                const held = this._parseMemo.get(key)
                instructions = reparseProgram(code, held?.text ?? null, held?.ast ?? null)
                this._parseMemo.set(key, { text: code, ast: instructions })
            }
            this._ensureScheduler()

            if (fresh && holdAt == null) this.compositor?.beginPlay()

            const ns = vocab ? this.rehearseVocab(vocab, vocabNodes) : null

            this._rehearsalDiagnostics ??= new Map()
            if (ns?.error) {
                this._rehearsalDiagnostics.set(key, {
                    address: key, name: displayName, message: ns.error.message,
                    span: ns.error.span ?? null, kind: 'rehearsal',
                })
            } else {
                this._rehearsalDiagnostics.delete(key)
            }

            const before = this.scheduler.root.children.get(key)
            const repin = holdAt == null ? null : () => {
                if (holdAt.keepMoon !== false) this.freezeMoonlight()
                this.compositor?.beginPlay()
            }
            if (fresh && repin && !before) this.compositor?.beginPlay()
            const seat = this.scheduler.withSlice(this.compositor?.budgetMs ?? 4, () =>
                this.scheduler.hotSwapChild(key, {
                    name: displayName,
                    source,
                    code: { ast: instructions, functions: ns?.functions ?? null },
                    style: { color: this.color },
                    env: ns?.userspace?.size ? { userspace: ns.userspace } : null
                }, { fresh, choices, deferStart: fresh && !!preparePlay, beforeReplace: repin }))

            if (seat !== before) this._hintsRevealed = false

            if (hatch) this.reflectGate(true)
            this._seatFaults?.delete(key)

            if (before && seat === before) {
                return { success: true, commandCount: sumCounts(seat) }
            }
            if (fresh && preparePlay && seat) preparePlay()
            if (fresh || repin != null) this._moonlight.clearCutSpecs()
            if (fresh || repin != null) this._moonlight.prunePauseStage()
            const seeking = repin != null && seat !== before && seat != null && Number.isFinite(holdAt.atMs)
            const seekOpts = holdAt?.settle === false ? { settle: false, publish: holdAt.publish ?? false } : undefined
            if (!seeking || !this.compositor.seekTo(holdAt.atMs, seekOpts)) this.compositor.flush()
            if (this._disposed) return null
            this._lastReflectChange = performance.now()

            const wounds = ailmentsFor(this.scheduler.errors, key)

            const health = verdict(wounds, key)
            this.renderstate.meta = { state: health.state, message: null, diagnostics: wounds }
            this.requestRender()
            if (health.wound) return { success: false, wounds }

            return { success: true, commandCount: seat ? sumCounts(seat) : 0 }
        } catch (error) {
            console.error(error)

            const wound = {
                message: error.message,
                span: error.span ?? null,
                kind: error.kind ?? "walk",
                address: key,
            }

            ;(this._seatFaults ??= new Map()).set(key, wound)
            this.renderstate.meta = { state: "error", message: null, diagnostics: [wound] }
            return { success: false, wounds: [wound] }
        }
    }

    reflectGate(open, { witness = SELF } = {}) {
        if (witness !== SELF) return
        if (this._hatchMine === !!open) return
        this._hatchMine = !!open
        if (this.compositor && this._lastReflectChange > this._lastHatchAt) this.requestRender()
    }

    programFor(seat) {
        if (!this._parseMemo || seat == null) return null
        return this._parseMemo.get(seat)?.ast ?? null
    }
    handLocalChoices(seat) {
        return this.scheduler?.handLocalChoices(seat) ?? []
    }

    removeAmbient(key) {
        this._parseMemo?.delete(key)
        this._rehearsalDiagnostics?.delete(key)
        this._seatFaults?.delete(key)
        if (!this.scheduler) return
        this._lastReflectChange = performance.now()

        this.scheduler.removeChild(key)
        this._moonlight.prunePauseStage()

        if (this.scheduler.root.children.size === 0) {
            this._closeSession()
            this.stage.head.show()
            this.stage.head.reset()
        }

        this.requestRender()
    }

    light(total, degree) {
        this.focus.light = total ?? {}
        this.compositor?.projectLight(degree)
        this.requestRender()
    }

    addressOf(ref) {
        return resolveAddress(this.scheduler, ref)
    }

    tabKeyForAmbient(name) {
        if (!this.scheduler?.root) return null
        const defines = (frame) => {
            if (frame.name === name) return true
            for (const child of frame.children?.values() ?? []) {
                if (defines(child)) return true
            }
            return false
        }
        for (const [key, tab] of this.scheduler.root.children) {
            if (defines(tab)) return key
        }
        return null
    }

    get reveal() {
        return this._reveal
    }

    setReveal(mode) {
        const next = normalizeReveal(mode)
        if (next !== this._reveal) {
            this._reveal = next
            this._hintsRevealed = false
            this.requestRender()
        }
        return this._reveal
    }

    _hintsVisible() {
        return hintsVisible(this._reveal, this._hintsRevealed)
    }

    revealNow() {
        if (!this._hintsRevealed) {
            this._hintsRevealed = true
            this.requestRender()
        }
        return this._hintsVisible()
    }

    get hintsRevealed() {
        return this._hintsRevealed
    }

    get handMoves() {
        return { ...this._handMoves }
    }

    _recordAcceptedHandMove(from, to) {
        this._handMoves.accepted += 1
        if (movedEnough(from, to)) this._handMoves.displaced += 1
    }

    reset() {
        this._hintsRevealed = false
        this._closeSession()

        this.focus.light = {}
        this._hatchMine = true

        this._lastReflectChange = performance.now()
        this._lastHatchAt = 0
        this._firstDrawAt = 0
        this._frameBase = null

        this.stage.head.show()
        this.stage.head.reset()
        this.renderstate.snapshot = { save: false }
        this.renderstate.meta = { state: null, message: null, commands: [], diagnostics: [] }
        this.requestRender()
    }
}
