class Pair {
    constructor(first, second) { this.first = first; this.second = second }
}

export function createRingBuffer(capacity, opts = {}) {
    const lossless = opts.lossless === true
    const buf = new Array(capacity)
    let head = 0
    let tail = 0
    let count = 0
    let isClosed = false

    function put(value) {
        if (isClosed) return true
        if (count === capacity && lossless) return false
        buf[head] = value
        head = (head + 1) % capacity
        if (count < capacity) {
            count++
        } else {
            tail = (tail + 1) % capacity
        }
        return true
    }

    return {

        put,

        putPair(first, second) {
            if (isClosed) return true
            if (count === capacity && lossless) return false
            return put(new Pair(first, second))
        },

        get full() {
            return lossless && !isClosed && count === capacity
        },

        drain() {
            if (count === 0) return []
            const items = new Array(count)
            let n = 0
            for (let i = 0; i < count; i++) {
                const value = buf[(tail + i) % capacity]
                if (value instanceof Pair) {
                    items[n++] = value.first
                    items[n++] = value.second
                } else {
                    items[n++] = value
                }
                buf[(tail + i) % capacity] = null
            }
            tail = head
            count = 0
            return items
        },

        get length() {
            return count
        },

        close() {
            isClosed = true
        },

        get closed() {
            return isClosed
        }
    }
}
