const NAMES = {
    running: 'Pause',
    paused: 'Play',
    finished: 'Replay from beginning',
    fault: 'Execution stopped. Replay from beginning',
}

const PLAY = {
    running: { method: 'pause', permission: 'hold' },
    paused: { method: 'resume', permission: 'resume' },
    finished: { method: 'replay', permission: 'replay' },
    fault: { method: 'replay', permission: 'replay' },
}

function offer(r, permission, method, verb) {
    if (!r?.can || r.can[permission] !== true) return null
    if (typeof r[method] !== 'function') return null
    return { verb, method, permission, key: r.key ?? null }
}

export function controlsOf(reading) {
    if (!reading) return { toggle: null, restart: null, name: NAMES.running }
    const phase = reading.phase
    const plan = PLAY[phase] ?? PLAY.fault
    const name = NAMES[phase] ?? NAMES.fault
    const frozenPlay = phase === 'paused' && reading.authority === 'frozen' &&
        reading.can?.resume !== true && reading.can?.replay === true && typeof reading.rewind === 'function'
    const toggle = frozenPlay
        ? offer(reading, 'replay', 'rewind', name)
        : offer(reading, plan.permission, plan.method, name)
    const restartMethod = typeof reading.rewind === 'function' ? 'rewind' : 'replay'
    return {
        toggle,
        restart: offer(reading, 'replay', restartMethod, 'Restart from beginning'),
        name,
    }
}

export function moonControlsOf(reading) {
    const comparing = reading?.moon?.comparing === true
    const dirty = reading?.dirty === true || comparing
    const count = reading?.moon?.count ?? 0
    const hasBaseline = reading?.baseline != null
    const hasMoon = count > 0 || comparing || hasBaseline
    const hoverMs = Number.isFinite(reading?.moon?.hoverMs) ? reading.moon.hoverMs : null
    const paused = reading?.phase === 'paused'
    const mayRevert = paused && dirty && typeof reading?.revert === 'function'
    const mayClear = paused && !dirty && hasMoon && typeof reading?.clearBaseline === 'function'
    return {
        comparing,
        dirty,
        hasMoon,
        hoverMs,
        revert: mayRevert
            ? { verb: 'Revert to baseline', method: 'revert', key: reading.key ?? null }
            : null,
        clearReference: mayClear
            ? { verb: 'Clear reference', method: 'clearBaseline', key: reading.key ?? null }
            : null,
    }
}

export function sameVerb(a, b) {
    if (a === undefined || b === undefined) return false
    if (a == null || b == null) return a == null && b == null
    return a.method === b.method && a.verb === b.verb &&
        a.permission === b.permission && a.key === b.key
}
