import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as cm from '../../../priv/static/vendor/cm6.js'
import { caretAt, caretCommand, menuOffer } from '../../../assets/js/editor/caret.js'
import { createCompletionField } from '../../../assets/js/editor/completion-field.js'
import { classifyCursor } from '../../../assets/js/turtling/vocabulary.js'

function at(source, extensions = []) {
    return cm.EditorState.create({
        doc: source.replace('|', ''), selection: { anchor: source.indexOf('|') }, extensions,
    })
}

test('the same slot survives the transition from a bare form to a gap to an expression', () => {
    const [bare, gap, word] = ['fw|', 'fw |', 'fw le|'].map(s => caretAt(at(s)))
    assert.equal(bare.slot.kind, 'length')
    assert.equal(bare.slot, gap.slot)
    assert.equal(bare.slot, word.slot)
    assert.equal(bare.bare, true)
    assert.equal(gap.bare, false)
    assert.equal(word.open, null)
    assert.equal(caretCommand('tab', bare), 'fill')
    assert.equal(caretAt(at('###\nfw |')).phase, 'inert')
    assert.equal(caretAt(at('label "fw |"')).phase, 'inert')
})

test('incremental syntax agrees with cold replay through scope, fence and earlier-line changes', () => {
    const field = createCompletionField(cm)
    let state = at('def star(len, angle) do\n  as moon sky do\n    rt 32\n    fw |\n  end\nend', field.extension)
    const initial = field.siteOf(state)
    assert.equal(initial.prefix.scope.being, 'moon')
    assert.deepEqual(initial.prefix.scope.params, ['len', 'angle'])
    assert.equal(initial.prefix.rhythm.turn, 32)
    const update = spec => {
        state = state.update(spec).state
        const next = field.siteOf(state)
        assert.deepEqual(next, caretAt(state))
        assert.deepEqual(next.context, classifyCursor(state.doc.toString(), next.head))
        return next
    }
    assert.equal(update({}), initial)
    const typed = update(state.replaceSelection('le'))
    assert.notEqual(typed, initial)
    assert.equal(typed.prefix, initial.prefix)
    const fenced = update({ changes: { from: 0, insert: '###\n' } })
    assert.equal(fenced.phase, 'inert')
    assert.equal(fenced.prefix.rhythm.turn, null)
    update({ changes: { from: 0, to: 4 } })
    const moved = update({ selection: { anchor: 0 } })
    assert.deepEqual(moved.prefix.scope.params, [])
    update({ selection: { anchor: state.doc.length } })
    const edited = update({ changes: [{ from: 0, to: 3, insert: 'draw' }, { from: 9, to: 12, insert: 'step' }] })
    assert.equal(edited.prefix.scope.being, null)
    field.dispose()
})

test('only edits confined to the active line share its parser scope; the old menu always retires', () => {
    let source
    const field = createCompletionField({ ...cm, autocompletion(config) {
        source = config.override[0]
        return []
    } })
    let state = at('def star len do\n  fw l|\nend', field.extension)
    const query = () => source({ state, pos: state.selection.main.head, explicit: false })
    const first = field.siteOf(state)
    const menu = query()
    const len = menu.options.find(o => o.label === 'len')
    assert.ok(len)
    state = state.update(state.replaceSelection('e')).state
    const second = field.siteOf(state)
    assert.notEqual(second, first)
    assert.equal(second.surroundings, first.surroundings)
    len.apply({ state, dispatch: () => assert.fail('old range admitted') }, len, menu.from, menu.to)
    assert.ok(query().options.some(o => o.label === 'len'))
    state = state.update({ changes: { from: 9, to: 12, insert: 'leaf' } }).state
    const next = field.siteOf(state)
    assert.notEqual(next.surroundings, second.surroundings)
    const labels = query().options.map(o => o.label)
    assert.ok(labels.includes('leaf') && !labels.includes('len'))
    state = state.update(state.replaceSelection('\n')).state
    assert.notEqual(field.siteOf(state).surroundings, next.surroundings)
    field.dispose()
})

