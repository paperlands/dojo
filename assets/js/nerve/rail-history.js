import { finiteScalar } from '../turtling/mafs/number.js'
import { encounterOrder, intervalOf, runPopulation } from '../turtling/witness.js'
import { handTrace } from '../turtling/profile/hand_trace.js'

const histories = new WeakMap()
const pixel = v => Math.round(v * 100) / 100

export const multipleRuns = rows => runPopulation(rows).multi

function levelOf(peak, profile) {
    if (!profile) return v => !finiteScalar(v) ? null : peak ? 12 - 8 * (Number(v) / peak) : 12
    let low = Infinity, high = -Infinity
    for (const series of profile) {
        for (const value of series ?? []) {
            if (!finiteScalar(value)) continue
            low = Math.min(low, Number(value))
            high = Math.max(high, Number(value))
        }
    }
    if (low === high) return v => finiteScalar(v) ? 12 : null
    const scale = Number.isFinite(high - low) ? 1 : 2
    const range = high / scale - low / scale
    return v => !finiteScalar(v) ? null : 20 - 16 * ((Number(v) / scale - low / scale) / range)
}

function paths(levels, rows, unit, multi, clock, index) {
    const tracks = new Map()
    const breathEnds = []
    let breath = ''
    const count = clock ? clock.size : levels.length
    const dots = multi || clock?.shuffled
    for (let k = 0; k < count; k++) {
        const i = clock ? clock.index(k) : k
        const row = rows?.[i]
        const owner = multi ? row?.owner ?? null : null
        let track = tracks.get(owner)
        if (!track) {
            track = { d: '', run: 0, ranks: [], ends: [], dots: [] }
            tracks.set(owner, track)
        }
        const y = levels[i]
        if (y == null) {
            if (dots && track.run === 1) track.d += 'h0'
            track.run = 0
        } else {
            const x = (clock ? row.atMs : i) / unit
            track.d += (track.run ? 'L' : 'M') + pixel(x) + ' ' + pixel(y)
            track.run++
        }
        if (!index) continue
        if (multi) track.ranks.push(k)
        track.ends.push(track.d.length)
        if (dots) track.dots.push(track.run === 1)
        const span = intervalOf(row)
        if (span?.durationMs > 0) {
            const start = pixel(span.startMs / unit), end = pixel(span.endMs / unit)
            const level = pixel(y ?? 12)
            if (end > start) breath += `M${start} ${level}L${end} ${level}`
        }
        breathEnds.push(breath.length)
    }
    function through(cut, focus) {
        let path = '', siblings = ''
        for (const [owner, track] of tracks) {
            let d = track.d
            if (index) {
                const end = multi ? lastThrough(track.ranks, cut) : cut
                if (end < 0) continue
                d = d.slice(0, track.ends[end])
                if (track.dots[end]) d += 'h0'
            } else if (dots && track.run === 1) d += 'h0'
            if (!multi || focus == null || owner === focus) path += d
            else siblings += d
        }
        return { path, siblings, breath: cut < 0 ? '' : breath.slice(0, breathEnds[cut]) }
    }
    return through
}

function lastThrough(ranks, cut) {
    let lo = 0, hi = ranks.length
    while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (ranks[mid] <= cut) lo = mid + 1
        else hi = mid
    }
    return lo - 1
}

export function history(values, ghost, unit, peak, rows, focus, { written = null, at = null } = {}) {
    const timed = at !== null
    const { multi, stable } = runPopulation(rows)
    let chart = histories.get(values)
    if (!chart || chart.rows !== rows || chart.written !== written || chart.ghost !== ghost ||
        chart.unit !== unit || chart.peak !== peak || chart.timed !== timed) {
        const clock = timed ? encounterOrder(rows) : null
        const level = levelOf(peak, written && [values, ghost, written])
        const levels = values.map(level), oldLevels = ghost?.map(level)
        const memory = oldLevels ? paths(oldLevels, rows, unit, multi, clock, false)(0, null).path : ''
        const through = paths(levels, rows, unit, multi, clock, timed)
        chart = { rows, written, ghost, unit, peak, timed, levels, oldLevels, memory, through, clock }
        if (stable && Object.isFrozen(values) && Object.isFrozen(ghost) && Object.isFrozen(written)) histories.set(values, chart)
        handTrace?.indexed(values.length)
    }
    const cut = timed ? chart.clock.rankOf(at) : null
    const owner = multi ? focus : null
    if (chart.last?.cut !== cut || chart.last?.owner !== owner) {
        chart.last = { cut, owner, peak, levels: chart.levels, oldLevels: chart.oldLevels, memory: chart.memory,
            ...chart.through(cut, owner) }
    }
    return chart.last
}
