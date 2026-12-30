import { originOf, readingSource, witnessClosed } from '../turtling/witness.js'
import { sameVec3 } from '../turtling/vec3.js'
import { sameReading } from './series-reading.js'

const EMPTY = Object.freeze([])

function contextPath(context) {
    const path = []
    for (let mark = context; mark; mark = mark.parent) path.push([mark.line, mark.index ?? mark.name])
    return path
}

export function sameAddress(before, after, map) {
    if (before.frameName !== after.frameName || map(before.line) !== after.line ||
        before.nodeType !== after.nodeType || before.nodeValue !== after.nodeValue) return false
    let a = before.context, b = after.context
    while (a && b) {
        if (map(a.line) !== b.line || (a.index ?? a.name) !== (b.index ?? b.name)) return false
        a = a.parent
        b = b.parent
    }
    return !a && !b
}

function ownerPath(witness, owner) {
    if (!owner) return null
    const root = witness?.experiment?.root
    if (owner === root) return ['root']
    const chain = []
    let current = owner
    while (current && current !== root) {
        const launch = originOf(witness, current.launchedBy)
        if (!launch || launch.displaced) return null
        chain.push([current.name ?? null, launch.frameName, launch.line, launch.nodeType, launch.nodeValue, contextPath(launch.context)])
        current = launch.owner
    }
    return current === root ? chain : null
}

function rowKey(witness, row) {
    const owner = ownerPath(witness, row?.owner)
    if (!owner) return null
    return JSON.stringify([owner, row.frameName, row.line, row.nodeType, row.nodeValue, contextPath(row.context)])
}

export function uniqueAddresses(witness, rows) {
    const root = witness?.experiment?.root
    if (rows.every((row, i) => row.owner === root && row.context?.index === i)) return true
    const keys = new Set()
    for (const row of rows) {
        const key = rowKey(witness, row)
        if (!key || keys.has(key)) return false
        keys.add(key)
    }
    return true
}

function uniqueLaunch(witness, launch) {
    const key = rowKey(witness, launch)
    if (!key) return false
    let count = 0
    for (const row of witness.sightings) {
        if (row.line !== launch.line || row.nodeType !== launch.nodeType || row.nodeValue !== launch.nodeValue) continue
        if (rowKey(witness, row) === key && ++count > 1) return false
    }
    return count === 1
}

export function sameOwner(beforeWitness, afterWitness, ownerA, ownerB, map) {
    const rootA = beforeWitness?.experiment?.root
    const rootB = afterWitness?.experiment?.root
    if (ownerA === rootA || ownerB === rootB) return ownerA === rootA && ownerB === rootB
    if (!ownerA || !ownerB || ownerA.name !== ownerB.name) return false
    const launchA = originOf(beforeWitness, ownerA.launchedBy)
    const launchB = originOf(afterWitness, ownerB.launchedBy)
    if (!launchA || !launchB || launchA.displaced || launchB.displaced) return false
    if (!sameAddress(launchA, launchB, map)) return false
    if (!uniqueLaunch(beforeWitness, launchA) || !uniqueLaunch(afterWitness, launchB)) return false
    return sameOwner(beforeWitness, afterWitness, launchA.owner, launchB.owner, map)
}

function completeTrial(witness) {
    const trial = witness?.experiment
    return Boolean(witnessClosed(witness) &&
        trial?.terms === true && Array.isArray(witness.sightings))
}

function uniqueRow(witness, target) {
    const key = rowKey(witness, target)
    if (!key) return false
    let count = 0
    for (const row of witness.sightings) {
        if (row.line !== target.line || row.nodeType !== target.nodeType || row.nodeValue !== target.nodeValue) continue
        if (rowKey(witness, row) === key && ++count > 1) return false
    }
    return count === 1
}

function uniqueCounterpart(fromWitness, toWitness, row, map, reverse = false) {
    let match = null
    for (const candidate of toWitness.sightings) {
        if (candidate.displaced || candidate.termsTruncated) continue
        const aligned = reverse
            ? sameAddress(candidate, row, map) && sameOwner(toWitness, fromWitness, candidate.owner, row.owner, map)
            : sameAddress(row, candidate, map) && sameOwner(fromWitness, toWitness, row.owner, candidate.owner, map)
        if (!aligned) continue
        if (match) return null
        match = candidate
    }
    return match
}

function uniqueSiteVisit(witness, targetRow, targetArg) {
    let count = 0
    for (const row of witness.sightings) {
        if (row.line !== targetRow.line || !row.terms?.length) continue
        if (row.terms.some(t => t.argument && !t.discarded && t.slot === targetArg.slot &&
            t.from === targetArg.from && t.to === targetArg.to)) {
            if (++count > 1) return false
        }
    }
    return count === 1
}