test('a when condition and its expression fallback keep separate witness trials', () => {
    let source
    const reads = []
    const field = createCompletionField({ ...cm, autocompletion(config) {
        source = config.override[0]
        return []
    } }, { getWitness: doc => { reads.push(doc); return null } })
    let state = at('let size = 10\nwhen s| do\nend', field.extension)
    const query = () => source({ state, pos: state.selection.main.head, explicit: true })
    assert.ok(query().options.some(o => o.label === 'size > 10'))
    state = state.update(state.replaceSelection('in')).state
    assert.ok(query().options.some(o => o.label === 'sin'))
    const body = state.doc.line(2).to
    state = state.update({ changes: { from: body, insert: ' # note' } }).state
    query()
    assert.equal(reads[0], 'let size = 10\nwhen 0 do\nend')
    assert.ok(reads.includes('let size = 10\nwhen 0 do # note\nend'))
    field.dispose()
})

test('the hint is a derived tooltip, dismissed for one site without an edit or undo step', () => {
    const field = createCompletionField(cm)
    const view = {
        state: at('def petal| do\n  \nend', [field.extension, cm.history()]),
        dispatch(spec) { this.state = this.state.update(spec).state },
    }
    const tips = () => view.state.facet(cm.showTooltip).filter(Boolean)
    const before = field.siteOf(view.state)
    assert.equal(before.phase, 'invite')
    assert.deepEqual(tips().map(t => t.pos), [9])
    assert.equal(caretCommand('tab', before), 'open-gap')
    assert.equal(caretCommand('enter', before), 'cross')
    field.close(view, { dismissWrap: true })
    assert.deepEqual(tips(), [])
    assert.equal(view.state.doc, before.doc)
    assert.equal(cm.undo(view), false)
    view.dispatch({ selection: { anchor: 0 } })
    view.dispatch({ selection: { anchor: 9 } })
    assert.equal(tips().length, 1)
    view.dispatch(view.state.replaceSelection(' '))
    assert.equal(field.siteOf(view.state).phase, 'optional')
    assert.deepEqual(tips(), [])
    field.dispose()
})

test('the invitation and the keyboard open the same gap; a retired button cannot open it twice', () => {
    const ownerDocument = {
        createElement() {
            return {
                children: [],
                append(child) { this.children.push(child) },
                setAttribute(name, value) { this[name] = value },
                addEventListener(type, handler) { this[type] = handler },
            }
        },
    }
    const field = createCompletionField({ ...cm, startCompletion: () => true })
    for (const [header, label] of [
        ['def petal', 'add a property'],
        ['def petal len', 'add a property'],
        ['as moon', 'draw on a sheet'],
        ['when "bell"', 'name the message'],
    ]) {
        const source = header + '| do\n  \nend'
        const view = {
            dom: { ownerDocument }, focus() {},
            state: at(source, field.extension),
            dispatch(spec) { this.state = this.state.update(spec).state },
        }
        const buttons = () => view.state.facet(cm.showTooltip).find(Boolean).create(view).dom.children
        const [add, enter] = buttons()
        assert.equal(add.textContent, label)
        assert.equal(add['aria-keyshortcuts'], 'Space')
        assert.equal(enter['aria-keyshortcuts'], 'Enter')
        assert.equal(view.state.doc.toString(), source.replace('|', ''))
        add.click()
        add.click()
        enter.click()
        assert.equal(view.state.doc.toString(), source.replace('|', ' '))
        assert.equal(view.state.selection.main.head, header.length + 1)
        view.state = at(source, field.extension)
        const [again, cross] = buttons()
        view.composing = true
        again.click()
        assert.equal(view.state.doc.toString(), source.replace('|', ''))
        view.composing = false
        cross.click()
        assert.equal(view.state.doc.toString(), source.replace('|', ''))
        assert.equal(view.state.selection.main.head, view.state.doc.line(2).to)
    }
    field.dispose()
})

