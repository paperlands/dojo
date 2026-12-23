import { blockDelta, classifyLine, PLACE, ROLE } from './parse.js'
import { advanceRhythm, appendRhythm, emptyRhythm } from './command_words.js'

export function changedRoleRows({ startState, state, changes }) {
    const doc = state.doc
    const spans = []
    changes.iterChangedRanges((_from, to, newFrom, newTo) => {
        const first = doc.lineAt(newFrom).number
        const last = doc.lineAt(newTo).number
        const oldLast = startState.doc.lineAt(to).number
        const prev = spans.at(-1)
        if (prev && prev.last >= first) Object.assign(prev, { last, oldLast })
        else spans.push({ first, last, oldLast })
    })
    for (let i = 0; i < spans.length; i++) {
        const span = spans[i]
        const limit = spans[i + 1]?.first ?? doc.lines + 1
        let was = lineSpan(startState.doc, 1, span.oldLast + 1).next
        let now = lineSpan(doc, 1, span.last + 1).next
        while (was !== now && span.last + 1 < limit) {
            const { text } = doc.line(++span.last)
            was = classifyLine(was, text).next
            now = classifyLine(now, text).next
        }
    }
    return spans
}

const summaries = new WeakMap()

export function lineSpan(doc, from = 1, to = doc.lines + 1, place = PLACE.out) {
    const whole = from === 1 && to === doc.lines + 1
    const known = whole && summaries.get(doc)?.[place]
    if (known) return known

    let next = place
    let depth = 0
    let rhythm = emptyRhythm
    let boundary = false
    const opens = []
    const ends = []
    if (doc.children) {
        let start = 1
        for (const child of doc.children) {
            if (start >= to) break
            const end = start + child.lines
            if (end > from) {
                const part = lineSpan(child, Math.max(1, from - start + 1), Math.min(to, end) - start + 1, next)
                if (!boundary) {
                    for (let i = opens.length; i < part.ends.length; i++) ends.push(start - 1 + part.ends[i])
                }
                opens.length = part.boundary ? 0 : Math.max(0, opens.length - part.ends.length)
                for (const n of part.opens) opens.push(start - 1 + n)
                boundary ||= part.boundary
                depth += part.depth
                rhythm = appendRhythm(rhythm, part.rhythm)
                next = part.next
            }
            start = end
        }
    } else {
        for (let n = from; n < to; n++) {
            const { text } = doc.line(n)
            const step = classifyLine(next, text)
            const closedCell = next === PLACE.cell && step.role === ROLE.meadowClose
            next = step.next
            if (step.role === ROLE.cellOpen || step.role === ROLE.cellClose || closedCell) {
                boundary = true
                opens.length = 0
            } else if (step.role === ROLE.code) {
                const delta = blockDelta(text)
                depth += delta
                rhythm = advanceRhythm(rhythm, text)
                if (delta > 0) opens.push(n)
                if (delta < 0 && opens.pop() === undefined && !boundary) ends.push(n)
            }
        }
    }
    const result = Object.freeze({ next, depth, rhythm, opens: Object.freeze(opens), ends: Object.freeze(ends), boundary })
    if (whole) {
        const variants = summaries.get(doc) ?? []
        variants[place] = result
        summaries.set(doc, variants)
    }
    return result
}

export function blockAround(doc, line, text = doc.line(line).text) {
    const before = lineSpan(doc, 1, line)
    const step = classifyLine(before.next, text)
    if (step.role !== ROLE.code) return null
    const after = lineSpan(doc, line + 1, doc.lines + 1, step.next)
    return {
        opener: before.opens.at(-1),
        closer: after.ends[0],
        enoughEnds: after.ends.length > before.opens.length,
    }
}
