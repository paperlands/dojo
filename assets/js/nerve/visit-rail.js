import { RAIL_CENTER, RAIL_WIDTH, railEndMs, snapOrigin } from './sill-rail.js'
import { encounterIndex, isTimeCompatible, matchesPlayback, visitIndexAtTime } from '../turtling/witness.js'
import { canKeepWatch } from '../editor/witness-field.js'
import { magnitude, formatReading as format, inputLabel, observeVisit, seriesReading } from '../editor/series-reading.js'
import { finiteScalar } from '../turtling/mafs/number.js'

const histories = new WeakMap()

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
function history(values, ghost, unit, peak, visits = null, written = null) {
    const cached = histories.get(values)
    if (cached && cached.visits === visits && cached.written === written && cached.ghost === ghost && cached.unit === unit && cached.peak === peak) return cached
    const ends = visits ? [] : null
    const level = levelOf(peak, written && [values, ghost, written])
    function curve(levels, stops = null) {
        let path = '', join = false
        for (let i = 0; i < levels.length; i++) {
            const y = levels[i]
            const x = (visits ? visits[i].atMs : i) / unit
            if (y !== null) path += `${join ? 'L' : 'M'}${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`
            stops?.push(path.length)
            join = y !== null
        }
        return path
    }
    const current = values.map(level), oldLevels = ghost?.map(level)
    const result = { visits, written, ends, ghost, unit, peak, levels: current, oldLevels,
        path: curve(current, ends), memory: oldLevels ? curve(oldLevels) : '' }
    histories.set(values, result)
    return result
}


export const isTimeLinked = (state, play) =>
    state?.phase === 'active' && Boolean(state.selectedSighting) && isTimeCompatible(state.witness, state.visits, play)

export function seriesKey(state) {
    if (state?.glance && !state.watching && (state.overviewAt == null || state.visitIndex == null)) return null
    if (state?.following) return state.watching ? state.visits : null
    if (state?.phase === 'active' && (state.selectedSighting || state.glance)) return state.visits
    if (state?.phase === 'trial' || state?.phase === 'holding') return state.values
    return null
}

function beads(plot, at) {
    const y = plot.levels[at], oldY = plot.oldLevels?.[at]
    return { y, oldY, thread: y != null && oldY != null && Math.abs(y - oldY) > 5 }
}
function timeProjection(state, play, preview) {
    const { visits } = state
    const timeLinked = isTimeLinked(state, play)
    const caughtUp = play?.caughtUp !== false
    const knownEnd = play ? railEndMs(play) : null
    const maxReachable = Number.isFinite(knownEnd) && knownEnd >= 0 ? knownEnd : Infinity
    const clampedTMs = Number.isFinite(play?.tMs) ? Math.max(0, Math.min(play.tMs, maxReachable)) : null
    const rawPin = timeLinked && caughtUp && !preview && clampedTMs !== null
        ? visitIndexAtTime(visits, clampedTMs) : -1
    const pinAt = rawPin >= 0 ? rawPin : null
    const ms = state.selectedSighting.atMs
    const selectedAtMs = timeLinked && caughtUp && !preview &&
        Number.isFinite(ms) && ms >= 0 && ms <= maxReachable ? ms : null
    const canSeekVisit = selectedAtMs !== null && selectedAtMs !== play.tMs
    return { timeLinked, pinAt, selectedAtMs, canSeekVisit }
}


