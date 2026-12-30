export let handTrace = null

export function startHandTrace(turtle, now = () => performance.now(), capacity = 256, instrument = null, observer = null) {
    const ring = new Array(capacity)
    const pending = new Map()
    let total = 0, current = null
    const live = row => row && ring[(row.id - 1) % capacity] === row
    const flow = instrument?.(() => current, observer?.event)
    const gestures = observer && new WeakMap()
    const trace = {
        get flow() { return live(current) ? flow : null },
        get scope() { return live(current) ? current.id : null },
        begin(kind, gesture) {
            const row = {
                id: ++total, kind, at: now(), slices: 0, computeMs: 0, longestMs: 0,
                ticks: 0, inspected: 0, drained: 0, svgChars: 0, indexed: 0,
            }
            ring[(total - 1) % capacity] = row
            if (observer) {
                let roles
                if (gesture && typeof gesture === 'object') {
                    if (!gestures.has(gesture)) gestures.set(gesture, 'n' + row.id)
                    roles = { from: { gesture: gestures.get(gesture) }, to: { hand: 'h' + row.id } }
                }
                observer.event(row, { stage: 'begin', kind }, row.at, roles)
            }
            return row
        },
        input(kind, fn, arg, gesture) {
            if (current) return fn(arg)
            const row = trace.begin(kind, gesture)
            const result = trace.run(row, fn, arg)
            trace.finish(row, result === false ? 'unchanged' : 'applied')
            return result
        },
        run(row, fn, arg) {
            const outer = current
            current = live(row) ? row : null
            if (!current && observer) observer.gap('missing-hand')
            try { return fn(arg) }
            catch (error) {
                observer?.gap('interrupted-hand')
                throw error
            } finally { current = outer }
        },
        stage(name) {
            if (!live(current)) return
            const at = now()
            current[name] = at - current.at
            observer?.event(current, { stage: 'stage', name, elapsed: current[name] }, at)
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
            const at = now()
            row.finishMs = at - row.at
            observer?.event(row, { stage: 'finish', outcome, finishMs: row.finishMs, startMs: row.startMs,
                slices: row.slices, computeMs: row.computeMs, longestMs: row.longestMs,
                ticks: row.ticks, inspected: row.inspected, drained: row.drained, svgChars: row.svgChars, indexed: row.indexed }, at)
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
        offer(result, reference) {
            if (!live(current)) return
            current.offer = (current.offer ?? 0) + 1
            trace.stage('publishMs')
            delete current.submitMs
            flow?.offer(result, reference)
        },
        cue(target, key, cue, previous) {
            if (target !== turtle) return
            if (!current) pending.delete(key)
            else {
                if (pending.size === capacity && !pending.has(key)) {
                    observer?.gap('pending-evicted')
                    pending.delete(pending.keys().next().value)
                }
                const event = trace.flow?.cue(key, cue, previous)
                pending.set(key, { row: current, offer: current.offer, event })
            }
        },
        submitted(target) {
            if (target !== turtle || !pending.size) return
            const end = now()
            const frame = observer ? target?._frameSeq : undefined
            for (const [key, { row, offer, event }] of pending) {
                if (!live(row)) {
                    observer?.gap('missing-hand')
                    continue
                }
                const submitMs = end - row.at
                if (row.offer === offer && (!offer || key === 'number-scrub')) row.submitMs = submitMs
                if (event == null) continue
                if (observer) flow.submit(row, event, Number.isFinite(frame) ? frame : undefined, submitMs, end)
                else row.flow[event] = Object.freeze({ ...row.flow[event], submitMs })
            }
            pending.clear()
        },
        read() {
            const rows = []
            for (let i = Math.max(0, total - capacity); i < total; i++) {
                const row = { ...ring[i % capacity] }
                if (row.flow) row.flow = row.flow.slice()
                rows.push(row)
            }
            return { total, rows }
        },
        stop() {
            pending.clear()
            if (handTrace === trace) handTrace = null
        },
    }
    if (!observer?.local) handTrace = trace
    return trace
}