function resolveScrubOrigin(baseline, trial, scrub, map) {
    if (!scrub || !Number.isInteger(scrub.from) || !Number.isInteger(scrub.to) || scrub.from > scrub.to) return null
    let before = null
    for (const row of baseline.sightings) {
        if (row.displaced || row.termsTruncated || !row.terms?.length) continue
        if (!row.terms.some(t => !t.discarded && t.from <= scrub.from && t.to >= scrub.to)) continue
        if (before) return null
        before = row
    }
    if (!before || !uniqueRow(baseline, before)) return null
    const after = uniqueCounterpart(baseline, trial, before, map)
    if (!after || !uniqueRow(trial, after)) return null
    return { before, after }
}

function facetSample(row, term) {
    if (!term || !row?.terms || row.termsTruncated) return null
    return row.terms.find(t => t.facetStep && !t.discarded && t.from === term.from && t.to === term.to) ?? null
}

function exactOrigin(origin, beforeRow, afterRow, beforeSource, afterSource) {
    if (!beforeSource || !afterSource || beforeSource.displaced || afterSource.displaced) return false
    if (beforeSource !== origin.before || afterSource !== origin.after) return false
    if (beforeSource.seq >= beforeRow.seq || beforeSource.owner === beforeRow.owner) return false
    if (afterSource.seq >= afterRow.seq || afterSource.owner === afterRow.owner) return false
    return true
}

function overlaps(scrub, from, to) {
    if (scrub.from === scrub.to) return scrub.from >= from && scrub.to <= to
    return scrub.from < to && scrub.to > from
}

function mapTermBack(term, back, baseSource, trialSource) {
    const from = back ? back.mapPos(term.from, 1) : term.from
    const to = back ? back.mapPos(term.to, -1) : term.to
    if (!(from >= 0 && to > from && to <= baseSource.length)) return null
    const text = baseSource.slice(from, to)
    if (text !== trialSource.slice(term.from, term.to)) return null
    return { from, to, text }
}

function proveWatched({ baseline, trial, origin, scrub, map, beforeRow, afterRow, beforeTerm, afterTerm }) {
    if (!beforeRow || !afterRow || beforeRow.displaced || afterRow.displaced ||
        beforeRow.termsTruncated || afterRow.termsTruncated) return null
    if (beforeRow === origin.before || !beforeTerm || !afterTerm) return null
    if (overlaps(scrub, beforeTerm.from, beforeTerm.to)) return null
    if (!sameAddress(beforeRow, afterRow, map) ||
        !sameOwner(baseline, trial, beforeRow.owner, afterRow.owner, map)) return null
    if (!uniqueRow(baseline, beforeRow) || !uniqueRow(trial, afterRow)) return null
    const beforeSample = facetSample(beforeRow, beforeTerm)
    const afterSample = facetSample(afterRow, afterTerm)
    if (!beforeSample || !afterSample ||
        beforeSample.slot !== afterSample.slot || beforeSample.facet !== afterSample.facet) return null
    if (sameReading(beforeSample.value, afterSample.value)) return null
    const beforeSource = originOf(baseline, beforeSample.facetStep)
    const afterSource = originOf(trial, afterSample.facetStep)
    if (!exactOrigin(origin, beforeRow, afterRow, beforeSource, afterSource)) return null
    const sourceInfo = readingSource(trial, afterRow, afterTerm)
    if (!sourceInfo?.spark) return null
    const text = beforeTerm.text ?? baseline.experiment?.source?.slice(beforeTerm.from, beforeTerm.to) ?? null
    return Object.freeze({
        role: 'watched',
        identity: JSON.stringify([baseline.basisDigest ?? '', origin.before.seq, beforeRow.seq, beforeTerm.from, beforeTerm.to]),
        line: beforeRow.line,
        from: beforeTerm.from,
        to: beforeTerm.to,
        text,
        value: afterSample.value,
        sourceName: sourceInfo.name,
        spark: sourceInfo.spark,
        sparks: Object.freeze([sourceInfo.spark]),
        arrivals: EMPTY,
    })
}

