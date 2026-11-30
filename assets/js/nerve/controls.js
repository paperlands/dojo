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
    return {
        toggle: offer(reading, plan.permission, plan.method, NAMES[phase] ?? NAMES.fault),
        restart: offer(reading, 'replay', 'replay', 'Restart from beginning'),
        name: NAMES[phase] ?? NAMES.fault,
    }
}

export function sameVerb(a, b) {
    if (a === undefined || b === undefined) return false
    if (a == null || b == null) return a == null && b == null
    return a.method === b.method && a.verb === b.verb &&
        a.permission === b.permission && a.key === b.key
}
