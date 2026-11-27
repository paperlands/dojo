import { Parser } from "./mafs/parse.js"
import { parseProgram, reparseProgram } from "./parse.js"
import { ailmentsFor, standingAilments, verdict } from "../weave/queries.js"
import { drainNamespace } from "./executor.js"
import { Evaluator } from "./mafs/evaluate.js"
import Render from "./render/index.js"
import { INK } from "./ink.js"
import { bridged } from "../bridged.js"
import { createStage } from "./stage.js"
import { createViewFan } from "./view_fan.js"
import { SE3 } from "./se3.js"
import { createScheduler, metaRoot, sumCounts, frameWorldTransform, worldTransform } from "./scheduler.js"
import { pointStateOf, preparePointRead } from "./laws/point_state.js"
import { createCompositor } from "./compositor.js"
import { labInputs } from "./lab.js"
import { createFocus, resolveAddress } from "./focus.js"
import { hatchVerdict } from "./hatch.js"
import { createGesture, moveGesture } from "./laws/gesture.js"
import { exposed, pointCandidates } from "./laws/batch.js"
import { viewMapping } from "./laws/handle.js"
import { verdictFade, OUTCOME } from "./laws/outcome.js"
import { VERDICT_DECAY_MS } from "./laws/feel.js"
import { drawPin, drawTrace, drawRim, drawGhostMark, drawAxis, drawCurve, drawSpan, nameAnchor, drawName } from "./laws/pin.js"
import { axesOf, marksOf, boundsOf } from "./laws/constraints.js"
import { unionBounds, viewDirection, viewTargets } from "./laws/fit.js"
import { hintsVisible, normalizeReveal, movedEnough } from "./laws/reveal.js"
import { createOverlay } from "./overlay.js"
import { worldProgress } from "./vitals.js"

import { SELF } from "../kernel/witness.js"

const PROGRESS_FLOOR_MS = 100

const FACING_STEP = 20

export class Turtle {
    constructor(canvas, options = {}) {
        this._caps = options.caps ?? null
        this._handRequested = options.interactive === true
        this._disposed = false

        this._law = options.law ?? null
        this.bridge = bridged("turtle")

        this._reveal = normalizeReveal(options.reveal)
        this._hintsRevealed = false

        this._handMoves = { accepted: 0, displaced: 0 }

        const stage = createStage(canvas, this.bridge, options.instruments, options.input)
        this.stage = stage

        stage.fitTargets = () => this._fitTargets()
        this.renderstate = stage.renderstate

        this.renderLoop = new Render.Loop(null, {
            onRender: (t) => this.onFrame(t),
            stopCondition: () => this._shouldStop()
        })
        stage.renderLoop = this.renderLoop

        stage.requestRender = () => this.requestRender()
        stage.reflectChanged = () => this.reflectChanged()

        this._renderRequested = false
        this._keepRendering = false
        this._controlsActiveUntil = 0
        this._lastRefusal = null
        this._ghost = null

        this._onControlsActive = () => {
            this._controlsActiveUntil = performance.now() + 700
            this.requestRender()
        }
        for (const ev of ['start', 'change', 'end']) {
            stage.controls.addEventListener(ev, this._onControlsActive)
        }

        this.color = INK

        this.onBeat = null

        this._viewFan = createViewFan(() => this.requestRender())
        this._frameSeq = 0
        this._lastView = null

        this.scheduler = null
        this.compositor = null

        this.focus = createFocus(null)

        this._hatchMine = true

        this._lastReflectChange = 0
        this._lastHatchAt = 0
        this._firstDrawAt = 0
        this._walking = false
        this._snapOwed = false

        this._heartbeatTimer = null
        this._onVisibilityChange = () => {
            if (document.visibilityState === 'visible') {

                this.requestRender()
                this._scheduleHeartbeat()
            } else {
                this._stopHeartbeat()
            }
        }

        document.addEventListener('visibilitychange', this._onVisibilityChange)
        this._scheduleHeartbeat()
        this.renderLoop.requestRestart()
    }

    requestRender() {
        if (this._disposed) return
        this._renderRequested = true
        this.renderLoop.ensureRunning()
    }

