export function createClearance() {
    let circles = []
    let boxes = []

    const wanted = (item, kinds) => kinds == null || kinds.includes(item.kind)

    const shifted = (box, dy) => ({ x0: box.x0, y0: box.y0 + dy, x1: box.x1, y1: box.y1 + dy })

    const boxOverlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

    const circleTouches = (c, b) => c.x + c.r > b.x0 && c.x - c.r < b.x1 && c.y + c.r > b.y0 && c.y - c.r < b.y1

    const finiteBox = (b) => b != null && [b.x0, b.y0, b.x1, b.y1].every(Number.isFinite)

    return {
        get size() {
            return circles.length + boxes.length
        },
        reset() {
            circles = []
            boxes = []
        },
        reserveCircle({ x, y, r = 0, kind = 'pin' } = {}) {
            if (!Number.isFinite(x) || !Number.isFinite(y)) return false
            circles.push({ x, y, r: Number.isFinite(r) && r > 0 ? r : 0, kind })
            return true
        },
        reserveBox(box, kind = 'label') {
            if (!finiteBox(box)) return false
            boxes.push({ x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, kind })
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
        if (!finiteBox(box)) return false
        for (const b of boxes) if (wanted(b, kinds) && boxOverlaps(box, b)) return true
        for (const c of circles) if (wanted(c, kinds) && circleTouches(c, box)) return true
        return false
    }

    function freeSlot(box, { step = 13, tries = 2, kinds = null } = {}) {
        if (!finiteBox(box)) return 0
        if (!overlaps(box, kinds)) return 0
        for (let k = 1; k <= tries; k++) {
            for (const dy of [k * step, -k * step]) {
                if (!overlaps(shifted(box, dy), kinds)) return dy
            }
        }
        return 0
    }
}
