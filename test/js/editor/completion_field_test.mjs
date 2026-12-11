import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import * as real from '../../../priv/static/vendor/cm6.js'
import { createCompletionField, headerSeedSelection, selectionWrapEligibility } from '../../../assets/js/editor/completion-field.js'
import { PAINT_BOX } from '../../../assets/js/turtling/color_ink.js'
import { applyControlWrap, FORM_LIST } from '../../../assets/js/turtling/forms.js'

const makeHarness = (options = {}) => {
    const listeners = []
    const previews = []
    const clears = []
    const winListeners = new Map()
    const win = {
        addEventListener(type, fn) {
            if (!winListeners.has(type)) winListeners.set(type, new Set())
            winListeners.get(type).add(fn)
        },
        removeEventListener(type, fn) {
            winListeners.get(type)?.delete(fn)
        },
        emit(type, event = {}) {
            for (const fn of [...(winListeners.get(type) ?? [])]) fn(event)
        },
    }
    const harness = {
        status: null,
        selected: null,
        options: [],
        lastResult: null,
        source: null,
        bindings: null,
        domHandlers: null,
        config: null,
        accepted: null,
        closed: false,
        moved: null,
        starts: 0,
        snippet: null,
        previews,
        clears,
        win,
    }

    const stateFor = (doc, pos, readOnly = false) => {
        const selection = typeof pos === 'object' && pos !== null
            ? {
                anchor: Math.max(0, Math.min(doc.length, pos.anchor)),
                head: Math.max(0, Math.min(doc.length, pos.head ?? pos.anchor)),
            }
            : { anchor: Math.max(0, Math.min(doc.length, pos)) }
        return real.EditorState.create({
            doc,
            selection,
            extensions: readOnly ? [real.EditorState.readOnly.of(true)] : [],
        })
    }

    const view = {
        state: stateFor('', 0),
        destroyed: false,
        dom: { ownerDocument: { defaultView: win } },
        dispatch() {
            harness.notify({ docChanged: false, selectionSet: false })
        },
    }
    harness.view = view

    harness.notify = (flags = {}) => {
        for (const fn of listeners) {
            fn({
                state: view.state,
                docChanged: flags.docChanged === true,
                selectionSet: flags.selectionSet === true,
                view,
            })
        }
    }

    const cm6 = {
        ...real,
        EditorView: class FakeEditorView {
            static updateListener = {
                of(fn) {
                    listeners.push(fn)
                    return { listener: fn }
                },
            }
            static domEventHandlers(handlers) {
                harness.domHandlers = handlers
                return { handlers }
            }
        },
        autocompletion(config) {
            harness.config = config
            harness.source = config.override[0]
            return { config }
        },
        keymap: {
            of(bindings) {
                harness.bindings = bindings
                return { bindings }
            },
        },
        completionStatus() {
            return harness.status
        },
        selectedCompletion() {
            return harness.selected
        },
        moveCompletionSelection(forward, by) {
            return () => {
                harness.moved = { forward, by }
                return true
            }
        },
        acceptCompletion() {
            if (!harness.selected) return false
            harness.accepted = harness.selected.label
            if (harness.selected.label === 'arc' || harness.selected.label === 'loop') {
                harness.snippet = { field: 1, next: true, prev: false }
            }
            harness.status = null
            harness.selected = null
            harness.notify()
            return true
        },
        closeCompletion() {
            harness.closed = true
            harness.status = null
            harness.selected = null
            harness.notify()
            return true
        },
        startCompletion() {
            harness.starts += 1
            harness.status = 'active'
            harness.selected = harness.options[0] ?? null
            harness.notify()
            return true
        },
        hasNextSnippetField() {
            return harness.snippet?.next === true
        },
        hasPrevSnippetField() {
            return harness.snippet?.prev === true
        },
        nextSnippetField() {
            harness.snippet = { field: 2, next: false, prev: true }
            return true
        },
        prevSnippetField() {
            harness.snippet = { field: 1, next: true, prev: false }
            return true
        },
        clearSnippet() {
            harness.snippet = null
            return true
        },
    }

    const field = createCompletionField(cm6, {
        ...options,
        schedule: (run) => {
            run()
            return null
        },
        onPreview: (preview) => previews.push(preview),
        onPreviewClear: () => clears.push(1),
    })

    harness.cm6 = cm6
    harness.field = field

    harness.setDoc = (doc, pos = doc.length, readOnly = false) => {
        view.state = stateFor(doc, pos, readOnly)
    }

    harness.setSelection = (doc, anchor, head, { readOnly = false, notify = true } = {}) => {
        view.state = stateFor(doc, { anchor, head }, readOnly)
        if (notify) harness.notify({ selectionSet: true, docChanged: false })
    }

    harness.runSource = (doc, pos = doc.length, explicit = false, readOnly = false) => {
        harness.setDoc(doc, pos, readOnly)
        const head = view.state.selection.main.head
        const result = harness.source({ state: view.state, pos: head, explicit })
        harness.lastResult = result
        harness.options = result?.options ?? []
        return result
    }

    harness.select = (label) => {
        const option = harness.lastResult?.options.find((entry) => entry.label === label)
        if (!option) throw new Error(`missing option ${label}`)
        harness.status = 'active'
        harness.selected = option
        harness.notify()
        return option
    }

    harness.blur = () => {
        harness.status = null
        harness.selected = null
        harness.notify()
    }

    harness.key = (name) => {
        const binding = harness.bindings.find((entry) => entry.key === name)
        if (!binding) throw new Error(`missing key ${name}`)
        return binding.run(view)
    }

    return harness
}