    _shouldStop() {
        return !this._renderRequested && !this._keepRendering
    }

    _scheduleHeartbeat() {
        if (this._heartbeatTimer) return
        const delay = 5 * 60_000 + Math.random() * 60_000
        this._heartbeatTimer = setTimeout(() => {
            this._heartbeatTimer = null
            if (document.visibilityState === 'visible') {
                this.reflectChanged()
                this._scheduleHeartbeat()
            }
        }, delay)
    }

    _stopHeartbeat() {
        clearTimeout(this._heartbeatTimer)
        this._heartbeatTimer = null
    }

    dispose() {
        if (this._disposed) return
        this._disposed = true
        this._handRequested = false

        const failures = []
        const release = (fn) => { try { fn() } catch (err) { failures.push(err) } }
        release(() => this._stopHeartbeat())
        release(() => document.removeEventListener('visibilitychange', this._onVisibilityChange))
        for (const ev of ['start', 'change', 'end']) {
            release(() => this.stage.controls.removeEventListener(ev, this._onControlsActive))
        }
        release(() => this._handle?.dispose())
        this._handle = null
        release(() => this._overlay?.dispose())
        this._overlay = null

        release(() => this.compositor?.dispose())

        for (const key of [...(this.scheduler?.root.children.keys() ?? [])]) {
            release(() => this.scheduler.removeChild(key))
        }
        this.compositor = null
        this.scheduler = null
        release(() => this.focus.bind(null))
        this.onBeat = null

        this._viewFan?.clear()
        this._lastView = null
        release(() => this.stage.dispose())
        if (failures.length) console.warn('turtle: a dispose step failed', failures)
    }

    _view() {
        return viewMapping(this.compositor?.viewReframe?.() ?? null, this.stage)
    }

    onViewFrame(fn) {
        return this._viewFan.watch(fn)
    }

    lastView() {
        return this._lastView ?? this.viewSnapshot()
    }

    viewSnapshot({ frame = null, time = null } = {}) {
        return this.stage.viewSnapshot({
            reframe: this.compositor?.viewReframe?.() ?? null, frame, time,
        })
    }

