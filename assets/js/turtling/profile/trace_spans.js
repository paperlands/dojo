export function startFrameTrace(turtle, clock = performance) {
    return instrument(turtle, (run, phase) => {
        const name = `dojo.${phase}`
        return function (...args) {
            const start = clock.now()
            try {
                return run.apply(this, args)
            } finally {
                clock.measure(name, { start, end: clock.now() })
                clock.clearMeasures(name)
            }
        }
    })
}

export function captureFrames(turtle, now = () => performance.now()) {
    const ring = new Array(120)
    let total = 0, frame = null, snapshot
    let scheduler = turtle.scheduler, root = scheduler?.root
    const current = () => turtle && turtle.scheduler === scheduler && scheduler?.root === root
    function stop() {
        undo()
        turtle = scheduler = root = null
    }
    const undo = instrument(turtle, (run, phase) => function (...args) {
        const parent = frame
        if (phase === 'frame') {
            if (!current()) {
                stop()
                return run.apply(this, args)
            }
            if (parent) parent.nested = true
            frame = { previous: turtle._frameSeq, at: now(), spans: {} }
        }
        if (!frame) return run.apply(this, args)
        const start = phase === 'frame' ? frame.at : now()
        try {
            return run.apply(this, args)
        } finally {
            const duration = now() - start
            if (phase !== 'frame') {
                frame.spans[phase] = (frame.spans[phase] ?? 0) + duration
            } else {
                const done = frame
                frame = parent
                if (!current()) stop()
                else {
                    const id = turtle._frameSeq
                    snapshot = null
                    ring[total++ % ring.length] = Object.freeze({
                        id: !done.nested && Number.isFinite(id) && id > done.previous ? id : null,
                        at: start, duration, spans: Object.freeze(done.spans),
                    })
                }
            }
        }
    })
    return {
        stop,
        read() {
            if (snapshot) return snapshot
            const recent = []
            for (let i = total - 1; i >= Math.max(0, total - ring.length); i--) recent.push(ring[i % ring.length])
            return snapshot = Object.freeze({ total, recent: Object.freeze(recent) })
        },
    }
}

function instrument(turtle, trace) {
    const undo = []
    const wrap = (target, method, phase) => {
        const run = target?.[method]
        if (typeof run !== 'function') return
        const own = Object.getOwnPropertyDescriptor(target, method)
        const traced = trace(run, phase)
        target[method] = traced
        undo.push(() => {
            if (target[method] !== traced) return
            if (own) Object.defineProperty(target, method, own)
            else delete target[method]
        })
    }
    const stop = () => { while (undo.length) undo.pop()() }
    try {
        wrap(turtle, 'onFrame', 'frame')
        wrap(turtle.compositor, 'advance', 'scheduler')
        wrap(turtle, '_renderCompositorFrame', 'ink-submit')
        wrap(turtle, 'viewSnapshot', 'view')
        wrap(turtle, '_drawPins', 'pins')
        wrap(turtle.compositor, 'prepareCueScene', 'cue-scene')
        wrap(turtle, '_drawCues', 'cue-draw')
    } catch (error) {
        stop()
        throw error
    }
    return stop
}