describe('createCompletionField', () => {
    test('graceful no-op without autocompletion or EditorView', () => {
        const field = createCompletionField({})
        assert.deepEqual(field.extension, [])
        assert.equal(field.isOpen(null), false)
        assert.equal(field.isSnippetActive(null), false)
        assert.equal(field.close(null), false)
        assert.equal(field.clearSnippet(null), false)
        assert.doesNotThrow(() => field.dispose())
    })

    test('constructs against the real vendored CM6 without a DOM', () => {
        const field = createCompletionField(real)
        assert.equal(field.extension.length, 5)
        const state = real.EditorState.create({ doc: '' })
        assert.equal(field.isOpen({ state }), false)
        assert.equal(field.isSnippetActive({ state }), false)
        field.dispose()
    })

    test('source is quiet on prose, comments, strings, readOnly, empty lines, and bare command space', () => {
        const harness = makeHarness()
        assert.equal(harness.runSource('###\nprose here', 11), null)
        assert.equal(harness.runSource('# note', 4), null)
        assert.equal(harness.runSource("label 'hi'", 8), null)
        assert.equal(harness.runSource('', 0), null)
        assert.equal(harness.runSource('fw ', 3), null)
        assert.equal(harness.runSource('fw s', 4, false, true), null)
    })

    test('source blooms on a facet and on one typed character, and explicit Ctrl-Space opens', () => {
        const harness = makeHarness()
        const facet = harness.runSource('A.', 2)
        assert.ok(facet)
        assert.ok(facet.options.some((option) => option.label === 'position'))

        const typed = harness.runSource('f', 1)
        assert.ok(typed)
        assert.ok(typed.options.some((option) => option.label === 'fw'))

        const explicit = harness.runSource('fw ', 3, true)
        assert.ok(explicit)
        assert.ok(explicit.options.some((option) => option.label === 'sin'))
    })

    test('witness values reach the source', () => {
        const harness = makeHarness({
            getWitness: () => ({ sightings: [{ line: 1, endLine: 1, seq: 1, vars: { pulse: 7 } }] }),
        })
        const result = harness.runSource('fw ', 3, true)
        assert.ok(result.options.some((option) => option.label === 'pulse'))
    })

    test('Enter on blank iconic palette or exact 0-arg command closes and returns false for newline', () => {
        const harness = makeHarness()
        const iconic = harness.runSource('', 0, true)
        assert.ok(iconic)
        assert.ok(iconic.options.some((o) => o.label === 'fw'))
        assert.ok(iconic.options.some((o) => o.label === 'loop'))
        assert.equal(iconic.options.some((o) => o.label === 'limitRecurse'), false)
        assert.equal(harness.config.tooltipClass(), 'cm-completion-iconic')
        harness.select('fw')
        assert.equal(harness.previews.length, 0)
        assert.equal(harness.key('Enter'), false)
        assert.equal(harness.closed, true)

        const exactZero = makeHarness()
        exactZero.runSource('hide', 4)
        exactZero.select('hide')
        assert.equal(exactZero.key('Enter'), false)
        assert.equal(exactZero.closed, true)
    })

    test('Enter on filtered verb commits form; ArrowRight navigates iconic strip and Enter accepts', () => {
        const harness = makeHarness()
        harness.runSource('f', 1)
        harness.select('fw')
        assert.equal(harness.key('Enter'), true)
        assert.equal(harness.accepted, 'fw')

        const iconic = makeHarness()
        iconic.runSource('loop 5 do\n  ', 12, true)
        assert.ok(iconic.options.some((o) => o.label === 'end'))
        iconic.select('fw')
        assert.equal(iconic.key('ArrowRight'), true)
        assert.equal(iconic.key('Enter'), true)
        assert.equal(iconic.accepted, 'fw')
    })

    test('Enter delegates to onFallbackEnter when completion menu is closed', () => {
        let called = false
        const harness = makeHarness({ onFallbackEnter: () => { called = true; return true } })
        assert.equal(harness.key('Enter'), true)
        assert.equal(called, true)
    })

    test('Ctrl-Space starts completion and Escape delegates', () => {
        let escaped = null
        const harness = makeHarness({ onEscape: () => { escaped = true; return true } })
        harness.runSource('fw ', 3, true)
        assert.equal(harness.key('Ctrl-Space'), true)
        assert.equal(harness.status, 'active')
        assert.equal(harness.key('Escape'), true)
        assert.equal(escaped, true)
    })

    test('Tab priority: completion, then snippet field, then fallback, then false', () => {
        const harness = makeHarness({ onFallbackTab: () => true })
        harness.runSource('arc', 3)
        harness.select('arc')
        assert.equal(harness.key('Tab'), true)
        assert.equal(harness.accepted, 'arc')
        assert.equal(harness.snippet.field, 1)
        assert.equal(harness.field.isSnippetActive(harness.view), true)

        assert.equal(harness.key('Tab'), true)
        assert.equal(harness.snippet.field, 2)
        assert.equal(harness.key('Shift-Tab'), true)
        assert.equal(harness.snippet.field, 1)

        harness.snippet = null
        harness.status = null
        assert.equal(harness.key('Tab'), true)

        const quiet = makeHarness({ onFallbackTab: () => false })
        quiet.runSource('fw', 2)
        assert.equal(quiet.key('Tab'), false)
    })

    test('preview carries the exact splice, compact ghost, focus, and readout', () => {
        const harness = makeHarness()
        harness.runSource('fw', 2)
        harness.select('fw')
        const preview = harness.previews.at(-1)
        assert.equal(preview.candidateDoc, 'fw 50')
        assert.equal(preview.ghostText, ' 50')
        assert.deepEqual(preview.focus, { line: 1, endLine: 1 })
        assert.equal(preview.item.label, 'fw')
        assert.equal(preview.readout, null)

        harness.blur()
        assert.equal(harness.clears.length, 1)
    })

    test('multi-line preview compacts the ghost while keeping the full moonlight candidate', () => {
        const harness = makeHarness()
        harness.runSource('loo', 3)
        harness.select('loop')
        const preview = harness.previews.at(-1)
        assert.ok(preview.candidateDoc.includes('\n'))
        assert.ok(preview.ghostText.includes('… end'))
        assert.ok(!preview.ghostText.includes('\n'))
        assert.equal(preview.focus.endLine, 3)
    })

    test('math previews expose their live readout', () => {
        const harness = makeHarness()
        harness.runSource('fw s', 4)
        harness.select('sin')
        const preview = harness.previews.at(-1)
        assert.equal(preview.candidateDoc, 'fw sin(30)')
        assert.equal(preview.ghostText, 'in(30)')
        assert.equal(preview.readout, '→ 0.5')
    })

    test('preview clears on close, blur, and dispose', () => {
        const harness = makeHarness()
        harness.runSource('fw', 2)
        harness.select('fw')
        assert.equal(harness.previews.length, 1)
        harness.field.close(harness.view)
        assert.equal(harness.clears.length, 1)

        harness.runSource('fw', 2)
        harness.select('fw')
        harness.blur()
        assert.equal(harness.clears.length, 2)

        harness.runSource('fw', 2)
        harness.select('fw')
        harness.field.dispose()
        assert.equal(harness.clears.length, 3)
    })

    test('the face reports open and snippet state', () => {
        const harness = makeHarness()
        harness.runSource('arc', 3)
        harness.select('arc')
        assert.equal(harness.field.isOpen(harness.view), true)
        assert.equal(harness.field.isSnippetActive(harness.view), false)
        harness.key('Tab')
        assert.equal(harness.field.isOpen(harness.view), false)
        assert.equal(harness.field.isSnippetActive(harness.view), true)
        assert.equal(harness.field.clearSnippet(harness.view), true)
        assert.equal(harness.field.isSnippetActive(harness.view), false)
    })

    test('autofilled preview snippets select tabstops on non-branching forms while branching forms stay open', () => {
        const acceptedItems = []
        const realHarness = (doc, pos, opts = {}) => {
            const listeners = []
            let bindings = []
            let sourceFn = null
            let status = null
            let selected = null
            let lastRes = null
            let started = 0
            let state = null
            const cm6 = {
                ...real,
                EditorView: class TestView {
                    static updateListener = {
                        of(fn) {
                            listeners.push(fn)
                            return { listener: fn }
                        },
                    }
                },
                autocompletion(config) {
                    sourceFn = config.override[0]
                    return []
                },
                keymap: {
                    of(list) {
                        bindings = list
                        return []
                    },
                },
                completionStatus: () => status,
                selectedCompletion: () => selected,
                acceptCompletion(v) {
                    if (!selected || !lastRes) return false
                    const opt = selected
                    const { from, to } = lastRes
                    status = null
                    selected = null
                    opt.apply(v, opt, from, to)
                    return true
                },
                closeCompletion() {
                    status = null
                    selected = null
                    return true
                },
                startCompletion() {
                    started += 1
                    status = 'active'
                    return true
                },
            }
            const field = createCompletionField(cm6, opts)
            state = real.EditorState.create({ doc, selection: { anchor: pos } })
            const view = {
                get state() { return state },
                destroyed: false,
                dispatch(spec) {
                    const tr = state.update(spec)
                    state = tr.state
                    for (const fn of listeners) {
                        fn({
                            state,
                            changes: tr.changes,
                            docChanged: tr.docChanged,
                            selectionSet: tr.selection != null,
                            view,
                        })
                    }
                },
            }
            const openAt = (explicit = false) => {
                const head = state.selection.main.head
                lastRes = sourceFn({ state, pos: head, explicit })
                status = lastRes ? 'active' : null
                selected = lastRes?.options?.[0] ?? null
                return lastRes
            }
            const pick = (label, key = 'Tab') => {
                const res = openAt()
                assert.ok(res, `no completion for ${label}`)
                selected = res.options.find((o) => o.label === label)
                assert.ok(selected, `missing option ${label}`)
                const binding = bindings.find((b) => b.key === key)
                return binding.run(view)
            }
            const key = (k) => {
                const binding = bindings.find((b) => b.key === k)
                return binding ? binding.run(view) : false
            }
            const type = (text) => {
                const main = state.selection.main
                view.dispatch({
                    changes: { from: main.from, to: main.to, insert: text },
                    selection: { anchor: main.from + text.length },
                })
            }
            const backspace = () => {
                const main = state.selection.main
                const from = main.from === main.to ? Math.max(0, main.from - 1) : main.from
                view.dispatch({
                    changes: { from, to: main.to, insert: '' },
                    selection: { anchor: from },
                })
            }
            return {
                field,
                view,
                pick,
                key,
                type,
                backspace,
                doc: () => state.doc.toString(),
                sel: () => [state.selection.main.from, state.selection.main.to],
                started: () => started,
                snippetActive: () => field.isSnippetActive(view),
                dispose: () => field.dispose(),
            }
        }

        const fw = realHarness('f', 1, { onAcceptForm: (_v, item) => acceptedItems.push(item.label) })
        fw.pick('fw')
        assert.equal(fw.doc(), 'fw 50')
        assert.deepEqual(fw.sel(), [3, 5])
        assert.equal(fw.snippetActive(), true)
        fw.key('Tab')
        assert.deepEqual(fw.sel(), [5, 5])
        assert.equal(fw.snippetActive(), false)
        fw.dispose()

        const hide = realHarness('hi', 2, { onAcceptForm: (_v, item) => acceptedItems.push(item.label) })
        hide.pick('hide')
        assert.equal(hide.doc(), 'hide')
        assert.deepEqual(hide.sel(), [4, 4])
        assert.equal(hide.snippetActive(), false)
        hide.dispose()

        const loop = realHarness('lo', 2, { onAcceptForm: (_v, item) => acceptedItems.push(item.label) })
        loop.pick('loop')
        assert.equal(loop.doc(), 'loop  do\n  \nend')
        assert.deepEqual(loop.sel(), [5, 5])
        assert.equal(loop.snippetActive(), false)
        loop.dispose()

        const nestedLoop = realHarness('  lo', 4, { onAcceptForm: (_v, item) => acceptedItems.push(item.label) })
        nestedLoop.pick('loop')
        assert.equal(nestedLoop.doc(), '  loop  do\n    \n  end')
        assert.deepEqual(nestedLoop.sel(), [7, 7])
        nestedLoop.dispose()

        const color = realHarness('co', 2, { onAcceptForm: (_v, item) => acceptedItems.push(item.label) })
        color.pick('color')
        assert.equal(color.doc(), 'color ')
        assert.deepEqual(color.sel(), [6, 6])
        assert.equal(color.snippetActive(), false)
        color.dispose()

        const letForm = realHarness('le', 2, { onAcceptForm: (_v, item) => acceptedItems.push(item.label) })
        letForm.pick('let')
        assert.equal(letForm.doc(), 'let ')
        assert.deepEqual(letForm.sel(), [4, 4])
        assert.equal(letForm.snippetActive(), false)
        letForm.dispose()

        const defForm = realHarness('  de', 4, { onAcceptForm: (_v, item) => acceptedItems.push(item.label) })
        defForm.pick('def')
        assert.equal(defForm.doc(), '  def name do\n    \n  end')
        assert.deepEqual(defForm.sel(), [6, 10])
        assert.equal(defForm.snippetActive(), true)
        defForm.type('petal')
        defForm.key('Tab')
        assert.deepEqual(defForm.sel(), [19, 19])
        assert.equal(defForm.started(), 1)
        defForm.dispose()

        const sin = realHarness('fw s', 4, { onAcceptForm: (_v, item) => acceptedItems.push(item.label) })
        sin.pick('sin')
        assert.equal(sin.doc(), 'fw sin(30)')
        assert.deepEqual(sin.sel(), [7, 9])
        assert.equal(sin.snippetActive(), true)
        sin.key('Tab')
        assert.deepEqual(sin.sel(), [10, 10])
        assert.equal(sin.snippetActive(), false)
        sin.dispose()

        assert.deepEqual(acceptedItems, ['fw', 'hide', 'loop', 'loop', 'color', 'let', 'def', 'sin'])
    })

    test('optionClass tags commands, control forms, defs, math, and colors with distinct classes', () => {
        const harness = makeHarness()
        const clsOf = (doc, pos, label, explicit = false) => {
            const result = harness.runSource(doc, pos, explicit)
            const option = result.options.find((entry) => entry.label === label)
            assert.ok(option, label)
            return harness.config.optionClass(option)
        }

        const doc = 'def petal do\n  fw 50\nend\n'
        assert.equal(clsOf(doc, doc.length, 'fw', true), 'cm-dojo-opt cm-dojo-kind-verb cm-dojo-role-command')
        assert.equal(clsOf(doc, doc.length, 'loop', true), 'cm-dojo-opt cm-dojo-kind-keyword cm-dojo-role-control')
        assert.equal(clsOf(doc, doc.length, 'petal', true), 'cm-dojo-opt cm-dojo-kind-def')
        assert.equal(clsOf('fw s', 4, 'sin'), 'cm-dojo-opt cm-dojo-kind-function')
        assert.equal(clsOf('color g', 7, 'gold'), 'cm-dojo-opt cm-dojo-kind-color')
    })

    test('nested expression snippets preserve outer tabstops, Backspace exits empty single-slot snippet, and Enter commits whole line', () => {
        const snippetClears = []
        const fallbackEnters = []
        const makeReal = (doc, pos, opts = {}) => {
            const listeners = []
            let bindings = []
            let sourceFn = null
            let status = null
            let selected = null
            let lastRes = null
            let state = null
            const cm6 = {
                ...real,
                EditorView: class TestView {
                    static updateListener = {
                        of(fn) {
                            listeners.push(fn)
                            return { listener: fn }
                        },
                    }
                },
                autocompletion(config) {
                    sourceFn = config.override[0]
                    return []
                },
                keymap: {
                    of(list) {
                        bindings = list
                        return []
                    },
                },
                completionStatus: () => status,
                selectedCompletion: () => selected,
                acceptCompletion(v) {
                    if (!selected || !lastRes) return false
                    const opt = selected
                    const { from, to } = lastRes
                    status = null
                    selected = null
                    opt.apply(v, opt, from, to)
                    return true
                },
                closeCompletion() {
                    status = null
                    selected = null
                    return true
                },
                startCompletion() {
                    status = 'active'
                    return true
                },
            }
            const field = createCompletionField(cm6, opts)
            state = real.EditorState.create({ doc, selection: { anchor: pos } })
            const view = {
                get state() { return state },
                destroyed: false,
                dispatch(spec) {
                    const tr = state.update(spec)
                    state = tr.state
                    for (const fn of listeners) {
                        fn({
                            state,
                            changes: tr.changes,
                            docChanged: tr.docChanged,
                            selectionSet: tr.selection != null,
                            view,
                        })
                    }
                },
            }
            const pick = (label, key = 'Tab') => {
                const head = state.selection.main.head
                lastRes = sourceFn({ state, pos: head, explicit: false })
                assert.ok(lastRes, `no completions for ${label}`)
                status = 'active'
                selected = lastRes.options.find((o) => o.label === label)
                assert.ok(selected, `missing option ${label}`)
                return bindings.find((b) => b.key === key).run(view)
            }
            const key = (k) => bindings.find((b) => b.key === k).run(view)
            const type = (text) => {
                const main = state.selection.main
                view.dispatch({
                    changes: { from: main.from, to: main.to, insert: text },
                    selection: { anchor: main.from + text.length },
                })
            }
            const backspace = () => {
                const main = state.selection.main
                const from = main.from === main.to ? Math.max(0, main.from - 1) : main.from
                view.dispatch({
                    changes: { from, to: main.to, insert: '' },
                    selection: { anchor: from },
                })
            }
            return {
                field,
                view,
                pick,
                key,
                type,
                backspace,
                doc: () => state.doc.toString(),
                sel: () => [state.selection.main.from, state.selection.main.to],
                snippetActive: () => field.isSnippetActive(view),
                dispose: () => field.dispose(),
            }
        }

        const composed = makeReal('ar', 2)
        composed.pick('arc')
        assert.equal(composed.doc(), 'arc 50 90')
        assert.deepEqual(composed.sel(), [4, 6])
        composed.type('si')
        composed.pick('sin')
        assert.equal(composed.doc(), 'arc sin(30) 90')
        assert.deepEqual(composed.sel(), [8, 10])
        composed.type('mo')
        composed.pick('mod')
        assert.equal(composed.doc(), 'arc sin(mod(10, 3)) 90')
        assert.deepEqual(composed.sel(), [12, 14])
        composed.type('9')
        composed.key('Tab')
        assert.equal(composed.doc(), 'arc sin(mod(9, 3)) 90')
        assert.deepEqual(composed.sel(), [15, 16])
        composed.key('Tab')
        assert.deepEqual(composed.sel(), [17, 17])
        assert.equal(composed.snippetActive(), true)
        composed.key('Tab')
        assert.deepEqual(composed.sel(), [18, 18])
        assert.equal(composed.snippetActive(), true)
        composed.key('Tab')
        assert.deepEqual(composed.sel(), [19, 21])
        assert.equal(composed.doc().slice(...composed.sel()), '90')
        composed.key('Tab')
        assert.deepEqual(composed.sel(), [21, 21])
        assert.equal(composed.snippetActive(), false)
        composed.dispose()

        const back = makeReal('fw', 2, { onSnippetClear: () => snippetClears.push('cleared') })
        back.pick('fw')
        assert.equal(back.doc(), 'fw 50')
        assert.equal(back.snippetActive(), true)
        back.backspace()
        assert.equal(back.doc(), 'fw ')
        assert.equal(back.snippetActive(), false)
        assert.deepEqual(snippetClears, ['cleared'])
        back.dispose()

        const enterLine = makeReal('ar', 2)
        enterLine.pick('arc')
        enterLine.type('si')
        enterLine.pick('sin')
        assert.equal(enterLine.key('Enter'), true)
        assert.equal(enterLine.doc(), 'arc sin(30) 90\n')
        assert.equal(enterLine.snippetActive(), false)
        enterLine.dispose()

        const enterBlock = makeReal('de', 2, {
            onFallbackEnter: () => {
                fallbackEnters.push('body')
                return true
            },
        })
        enterBlock.pick('def')
        assert.equal(enterBlock.key('Enter'), true)
        assert.deepEqual(fallbackEnters, ['body'])
        assert.equal(enterBlock.snippetActive(), false)
        enterBlock.dispose()
    })

    test('branching chip strip opens at discrete holes, navigates horizontally, and falls back on non-matching prefix', () => {
        const accepted = []
        const harness = makeHarness({
            onAcceptForm: (_view, item, meta) => accepted.push({ label: item.label, via: meta?.via, action: item.branchAction }),
        })

        const loopBranch = harness.runSource('loop  do\n  \nend', 5)
        assert.ok(loopBranch)
        assert.equal(harness.config.tooltipClass(), 'cm-completion-branch')
        assert.deepEqual(
            loopBranch.options.map((o) => o.label),
            ['5', 'forever', 'until', 'when'],
        )
        harness.select('5')
        assert.equal(harness.key('ArrowRight'), true)
        assert.deepEqual(harness.moved, { forward: true, by: 'option' })
        assert.equal(harness.key('ArrowLeft'), true)
        assert.deepEqual(harness.moved, { forward: false, by: 'option' })

        const filtered = harness.runSource('loop f do\n  \nend', 6)
        assert.equal(harness.config.tooltipClass(), 'cm-completion-branch')
        assert.deepEqual(filtered.options.map((o) => o.label), ['forever'])

        const fallback = harness.runSource('loop s do\n  \nend', 6)
        assert.equal(harness.config.tooltipClass(), '')
        assert.ok(fallback.options.some((o) => o.label === 'sin'))

        const colorBranch = harness.runSource('color ', 6)
        assert.equal(harness.config.tooltipClass(), 'cm-completion-branch')
        assert.ok(colorBranch.options.some((o) => o.label === PAINT_BOX[0].name))

        const foreverResult = harness.runSource('loop  do\n  \nend', 5)
        const foreverOpt = harness.select('forever')
        let state = real.EditorState.create({ doc: 'loop  do\n  \nend', selection: { anchor: 5 } })
        harness.view.state = state
        harness.view.dispatch = (tr) => {
            state = state.update(tr).state
            harness.view.state = state
        }
        harness.cm6.acceptCompletion = () => {
            foreverOpt.apply(harness.view, foreverOpt, foreverResult.from, foreverResult.to)
            harness.status = null
            harness.selected = null
            return true
        }
        assert.equal(harness.key('Enter'), true)
        assert.equal(state.doc.toString(), 'loop forever do\n  \nend')
        assert.deepEqual(accepted.at(-1), { label: 'forever', via: 'enter', action: 'body' })
    })

    test('source stays quiet on block-opening do and numeric literals, and unnavigated Enter rejects non-prefix fuzzy matches', () => {
        const harness = makeHarness()
        assert.equal(harness.runSource('def name do', 11), null)
        assert.equal(harness.runSource('loop 5 do', 9), null)
        assert.equal(harness.runSource('as sky do', 9), null)
        assert.equal(harness.runSource('fw 2', 4), null)
        assert.equal(harness.runSource('wait 0.2', 8), null)
        assert.equal(harness.runSource('loop 2 do\n  \nend', 6), null)
        assert.equal(harness.runSource('let x = 2', 9), null)

        const fuzzy = makeHarness()
        fuzzy.runSource('fw x', 4)
        fuzzy.select('exp')
        assert.equal(fuzzy.key('Enter'), false)
        assert.equal(fuzzy.closed, true)
        assert.equal(fuzzy.accepted, null)

        const navigatedFuzzy = makeHarness()
        navigatedFuzzy.runSource('fw x', 4)
        navigatedFuzzy.select('exp')
        assert.equal(navigatedFuzzy.key('ArrowDown'), true)
        assert.equal(navigatedFuzzy.key('Enter'), true)
        assert.equal(navigatedFuzzy.accepted, 'exp')
    })

    test('selectionWrapEligibility accepts code selections and rejects empty, whitespace, or meadow prose', () => {
        const doc = 'fw 50\nrt 90\n'
        assert.equal(selectionWrapEligibility(doc, 0, 0), null)
        assert.equal(selectionWrapEligibility('   \n  ', 0, 5), null)
        assert.deepEqual(selectionWrapEligibility(doc, 0, 5), {
            from: 0,
            to: 5,
            fromLine: 0,
            toLine: 0,
        })
        assert.deepEqual(selectionWrapEligibility(doc, 0, 6), {
            from: 0,
            to: 6,
            fromLine: 0,
            toLine: 0,
        })
        assert.deepEqual(selectionWrapEligibility(doc, 0, 11), {
            from: 0,
            to: 11,
            fromLine: 0,
            toLine: 1,
        })

        const meadow = '###\nhello meadow\n```\nfw 50\nrt 90\n```\n'
        const proseStart = meadow.indexOf('hello')
        assert.equal(selectionWrapEligibility(meadow, proseStart, proseStart + 5), null)
        const codeStart = meadow.indexOf('fw 50')
        const codeEnd = meadow.indexOf('rt 90') + 5
        assert.ok(selectionWrapEligibility(meadow, codeStart, codeEnd))
    })

    test('headerSeedSelection targets the editable header seed of wrapped control blocks', () => {
        const doc = 'fw 50\nrt 90'
        for (const [id, expectedSeed] of [['loop', '5'], ['def', 'name'], ['when', '2>1']]) {
            const form = FORM_LIST.find((f) => f.id === id)
            const wrapped = applyControlWrap(doc, { from: 0, to: doc.length }, form)
            const sel = headerSeedSelection(wrapped, form)
            const nextDoc = doc.slice(0, wrapped.from) + wrapped.insert + doc.slice(wrapped.to)
            assert.equal(nextDoc.slice(sel.anchor, sel.head), expectedSeed)
        }
    })

    test('selection wrap source returns filter:false control pills and yields to active snippets or shouldYield', () => {
        const doc = 'fw 50\nrt 90'
        const harness = makeHarness()
        const result = harness.runSource(doc, { anchor: 0, head: doc.length })
        assert.ok(result)
        assert.equal(result.filter, false)
        assert.equal(result.from, 0)
        assert.equal(result.to, doc.length)
        assert.deepEqual(result.options.map((o) => o.label), ['loop', 'def', 'as', 'when'])
        assert.equal(harness.config.tooltipClass(), 'cm-completion-branch cm-completion-wrap')

        const backward = harness.runSource(doc, { anchor: doc.length, head: 0 })
        assert.ok(backward)
        assert.equal(backward.from, 0)
        assert.equal(backward.to, doc.length)
        assert.equal(backward.filter, false)

        harness.snippet = { field: 1, next: true, prev: false }
        assert.equal(harness.runSource(doc, { anchor: 0, head: doc.length }), null)
        harness.snippet = null

        const yielding = makeHarness({
            shouldYield: (_doc, _pos, opts) => Boolean(opts?.selection),
        })
        assert.equal(yielding.runSource(doc, { anchor: 0, head: doc.length }), null)
    })

    test('selection wrap waits for pointerup during drags and remembers Escape dismissal per selection', () => {
        const doc = 'fw 50\nrt 90'
        const harness = makeHarness()
        harness.domHandlers.pointerdown({ button: 0, target: null }, harness.view)
        harness.setSelection(doc, 0, 5)
        assert.equal(harness.starts, 0)

        harness.win.emit('pointerup')
        assert.equal(harness.starts, 1)

        harness.field.close(harness.view, { dismissWrap: true })
        assert.equal(harness.runSource(doc, { anchor: 0, head: 5 }), null)
        harness.setSelection(doc, 0, 5)
        assert.equal(harness.starts, 1)

        harness.setSelection(doc, 0, doc.length)
        assert.equal(harness.starts, 2)
        assert.ok(harness.runSource(doc, { anchor: 0, head: doc.length }))

        harness.domHandlers.pointerdown(
            { button: 0, target: { closest: (sel) => sel === '.cm-tooltip-autocomplete' } },
            harness.view,
        )
        assert.equal(harness.status, 'active')
    })

    test('wrap mode is keyboard-safe: unnavigated Enter passes through, arrows preview on canvas only, apply wraps and suppresses seed re-open', () => {
        const doc = 'fw 50\nrt 90'
        const accepted = []
        const harness = makeHarness({
            onAcceptForm: (_view, item, meta) => accepted.push({ label: item.label, wrapControl: item.wrapControl, via: meta?.via }),
        })
        const res = harness.runSource(doc, { anchor: 0, head: doc.length })
        harness.select('loop')
        assert.equal(harness.previews.length, 0)

        assert.equal(harness.key('Enter'), false)
        assert.equal(harness.closed, true)
        assert.equal(harness.accepted, null)

        harness.closed = false
        harness.runSource(doc, { anchor: 0, head: doc.length })
        const loopOpt = harness.select('loop')
        assert.equal(harness.key('ArrowRight'), true)
        assert.deepEqual(harness.moved, { forward: true, by: 'option' })
        harness.notify()
        const preview = harness.previews.at(-1)
        assert.ok(preview)
        assert.equal(preview.ghostText, null)
        assert.equal(preview.candidateDoc, 'loop 5 do\n  fw 50\n  rt 90\nend')
        assert.deepEqual(preview.context, { kind: 'wrap', from: 0, to: doc.length })

        let dispatchedMeta = null
        harness.view.dispatch = (tr) => {
            dispatchedMeta = tr
            harness.view.state = harness.view.state.update(tr).state
            harness.notify({ docChanged: true, selectionSet: true })
        }
        harness.cm6.acceptCompletion = () => {
            loopOpt.apply(harness.view, loopOpt, res.from, res.to)
            harness.status = null
            harness.selected = null
            return true
        }

        assert.equal(harness.key('Enter'), true)
        assert.equal(harness.view.state.doc.toString(), 'loop 5 do\n  fw 50\n  rt 90\nend')
        const main = harness.view.state.selection.main
        assert.equal(harness.view.state.doc.toString().slice(main.from, main.to), '5')
        assert.equal(dispatchedMeta.userEvent, 'input.wrap')
        assert.deepEqual(accepted.at(-1), { label: 'loop', wrapControl: true, via: 'enter' })

        const startsAfterWrap = harness.starts
        harness.notify({ selectionSet: true, docChanged: false })
        assert.equal(harness.starts, startsAfterWrap)
        assert.equal(
            harness.source({ state: harness.view.state, pos: main.head, explicit: false }),
            null,
        )

        const tabHarness = makeHarness()
        tabHarness.runSource(doc, { anchor: 0, head: doc.length })
        tabHarness.select('def')
        assert.equal(tabHarness.key('Tab'), true)
        assert.equal(tabHarness.accepted, 'def')
    })
})

