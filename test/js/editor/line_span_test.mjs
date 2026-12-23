import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as cm from '../../../priv/static/vendor/cm6.js'
import { blockAround, lineSpan } from '../../../assets/js/turtling/line_span.js'
import { blockDelta, classify, PLACE, ROLE } from '../../../assets/js/turtling/parse.js'
import { extractRhythm } from '../../../assets/js/turtling/pointer_field.js'
import { blockOpenAt, blockScaffoldAt } from '../../../assets/js/turtling/forms.js'
import { createDoEndMatchingExtension } from '../../../assets/js/editor/do-end-matching.js'
import { createSlotInstrumentHost } from '../../../assets/js/editor/slot-instrument.js'
import { createInkTrayInstrument, scanColorTokens } from '../../../assets/js/editor/ink-tray.js'

const text = lines => cm.Text.of(lines)

test('each incoming place gets its own summary; tree partitioning cannot affect the answer', () => {
    const lines = Array.from({ length: 80 }, () => [
        'rt 9', 'end', 'loop 3 do', '  fw 5', '###', 'prose', '```', 'def petal do', 'end', '```', '###',
    ]).flat()
    const doc = text(lines)
    const flat = { lines: lines.length, line: n => ({ text: lines[n - 1] }) }
    assert.ok(doc.children)
    for (const place of Object.values(PLACE)) {
        for (const [lo, hi] of [[1, doc.lines + 1], [32, 33], [17, 481], [54, 719], [129, 129]]) {
            assert.deepEqual(lineSpan(doc, lo, hi, place), lineSpan(flat, lo, hi, place))
        }
    }
    assert.equal(lineSpan(doc), lineSpan(doc))
    const leaf = doc.children[0]
    assert.notEqual(lineSpan(leaf), lineSpan(leaf, 1, leaf.lines + 1, PLACE.cell))
})

test('neither body planning nor matching can borrow a closer across a cell or from an outer header', () => {
    const base = ['###', '```', 'loop 9 do', '  def name do', ...Array(75).fill('    fw 1'), '  end']
    for (const [tail, kind] of [
        [['end'], 'insert-body'],
        [['```', '```', 'end'], 'pair-end'],
        [['###', 'end'], 'pair-end'],
        [[], 'pair-end'],
    ]) {
        const lines = [...base, ...tail]
        const doc = text(lines)
        const pos = doc.line(4).to
        const plan = blockOpenAt(doc, pos)
        assert.equal(plan.kind, kind)
        assert.deepEqual(plan, blockOpenAt(lines.join('\n'), pos))
        assert.equal(blockAround(doc, 4).closer, base.length)
        assert.equal(blockAround(doc, base.length).opener, 4)
        lines[3] = '  def name'
        const bare = text(lines)
        const frame = blockScaffoldAt(bare, bare.line(4).to)
        assert.equal(frame.changes.insert.endsWith('end'), kind === 'pair-end')
        assert.deepEqual(frame, blockScaffoldAt(lines.join('\n'), bare.line(4).to))
    }
})

test('the painted pair uses the actual keyword, ignores prose/comments, and marks only visible block rows', () => {
    const doc = ['loop 2 do # do', ...Array(150).fill('  fw 10'), 'end', '###', 'loop 4 do', 'end'].join('\n')
    const base = cm.EditorState.create({ doc, extensions: createDoEndMatchingExtension(cm) })
    const marksAt = head => {
        const state = base.update({ selection: { anchor: head } }).state
        const [project] = state.facet(cm.EditorView.decorations)
        const visibleRanges = [{ from: 0, to: state.doc.line(3).to }]
        const marks = typeof project === 'function' ? project({ state, visibleRanges }) : project
        const marked = []
        marks.between(0, state.doc.length, (from, to) => marked.push(state.sliceDoc(from, to)))
        return marked
    }
    assert.deepEqual(marksAt(9), ['', 'do', '', '', 'end'])
    assert.deepEqual(marksAt(base.doc.line(152).to), marksAt(9))
    assert.deepEqual(marksAt(14), [])
    assert.deepEqual(marksAt(base.doc.length), [])
})

test('a partial string scan starts in the right role and keeps CRLF source coordinates', () => {
    const source = '###\r\ncolor red\r\n```\r\ncolor gold\r\n```'
    const tokens = scanColorTokens(source, { first: 2, last: 4 })
    assert.deepEqual(tokens, scanColorTokens(source))
    assert.equal(tokens.length, 1)
    assert.equal(source.slice(tokens[0].from, tokens[0].to), 'gold')
})

