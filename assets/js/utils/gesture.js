export const SPAN = 'span'
export const DRIFT = 'drift'
export const TWIST = 'twist'

const TWO_PI = Math.PI * 2

export function wrapAngle(a) {
    while (a > Math.PI) a -= TWO_PI
    while (a < -Math.PI) a += TWO_PI
    return a
}

export function frameOf(a, b) {
    const dx = b.x - a.x
    const dy = b.y - a.y
    return {
        span: Math.sqrt(dx * dx + dy * dy),
        cx: (a.x + b.x) * 0.5,
        cy: (a.y + b.y) * 0.5,
        angle: Math.atan2(dy, dx)
    }
}

export function travelFrom(base, frame) {
    return {
        [SPAN]: Math.abs(frame.span - base.span),
        [DRIFT]: Math.sqrt((frame.cx - base.cx) ** 2 + (frame.cy - base.cy) ** 2),
        [TWIST]: Math.abs(wrapAngle(frame.angle - base.angle)) * frame.span * 0.5
    }
}

export function createArbiter() {
    let base = null
    let channel = null

    return {
        get channel() { return channel },

        begin(frame) {
            base = frame
            channel = null
        },

        decide(frame, slop) {
            if (channel !== null) return channel
            if (base === null || frame === null) return null

            const travel = travelFrom(base, frame)
            let winner = null
            for (const c of [SPAN, DRIFT, TWIST]) {
                if (travel[c] < slop) continue
                if (winner === null || travel[c] > travel[winner]) winner = c
            }
            channel = winner
            return winner
        }
    }
}
