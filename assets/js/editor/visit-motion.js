const clamp = (value, end) => Math.max(0, Math.min(end, value))
const threshold = 6

function sample(raw, end) {
    const position = clamp(raw, end)
    const index = Math.round(position)
    const resistance = .32 * Math.tanh((raw - position) * .75)
    return { index, offset: position - index + resistance }
}

export function visitDrag({ visitIndex, visitCount }, hit, time) {
    const spacing = Math.max(1, Math.min(18, 180 / visitCount))
    const end = visitCount - 1
    let vertical, position = null, distance = 0, speed = 0

    return {
        move(dx, dy, now) {
            if (vertical == null) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return null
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
            const steps = hit != null ? delta / spacing : Math.abs(delta) < threshold ? delta / (2 * threshold)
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
    let time, rest = 0
    return (distance, mode, now, { visitIndex, visitCount }, hit) => {
        if (now - time >= 180 || distance * rest < 0) rest = 0
        time = now
        rest += Math.sign(distance) * (mode ? 36 : Math.min(Math.abs(distance), 36))
        const step = Math.trunc(rest / 36)
        if (!step) return null
        rest -= step * 36
        const start = visitIndex ?? hit ?? (step > 0 ? -1 : visitCount)
        return clamp(start + step, visitCount - 1)
    }
}