export function seriesAxis({ key, at, end, values, ghost, first, origin, written, profile = false }) {
    const peak = profile ? null : Math.max(magnitude(values), magnitude(ghost), magnitude(written))
    const interval = Math.max(1, end / (profile ? 4 : 2))
    const power = 10 ** Math.floor(Math.log10(interval))
    const major = power * [1, 2, 5, 10].find(n => n * power >= interval)
    const unit = profile ? end / (RAIL_WIDTH - 32) : major / 44
    const middle = profile ? end / 2 : at
    return {
        key, at, end, first, profile, middle, limit: end, origin, unit, minor: 1, major,
        indexAt: x => middle + (x - RAIL_CENTER) * unit,
        number: format(values[at]), old: format(ghost?.[at]), plot: history(values, ghost, unit, peak, null, profile ? written ?? values : null),
    }
}
export function visitAxis(field, play = null) {
    const probe = field?.probe?.()
    const state = probe ?? field?.read()
    const key = seriesKey(state)
    if (!key) return null
    const series = field.comparison?.(state) ?? state
    const observation = observeVisit(state, series)
    const { index: visitIndex, count: length, term, reading, sighting: selectedSighting } = observation
    const { caller } = state
    const at = visitIndex ?? -1
    const { values, ghost = null, preview } = series
    if (state.following || (state.watching && state.question?.onTime)) {
        const linked = state.following && play?.caughtUp !== false && matchesPlayback(state.witness, play)
        const confirmed = linked || (play?.caughtUp === false && canKeepWatch(state, play))
        const ready = linked && selectedSighting && selectedSighting.atMs <= play.tMs
        const method = play?.phase === 'running' && play.can?.hold ? 'pause'
            : play?.phase === 'finished' && play.can?.replay ? 'pinFinish' : null
        const catchTime = confirmed && method && typeof play[method] === 'function' ? method : null
        return {
            key, catchTime, observation, hasWitness: !!selectedSighting, reading: selectedSighting ? reading : null,
            adjacent(direction) {
                if (!ready || (direction !== 1 && direction !== -1)) return null
                const here = encounterIndex(state.visits, play.tMs)
                const instant = state.visits[here]?.atMs
                let i = here + direction
                while (state.visits[i] && state.visits[i].atMs === instant) i += direction
                return state.visits[i]?.atMs ?? null
            },
            trace(ms, unit, hoverMs) {
                if (!confirmed || !selectedSighting || ms < selectedSighting.atMs) return null
                const peak = Math.max(magnitude(values), magnitude(ghost), magnitude(state.values))
                const plot = history(values, ghost, unit, peak, state.visits)
                const index = Number.isFinite(hoverMs) && hoverMs < ms
                    ? encounterIndex(state.visits, hoverMs) : -1
                const probe = index >= 0 && index <= at ? {
                    x: RAIL_CENTER + (hoverMs - ms) / unit,
                    y: plot.levels[index], reading: seriesReading(series, index),
                } : null
                return { ...beads(plot, at), probe, offset: RAIL_CENTER - ms / unit,
                    path: plot.path.slice(0, plot.ends[at]), ghost: plot.memory }
            },
        }
    }
    const time = state.selectedSighting ? timeProjection(state, play, preview || probe)
        : { timeLinked: false, pinAt: null, canSeekVisit: false, selectedAtMs: null }
    const isLoopPass = !!selectedSighting && state.line === selectedSighting.turn?.line
    const label = term?.label || term?.text || (isLoopPass ? 'loop' : selectedSighting?.nodeValue)
    const count = visitIndex === null ? `${length} visits`
        : caller ? inputLabel(caller, at) : `${at + 1}/${length}${state.witness?.truncated ? '+' : ''}`
    const kind = preview || probe ? 'Preview' : state.phase === 'holding' ? 'Editing' : caller ? 'Trial' : 'Detached'
    const end = length - 1
    const axis = seriesAxis({
        key, at, end, values, ghost, first: caller ? 0 : 1, origin: time.pinAt, written: state.values,
        profile: !play && !caller && length > 1,
    })
    const { number, old } = reading
    const difference = series.firstDifference ?? null
    return {
        probing: !!probe,
        observation, reading: visitIndex == null ? null : reading,
        difference,
        ...axis,
        domain: caller?.domain,
        count, isLoopPass, hasWitness: !!selectedSighting,
        label: `Inspect ${label ?? 'visits'}`,
        description: visitIndex === null ? `All ${count}. Step to inspect one.` :
            `${kind} ${caller ? 'input' : 'visit'} ${count}${reading.holding ? ', waiting for a reading' : number ? ', ' + (reading.refusal ?? 'value ' + number) : ''}${old ? ', previously ' + old : ''}`,
        ...time,
        seek(index) {
            if (probe) return false
            const current = field.read()
            if (seriesKey(current) !== key || current.following || !Number.isInteger(index) || index < 0 || index > end) return false
            return field.stepVisit(index - (current.visitIndex ?? -1))
        },
    }
}

export function visitLayout(axis, hoverX) {
    const { at, middle, major, end, unit, plot } = axis
    const x = i => Math.round((RAIL_CENTER + (i - middle) / unit) * 100) / 100
    const first = Math.max(0, Math.floor(middle - RAIL_CENTER * unit))
    const last = Math.min(end, Math.ceil(middle + RAIL_CENTER * unit))
    const stride = Math.max(1, Math.round(major / 5))
    const ticks = []
    for (let i = Math.ceil(first / stride) * stride; i <= last; i += stride) {
        ticks.push({ x: x(i), major: i % major === 0, label: axis.domain ? format(axis.domain[i]) : String(i + axis.first) })
    }
    const rawHover = hoverX === null ? null : axis.indexAt(hoverX)
    const hover = rawHover === null ? null : Math.round(snapOrigin(rawHover, axis.origin, unit))
    const originX = Number.isInteger(axis.origin) && axis.origin >= 0 && axis.origin !== at ? x(axis.origin) : null
    return {
        ticks, path: plot.path, ghost: plot.memory, offset: x(0),
        cursor: at < 0 ? RAIL_CENTER : x(at),
        differenceX: axis.difference == null ? null : x(axis.difference),
        ...beads(plot, at),
        trackStart: Math.max(0, x(0)), trackEnd: Math.min(RAIL_WIDTH, x(end)),
        hoverX: hover !== null && hover >= 0 && hover <= end ? x(hover) : null,
        originX: originX !== null && originX >= 0 && originX <= RAIL_WIDTH ? originX : null,
        endX: null, beyondEnd: false,
    }
}
