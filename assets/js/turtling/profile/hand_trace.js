export let handTrace = null

export function startHandTrace(turtle, now = () => performance.now(), capacity = 256) {
    const ring = new Array(capacity)
    const pending = new Map()
    let total = 0, current = null
    const live = row => row && ring[(row.id - 1) % capacity] === row
    const trace = {
        begin(kind) {
            const row = {
                id: ++total, kind, at: now(), slices: 0, computeMs: 0, longestMs: 0,
                ticks: 0, inspected: 0, drained: 0, svgChars: 0, indexed: 0,
            }
            ring[(total - 1) % capacity] = row
            return row
        },
        input(kind, fn, arg) {
            if (current) return fn(arg)
            const row = trace.begin(kind)
            const result = trace.run(row, fn, arg)
            trace.finish(row, result === false ? 'unchanged' : 'applied')
            return result
        },
        run(row, fn, arg) {
            const outer = current
            current = live(row) ? row : null
            try { return fn(arg) } finally { current = outer }
        },
        stage(name) {
            if (current) current[name] = now() - current.at
        },
        slice(row, iterator) {
            const start = now()
            const result = trace.run(row, () => iterator.next())
            if (live(row)) {
                const elapsed = now() - start
                row.startMs ??= start - row.at
                row.computeMs += elapsed
                row.longestMs = Math.max(row.longestMs, elapsed)
                row.slices++
            }
            return result
        },
        finish(row, outcome) {
            if (!live(row)) return
            row.outcome = outcome
            row.finishMs = now() - row.at
        },
        tick(inspected, drained) {
            if (!current) return
            current.ticks++
            current.inspected += inspected
            current.drained += drained
        },
        indexed(count) {
            if (current) current.indexed += count
        },
        paths(chars) {
            if (current) current.svgChars += chars
        },
        cue(target, key) {
            if (target !== turtle) return
            if (!current) pending.delete(key)
            else {
                if (pending.size === capacity && !pending.has(key)) pending.delete(pending.keys().next().value)
                pending.set(key, current)
            }
        },
        submitted(target) {
            if (target !== turtle || !pending.size) return
            const end = now()
            for (const row of pending.values()) if (live(row)) row.submitMs = end - row.at
            pending.clear()
        },
        read() {
            const rows = []
            for (let i = Math.max(0, total - capacity); i < total; i++) rows.push({ ...ring[i % capacity] })
            return { total, rows }
        },
        stop() {
            pending.clear()
            if (handTrace === trace) handTrace = null
        },
    }
    handTrace = trace
    return trace
}