test('a repeatable invitation returns after a name, never over matching choices', () => {
    for (const value of ['l', 'ang', 'size st']) {
        assert.equal(caretAt(at('def petal ' + value + '| do')).phase, 'optional')
    }
    for (const value of ['len', 'size angle', 'radius']) {
        const site = caretAt(at('def petal ' + value + '| do\n  \nend'))
        assert.equal(site.phase, 'invite')
        assert.equal(caretCommand('tab', site), 'cross')
        assert.equal(caretCommand('enter', site), 'cross')
    }
    assert.notEqual(caretAt(at('when "bell" msg| do')).phase, 'invite')
    assert.notEqual(caretAt(at('as moon world| do')).phase, 'invite')
})

test('only a complete control header can lend its next d to do', () => {
    for (const source of ['loop 5 d|', 'loop 5 d| do\n  \nend', 'loop 5 d| do\n\nend',
        'loop 5 d|\nend', 'when side > 4 d|', 'as bird d|', 'def wing size d|']) {
        const state = at(source)
        const { finish } = caretAt(state)
        assert.ok(finish, source)
        const { from, to, text, cursorOffset } = finish
        const result = state.update({ changes: { from, to, insert: text }, selection: { anchor: from + cursorOffset } }).state
        assert.equal(result.doc.toString(), source.split('|')[0] + 'o\n  \nend')
        assert.equal(result.selection.main.head, result.doc.line(2).to)
    }
    for (const source of ['fw d|', 'loop d|', 'when d| do', 'loop 2 + d|', 'when a > d| do',
        'loop 2 do d|', 'loop 2 d|elta', 'loop 2 # d|', '###\nloop 2 d|']) {
        assert.equal(caretAt(at(source)).finish, undefined, source)
    }
})
test('only the immediately waiting closer of this block can absorb a typed end', () => {
    const site = caretAt(at('loop 4 do\n  when 2>1 do\n    en|\n  end # keep\nend'))
    const { change, cursorOffset } = site.closer
    const doc = site.doc.replace(change.from, change.to, cm.Text.empty)
    assert.equal(doc.toString(), 'loop 4 do\n  when 2>1 do\n  end # keep\nend')
    assert.equal(doc.sliceString(change.from, change.from + cursorOffset), '  end')
    for (const src of ['en|\nend', 'loop 4 do\n  en|\n  fw 10\nend', 'loop 4 do\n  when 2>1 do\n    en|\nend',
        'loop 4 do\n  fw en|\nend', 'loop 4 do\n  en|\nend loop 2 do', 'loop 4 do\n  en|d\nend']) {
        assert.equal(caretAt(at(src)).closer, null, src)
    }
})
test('retirement is by edit effect, before any surface can choose a default', () => {
    const word = label => Object.freeze({ label, kind: 'local' })
    const site = caretAt(at('fw len|'))
    const len = word('len')
    assert.equal(menuOffer(site, [len]), null)
    const offer = menuOffer(site, [len, word('length')])
    assert.ok(Object.isFrozen(offer) && Object.isFrozen(offer.items))
    assert.equal(caretCommand('enter', site, { offer, item: len }), 'decline')
    const snippet = { ...len, applySpec: { snippet: 'len(${1:1})' } }
    assert.ok(menuOffer(site, [snippet]))
})

test('inBlock follows cell-bounded openers and Object.prototype words never crash caretAt', () => {
    const explicit = ['###', '```', 'def a do', '```', '```', '|', '```', '###'].join('\n')
    assert.equal(caretAt(at(explicit)).context.inBlock, false)
    const implicit = ['###', '```', 'def a do', '###', '|'].join('\n')
    assert.equal(caretAt(at(implicit)).context.inBlock, false)
    assert.equal(caretAt(at('end\nloop 3 do\n  |')).context.inBlock, true)
    for (const word of ['constructor', 'toString', 'valueOf', '__proto__']) {
        const site = caretAt(at(`${word} 1\nfw |`))
        assert.equal(site.phase, 'required')
        assert.equal(caretAt(at(`${word} |`)).form, null)
    }
})
