import { createArena } from "../kernel/arena.js"
import { CLIENT_SPACE } from "./laws/handle.js"
import { surfaceOf, surfaceOfCanvas, observeSurface, contentRectOf } from "./viewport.js"

const Z_ABOVE_CANVAS = 2

export function overlayMountFor(surface, doc = globalThis.document) {
    const parent = surface?.parentElement ?? null
    return parent?.querySelector?.('[data-turtle-overlay]') ?? parent ?? doc.body
}

export function createOverlay({ onResize, space = CLIENT_SPACE, canvas: surface = null } = {}) {
    if (space !== CLIENT_SPACE) throw new Error(`overlay: no placement for space "${space}"`)
    const host = globalThis
    const arena = createArena()
    const layer = document.createElement('canvas')
    Object.assign(layer.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        pointerEvents: 'none',
        zIndex: String(Z_ABOVE_CANVAS),
    })
    layer.setAttribute('aria-hidden', 'true')

    const mount = overlayMountFor(surface)
    mount.appendChild(layer)
    arena.add(() => layer.remove())

    let anchored = false
    const ensureMounted = () => {
        if (!layer.isConnected) {
            overlayMountFor(surface).appendChild(layer)
            anchored = false
        }
    }

    const ctx = layer.getContext('2d')
    let dpr = 1
    let width = 0
    let height = 0

    let bounds = { left: 0, top: 0, right: 0, bottom: 0 }

    function applyTransform() {
        ctx.setTransform(dpr, 0, 0, dpr, -(bounds.left || 0) * dpr, -(bounds.top || 0) * dpr)
    }

    function readSurface() {
        return surface
            ? surfaceOfCanvas(surface, { host })
            : surfaceOf({ rect: null, dpr: host.devicePixelRatio, fallback: { width: host.innerWidth, height: host.innerHeight } })
    }

    function base() {
        const parent = layer.offsetParent
        if (!parent) return { left: 0, top: 0 }
        const rect = parent.getBoundingClientRect()
        const style = getComputedStyle(parent)

        return {
            left: rect.left + (parseFloat(style.borderLeftWidth) || 0) - (parent.scrollLeft || 0),
            top: rect.top + (parseFloat(style.borderTopWidth) || 0) - (parent.scrollTop || 0),
        }
    }

    function place(box) {
        const from = base()
        const left = `${box.left - from.left}px`
        const top = `${box.top - from.top}px`
        if (layer.style.left !== left) layer.style.left = left
        if (layer.style.top !== top) layer.style.top = top
    }

    function resize() {
        if (!arena.alive) return
        const next = readSurface()
        if (!next) return

        if (next.collapsed) {
            dpr = next.dpr
            width = 0
            height = 0
            layer.style.width = "0px"
            layer.style.height = "0px"
            if (next.client) place(next.client)
            bounds = { left: next.left, top: next.top, right: next.left, bottom: next.top }
            anchored = true
            return
        }

        if (next.transformed && next.client) {
            dpr = next.dpr
            width = next.client.width
            height = next.client.height
            place(next.client)
            layer.style.width = `${width}px`
            layer.style.height = `${height}px`
        } else {
            dpr = next.dpr
            width = next.width
            height = next.height
            place(next.client ?? next)
            layer.style.width = `${width}px`
            layer.style.height = `${height}px`
        }

        const bitmap = [Math.max(1, Math.floor(width * dpr)), Math.max(1, Math.floor(height * dpr))]
        if (layer.width !== bitmap[0]) layer.width = bitmap[0]
        if (layer.height !== bitmap[1]) layer.height = bitmap[1]

        anchor()
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'

        onResize?.()
    }

    function anchor() {
        if (surface) {
            const rect = contentRectOf(surface)

            const at = rect?.supported === false ? rect.visual : rect
            if (at && Number.isFinite(at.left)) place(at)
        }
        const box = layer.getBoundingClientRect()
        bounds = { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
        anchored = true
        applyTransform()
    }

    arena.add(observeSurface(layer, resize))
    if (surface) arena.add(observeSurface(surface, resize))

    const onScroll = () => resize()
    if (host.document) arena.on(host.document, 'scroll', onScroll, { capture: true, passive: true })
    if (typeof host.addEventListener === 'function') arena.on(host, 'resize', onScroll, { passive: true })
    resize()

    return {
        get ctx() { return ctx },

        get canvas() { return layer },
        get width() { return width },
        get height() { return height },

        get left() { return bounds.left },
        get top() { return bounds.top },
        get right() { return bounds.right },
        get bottom() { return bounds.bottom },
        begin() {
            ensureMounted()
            ctx.setTransform(1, 0, 0, 1, 0, 0)
            ctx.clearRect(0, 0, layer.width, layer.height)
            if (!anchored) anchor()
            else applyTransform()
        },
        dispose() {
            arena.destroy()
        },
    }
}
