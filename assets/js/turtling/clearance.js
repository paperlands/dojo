export function createClearance() {
    const circles = [], bounds = [], wide = [], tiles = new Map()
    const tile = n => Math.floor(n / 32)
    const key = (x, y) => x + 65536 * y
    const wanted = (item, kinds) => kinds == null || kinds.includes(item.kind)
    const finiteBox = b => b != null && Number.isFinite(b.x0) && Number.isFinite(b.y0) &&
        Number.isFinite(b.x1) && Number.isFinite(b.y1)
    const local = (x0, y0, x1, y1) => x0 >= -32768 && y0 >= -32768 && x1 < 32768 && y1 < 32768 &&
        x0 <= x1 && y0 <= y1 && x1 - x0 < 8 && y1 - y0 < 8

    function reserve(box) {
        bounds.push(box)
        const x0 = tile(box.x0), x1 = tile(box.x1), y0 = tile(box.y0), y1 = tile(box.y1)
        if (!local(x0, y0, x1, y1)) return wide.push(box)
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const id = key(x, y)
            const list = tiles.get(id)
            if (list) list.push(box)
            else tiles.set(id, [box])
        }
    }

    function touches(list, x0, y0, x1, y1, kinds) {
        if (!list) return false
        for (const b of list) {
            if (b.x0 < x1 && x0 < b.x1 && b.y0 < y1 && y0 < b.y1 && wanted(b, kinds)) return true
        }
        return false
    }

    return {
        get size() {
            return bounds.length
        },
        reset() {
            circles.length = bounds.length = wide.length = 0
            tiles.clear()
        },
        reserveCircle({ x, y, r = 0, kind = 'pin' } = {}) {
            if (!Number.isFinite(x) || !Number.isFinite(y)) return false
            r = Number.isFinite(r) && r > 0 ? r : 0
            circles.push({ x, y, r, kind })
            reserve({ x0: x - r, y0: y - r, x1: x + r, y1: y + r, kind })
            return true
        },
        reserveBox(box, kind = 'label') {
            if (!finiteBox(box)) return false
            reserve({ x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, kind })
            return true
        },
        nearest(pt, kinds = null) {
            if (!Array.isArray(pt) || circles.length === 0) return null
            const x = pt[0] ?? pt.x
            const y = pt[1] ?? pt.y
            if (!Number.isFinite(x) || !Number.isFinite(y)) return null
            let best = null
            for (const c of circles) {
                if (!wanted(c, kinds)) continue
                const distance = Math.hypot(c.x - x, c.y - y)
                if (best == null || distance < best.distance) best = { ...c, distance }
            }
            return best
        },
        overlaps,
        freeSlot,
    }

    function overlaps(box, kinds = null) {
        return finiteBox(box) && occupied(box, kinds, 0)
    }

    function occupied(box, kinds, dy) {
        const { x0, x1 } = box, y0 = box.y0 + dy, y1 = box.y1 + dy
        const left = tile(x0), right = tile(x1), top = tile(y0), bottom = tile(y1)
        if (!local(left, top, right, bottom)) return touches(bounds, x0, y0, x1, y1, kinds)
        if (touches(wide, x0, y0, x1, y1, kinds)) return true
        for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
            if (touches(tiles.get(key(x, y)), x0, y0, x1, y1, kinds)) return true
        }
        return false
    }

    function freeSlot(box, { step = 13, tries = 2, kinds = null } = {}) {
        if (!finiteBox(box)) return 0
        if (!occupied(box, kinds, 0)) return 0
        for (let k = 1; k <= tries; k++) {
            const dy = k * step
            if (!Number.isFinite(dy) || !occupied(box, kinds, dy)) return dy
            if (!occupied(box, kinds, -dy)) return -dy
        }
        return 0
    }
}
