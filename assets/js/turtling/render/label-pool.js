import { colorAlpha, colorToThreeHex } from '../color_ink.js'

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

            text.sync(() => { if (!disposed && text.visible) requestRender?.() })
        },

        rewrite() {
            live = 0
        },

        trim() {
            for (let i = live; i < pool.length; i++) pool[i].visible = false
        },

        hide() {
            for (let i = 0; i < live; i++) pool[i].visible = false
            live = 0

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
            for (const text of pool) {
                text.removeFromParent?.()
                disposeText(text)
            }
            pool.length = 0
            live = 0
        },
    }

    return labels

    function grow() {
        const text = make()
        text._label = true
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
