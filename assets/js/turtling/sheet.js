import { registryView } from './publication.js'

const projections = new WeakMap()

function projectionState(scheduler) {
    const { displayRevision: display, spatialRevision: spatial } = scheduler
    const state = projections.get(scheduler)
    if (state && state.basis.display === display && state.basis.spatial === spatial) return state
    const basis = Object.freeze({ display, spatial, moving: scheduler.hasInFlight?.() === true })
    const next = { basis, displayed: state?.displayed, preview: state?.preview }
    projections.set(scheduler, next)
    return next
}

function indexMarks(marks) {
    if (!marks?.size) return null
    const byFrame = new Map()
    for (const [frame, entries] of marks) byFrame.set(frame, Object.freeze(registryView(entries)))
    return Object.freeze(registryView(byFrame))
}

export function projectionAt(scheduler, at, { present = false } = {}) {
    const state = projectionState(scheduler)
    const { basis, displayed, preview } = state
    if (displayed?.basis === basis && displayed.at === at) return displayed
    let sample = preview
    if (preview?.basis !== basis || preview.at !== at) {
        const previous = displayed?.at === at ? displayed : preview?.at === at ? preview : null
        const marks = basis.moving ? indexMarks(scheduler.projectDisplayAt(at, previous?.marks)) : null
        sample = Object.freeze({ basis, at, marks })
    }
    if (present || displayed?.at === at) state.displayed = sample
    else state.preview = sample
    return sample
}

export class PaperRegistry extends Map {
    #order = new Map()
    #reports = new Set()
    #waiting = new Map()
    #serial = 0
    #arrivals = 0
    #onMembership

    constructor(onMembership) {
        super()
        this.#onMembership = onMembership
    }

    set(id, frame) {
        if (this.get(id) === frame) return this
        this.#onMembership()
        if (!this.has(id)) this.#order.set(id, ++this.#serial)
        super.set(id, frame)
        this.reportChanged(frame)
        this.#waiting.delete(id)
        if (frame.channel.length || frame.sheet.pending) this.enroll(frame)
        return this
    }

    delete(id) {
        this.#onMembership()
        this.#order.delete(id)
        this.#reports.delete(id)
        this.#waiting.delete(id)
        return super.delete(id)
    }

    clear() {
        this.#onMembership()
        this.#order.clear()
        this.#reports.clear()
        this.#waiting.clear()
        super.clear()
    }

    enroll(frame) {
        const id = frame.id
        if (this.#waiting.has(id) || this.get(id) !== frame) return
        this.#waiting.set(id, this.#order.get(id))
        this.#arrivals++
    }

    *#ordered() {
        const start = this.#arrivals
        for (const [id, rank] of [...this.#waiting].sort((a, b) => a[1] - b[1])) {
            if (this.#waiting.get(id) !== rank) continue
            yield id
            if (start === this.#arrivals) continue
            for (const next of this.keys()) {
                if (this.#order.get(next) > rank && this.#waiting.has(next)) yield next
            }
            return
        }
    }

    reportChanged(frame) {
        if (this.get(frame.id) !== frame) return
        if (frame.canReport?.() ?? true) this.#reports.add(frame.id)
        else this.#reports.delete(frame.id)
    }

    *reporting() {
        if (!this.#reports.size) return
        const ids = [...this.#reports].sort((a, b) => this.#order.get(a) - this.#order.get(b))
        for (const id of ids) yield this.get(id)
    }
    get hasPendingPaper() { return this.#waiting.size > 0 }
    *pendingPaper() {
        if (!this.#waiting.size) return
        for (const id of this.#ordered()) {
            const frame = this.get(id), rank = this.#order.get(id)
            try {
                yield [id, frame]
            } finally {
                if (this.#order.get(id) === rank && this.get(id) === frame && !frame.channel.length && !frame.sheet.pending)
                    this.#waiting.delete(id)
            }
        }
    }
}

export class Sheet {
    #generation = Symbol()
    #version = 0
    #pose = null
    #marks = new Map()
    #pending = null
    #onPending

    constructor(onPending) {
        this.#onPending = onPending
        this.marks = Object.freeze(registryView(this.#marks))
        Object.freeze(this)
    }

    get generation() { return this.#generation }
    get version() { return this.#version }
    get pose() { return this.#pose }
    get pending() { return this.#pending }

    #withdraw(keys) {
        if (!this.#pending) return
        for (const key of keys) delete this.#pending[key]
        if (!Object.keys(this.#pending).length) this.#pending = null
    }

    static retirePose(sheet) {
        sheet.#pose = null
        sheet.#withdraw(['head', 'view'])
    }
    static publish(sheet, key, event) {
        const fresh = !sheet.#pending
        ;(sheet.#pending ??= {})[key] = event
        if (event.type === 'head' || event.type === 'view') {
            sheet.#pose = event
        } else {
            if (event.removed) sheet.#marks.delete(key)
            else sheet.#marks.set(key, event)
            sheet.#version++
        }
        if (fresh) sheet.#onPending?.()
    }

    static take(sheet) {
        const updates = sheet.#pending
        sheet.#pending = null
        return updates
    }

    static erase(sheet) {
        sheet.#withdraw(sheet.#marks.keys())
        sheet.#marks.clear()
        sheet.#generation = Symbol()
        sheet.#version++
    }

    *at(sample) {
        for (const [key, mark] of this.#marks) {
            if (!sample?.has(key)) yield [key, mark]
        }
        if (sample) for (const entry of sample) if (!entry[1].removed) yield entry
    }
}
