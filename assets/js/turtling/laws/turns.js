
export function linkTurns(scope, [target, ...drivers], weights) {
    const local = frame => frame?.parent === scope && scope.children.get(frame.name) === frame &&
        !frame.installation && !frame.isAmbient && (!frame.isPlace || frame.runIncarnation > 0)
    if (!local(target) || drivers.some(f => f !== scope && !local(f)))
        return 'a turn equation needs a local drawing and inputs from its siblings or immediate parent'
    if (drivers.length !== weights.length || !weights.every(Number.isFinite)) return 'a turn ratio must be finite'
    const row = new Map()
    drivers.forEach((f, i) => row.set(f, (row.get(f) ?? 0) + weights[i]))
    for (const k of row.values()) if (!Number.isFinite(k)) return 'a turn ratio must be finite'
    const rows = new Map(scope.turnLinks).set(target, row)
    const ordered = new Map(), pending = new Set()
    function visit(f) {
        if (!rows.has(f) || ordered.has(f)) return true
        if (pending.has(f)) return false
        pending.add(f)
        for (const input of rows.get(f).keys()) if (!visit(input)) return false
        pending.delete(f)
        ordered.set(f, rows.get(f))
        return true
    }
    for (const f of rows.keys()) if (!visit(f)) return 'turn equations form a cycle; leave one input free to drive it'
    scope.turnLinks = ordered
    return null
}

export function hasTurns(frame) {
    if (!frame.turnLinks && !frame.parent?.turnLinks) return false
    if (frame.parent?.turnLinks?.has(frame)) return true
    for (const scope of [frame, frame.parent]) {
        if (scope?.turnLinks) for (const row of scope.turnLinks.values()) if (row.has(frame)) return true
    }
    return false
}

export function turnRatios(driver) {
    const ratios = new Map([[driver, 1]])
    function propagate(scope) {
        if (!scope?.turnLinks) return
        for (const [f, row] of scope.turnLinks) {
            let ratio = 0
            for (const [input, k] of row) ratio += k * (ratios.get(input) ?? 0)
            if (ratio !== 0) ratios.set(f, ratio)
        }
    }
    propagate(driver.parent)
    for (const frame of ratios.keys()) propagate(frame)
    ratios.delete(driver)
    return ratios
}