function proveSlot({ baseline, trial, origin, scrub, map, back, baseSource, trialSource, beforeRow, afterRow, slot }) {
    const afterTerms = afterRow.terms.filter(t => !t.discarded && t.slot === slot)
    const afterArgs = afterTerms.filter(t => t.argument)
    if (afterArgs.length !== 1) return null
    const afterArg = afterArgs[0]
    const mappedArg = mapTermBack(afterArg, back, baseSource, trialSource)
    if (!mappedArg || overlaps(scrub, mappedArg.from, mappedArg.to)) return null
    const beforeTerms = beforeRow.terms?.filter(t => !t.discarded && t.slot === slot) ?? []
    const beforeArgs = beforeTerms.filter(t => t.argument && t.from === mappedArg.from && t.to === mappedArg.to)
    if (beforeArgs.length !== 1) return null
    const beforeArg = beforeArgs[0]
    if (sameReading(beforeArg.value, afterArg.value)) return null
    if (!uniqueSiteVisit(baseline, beforeRow, beforeArg) || !uniqueSiteVisit(trial, afterRow, afterArg)) return null
    const beforeFacets = beforeTerms.filter(t => t.facetStep)
    const afterFacets = afterTerms.filter(t => t.facetStep)
    if (beforeFacets.length !== afterFacets.length) return null
    const provedSamples = []
    const slotProofs = []
    for (const afterTerm of afterFacets) {
        if (afterTerm.from < afterArg.from || afterTerm.to > afterArg.to) return null
        const mapped = mapTermBack(afterTerm, back, baseSource, trialSource)
        if (!mapped) return null
        const beforeTerm = facetSample(beforeRow, mapped)
        if (!beforeTerm || beforeTerm.slot !== slot || beforeTerm.facet !== afterTerm.facet) return null
        const beforeSource = originOf(baseline, beforeTerm.facetStep)
        const afterSource = originOf(trial, afterTerm.facetStep)
        if (!sameReading(beforeTerm.value, afterTerm.value)) {
            if (!exactOrigin(origin, beforeRow, afterRow, beforeSource, afterSource)) return null
            const sourceInfo = readingSource(trial, afterRow, afterTerm)
            if (!sourceInfo?.spark) return null
            provedSamples.push(afterTerm)
            slotProofs.push({ sourceInfo, afterSource, afterTerm })
        } else if (beforeSource && afterSource && !sameOwner(baseline, trial, beforeSource.owner, afterSource.owner, map)) {
            return null
        }
    }
    if (!provedSamples.length) return null
    for (const afterTerm of afterTerms) {
        if (afterTerm.facetStep) continue
        if (provedSamples.some(s => afterTerm.from <= s.from && afterTerm.to >= s.to)) continue
        const mapped = mapTermBack(afterTerm, back, baseSource, trialSource)
        if (!mapped) return null
        const beforeTerm = beforeTerms.find(t => t.from === mapped.from && t.to === mapped.to &&
            Boolean(t.argument) === Boolean(afterTerm.argument))
        if (!beforeTerm || !sameReading(beforeTerm.value, afterTerm.value)) return null
    }
    return {
        arrival: Object.freeze({
            line: beforeRow.line,
            from: beforeArg.from,
            to: beforeArg.to,
            slot,
            text: mappedArg.text,
            value: afterArg.value,
            sourceName: slotProofs[0].sourceInfo.name,
        }),
        slotProofs,
    }
}

export function resolveTrialReceipt({ baseline, trial, scrub, map = line => line, back = null, watched = null } = {}) {
    if (!completeTrial(baseline) || !completeTrial(trial)) return null
    const origin = resolveScrubOrigin(baseline, trial, scrub, map)
    if (!origin) return null
    if (watched) {
        return proveWatched({
            baseline, trial, origin, scrub, map,
            beforeRow: watched.beforeRow,
            afterRow: watched.afterRow,
            beforeTerm: watched.beforeTerm,
            afterTerm: watched.afterTerm,
        })
    }
    const baseSource = baseline.experiment?.source ?? ''
    const trialSource = trial.experiment?.source ?? ''
    const arrivals = []
    const allProofs = []
    for (const afterRow of trial.sightings) {
        if (afterRow.displaced || afterRow.termsTruncated || afterRow === origin.after || !afterRow.terms?.length) continue
        const slots = new Set()
        for (const afterSample of afterRow.terms) {
            if (!afterSample.facetStep || afterSample.discarded) continue
            const afterSource = originOf(trial, afterSample.facetStep)
            if (!afterSource || afterSource !== origin.after || afterSource.displaced ||
                afterSource.seq >= afterRow.seq || afterSource.owner === afterRow.owner) continue
            slots.add(afterSample.slot)
        }
        if (!slots.size) continue
        const beforeRow = uniqueCounterpart(trial, baseline, afterRow, map, true)
        if (!beforeRow || !uniqueRow(baseline, beforeRow) || !uniqueRow(trial, afterRow)) return null
        for (const slot of slots) {
            const proved = proveSlot({
                baseline, trial, origin, scrub, map, back, baseSource, trialSource,
                beforeRow, afterRow, slot,
            })
            if (!proved) continue
            arrivals.push(proved.arrival)
            allProofs.push(...proved.slotProofs)
        }
    }
    if (!arrivals.length) return null
    const sparks = []
    const seenObs = new Set()
    for (const { sourceInfo, afterSource, afterTerm } of allProofs) {
        const obsKey = `${afterSource.seq}:${afterTerm.facetMs}`
        if (seenObs.has(obsKey)) continue
        seenObs.add(obsKey)
        const spark = sourceInfo.spark
        if (sparks.some(s => s.atMs === spark.atMs && sameVec3(s.position, spark.position))) continue
        sparks.push(spark)
    }
    if (!sparks.length) return null
    const first = arrivals[0]
    return Object.freeze({
        role: 'arrival',
        identity: JSON.stringify([baseline.basisDigest ?? '', origin.before.seq, arrivals.map(a => [a.line, a.from, a.to, a.slot])]),
        line: first.line,
        from: first.from,
        to: first.to,
        text: first.text,
        value: first.value,
        sourceName: first.sourceName,
        spark: sparks[0],
        sparks: Object.freeze(sparks),
        arrivals: Object.freeze(arrivals),
    })
}
