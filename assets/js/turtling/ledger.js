import { report } from "./report.js"

export const MAX_RUN_SEGMENTS = 1_000_000
export const MAX_STAGE_SEGMENTS = 3_000_000
export const MAX_RESIDENCY_STALL_MS = 2000

export function createStock() {
    let resident = 0
    return {
        get resident() { return resident },
        get full() { return resident > MAX_STAGE_SEGMENTS },
        charge(n) { if (n > 0) resident += n },
        release(n) { if (n > 0) resident = Math.max(0, resident - n) },
    }
}

export function createInk() {
    return { resident: 0, run: 0, end: null }
}

export function resetInk(frame, stock) {
    stock.release(frame.ink.resident)
    frame.ink.resident = 0
    frame.ink.end = null
}

export function setResident(frame, stock, n) {
    stock.release(frame.ink.resident)
    frame.ink.resident = n
    stock.charge(n)
}

export function woundInk(ctx, message, span = null) {
    ctx.done = true
    ctx.generator = null
    ctx.error = report({ kind: 'ink', message, span })
    ctx.channel.put({ type: 'error', ...ctx.error, ambientId: ctx.id })
}

export function chargeInk(ctx, value, stock) {
    const ink = ctx.ink
    if (value.type === 'clear') {
        stock.release(ink.resident)
        ink.resident = 0
        return true
    }
    if (value.type !== 'path' || !value.points || value.points.length < 2) return true

    const segs = value.points.length - 1
    ink.resident += segs
    stock.charge(segs)

    if (ink.resident <= MAX_RUN_SEGMENTS) return true

    woundInk(ctx, `this world has drawn more than ${MAX_RUN_SEGMENTS} lines`,
        value.span ?? null)
    return false
}

export function enforceResidency(registry, clock, stock) {
    const total = stock.resident
    if (!stock.full) return total

    const now = clock()
    for (const f of registry.values()) {
        const stall = f.suspension?.kind === 'residency' ? f.suspension : null
        if (!stall) continue
        if (stall.since === null) { stall.since = now; continue }
        if (!f.done && now - stall.since > MAX_RESIDENCY_STALL_MS) {
            woundInk(f, `the world is holding ${total} lines and has no room — this one has been waiting`)
        }
    }
    return total
}
