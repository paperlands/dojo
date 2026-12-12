import {
    findProse, cellAt, eyelineCell, cellBodyEnd, inMeadowRange, isPageDoc,
} from "./plang-mode.js"
import { temporal } from "../utils/temporal.js"

export function mountReach(view, { gate, publish }) {
    let attending = null
    let dead = false
    let hushedUntil = 0

    const hushed = () => performance.now() < hushedUntil

    const attend = (line) => {
        if (line === attending) return
        attending = line
        publish(line)
    }

    const reading = () => !view.hasFocus && view.state.selection.main.empty

    const enter = (cell, basis) => {
        if (dead || view.destroyed || !gate() || hushed() || !reading()) return
        const doc = view.state.doc
        if (doc !== basis || cell.end > doc.lines) return
        attend(cell.open)
        view.dispatch({ selection: { anchor: doc.line(cellBodyEnd(cell)).to } })
    }

    const onCursor = () => {
        if (!gate() || !view.state) return
        const { cells, meadows } = findProse(view.state.doc)
        const line = view.state.doc.lineAt(view.state.selection.main.head).number
        const cell = cellAt(cells, line)
        if (cell) attend(cell.open)
        else if (!inMeadowRange(meadows, line)) attend(null)

    }

    const onScroll = () => {
        if (!gate() || !view.state || hushed() || !reading()) return
        const state = view.state
        const { cells, meadows } = findProse(state.doc)
        if (!cells.length) return
        if (!isPageDoc(state.doc, meadows)) return

        view.requestMeasure({
            read: () => {
                const lineOf = (h) => state.doc.lineAt(view.lineBlockAtHeight(h).from).number
                const top = view.scrollDOM.scrollTop
                const first = lineOf(top)
                const last = lineOf(top + view.scrollDOM.clientHeight - 1)
                const cell = eyelineCell(cells, first, last)
                return cell && cell.open !== attending ? cell : null
            },

            write: (cell) => { if (cell) queueMicrotask(() => enter(cell, state.doc)) },
        })
    }

    const onCursorPaced = temporal.pace(onCursor, 80)
    const onScrollPaced = temporal.pace(onScroll, 120)
    view.dom.addEventListener('mouseup', onCursorPaced)
    view.dom.addEventListener('keyup', onCursorPaced)
    view.scrollDOM.addEventListener('scroll', onScrollPaced, { passive: true })

    return {

        reset(line = null) { attending = line },

        pause(ms = 0) { hushedUntil = ms > 0 ? performance.now() + ms : 0 },
        cleanup() {
            dead = true
            view.dom.removeEventListener('mouseup', onCursorPaced)
            view.dom.removeEventListener('keyup', onCursorPaced)
            view.scrollDOM.removeEventListener('scroll', onScrollPaced)
            onCursorPaced.cancel()
            onScrollPaced.cancel()
        },
    }
}