    _stateOf(frame) {
        return pointStateOf(frame, this.scheduler)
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
        const read = preparePointRead(scheduler)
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

        return viewTargets(bounds, {
            dir: viewDirection(primary?.normal ?? null),
            reframe: this.compositor?.viewReframe?.() ?? null,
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
        const verdict = this.scheduler.proposePlace(name, position, this.scheduler.motionRevision, ownerKey)
        if (verdict.kind === 'accept') this.requestRender()
        return { kind: verdict.kind, ...(verdict.message ? { message: verdict.message } : {}) }
    }

    onAcceptedChange(fn) {
        return this.scheduler?.onAcceptedChange(fn) ?? (() => {})
    }

    fit({ dir = null } = {}) {
        const target = this._fitTargets()
        if (!target) return null
        return this.stage.fitTo(target.bounds, { dir: dir ?? target.dir })
    }

    _touchable(frame) {
        return this._stateOf(frame).interaction.offered
    }

    _drawPins() {
        const overlay = this._overlay
        if (!overlay) {
            this._pinCandidates = []
            return
        }
        overlay.begin()
        const view = this._view()
        const scheduler = this.scheduler
        if (!scheduler) {
            this._pinCandidates = []
            return
        }
        const read = preparePointRead(scheduler)

        let heldFrame = this._handle?.grabbed?.frame ?? null
        if (heldFrame && (!read(heldFrame).interaction.offered
            || scheduler.registry.get(heldFrame.id) !== heldFrame)) {
            this._handle?.cancel()
            heldFrame = null
        }
        const now = performance.now()
        if (this._ghost && now - this._ghost.at >= VERDICT_DECAY_MS) this._ghost = null

        const offerable = []

        const facing = view.facing()
        const eye = view.eye()
        const cp = { x: eye[0], y: eye[1], z: eye[2] }

        const showHints = this._hintsVisible()

        if (showHints) for (const [a, b] of scheduler.contradictionGuides ?? []) {
            drawSpan(overlay.ctx, view.project(a), view.project(b), { alpha: 0.9, ink: '255,105,105' })
        }
        const frames = []
        for (const frame of scheduler.registry.values()) {
            if (frame === scheduler.root || !exposed(frame)) continue
            frames.push(frame)
        }
        for (const frame of frames) {
            if (!showHints) continue
            const state = read(frame)
            if (state.tag !== 'free') continue
            const at = state.at

            const dist = Math.hypot(at[0] - cp.x, at[1] - cp.y, at[2] - cp.z)
            const fov = ((this.stage.camera?.fov ?? 60) * Math.PI) / 180
            const perPixel = (2 * dist * Math.tan(fov / 2)) / (overlay.height || 600)
            const shade = (worlds) => {
                const pts = worlds.map((p) => {
                    const s = view.project(p)
                    return s ? { x: s.x, y: s.y,
                        depth: Math.hypot(p[0] - cp.x, p[1] - cp.y, p[2] - cp.z) } : null
                })
                const ds = pts.filter(Boolean).map((p) => p.depth)
                const min = Math.min(...ds), max = Math.max(...ds)
                for (const p of pts) if (p) p.t = max > min ? (p.depth - min) / (max - min) : 0
                return pts
            }

            const marks = marksOf(state.locus, { at, size: perPixel * 90, viewDir: facing, eye })
            for (const c of marks.curves) drawCurve(overlay.ctx, shade(c))
            for (const tr of marks.traces) drawTrace(overlay.ctx, tr.map((p) => view.project(p)))
            for (const [a, b] of marks.axes) drawAxis(overlay.ctx, view.project(a), view.project(b), { strong: false })
            for (const p of marks.ghosts) {
                if (Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]) <= 1e-6) continue
                const s = view.project(p)
                if (s) drawGhostMark(overlay.ctx, s.x, s.y)
            }
            for (const ring of marks.rings) drawRim(overlay.ctx, ring.map((p) => view.project(p)))

            for (const [a, b] of [...marks.spokes, ...(state.truth.lengthSpans ?? [])]) drawSpan(overlay.ctx, view.project(a), view.project(b), { alpha: 0.34 })

            const axes = axesOf(state)

            if (axes && marks.spokes.length === 0) {
                const scale = perPixel * 60
                const along = (d) => [at[0] + d[0] * scale, at[1] + d[1] * scale, at[2] + d[2] * scale]
                drawAxis(overlay.ctx, view.project(along(axes.normal.map((n) => -n))),
                    view.project(along(axes.normal)), { strong: true })
            }
        }
        for (const frame of frames) {
            const state = read(frame)
            if (state.private) continue

            const world = (frame.profile === 'derived' && frame.birthPose)
                ? SE3.compose(worldTransform(frame), frame.birthPose)
                : frameWorldTransform(frame)
            const at = view.project(world.position)
            if (!at) continue

            const [fx, fy, fz] = world.rotation.rotateVec(FACING_STEP, 0, 0)
            const facing = view.project([
                world.position[0] + fx, world.position[1] + fy, world.position[2] + fz,
            ])
            const touchable = state.interaction.offered

            if (touchable) offerable.push({ name: frame.name, frame, at: view.project(state.at) })
            const held = touchable && heldFrame === frame
            const readout = held && this.lastReadout?.point === frame.name ? this.lastReadout : null
            const ghost = this._ghost?.point === frame.name
                ? { text: this._ghost.text, fade: verdictFade(now - this._ghost.at) } : null

            if (held) {
                const partners = [...state.truth.distances.map((d) => d.other),
                    ...(state.truth.lengthSpans ?? []).map(([other]) => other), ...(state.locus?.foci ?? [])]
                const targets = partners.length ? partners : [worldTransform(frame.parent).position]
                for (const target of targets) drawSpan(overlay.ctx, view.project(target), at, { alpha: 0.45 })
            }
            drawPin(overlay.ctx, {
                cx: at.x, cy: at.y, right: overlay.right, name: frame.name,
                ink: this._inkOf(frame),
                withHead: this.compositor?.renderOf(frame.id)?.visible ?? false,
                touchable, held, accepted: frame.transform.deref().position,
                facing: facing ? { x: facing.x - at.x, y: facing.y - at.y } : null,
                outcome: readout?.outcome,
                ghost: held ? null : ghost,
            })

            if (held && readout && readout.requested && readout.outcome === OUTCOME.accepted) {
                const wish = view.project(SE3.apply(worldTransform(frame), readout.requested))
                if (wish) drawSpan(overlay.ctx, at, wish, { alpha: 0.32, mark: true })
            }
        }

        for (const mark of this.compositor?.vectorNames?.() ?? []) {
            const tip = view.project(mark.to)
            if (!tip) continue
            const anchor = nameAnchor(view.project(mark.from), tip)
            drawName(overlay.ctx, { cx: anchor.x, cy: anchor.y,
                right: overlay.right, lines: [{ text: mark.name }], ink: mark.color ?? this.color })
        }

        this._pinCandidates = offerable
    }

