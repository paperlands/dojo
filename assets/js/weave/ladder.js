export function visit(order, key, { bound = 2, pinned = null } = {}) {
    if (order[0] === key) return { order, evicted: null }
    const next = [key, ...order.filter((k) => k !== key)]

    let evicted = null
    if (next.length > bound) {
        for (let i = next.length - 1; i >= 1; i--) {
            if (pinned && pinned.has(next[i])) continue
            evicted = next[i]
            next.splice(i, 1)
            break
        }
    }
    return { order: next, evicted }
}
