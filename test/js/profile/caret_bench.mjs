import assert from 'node:assert/strict'
import * as cm from '../../../priv/static/vendor/cm6.js'
import { createCompletionField } from '../../../assets/js/editor/completion-field.js'
import { createSlotInstrumentHost } from '../../../assets/js/editor/slot-instrument.js'
import { createInkTrayInstrument } from '../../../assets/js/editor/ink-tray.js'

let source
const field = createCompletionField({
    ...cm,
    autocompletion(config) {
        source = config.override[0]
        return []
    },
})
const host = createSlotInstrumentHost(cm, { instruments: [createInkTrayInstrument()] })

function sample(name, initial, extensions, edit, check) {
    let state = cm.EditorState.create({ doc: initial.replace('|', ''), selection: { anchor: initial.indexOf('|') }, extensions })
    const times = []
    for (let i = 0; i < 40; i++) {
        const start = performance.now()
        state = state.update(edit(state, i % 2)).state
        check(state)
        if (i >= 4) times.push(performance.now() - start)
    }
    times.sort((a, b) => a - b)
    console.log(name.padEnd(20), 'p50', times[18].toFixed(3), 'p95', times[34].toFixed(3), 'ms')
}

const alternate = (a, b) => (state, odd) => {
    const head = state.selection.main.head
    const from = head - (odd ? b : a).length
    const insert = odd ? a : b
    return { changes: { from, to: head, insert }, selection: { anchor: from + insert.length } }
}

for (const n of [100, 2500]) {
    const base = 'let length = 50\n' + 'fw 10\n'.repeat(n)
    const suffix = '\n' + 'rt 20\n'.repeat(n) + 'end'
    sample(n + ' scope', base + 'fw l|' + suffix, field.extension, alternate('l', 'le'), state => {
        const menu = source({ state, pos: state.selection.main.head, explicit: false })
        assert.ok(menu.options.some(row => row.label === 'length'))
    })
    sample(n + ' block', base + 'loop 3 do|' + suffix, field.extension, alternate('3 do', '30 do'), state => {
        assert.equal(field.siteOf(state).block.kind, 'insert-body')
    })
    sample(n + ' ink', base + 'fw l|\n' + 'color gold\n'.repeat(n), host.extension, alternate('l', 'le'), state => {
        const sets = state.facet(cm.EditorView.decorations)
        assert.equal(sets.reduce((count, marks) => count + marks.size, 0), n)
    })
    sample(n + ' earlier line', 'rt 30\n' + 'fw 20\n'.repeat(2 * n) + 'fw |', field.extension,
        (_, odd) => ({ changes: { from: 3, to: 5, insert: odd ? '11' : '22' } }),
        state => assert.equal(field.siteOf(state).prefix.rhythm.turn, Number(state.sliceDoc(3, 5))))
}
for (const n of [200, 2000, 5000]) {
    const doc = 'def petal len do\n' + '  fw l\n  rt 30\n'.repeat(n / 2) + 'end'
    let state = cm.EditorState.create({ doc, extensions: field.extension })
    const times = []
    for (let i = 0; i < 26; i++) {
        const pos = state.doc.line(2 + 2 * ((i * 37) % (n / 2))).to
        const start = performance.now()
        state = state.update({ selection: { anchor: pos } }).state
        const result = source({ state, pos, explicit: false })
        times.push(performance.now() - start)
        assert.ok(result.options.some(row => row.label === 'len'))
    }
    const first = times.shift()
    times.sort((a, b) => a - b)
    console.log((n + ' new rows').padEnd(20), 'first', first.toFixed(3), 'p50', times[12].toFixed(3), 'p95', times[23].toFixed(3), 'ms')
}
field.dispose()
host.dispose()
