import { blockMarker, DO } from '../turtling/parse.js'
import { blockAround } from '../turtling/line_span.js'

export function createDoEndMatchingExtension({ Decoration, EditorView, StateField }) {
    const match = Decoration.mark({ class: 'cm-matchingBracket' })
    const missing = Decoration.mark({ class: 'cm-nonmatchingBracket' })
    const inside = Decoration.line({ class: 'cm-matched-block' })

    const project = ({ doc, selection }) => {
        const { head } = selection.main
        const row = doc.lineAt(head)
        const marker = blockMarker(row.text)
        if (!marker || head < row.from + marker.from || head > row.from + marker.to) return Decoration.none
        const room = blockAround(doc, row.number, row.text)
        if (!room) return Decoration.none
        const other = marker.word === DO ? room.closer : room.opener
        const mark = other ? match : missing
        const marks = [mark.range(row.from + marker.from, row.from + marker.to)]
        if (!other) return Decoration.set(marks)

        const peer = doc.line(other)
        const mate = blockMarker(peer.text)
        marks.push(match.range(peer.from + mate.from, peer.from + mate.to))
        const start = Math.min(other, row.number)
        const last = Math.max(other, row.number)
        return ({ visibleRanges }) => {
            const visible = marks.slice()
            let first = start
            for (const { from, to } of visibleRanges) {
                first = Math.max(first, doc.lineAt(from).number)
                const stop = Math.min(last, doc.lineAt(to).number)
                while (first <= stop) visible.push(inside.range(doc.line(first++).from))
            }
            return Decoration.set(visible, true)
        }
    }

    return StateField.define({
        create: project,
        update: (value, tr) => tr.docChanged || tr.selection ? project(tr.state) : value,
        provide: field => EditorView.decorations.from(field),
    })
}