test('one edit rescans only the changed lines, extending through changed fence roles until they agree', () => {
    const ink = createInkTrayInstrument()
    const scanned = []
    const host = createSlotInstrumentHost(cm, { instruments: [{
        ...ink,
        decorations(doc, context) {
            scanned.push([context.range.first, context.range.last])
            return ink.decorations(doc, context)
        },
    }] })
    let state = cm.EditorState.create({
        doc: ['fw 1', '###', 'prose', 'color gold', '```', '###', ...Array(120).fill('color red')].join('\n'),
        extensions: host.extension,
    })
    scanned.length = 0
    state = state.update({ changes: { from: 3, to: 4, insert: '20' } }).state
    assert.deepEqual(scanned.pop(), [1, 1])
    const line = state.doc.line(3)
    state = state.update({ changes: { from: line.from, to: line.to, insert: '```' } }).state
    assert.deepEqual(scanned.pop(), [3, 6])
    assert.deepEqual(drops(state).map(d => d[1]), ['gold', ...Array(120).fill('red')])
    host.dispose()
})

test('computed ink is pulled after editing; a moved prism uses its new line and obsolete jobs are inert', () => {
    let mount, reads = 0, witness = { sightings: [{ line: 3, color: 'red' }] }
    const jobs = []
    const host = createSlotInstrumentHost({ ...cm, ViewPlugin: { define(make) { mount = make; return [] } } }, {
        instruments: [createInkTrayInstrument()],
        scheduleWorld: run => { jobs.push(run) },
        getWitness() { reads++; return witness },
    })
    const view = {
        state: cm.EditorState.create({ doc: 'fw 1\ncolor n', extensions: host.extension }),
        dispatch(spec) {
            const tr = this.state.update(spec)
            this.state = tr.state
            plugin.update({ docChanged: tr.docChanged, transactions: [tr] })
        },
    }
    const plugin = mount(view)
    const live = () => view.state.facet(cm.EditorView.decorations).at(-1).iter().value.spec.widget.witnessColors.length
    assert.equal(reads, 0)
    view.dispatch({ changes: { from: 0, insert: 'fw 2\n' } })
    jobs.shift()()
    assert.equal(reads, 0)
    assert.equal(live(), 0)
    jobs.shift()()
    assert.equal(reads, 1)
    assert.equal(live(), 1)
    witness = null
    host.refreshDecorations(view)
    assert.equal(live(), 0)
    jobs.shift()()
    assert.equal(reads, 2)
    assert.equal(live(), 0)
    view.dispatch({ changes: { from: 3, to: 4, insert: '9' } })
    assert.equal(live(), 0)
    plugin.destroy()
    jobs.shift()()
    assert.equal(reads, 2)
    host.dispose()
})

function drops(state) {
    const found = []
    for (const set of state.facet(cm.EditorView.decorations)) {
        set.between(0, state.doc.length, (from, _, mark) => {
            const { token } = mark.spec.widget
            found.push([from, token.text, token.kind])
        })
    }
    return found.sort((a, b) => a[0] - b[0])
}

test('mapped ink and line summaries equal cold replay after local, split, multi-range and fence edits', () => {
    const host = createSlotInstrumentHost(cm, { instruments: [createInkTrayInstrument()] })
    const alphabet = ['fw 2', 'rt 7', 'color gold', 'color n', '```', '###', 'loop 4 do', 'end', 'color rgb(1,2,3)', '']
    let seed = 771
    const rand = max => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % max
    const pick = () => alphabet[rand(alphabet.length)]
    let state = cm.EditorState.create({ doc: Array.from({ length: 145 }, pick).join('\n'), extensions: host.extension })
    for (let step = 0; step < 140; step++) {
        const cap = Math.floor(state.doc.length / 2)
        const edit = start => {
            const from = start + rand(cap - 6)
            return { from, to: from + rand(6), insert: [pick(), '\n', '', '\n' + pick() + '\n'][rand(4)] }
        }
        const changes = step % 3 ? [edit(0), edit(cap)] : edit(0)
        state = state.update({ changes }).state
        const src = state.doc.toString()
        const tokens = scanColorTokens(src).map(t => [t.from, t.text, t.kind]).sort((a, b) => a[0] - b[0])
        assert.deepEqual(drops(state), tokens, 'ink at edit ' + step)
        const rows = classify(src.split('\n'))
        const code = rows.filter(r => r.role === ROLE.code).map(r => r.text)
        const summary = lineSpan(state.doc)
        assert.equal(summary.depth, code.reduce((d, line) => d + blockDelta(line), 0))
        assert.deepEqual(summary.rhythm, extractRhythm(code.join('\n')))
    }
    host.dispose()
})
