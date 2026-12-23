const gap = Object.freeze({ kind: 'break' })
const equal = (a, b) => a.every((x, i) => x === b[i])
export const samePlace = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9)

export const unavailable = Object.freeze({ kind: 'unavailable' })

export class TracePassage {
    kind = 'passage'
    events = []
    steps = 0

    constructor(from, limit = Infinity) {
        this.from = this.end = from
        this.limit = limit
        if (!from) this.break()
    }

    get overflow() { return this.steps > this.limit }
    get separated() {
        return this.events.length > 1 || this.events[0]?.kind === 'break'
    }

    break() {
        if (!this.overflow && this.events.at(-1)?.kind !== 'break') this.events.push(gap)
        this.end = null
        return this
    }

    stroke(point) { return this.step(point, true) }
    visit(point) { return this.step(point, false) }

    step(point, join) {
        if (!point) return this.break()
        const from = this.end
        this.end = point
        if (this.overflow || (from && equal(from, point))) return this
        if (!from && join) return this
        if (from && this.events.at(-1)?.kind === 'break') {
            this.events.push({ kind: 'visit', point: from })
            this.steps++
            if (this.overflow) return this
        }
        const last = this.events.at(-1)
        this.steps++
        if (!join) {
            if (from && !last) this.events.push({ kind: 'visit', point: from })
            this.events.push({ kind: 'visit', point })
        } else if (last?.kind === 'stroke') {
            last.points.push(point)
        } else {
            if (last?.kind === 'visit') this.events.pop()
            this.events.push({ kind: 'stroke', points: [from, point] })
        }
        return this
    }

    append(passage, coincides = equal) {
        if (passage.kind === 'unavailable' || passage.overflow) return unavailable
        if (!passage.events.length) return this
        if (passage === this) passage = structuredClone(passage)
        const shared = this.end && passage.from && coincides(this.end, passage.from)
        if (this.end && passage.from && !shared) this.break()
        for (const event of passage.events) {
            if (event.kind === 'break') this.break()
            else if (event.kind === 'visit') {
                if (!shared || event !== passage.events[0]) this.visit(event.point)
            } else {
                if (!this.end) this.end = event.points[0]
                else if (!shared || event !== passage.events[0]) this.visit(event.points[0])
                for (let i = 1; i < event.points.length; i++) this.stroke(event.points[i])
            }
        }
        this.end = passage.end
        return this
    }

    land(point) {
        const last = this.events.at(-1)
        if (!this.overflow && last && last.kind !== 'break') {
            if (last.kind === 'stroke') last.points[last.points.length - 1] = point
            else last.point = point
        }
        this.end = point
        return this
    }
}

export function previewLine(passage) {
    if (passage.kind === 'unavailable' || passage.overflow) return null
    const line = []
    for (const event of passage.events) {
        if (event.kind === 'break') continue
        if (line.length) line.push(null)
        if (event.kind === 'visit') line.push(event.point, event.point)
        else for (const point of event.points) line.push(point)
    }
    return line.length ? line : null
}