    _ensureHandle() {
        if (this._handle || !this.scheduler) return
        const scheduler = this.scheduler
        const stage = this.stage
        const canvas = stage.canvas
        const controls = stage.controls
        let captured = null
        let damping = null
        const handle = createGesture({
            candidates: () => {
                const read = preparePointRead(scheduler)
                return pointCandidates(scheduler.registry.values(), frame =>
                    exposed(frame) && read(frame).interaction.offered)
                    .map(frame => ({ name: frame.name, frame }))
            },
            canTouch: frame => this._touchable(frame),

            hoverCandidates: () => this._pinCandidates ?? [],
            anchorOf: frame => frameWorldTransform(frame),
            birthOf: frame => worldTransform(frame),
            registered: frame => scheduler.registry.get(frame.id) === frame,
            requestMotion: (frame, pose, revision, ref, intent) => scheduler.requestMotion(frame, pose, revision, ref, intent),
            homeOf: frame => scheduler.handHome(frame),
            onAccepted: ({ from, to }) => this._recordAcceptedHandMove(from, to),
            revision: () => scheduler.motionRevision,
            wake: () => this.requestRender(),
            project: world => this._view().project(world),
            rayAt: (x, y) => this._view().rayAt(x, y),
            facing: () => this._view().facing(),

            locusOf: frame => this._handLocusOf ? this._handLocusOf(frame) : this._stateOf(frame).locus,

            detents: { paper: true, poles: true },
            capture: ({ pointerId, frame }) => {
                captured = pointerId
                try { canvas.setPointerCapture?.(pointerId) } catch {  }
                damping = controls.enableDamping
                controls.enableDamping = false
                return scheduler.defer(frame)
            },
            release: ({ pointerId }) => {
                if (captured === pointerId) {
                    try { canvas.releasePointerCapture?.(pointerId) } catch {  }
                    captured = null
                }
                if (damping !== null) { controls.enableDamping = damping; damping = null }
            },
            setControls: enabled => { controls.enabled = enabled },
            controlsEnabled: () => controls.enabled,
            onReadout: line => {
                this.lastReadout = line
                if (line.outcome === 'accepted') {
                    this._lastRefusal = null
                    this._ghost = null
                } else if (line.outcome && this._handle?.grabbed) {
                    this._lastRefusal = { point: line.point, text: line.outcome }
                }
                this.requestRender()
            },
        })

        const shape = cursor => {
            if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor
        }
        const hover = event => {
            if (!this._handRequested) return shape('default')
            if (handle.grabbed) return shape('grabbing')
            if (event.target !== canvas) return shape('default')
            shape(handle.hoveredAt({ x: event.clientX, y: event.clientY }) ? 'grab' : 'default')
        }
        const leave = () => shape('default')
        const down = event => {
            if (!this._handRequested || event.target !== canvas) return
            const answer = handle.pointerDown({ pointerId: event.pointerId, x: event.clientX, y: event.clientY })
            if (!answer.claimed) return
            shape('grabbing')
            event.stopImmediatePropagation()
            event.preventDefault()
            this._lastRefusal = null
            this._ghost = null
            this.requestRender()
        }

        const move = event => {
            if (event.target !== canvas && captured !== event.pointerId) return
            moveGesture(handle, event)
        }
        const end = event => {
            if (captured !== event.pointerId) return
            handle.pointerUp({ pointerId: event.pointerId, x: event.clientX, y: event.clientY })
            if (this._lastRefusal) {
                this._ghost = { ...this._lastRefusal, at: performance.now() }
                this._lastRefusal = null
            }
            hover(event)
            this.requestRender()
        }
        const cancel = event => {
            if (captured !== event.pointerId) return
            handle.pointerCancel({ pointerId: event.pointerId })
            shape('default')
            this.requestRender()
        }
        window.addEventListener('pointerdown', down, { capture: true })
        window.addEventListener('pointermove', move, { capture: true })
        window.addEventListener('pointerup', end, { capture: true })
        window.addEventListener('pointercancel', cancel, { capture: true })
        canvas.addEventListener('pointermove', hover)
        canvas.addEventListener('pointerleave', leave)
        canvas.addEventListener('lostpointercapture', cancel)
        this._handle = {

            get grabbed() { return handle.grabbed },
            cancel: () => {
                if (captured !== null) handle.pointerCancel({ pointerId: captured })
                this._lastRefusal = null
                this._ghost = null
            },
            dispose: () => {
                window.removeEventListener('pointerdown', down, { capture: true })
                window.removeEventListener('pointermove', move, { capture: true })
                window.removeEventListener('pointerup', end, { capture: true })
                window.removeEventListener('pointercancel', cancel, { capture: true })
                canvas.removeEventListener('pointermove', hover)
                canvas.removeEventListener('pointerleave', leave)
                canvas.removeEventListener('lostpointercapture', cancel)
                shape('')
                handle.dispose()
            },
        }
    }

