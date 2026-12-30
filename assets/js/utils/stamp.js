export function createStamp({ now = Date.now } = {}) {
    let t = -Infinity
    let n = 0

    function stamp() {
        const wall = now()

        if (wall > t) {
            t = wall
            n = 0
        } else {
            n += 1
        }
        return { t, n }
    }

    return { stamp }
}

const hand = createStamp()

export const stamp = () => hand.stamp()

export function compare(a, b) {
    return a.t - b.t || a.n - b.n
}
