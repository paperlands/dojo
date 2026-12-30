import { PerformanceObserver, constants } from 'node:perf_hooks'
import { setImmediate } from 'node:timers/promises'
import { getHeapStatistics } from 'node:v8'

const round = n => +n.toFixed(3)
const allocated = () => getHeapStatistics().total_allocated_bytes
function liveBytes() {
    global.gc()
    global.gc()
    return process.memoryUsage().heapUsed
}

export async function pressure(n, step) {
    if (!Number.isSafeInteger(n) || n < 1 || !global.gc) throw new Error('Use --expose-gc and a positive count')
    const starts = new Float64Array(n), ends = new Float64Array(n)
    let minor = 0, other = 0, gcMs = 0, longest = 0, overlap = 0, cursor = 0
    const observer = new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
            if (e.startTime < starts[0] || e.startTime >= ends[n - 1]) continue
            if (e.detail.kind === constants.NODE_PERFORMANCE_GC_MINOR) minor++
            else other++
            gcMs += e.duration
            longest = Math.max(longest, e.duration)
            while (cursor < n && ends[cursor] <= e.startTime) cursor++
            while (cursor < n && starts[cursor] < e.startTime + e.duration) {
                if (ends[cursor] - starts[cursor] > 1000 / 60) overlap++
                cursor++
            }
        }
    })
    const before = liveBytes()
    observer.observe({ entryTypes: ['gc'] })
    let hand = 0
    const initial = allocated()
    const startCpu = process.threadCpuUsage?.()
    let bytes, cpu
    try {
        for (let i = 0; i < n; i++) {
            starts[i] = performance.now()
            hand += step(i) ?? 0
            ends[i] = performance.now()
        }
        bytes = allocated() - initial
        if (startCpu) cpu = process.threadCpuUsage(startCpu)
        await setImmediate()
        await setImmediate()
    } finally { observer.disconnect() }
    const liveAfter = liveBytes()
    const ms = ends.map((t, i) => t - starts[i]).sort()
    const pct = p => round(ms[Math.floor((n - 1) * p)])
    return {
        p50: pct(.5), p95: pct(.95), p99: pct(.99), max: round(ms[n - 1]),
        over16: ms.filter(t => t > 1000 / 60).length, overlap,
        totalMs: round(ms.reduce((a, b) => a + b)), handMs: round(hand),
        threadMsPerStep: cpu ? round((cpu.user + cpu.system) / 1000 / n) : null,
        bytesPerStep: Number.isFinite(bytes) ? Math.round(bytes / n) : null, liveAfter, liveDelta: liveAfter - before,
        minor, other, gcMs: round(gcMs), longestGcMs: round(longest),
    }
}
