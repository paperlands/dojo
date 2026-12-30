const clamp = (value, end) => Math.max(0, Math.min(end, value))
const threshold = 6

export function withinGrip(dx, dy) {
    return Math.max(Math.abs(dx), Math.abs(dy)) < threshold
}

export function gripPosition(grip, delta) {
    const { visitIndex, visitCount, walk, origin, entry, restore } = grip
    if (delta === 0 && (!walk || entry || restore)) return grip
    if (!walk) {
        const start = visitIndex ?? (delta > 0 ? -1 : visitCount)
        return { visitIndex: clamp(start + delta, visitCount - 1) }
    }
    const offset = entry && delta > 0 ? delta - 1 : delta
    const walkIndex = clamp(origin + offset, walk.steps.length - 1)
    return { visitIndex: walk.steps[walkIndex].index, walkIndex }
}
function sample(raw, end) {
    const position = clamp(raw, end)
    const index = Math.round(position)
    const resistance = .32 * Math.tanh((raw - position) * .75)
    return { index, offset: position - index + resistance }
}

export function visitDrag({ visitIndex, visitCount }, hit, time, minSpacing = 1) {
    const spacing = Math.max(minSpacing, Math.min(18, 180 / visitCount))
    const end = visitCount - 1
    let vertical, position = null, distance = 0, speed = 0

    return {
        move(dx, dy, now) {
            if (vertical == null) {
                if (withinGrip(dx, dy)) return null
                vertical = Math.abs(dy) > Math.abs(dx)
            }
            const delta = vertical ? dy : dx
            const dt = now - time
            speed = dt > 0 && dt < 90 ? (delta - distance) / dt : 0
            distance = delta
            time = now
            if (hit == null && visitIndex == null && Math.abs(delta) < threshold) {
                position = null
                return { index: null, offset: 0 }
            }
            const origin = hit ?? visitIndex ?? (delta > 0 ? -1 : visitCount)
            const travel = Math.sign(delta) * Math.max(0, Math.abs(delta) - (spacing < 2 * threshold ? threshold : 0))
            const steps = hit != null ? travel / spacing : Math.abs(delta) < threshold ? delta / (2 * threshold)
                : Math.sign(delta) * (.5 + (Math.abs(delta) - threshold) / spacing)
            position = clamp(origin + steps, end)
            return sample(origin + steps, end)
        },
        release(now) {
            if (position == null || Math.abs(speed) <= .4 || now - time >= 60) return null
            const target = clamp(Math.round(position + Math.sign(speed) * Math.min(5, Math.abs(speed) * 85 / spacing)), end)
            const travel = target - position
            if (Math.abs(travel) < .5) return null
            const duration = 115 + 46 * Math.abs(travel)
            return { duration, at: ms => sample(target - travel * (1 - clamp(ms / duration, 1)) ** 3, end) }
        },
    }
}

export function visitWheel() {
    let time, origin, rest = 0
    return (distance, mode, now, { visitIndex, visitCount }, hit) => {
        if (time == null || now - time >= 180 || distance * rest < 0) {
            origin = hit
            rest = 0
        }
        time = now
        rest += Math.sign(distance) * (mode ? 36 : Math.min(Math.abs(distance), 36))
        const step = Math.trunc(rest / 36)
        if (!step) return null
        rest -= step * 36
        const start = origin ?? visitIndex ?? (step > 0 ? -1 : visitCount)
        origin = null
        return clamp(start + step, visitCount - 1)
    }
}
