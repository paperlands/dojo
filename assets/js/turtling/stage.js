import {
    MOUSE,
    PerspectiveCamera,
    Raycaster,
    Scene,
    TOUCH,
    Vector2,
    Vector3,
    WebGLRenderer,
} from '../utils/three-entry.js'
import { DojoOrbitControls, normalizeInput } from './orbit.js'
import Render from "./render/index.js"
import { createMaterialCache } from "./render/line/material-cache.js"
import { surfaceOfCanvas, observeSurface, contentRectOf, projectClient } from "./viewport.js"
import { applyViewCommand, DESK_DISTANCE } from "./camera_command.js"
import { createViewSnapshot, worldToViewOf, renderViewPass } from "./view_snapshot.js"

import { SE3, AXIS_Z } from "./se3.js"
import { CLIENT_SPACE } from "./laws/handle.js"
import { fitPose } from "./laws/fit.js"

import { createArena } from "../kernel/arena.js"
import { createCapture, copyBody, copyLayers, copyValue, makeSurface } from "./capture.js"
export function createStage(canvas, bridge, instruments = {}, input = null) {
    const arena = createArena()

    const policy = normalizeInput(input)
    const ctx = canvas.getContext("webgl2") ?? canvas.getContext("webgl")

    const materials = createMaterialCache()

    const scene = new Scene()

    let surface = surfaceOfCanvas(canvas)
    let measuredSurface = surface

    let applied = null
    const aspect = surface && surface.width > 0 && surface.height > 0 ? surface.width / surface.height : 1
    const camera = new PerspectiveCamera(60, aspect, 0.1, 10000000)
    camera.lookAt(0, 0, 0)
    camera.position.set(0, 0, DESK_DISTANCE)
    camera.updateProjectionMatrix()

    const controls = new DojoOrbitControls(camera, canvas, policy)
    controls.target.set(0, 0, 0)
    controls.mouseButtons = {
        RIGHT: MOUSE.ROTATE,
        MIDDLE: MOUSE.DOLLY,
        LEFT: MOUSE.PAN
    }
    controls.touches = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE }
    controls.enableDamping = true
    controls.dampingFactor = 0.2
    controls.update()

    controls.zoomToCursor = true

    let viewOffset = SE3.identity()
    const onTwist = ({ angle }) => {

        viewOffset = SE3.rotateLocal(viewOffset, AXIS_Z, angle * 180 / Math.PI)
        stage.requestRender?.()
    }

    const renderer = new WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true
    })

    renderer.sortObjects = false
    applySurface()

    let recorder = null
    let recorderResolved = false
    let videoCommand = Promise.resolve()
    function getRecorder() {
        if (recorderResolved) return recorder
        if (typeof instruments.recorder !== "function") {
            recorderResolved = true
            return null
        }
        recorder = instruments.recorder(canvas) ?? null
        recorderResolved = true
        return recorder
    }

    const head = new Render.Head(scene)

    function applySurface() {
        const next = surfaceOfCanvas(canvas)
        measuredSurface = next
        if (!next) return

        if (next.collapsed) return

        const echoed = !!applied && !next.collapsed && !next.transformed
            && next.dpr === applied.dpr
            && (next.width > applied.boxWidth + 1 || next.height > applied.boxHeight + 1)
            && Math.abs(next.width - applied.bufferWidth) < 1
            && Math.abs(next.height - applied.bufferHeight) < 1

        surface = echoed
            ? { ...next, width: applied.boxWidth, height: applied.boxHeight }
            : next
        measuredSurface = surface
        camera.aspect = surface.width / surface.height
        camera.updateProjectionMatrix()
        renderer.setPixelRatio(surface.dpr)

        renderer.setSize(surface.width, surface.height, surface.windowed || echoed)
        applied = {
            boxWidth: surface.width, boxHeight: surface.height, dpr: surface.dpr,
            bufferWidth: canvas.width, bufferHeight: canvas.height,
        }

        materials.updateResolution(surface.width, surface.height)
    }
    const onResize = () => {
        applySurface()
        stage.requestRender?.()
    }

    const stopSurface = observeSurface(canvas, onResize)

    const caps = createCapture()
    let disposed = false

    arena.add(() => renderer.dispose())
    arena.add(() => head.dispose())
    arena.add(() => materials.dispose())
    arena.add(() => controls.dispose())
    arena.on(controls, 'twist', onTwist)
    arena.add(stopSurface)
    arena.add(() => {
        if (recorderResolved) recorder?.destroy?.()
    })
    arena.add(() => caps.close())

    let overlayOf = () => null

    const _project = new Vector3()
    const _ndc = new Vector2()
    const _raycaster = new Raycaster()
    const _facing = new Vector3()
    const passCamera = new PerspectiveCamera()

    const stage = {
        canvas,

        space: CLIENT_SPACE,
        ctx,
        scene,
        camera,
        renderer,
        controls,

        contentRect() {
            return contentRectOf(canvas)
        },

        project(world, rect = contentRectOf(canvas)) {
            _project.set(world[0], world[1], world[2]).project(camera)
            if (_project.z > 1) return null

            return projectClient(rect, _project.x, _project.y)
        },

        async command(payload) {
            if (disposed) return
            const name = payload?.[0]
            if (name === "fit") {
                const framed = stage.fitTargets?.()
                if (framed?.bounds) stage.fitTo(framed.bounds, { dir: framed.dir })
            } else if (!applyViewCommand({
                camera,
                controls,
                level() { viewOffset = SE3.identity() },
            }, name)) {
                if (name === "record" || name === "endrecord") {
                    videoCommand = videoCommand.then(async () => {
                        if (disposed) return
                        if (name === "record") {
                            const rec = getRecorder()
                            if (rec) await rec.startRecording()
                        } else {
                            const video = recorder ? await recorder.stopRecording() : null
                            if (video && !disposed) bridge.pub(["saveRecord", { snapshot: video.blob, type: "video" }])
                        }
                    }).catch(err => console.error(`${name} failed:`, err))
                    await videoCommand
                }
            }
            stage.requestRender?.()
        },

        fitTargets: null,
        fitTo(bounds, { dir = null, margin = 1.12 } = {}) {
            const pose = fitPose(bounds, {
                dir: dir ?? undefined,
                fovDeg: camera.fov,
                aspect: camera.aspect,
                floor: controls.dollyStandoff,
                margin,
            })
            if (!pose) return null
            camera.position.set(pose.position[0], pose.position[1], pose.position[2])
            controls.target.set(pose.target[0], pose.target[1], pose.target[2])
            camera.updateProjectionMatrix?.()
            controls.update()
            stage.requestRender?.()
            return pose
        },

        facing() {
            camera.getWorldDirection(_facing)
            return [_facing.x, _facing.y, _facing.z]
        },

        unproject(clientX, clientY, rect = contentRectOf(canvas)) {
            if (!rect.width || !rect.height) return null
            const nx = ((clientX - rect.left) / rect.width) * 2 - 1
            const ny = -((clientY - rect.top) / rect.height) * 2 + 1
            if (nx < -1 || nx > 1 || ny < -1 || ny > 1) return null
            _raycaster.setFromCamera(_ndc.set(nx, ny), camera)
            const { origin, direction } = _raycaster.ray
            return { origin: [origin.x, origin.y, origin.z], direction: [direction.x, direction.y, direction.z] }
        },

        viewSnapshot({ reframe = null, frame = null, time = null } = {}) {
            const measured = measuredSurface
            const status = canvas.isConnected !== true || !measured || measured.windowed ? 'unavailable'
                : measured.transformed ? 'transformed'
                : measured.collapsed ? 'collapsed' : 'ready'
            if (frame === null) camera.updateMatrixWorld()
            return createViewSnapshot({
                status, reason: status === 'transformed' ? 'transformed' : null,
                frame, time,
                width: surface?.width ?? 0,
                height: surface?.height ?? 0,
                dpr: surface?.dpr ?? 1,
                worldToView: worldToViewOf(camera, reframe),
                projection: camera.projectionMatrix,
            })
        },

        attachOverlay(fn) { overlayOf = fn ?? (() => null) },
        markLayers: () => [overlayOf()].filter(Boolean),

        head,
        get recorder() { return recorder },

        materials,

        renderstate: {

            snapshot: { save: false },

            meta: { state: null, message: null, commands: [], diagnostics: [] }
        },

        viewOffset: () => viewOffset,

        render() {
            const scaleFactor = camera.position.distanceTo(head.position()) / 250
            head.scale(scaleFactor)
            controls.update()
            renderer.render(scene, camera)
        },

        renderView(view, { scene: targetScene = scene, renderTarget, clear = true } = {}) {
            if (disposed) return false
            return renderViewPass(renderer, targetScene, view, {
                camera: passCamera,
                materials,
                surface,
                renderTarget,
                clear,
            })
        },

        get hatching() { return caps.hatching },

        picture() { return caps.picture() },

        hatch(bridge, lend) {
            if (disposed) return Promise.resolve(null)
            if (caps.hatching) return caps.active().promise
            const which = caps.reserve()
            let cut
            try {
                const lent = lend?.() ?? null
                const body = lent?.body ? copyBody(lent.body) : null
                const layers = copyLayers(stage.markLayers(), makeSurface)
                if (!body || !lent?.claim || layers == null) {
                    caps.fail(which)
                    return which.promise
                }
                cut = {
                    body,
                    claim: lent.claim,
                    save: copyValue(stage.renderstate.snapshot ?? { save: false }),
                    width: canvas.width,
                    height: canvas.height,
                    layers,
                }
            } catch {
                caps.fail(which)
                return which.promise
            }
            which.cut = cut
            if (cut.save?.save) stage.renderstate.snapshot = { save: false }
            const { width, height, layers, save, body } = cut

            let sync = null
            let buf = null

            const abandon = () => {
                const held = buf
                buf = null
                if (sync) { try { ctx.deleteSync(sync) } catch {} sync = null }
                if (held) { try { ctx.deleteBuffer(held) } catch {} }
                caps.fail(which)
            }

            const finish = (pixels) => {
                queueMicrotask(async () => {
                    try {
                        if (disposed) { caps.fail(which); return }
                        const rec = getRecorder()
                        const result = rec
                            ? await rec.takeSnapshot({
                                pixels, width, height, layers, full: !!save?.save,
                            })
                            : null
                        if (!result) { caps.fail(which); return }
                        if (disposed) { caps.fail(which); return }
                        if (save?.save) {
                            bridge.pub(["saveRecord", {
                                snapshot: result.full,
                                type: "image",
                                title: save.title ?? null,
                            }])

                            if (disposed) { caps.fail(which); return }
                        }
                        const path = result.trimmed ?? result.full ?? null
                        bridge.pub(["hatchTurtle", { body, path, claim: cut.claim }])
                        caps.finish(which, path)
                    } catch {
                        caps.fail(which)
                    }
                })
            }

            const poll = () => {
                try {
                    if (disposed || ctx.isContextLost()) {
                        if (!ctx.isContextLost()) abandon()
                        else caps.fail(which)
                        return
                    }
                    const status = ctx.clientWaitSync(sync, 0, 0)
                    if (status === ctx.TIMEOUT_EXPIRED) { setTimeout(poll, 8); return }
                    ctx.deleteSync(sync)
                    sync = null
                    if (status === ctx.WAIT_FAILED) { abandon(); return }
                    const pixels = new Uint8Array(width * height * 4)
                    ctx.bindBuffer(ctx.PIXEL_PACK_BUFFER, buf)
                    ctx.getBufferSubData(ctx.PIXEL_PACK_BUFFER, 0, pixels)
                    ctx.bindBuffer(ctx.PIXEL_PACK_BUFFER, null)
                    ctx.deleteBuffer(buf)
                    buf = null
                    finish(pixels)
                } catch {
                    abandon()
                }
            }

            const read = () => {
                const big = Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
                if (!big || ctx.isContextLost()) { abandon(); return }
                const bytes = width * height * 4

                if (typeof ctx.fenceSync !== "function") {
                    const pixels = new Uint8Array(bytes)
                    ctx.readPixels(0, 0, width, height, ctx.RGBA, ctx.UNSIGNED_BYTE, pixels)
                    finish(pixels)
                    return
                }
                buf = ctx.createBuffer()
                if (!buf) { abandon(); return }
                ctx.bindBuffer(ctx.PIXEL_PACK_BUFFER, buf)
                ctx.bufferData(ctx.PIXEL_PACK_BUFFER, bytes, ctx.STREAM_READ)

                if (ctx.getBufferParameter(ctx.PIXEL_PACK_BUFFER, ctx.BUFFER_SIZE) !== bytes) {
                    abandon()
                    return
                }
                ctx.readPixels(0, 0, width, height, ctx.RGBA, ctx.UNSIGNED_BYTE, 0)
                ctx.bindBuffer(ctx.PIXEL_PACK_BUFFER, null)
                sync = ctx.fenceSync(ctx.SYNC_GPU_COMMANDS_COMPLETE, 0)
                if (!sync) { abandon(); return }
                ctx.flush()
                setTimeout(poll, 0)
            }

            try { read() } catch { abandon() }
            return which.promise
        },

        dispose() {
            disposed = true
            arena.destroy()
        }
    }

    return stage
}
