import { RAIL_CENTER, RAIL_WIDTH, railEndMs, snapOrigin } from './sill-rail.js'
import {
    readingSource, encounterIndex, encounterOrder, instantSlice, isTimeCompatible, runLabel,
    stepEncounter, stepFromTime, visitIndexAtTime, witnessCapped,
} from '../turtling/witness.js'
import { canAdoptPlayback, playbackEvidence } from '../editor/playback-evidence.js'
import { walkOf } from '../editor/parameter-passage.js'
import { magnitude, formatReading as format, inputLabel, observeVisit, seriesReading } from '../editor/series-reading.js'
import { history, multipleRuns } from './rail-history.js'

function actorInfo(witness, sighting, rows) {
    const owner = sighting?.owner ?? null
    const multiOwner = multipleRuns(rows)
    const actor = runLabel(witness, owner)
    const birthMs = Number.isFinite(owner?.birthMs) ? owner.birthMs : null
    const localMs = Number.isFinite(sighting?.atMs) && birthMs != null && birthMs > 0
        ? Math.max(0, sighting.atMs - birthMs) : null
    return { actor, birthMs, localMs, multiOwner }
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


export function seriesAxis({ key, at, end, values, ghost, first, origin, written, profile = false, rows = null, focusOwner = null }) {
    const peak = profile ? null : Math.max(magnitude(values), magnitude(ghost), magnitude(written))
    const interval = Math.max(1, end / (profile ? 4 : 2))
    const power = 10 ** Math.floor(Math.log10(interval))
    const major = power * [1, 2, 5, 10].find(n => n * power >= interval)
    const unit = profile ? end / (RAIL_WIDTH - 32) : major / 44
    const middle = profile ? end / 2 : at
    return {
        key, at, end, first, profile, middle, limit: end, origin, unit, minor: 1, major,
        indexAt: x => middle + (x - RAIL_CENTER) * unit,
        number: format(values[at]), old: format(ghost?.[at]),
        plot: history(values, ghost, unit, peak, rows, focusOwner, { written: profile ? written ?? values : null }),
    }
}
export function visitAxis(field, play = null) {
    const probe = field?.probe?.()
    const state = probe ?? field?.read()
    const key = seriesKey(state)
    if (!key) return null
    const series = field.comparison?.(state) ?? state
    const observation = observeVisit(state, series)
    if (!observation) return null
    const { index: visitIndex, count: length, term, reading, sighting: selectedSighting } = observation
    const { caller } = state
    const at = visitIndex ?? -1
    const { values, ghost = null, preview } = series
    const untimed = play?.timed === false
    if (!untimed && (state.following || (state.watching && state.question?.onTime))) {
        const view = playbackEvidence(state, play)
        const selected = view.selected
        const evidence = view.linked || view.held
        const linked = view.linked
        const detached = !state.following && state.watching && state.question?.onTime
        const shown = detached ? selectedSighting : selected
        const runKey = play?.key
        const method = play?.phase === 'running' && play.can?.hold ? 'pause'
            : play?.phase === 'finished' && play.can?.replay ? 'pinFinish' : null
        const catchTime = evidence && selected && method && typeof play[method] === 'function' ? method : null
        const instant = selected && play?.phase === 'paused' && selected.atMs === play.tMs
            ? instantSlice(state.visits, at) : null
        const source = selected ? readingSource(state.witness, selected, term) : null
        return {
            key, catchTime, observation: evidence || detached ? observation : null,
            hasWitness: !!shown, reading: shown ? reading : null,
            instant, source,
            ...actorInfo(state.witness, shown, shown ? state.visits : []),
            adjacent(direction) {
                if (!linked || !selected || (direction !== 1 && direction !== -1)) return null
                const here = encounterIndex(state.visits, play.tMs)
                const order = encounterOrder(state.visits)
                const rank = order.rankOf(here)
                const first = direction < 0 ? instantSlice(state.visits, here)?.first ?? rank : rank
                const next = first + direction
                return next < 0 || next >= order.size ? null : state.visits[order.index(next)].atMs
            },
            stepInstant: typeof field.follow === 'function' ? (direction) => {
                if (!linked || play?.phase !== 'paused' || (direction !== 1 && direction !== -1)) return null
                const next = selected?.atMs === play.tMs && state.visits[at] === selected
                    ? stepEncounter(state.visits, at, direction)
                    : stepFromTime(state.visits, play.tMs, selected, direction)
                if (!next) return null
                return {
                    ...next,
                    apply(currentPlay) {
                        const p = currentPlay ?? play
                        const current = field.read()
                        if (!p || p.phase !== 'paused' || p.tMs !== next.atMs || p.key !== runKey) return false
                        if (!canAdoptPlayback(state.witness, p)) return false
                        if (seriesKey(current) !== key || !current.following || current.visits !== state.visits) return false
                        if (current.followKey !== state.followKey) return false
                        if (current.followKey != null && current.followKey !== p.key) return false
                        return field.follow(next.index, p)
                    },
                }
            } : null,
            trace(ms, unit, hoverMs) {
                if (!evidence || !selected || ms < selected.atMs) return null
                const peak = Math.max(magnitude(values), magnitude(ghost), magnitude(state.values))
                const focusOwner = selected.owner ?? null
                const plot = history(values, ghost, unit, peak, state.visits, focusOwner, { at })
                const index = Number.isFinite(hoverMs) && hoverMs < ms
                    ? encounterIndex(state.visits, hoverMs) : -1
                const probe = index >= 0 && encounterOrder(state.visits).rankOf(index) <= plot.cut ? {
                    x: RAIL_CENTER + (hoverMs - ms) / unit,
                    y: plot.levels[index], reading: seriesReading(series, index),
                    ...actorInfo(state.witness, state.visits[index], state.visits),
                    source: readingSource(state.witness, state.visits[index], term),
                } : null
                return { ...beads(plot, at), probe, offset: RAIL_CENTER - ms / unit,
                    path: plot.path, siblings: plot.siblings, breath: plot.breath, ghost: plot.memory }
            },
        }
    }
    const walk = walkOf(state)
    if (state.walkIndex != null && walk && !preview && !probe) {
        const step = state.walkIndex, end = walk.steps.length - 1
        const { kind, word } = walk.steps[step]
        const direction = kind === 'draw' ? 'Draw' : kind === 'back' ? 'Back' : kind === 'glide' ? 'Glide'
            : word === 'lt' ? 'Turn left' : word === 'rt' ? 'Turn right' : 'Turn'
        const count = `${step + 1}/${end + 1}`
        return {
            ...seriesAxis({ key: walk, at: step, end, values: walk.values, first: 1, profile: !play || untimed }),
            ...actorInfo(state.witness, walk.steps[step].move ?? selectedSighting, state.visits),
            observation, reading, count, hasWitness: false, canSeekVisit: false,
            label: direction, description: `${direction} · move ${count} · ${term.label} = ${reading.number}`,
            seek(index) {
                const current = field.read()
                if (walkOf(current) !== walk || current.walkIndex == null || current.following ||
                    !Number.isInteger(index) || index < 0 || index > end) return false
                return field.stepVisit(index - step, { term, visitIndex, visitCount: length, walk, origin: step })
            },
        }
    }
    const identity = actorInfo(state.witness, selectedSighting, state.visits)
    const time = state.selectedSighting ? timeProjection(state, play, preview || probe)
        : { timeLinked: false, pinAt: null, canSeekVisit: false, selectedAtMs: null }
    const isLoopPass = !!selectedSighting && state.line === selectedSighting.turn?.line
    const label = term?.label || term?.text || (isLoopPass ? 'loop' : selectedSighting?.nodeValue)
    const count = visitIndex === null ? `${length} visits`
        : caller ? inputLabel(caller, at) : `${at + 1}/${length}${witnessCapped(state.witness) ? '+' : ''}`
    const kind = preview || probe ? 'Preview' : state.phase === 'holding' ? 'Editing' : caller ? 'Trial' : 'Detached'
    const end = length - 1
    const axis = seriesAxis({
        key, at, end, values, ghost, first: caller ? 0 : 1, origin: time.pinAt, written: state.values,
        profile: (!play || untimed) && !caller && length > 1,
        rows: caller ? null : state.visits,
        focusOwner: selectedSighting?.owner ?? null,
    })
    const { number, old } = reading
    const difference = series.firstDifference ?? null
    return {
        probing: !!probe,
        observation, reading: visitIndex == null ? null : reading,
        difference,
        ...axis,
        ...identity,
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
        ticks, path: plot.path, siblings: plot.siblings, ghost: plot.memory, offset: x(0),
        cursor: at < 0 ? RAIL_CENTER : x(at),
        differenceX: axis.difference == null ? null : x(axis.difference),
        ...beads(plot, at),
        trackStart: Math.max(0, x(0)), trackEnd: Math.min(RAIL_WIDTH, x(end)),
        hoverX: hover !== null && hover >= 0 && hover <= end ? x(hover) : null,
        originX: originX !== null && originX >= 0 && originX <= RAIL_WIDTH ? originX : null,
        endX: null, beyondEnd: false,
    }
}
