import { colorAlpha, colorToThreeHex } from '../color_ink.js'
import { prepareLabelLight } from './label-material.js'

export function createLabelPool(group, opts = {}) {
    const make = opts.createText
    const font = opts.font || null

    const freeCap = opts.freeCap ?? 64
    const pool = []
    let live = 0
    let disposed = false

    const labels = {
        get size() { return pool.length },
        get live() { return live },

        write(event, requestRender) {
            if (disposed) return
            const text = pool[live] ?? grow()
            live++
            text.visible = true
            text.text = event.text
            text.fontSize = event.textSize
            text.textAlign = 'center'
            text.anchorX = 'center'
            text.anchorY = '45%'
            if (font) text.font = font
            text.position.set(event.position[0], event.position[1], event.position[2])
            text.quaternion.copy(event.rotation)
            text.color = colorToThreeHex(event.color) ?? event.color
            text.fillOpacity = colorAlpha(event.color)
            opts.light?.bind(text, event)

            text.sync(() => { if (!disposed && text.visible) requestRender?.() })
        },

        rewrite() {
            retire(false)
        },

        trim() {
            for (let i = live; i < pool.length; i++) pool[i].visible = false
        },

        hide() {
            retire(true)

            if (pool.length > freeCap) {
                for (const text of pool.splice(freeCap)) {
                    text.removeFromParent?.()
                    disposeText(text)
                }
            }
        },

        dispose() {
            if (disposed) return
            disposed = true
            retire(false)
            for (const text of pool) {
                text.removeFromParent?.()
                disposeText(text)
            }
            pool.length = 0
        },
    }

    return labels

    function retire(hide) {
        if (hide || opts.light) for (let i = 0; i < live; i++) {
            opts.light?.release(pool[i])
            if (hide) pool[i].visible = false
        }
        live = 0
    }
    function grow() {
        const text = make()
        text._label = true
        if (opts.light) text._labelLight = prepareLabelLight(text)
        group.add(text)
        pool.push(text)
        return text
    }

    function disposeText(text) {
        const material = text.material
        if (Array.isArray(material)) {
            for (const m of material) m.dispose?.()
        } else {
            material?.dispose?.()
        }
        text.dispose?.()
    }
}