    attachHand({ locusOf = null } = {}) {
        this._handLocusOf = locusOf
        this._handRequested = true
        this._ensureHandle()
        return () => {
            this._handRequested = false
            this._handLocusOf = null
            this._handle?.dispose()
            this._handle = null
            this._pinCandidates = []
            this._heldFrame = null
            this._lastRefusal = null
            this._ghost = null
        }
    }

    _ensureScheduler() {
        if (this.scheduler) return
        this.scheduler = createScheduler(metaRoot(), {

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

                traceGeometry: this._caps?.traceGeometry ?? true,
                traceMax: this._caps?.traceMax,
            },

            onShout: (sourceName, msg, payload) => {
                this._onShout?.(sourceName, msg, payload)
            },

            onHandInput: (slot) => this._onHandInput?.(slot),

            ...labInputs(this._law),
        })
        this.focus.bind(this.scheduler)

        this._overlay ||= createOverlay({ onResize: () => this.requestRender(), space: this.stage.space, canvas: this.stage.canvas })

        this.stage.attachOverlay(() => this._overlay?.canvas ?? null)
        if (this._handRequested) this._ensureHandle()
        this.compositor = createCompositor(this.scheduler,
            this.stage,
            {
                focus: this.focus,
                onBeat: (beat) => this.onBeat?.(beat),
                createHead: (parent) => new Render.Head(parent),
                createShapist: (parent) => new Render.Shape(parent, {
                    layerMethod: 'renderOrder',
                    polygonOffset: { factor: -0.1, units: -1 }
                }),
                createText: () => new Render.Text(),
                frameMs: this.renderLoop.frameInterval,
                controls: this.stage.controls,
            }
        )

        this.scheduler.root._onSeatChange = () => this.compositor?.verifyHold()

