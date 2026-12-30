import test from 'node:test'
import assert from 'node:assert/strict'
import * as cm from '../../../priv/static/vendor/cm6.js'
import { argumentStops, createArgumentPassage } from '../../../assets/js/editor/argument-passage.js'
import { FORM_LIST, argumentNames, insertionOf } from '../../../assets/js/turtling/forms.js'

test('the same authored insertion locates each argument, including indented forms and escaped seeds', () => {
    for (const form of FORM_LIST) {
        const { snippet, text } = insertionOf(form, 3)
        if (!snippet) continue
        const stops = argumentStops(snippet, { from: 3, insert: text }, argumentNames(form))
        assert.equal(stops.length, snippet.match(/\$\{/g)?.length ?? 0, form.id)
        if (stops.at(-1)?.exit) assert.equal(stops.at(-1).to, 3 + text.length, form.id)
    }
    const change = { from: 2, insert: 'f($a}, 50)' }
    const template = 'f(${1:\\$a\\}}, ${2:50})${}'
    assert.deepEqual(argumentStops(template, change).map(s => [s.from, s.to]), [[4, 7], [9, 11], [12, 12]])
    assert.deepEqual(argumentStops(template, { from: 2, insert: 'f(x)' }), [])
})

function arc() {
    const path = createArgumentPassage(cm)
    const view = {
        state: cm.EditorState.create({ extensions: [path.field, cm.history()] }),
        dispatch(spec) { view.state = spec instanceof cm.Transaction ? spec.state : view.state.update(spec).state },
    }
    const changes = { from: 0, insert: 'arc 50 90' }
    const stops = argumentStops('arc ${1:50} ${2:90}${}', changes, ['radius', 'angle °'])
    view.dispatch({ changes, selection: { anchor: 4, head: 6 }, effects: path.enter(stops), annotations: cm.Transaction.addToHistory.of(false) })
    return { view, path }
}

test('the pointer can revisit a known argument but cannot create a new passage from a matching range', () => {
    const { view, path } = arc()
    path.step(view, 1)
    view.dispatch({ selection: { anchor: 5 } })
    assert.equal(path.read(view.state).index, 0)
    view.dispatch({ changes: { from: 5, insert: '1' }, selection: { anchor: 6 } })
    assert.ok(path.step(view, 1))
    const { from, to } = view.state.selection.main
    assert.equal(view.state.sliceDoc(from, to), '90')
    view.dispatch({ selection: { anchor: 1 } })
    view.dispatch({ selection: { anchor: from, head: to } })
    assert.equal(path.step(view, -1), false)
    assert.equal(path.read(view.state), null)
})

test('collapsing a selection at an argument edge retires the passage', () => {
    const { view, path } = arc()
    const { from, to } = view.state.selection.main
    assert.equal(view.state.sliceDoc(from, to), '50')
    view.dispatch({ selection: { anchor: to } })
    assert.equal(path.read(view.state), null)
})

test('undo, redo and edits across arguments retire the path rather than selecting unrelated text', () => {
    const { view, path } = arc()
    view.dispatch({ changes: { from: 4, to: 6, insert: '100' } })
    assert.ok(path.active(view.state))
    assert.ok(cm.undo(view))
    assert.equal(path.read(view.state), null)
    assert.ok(cm.redo(view))
    assert.equal(path.read(view.state), null)
    const other = arc()
    other.view.dispatch({ changes: { from: 5, to: 8, insert: '6' } })
    assert.equal(other.path.read(other.view.state), null)
})
