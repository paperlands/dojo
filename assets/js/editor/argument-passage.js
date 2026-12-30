import { createArgumentNote } from './proposal-ghost-text.js'

export function argumentStops(template, change, names = []) {
    const stops = []
    let removed = 0
    for (const match of template.matchAll(/\\.|\$\{(?:(\d+)(?::((?:\\.|[^\\}])*))?)?\}/gs)) {
        const [token, number, seed = ''] = match
        if (token[0] === '\\') {
            removed++
            continue
        }
        const from = change.from + match.index - removed
        const text = seed.replace(/\\(.)/gs, '$1')
        const to = from + text.length
        if (to - change.from > change.insert.length || change.insert.slice(from - change.from, to - change.from) !== text) return []
        removed += token.length - text.length
        if (+number > 0) stops.push({ from, to, caption: names[number - 1] })
        else stops.push({ from, to, exit: true })
    }
    return stops
}

const within = (range, stop) => range.from >= stop.from && range.to <= stop.to
const seated = (range, stop) => within(range, stop) &&
    (range.from !== range.to || (range.from > stop.from && range.to < stop.to))
const active = path => path != null && path.index < path.stops.length - 1

function advance(path, tr, inserted) {
    const start = () => inserted?.length ? { stops: inserted, index: 0 } : null
    if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) return null
    if (!active(path)) return start()
    const { stops } = path
    if (!tr.docChanged) {
        const index = stops.findIndex(s => !s.exit && seated(tr.newSelection.main, s))
        return index < 0 ? null : { stops, index }
    }
    const { index } = path
    const stop = stops[index]
    if (stop.exit) return start()
    let local = true
    tr.changes.iterChangedRanges((from, to) => {
        if (from < stop.from || to > stop.to) local = false
    })
    if (!local) return start()
    const mapped = stops.map(s => {
        const to = tr.changes.mapPos(s.to, 1)
        return { ...s, from: s.exit ? to : tr.changes.mapPos(s.from, -1), to }
    })
    if (!within(tr.newSelection.main, mapped[index])) return start()
    if (!inserted?.length) return { stops: mapped, index }
    mapped.splice(index, 1, ...inserted)
    const unique = mapped.filter((s, i) => !s.exit || !mapped[i - 1]?.exit || mapped[i - 1].to !== s.to)
    return { stops: unique, index }
}

export function createArgumentPassage(cm6) {
    const { EditorView, Decoration, StateEffect, StateField } = cm6
    const note = createArgumentNote(cm6)
    const set = StateEffect?.define()
    const enter = StateEffect?.define()
    const field = StateField?.define({
        create: () => null,
        update(path, tr) {
            const next = tr.effects.find(e => e.is(set))
            if (next) return next.value
            if (!tr.docChanged && !tr.selection) return path
            if (tr.newSelection.ranges.length !== 1) return null
            if (!tr.docChanged && tr.newSelection.eq(tr.startState.selection)) return path
            const inserted = tr.effects.find(e => e.is(enter))?.value
            return advance(path, tr, inserted)
        },
        provide: f => !note || !EditorView.decorations ? [] : EditorView.decorations.compute([f, 'selection'], state => {
            const path = state.field(f)
            if (!path) return Decoration.none
            const { from, to } = state.selection.main
            const stop = path.stops[path.index]
            const marks = active(path) ? path.stops.filter(s => !s.exit && s.from < s.to)
                .map(s => Decoration.mark({ class: 'cm-snippetField' }).range(s.from, s.to)) : []
            if (from < to && stop.caption && stop.from === from && stop.to === to)
                marks.push(note(state.doc.lineAt(to).to, stop.caption))
            return Decoration.set(marks, true)
        }),
    })
    const read = state => field && state?.field?.(field, false)
    return {
        field, read,
        active: state => active(read(state)),
        enter: stops => stops?.length && enter ? enter.of(stops) : [],
        restore(view, path) {
            if (path && set) view.dispatch({ effects: set.of(path) })
        },
        clear(view) {
            if (!read(view?.state)) return false
            view.dispatch({ effects: set.of(null) })
            return true
        },
        step(view, delta) {
            const path = read(view.state)
            if (!path || view.composing || view.state.readOnly) return false
            const index = path.index + delta
            const stop = path.stops[index]
            if (!stop) return index < 0 && active(path)
            view.dispatch({
                selection: { anchor: stop.from, head: stop.to },
                effects: set.of({ stops: path.stops, index }), scrollIntoView: true,
            })
            return true
        },
    }
}
