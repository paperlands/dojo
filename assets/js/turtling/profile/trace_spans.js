export function startFrameTrace(turtle, clock = performance) {
    const undo = []
    const wrap = (target, method, phase) => {
        const run = target?.[method]
        if (typeof run !== 'function') return
        const own = Object.getOwnPropertyDescriptor(target, method)
        const name = `dojo.${phase}`
        const traced = function (...args) {
            const start = clock.now()
            try {
                return run.apply(this, args)
            } finally {
                clock.measure(name, { start, end: clock.now() })
                clock.clearMeasures(name)
            }
        }
        target[method] = traced
        undo.push(() => {
            if (target[method] !== traced) return
            if (own) Object.defineProperty(target, method, own)
            else delete target[method]
        })
    }
    wrap(turtle, 'onFrame', 'frame')
    wrap(turtle.compositor, 'advance', 'scheduler')
    wrap(turtle, '_renderCompositorFrame', 'ink-submit')
    wrap(turtle, 'viewSnapshot', 'view')
    wrap(turtle, '_drawPins', 'pins')
    wrap(turtle.compositor, 'prepareCueScene', 'cue-scene')
    wrap(turtle, '_drawCues', 'cue-draw')
    return () => { while (undo.length) undo.pop()() }
}
