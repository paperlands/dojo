import { operandsOf } from '../witness.js'

const MAX_LINKS = 24
const MAX_EVENTS = 32

export function writeFlow(witness) {
    const origins = new Map(), links = new Map()
    const { experiment, truncated, filtered } = witness
    let incomplete = !experiment?.terms || experiment.extent !== 'finished' || truncated || !!filtered
    let reads = 0, readerPairs = 0, discarded = 0, unresolved = 0, omittedReads = 0, unobservedLoops = 0
    for (const row of witness.sightings) {
        if (row.termsTruncated || row.callsTruncated) incomplete = true
        if (row.nodeType === 'Loop' && !row.terms?.length) unobservedLoops++
        for (const write of row.writes) origins.set(write, row)
    }
    const lastReader = new Map()
    for (const row of witness.sightings) {
        const sites = row.applications && new Map()
        for (const call of row.applications ?? []) {
            for (const term of call.terms ?? []) if (term.write) sites.set(term, call.rule?.body?.line)
        }
        for (const read of operandsOf(row)) {
            if (!read.write) continue
            if (read.discarded) {
                discarded++
                continue
            }
            const origin = origins.get(read.write)
            if (!origin) {
                unresolved++
                continue
            }
            if (lastReader.get(read.write) !== row) {
                lastReader.set(read.write, row)
                readerPairs++
            }
            reads++
            const from = origin.line, to = row.line, via = sites?.get(read) ?? null
            const key = from + ':' + via + ':' + to
            const link = links.get(key)
            if (link) link.reads++
            else if (links.size < MAX_LINKS) links.set(key, {
                from, via, to, reads: 1, firstWrite: origin.seq, firstRead: row.seq,
            })
            else omittedReads++
        }
    }
    if (unresolved || unobservedLoops) incomplete = true
    let first = null
    if (!incomplete && origins.size > lastReader.size) {
        for (const [write, row] of origins) {
            if (lastReader.has(write)) continue
            first = row
            break
        }
    }
    return Object.freeze({
        rows: witness.sightings.length, writes: origins.size, reads, readerPairs, discarded, unresolved, unobservedLoops,
        incomplete, unread: incomplete ? null : origins.size - lastReader.size,
        firstUnread: first ? Object.freeze({ line: first.line, seq: first.seq }) : null,
        links: Object.freeze([...links.values()].map(Object.freeze)), omittedReads,
    })
}

export function createInformationFlow(current, publish) {
    const identities = new WeakMap()
    let next = 0
    function id(object) {
        if (!object || typeof object !== 'object') return null
        if (!identities.has(object)) identities.set(object, ++next)
        return identities.get(object)
    }

    const object = id => id == null ? null : 'o' + id
    const hand = row => 'h' + row.id
    const offer = (row, n) => n == null ? null : hand(row) + '.' + n
    function add(event, roles) {
        const row = current()
        if (publish) {
            publish(row, event, undefined, roles(event, row))
            return event
        }
        const events = row.flow ??= []
        if (events.length < MAX_EVENTS) return events.push(Object.freeze(event)) - 1
        row.omittedEvents = (row.omittedEvents ?? 0) + 1
    }

    return {
        record(origin, result) {
            const witness = result.witness ?? result.readings
            if (witness) add({ stage: 'record', origin, witness: id(witness), kind: witness.experiment?.kind, ...writeFlow(witness) },
                (e, row) => ({ from: { hand: hand(row) }, state: { witness: object(e.witness) } }))
        },
        offer(result, reference) {
            const { offer: n, publishMs } = current()
            add({ stage: 'offer', offer: n, publishMs, witness: id(result.witness ?? result.readings),
                reference: id(reference?.baseline?.witness), cue: id(result.cue), status: result.status },
                (e, row) => ({ from: { witness: object(e.witness), reference: object(e.reference) },
                    to: { offer: offer(row, e.offer) }, about: { cue: object(e.cue) } }))
        },
        cue(key, cue, previous) {
            if (key !== 'number-scrub' && key !== 'core-landing' && key !== 'witness') return
            return add({ stage: 'cue', key, offer: current().offer, previous: id(previous), paint: id(cue) },
                (e, row) => ({
                    from: key === 'number-scrub' ? { offer: offer(row, e.offer) } : { hand: hand(row) },
                    state: { paint: object(e.paint) }, about: { previous: object(e.previous) },
                }))
        },
        submit(row, { key, paint, offer: n }, frame, submitMs, at) {
            publish(row, { stage: 'submit', key, offer: n, paint, submitMs, frame }, at, {
                from: { paint: object(paint) }, to: { render: frame == null ? null : 'v' + frame },
                about: { offer: key === 'number-scrub' ? offer(row, n) : null },
            })
        },
        answer(input, plot, reused) {
            add({ stage: reused ? 'reuse-answer' : 'answer', input: id(input),
                witness: id(plot?.scrub?.witness), series: id(plot?.preview && plot.values),
                values: plot?.preview ? plot.values.length : null },
                e => ({ from: { input: object(e.input), witness: object(e.witness) }, state: { series: object(e.series) } }))
        },
        follow(witness, seeds, inspected, moves) {
            const key = id(witness)
            const events = current().flow
            const last = events?.at(-1)
            if (last?.stage === 'follow' && last.witness === key && moves != null && last.moves != null) {
                events[events.length - 1] = Object.freeze({
                    stage: 'follow', witness: key, calls: last.calls + 1,
                    seeds: last.seeds + seeds, inspected: last.inspected + inspected, moves: last.moves + moves,
                })
            } else add({ stage: 'follow', witness: key, calls: 1, seeds, inspected, moves },
                e => ({ from: { witness: object(e.witness) } }))
        },
        project(series, view, reused) {
            add({ stage: reused ? 'reuse-view' : 'project', witness: id(series.scrub?.witness),
                series: id(series.values), lens: id(view.lens), effects: view.lens?.effects?.length },
                e => ({ from: { series: object(e.series) }, state: { lens: object(e.lens) }, about: { witness: object(e.witness) } }))
        },
    }
}
