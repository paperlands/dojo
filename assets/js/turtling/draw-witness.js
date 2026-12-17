export function witnessDraw(layers, renderer, draw) {
    let drawn = false
    const restore = []
    try {
        for (const layer of layers) layer.traverseVisible(object => {
            if (!object.geometry || !object.material) return
            const ownBefore = Object.hasOwn(object, 'onBeforeRender')
            const ownAfter = Object.hasOwn(object, 'onAfterRender')
            const before = object.onBeforeRender
            const after = object.onAfterRender
            let calls
            object.onBeforeRender = function (...args) {
                before.apply(this, args)
                calls = renderer.info.render.calls
            }
            object.onAfterRender = function (...args) {
                if (args[4].opacity > 0 && renderer.info.render.calls > calls) drawn = true
                after.apply(this, args)
            }
            restore.push(() => {
                if (ownBefore) object.onBeforeRender = before
                else delete object.onBeforeRender
                if (ownAfter) object.onAfterRender = after
                else delete object.onAfterRender
            })
        })
        draw()
        return drawn
    } finally {
        for (const release of restore) release()
    }
}