        this.stage.head.hide()

    }

    onFrame(t) {
        this._renderRequested = false
        let controlsChanged = false
        const now = performance.now()
        const walking = !!this.scheduler && !this.scheduler.done

        if (this.compositor) {
            try {
                this.compositor.advance(t)
            } catch (error) {
                console.error('Compositor advance error:', error)
            }

            if (this._disposed) return
            controlsChanged = this.stage.controls.update()
            this.stage.renderer.render(this.stage.scene, this.stage.camera)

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

        this._lastView = this.viewSnapshot({ frame: ++this._frameSeq, time: t })

        try {
            this._drawPins()
        } catch (error) {
            console.error('overlay draw error:', error)
        }

        const verdict = hatchVerdict({
            now,
            present: !!this.compositor,
            mine: this._hatchMine,
            walking,
            changedAt: this._lastReflectChange,
            lastHatchAt: this._lastHatchAt,
            firstDrawAt: this._firstDrawAt,
        })

        if (this._snapOwed) {
            if (!this.stage.hatching) {
                this._snapOwed = false
                this.hatch()
            }
        } else if (verdict.reason) {
            this.hatch()
        }

        const recording = !!this.stage.recorder?.isRecording
        const controlsSettling = now < this._controlsActiveUntil

        this._keepRendering = (walking && !this.compositor?.held) || recording || controlsChanged || controlsSettling
            || verdict.owed || this._snapOwed || this.stage.hatching || !!this._ghost

        this._sayProgress(now)

        if (!this._disposed && this._viewFan.size > 0) {
            try {
                this._viewFan.notify(Object.freeze({ view: this._lastView }))
            } catch (error) {
                console.error('view observer error:', error)
            }
        }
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
        const pending = this.stage.hatch(this.bridge, () => this.lendCut?.() ?? null)
        if (!joining) this._lastHatchAt = performance.now()
        return pending
    }

    snap() {
        this._snapOwed = true
        this.requestRender()
        return this.stage.picture()
    }

    reflectChanged() {
        this._lastReflectChange = performance.now()
        this.requestRender()
    }

    scrub(to) {
        if (this._disposed || !this.compositor) return false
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

    upsertAmbient(key, displayName, code, { hatch = true, vocab = null, nodes = null, vocabNodes = null, fresh = false, choices, preparePlay } = {}) {
        try {

            let instructions = nodes
            if (!instructions) {
                this._parseMemo ??= new Map()
                const held = this._parseMemo.get(key)
                instructions = reparseProgram(code, held?.text ?? null, held?.ast ?? null)
                this._parseMemo.set(key, { text: code, ast: instructions })
            }
            this._ensureScheduler()

            if (fresh) this.compositor?.beginPlay()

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
            const seat = this.scheduler.withSlice(this.compositor?.budgetMs ?? 4, () =>
                this.scheduler.hotSwapChild(key, {
                    name: displayName,
                    code: { ast: instructions, functions: ns?.functions ?? null },
                    style: { color: this.color },
                    env: ns?.userspace?.size ? { userspace: ns.userspace } : null
                }, { fresh, choices, deferStart: fresh && !!preparePlay }))

            if (seat !== before) this._hintsRevealed = false

            if (hatch) this._hatchMine = true
            this._seatFaults?.delete(key)

            if (before && seat === before) {
                return { success: true, commandCount: sumCounts(seat) }
            }

            if (fresh && preparePlay && seat) preparePlay()
            this.compositor.flush()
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
        this._hatchMine = !!open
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

        if (this.scheduler.root.children.size === 0) {
            this._handle?.dispose()
            this._handle = null
            this._lastRefusal = null
            this._ghost = null
            this.compositor.dispose()
            this.compositor = null
            this.scheduler = null
            this.focus.bind(null)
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
        if (this.scheduler) {
            this._handle?.dispose()
            this._handle = null
            this._lastRefusal = null
            this._hintsRevealed = false
            this._ghost = null

            for (const name of [...this.scheduler.root.children.keys()]) {
                this.scheduler.removeChild(name)
            }
            this.compositor.dispose()
            this.compositor = null
            this.scheduler = null
            this.focus.bind(null)
        }

        this.focus.light = {}
        this._hatchMine = true

        this._lastReflectChange = performance.now()
        this._lastHatchAt = 0
        this._firstDrawAt = 0

        this.stage.head.show()
        this.stage.head.reset()
        this.renderstate.snapshot = { save: false }
        this.renderstate.meta = { state: null, message: null, commands: [], diagnostics: [] }
        this.renderLoop.requestRestart()
    }
}
