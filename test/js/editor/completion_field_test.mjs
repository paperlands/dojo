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
            extensions: [real.history(), real.EditorState.readOnly.of(readOnly)],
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
        schedule: (run) => {
            run()
            return null
        },
        ...options,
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
        const result = harness.source({ state: view.state, pos: view.state.selection.main.from, explicit })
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
        assert.ok(field.extension.length > 0)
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

    test('statements and facets need no witness, and completing end with itself retires the menu', () => {
        const reads = []
        const harness = makeHarness({ getWitness: doc => reads.push(doc) })
        const doc = 'as charge do\n  fw 1\nend'
        assert.equal(harness.runSource(doc, doc.length), null)
        assert.equal(harness.previews.length, 0)
        harness.runSource('A.', 2)
        assert.deepEqual(reads, [])
    })

    test('witness values reach the source', () => {
        const harness = makeHarness({
            getWitness: () => ({ sightings: [{ line: 1, endLine: 1, seq: 1, vars: { pulse: 7 } }] }),
        })
        const result = harness.runSource('fw ', 3, true)
        assert.ok(result.options.some((option) => option.label === 'pulse'))
    })

    test('Enter on blank statement palette commits, and an exact 0-arg command has no menu to close', () => {
        const harness = makeHarness()
        const palette = harness.runSource('', 0, true)
        assert.ok(palette)
        assert.ok(palette.options.some((o) => o.label === 'fw'))
        assert.ok(palette.options.some((o) => o.label === 'loop'))
        assert.equal(palette.options.some((o) => o.label === 'limitRecurse'), false)
        assert.equal(harness.config.tooltipClass(), '')
        harness.select('fw')
        assert.equal(harness.previews.length, 0)
        assert.equal(harness.key('Enter'), false)
        assert.equal(harness.closed, true)

        const exactZero = makeHarness()
        assert.equal(exactZero.runSource('hide', 4), null)
        assert.equal(exactZero.key('Enter'), false)
    })

    test('a typed identical completion retires the menu while snippets, frames, and ambiguous prefixes stay', () => {
        const harness = makeHarness()
        const doc = 'def name len do\n  fw len\nend'
        const at = doc.indexOf('fw len') + 6
        assert.equal(harness.runSource(doc, at), null)

        const partialDoc = 'def name len do\n  fw le\nend'
        const partialAt = partialDoc.indexOf('fw le') + 5
        const partial = harness.runSource(partialDoc, partialAt)
        assert.equal(partial.filter, false)
        assert.equal(partial.validFor, undefined)
        assert.equal(harness.runSource(doc, at), null)
        const stale = partial.options.find(o => o.label === 'len')
        harness.view.dispatch = () => assert.fail('an obsolete option tried to dispatch')
        stale.apply(harness.view, stale, partial.from, partial.to)
        assert.ok(harness.runSource('hi'))
        assert.equal(harness.runSource('hide'), null)
        assert.ok(harness.runSource('loop  do\n  \nend', 5))
        assert.equal(harness.runSource('loop 5 do\n  \nend', 6), null)

        const ambiguous = 'def name len length do\n  fw len\nend'
        const amb = ambiguous.indexOf('fw len') + 6
        const result = harness.runSource(ambiguous, amb)
        assert.ok(result.options.some((option) => option.label === 'len'))
        assert.ok(result.options.some((option) => option.label === 'length'))

        const def = makeHarness()
        assert.ok(def.runSource('def', 3))
        const sin = makeHarness()
        assert.ok(sin.runSource('fw sin', 6))
    })

    test('Enter on filtered verb commits form; a blank statement palette stays a plain list', () => {
        const harness = makeHarness()
        harness.runSource('f', 1)
        harness.select('fw')
        assert.equal(harness.key('Enter'), true)
        assert.equal(harness.accepted, 'fw')

        const palette = makeHarness()
        palette.runSource('loop 5 do\n  ', 12, true)
        assert.ok(palette.options.some((o) => o.label === 'end'))
        assert.equal(palette.config.tooltipClass(), '')
        palette.select('fw')
        assert.equal(palette.key('Enter'), false)
        assert.equal(palette.closed, true)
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
        harness.runSource('ar', 2)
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
        quiet.runSource('  ', 2)
        assert.equal(quiet.key('Tab'), false)
    })

    test('an exact command immediately retires the menu left over from its prefix', () => {
        const harness = makeHarness()
        harness.runSource('fw 50\nr')
        harness.select('rt')
        assert.equal(harness.previews.length, 1)
        harness.setDoc('fw 50\nrt')
        harness.status = 'pending'
        harness.notify({ docChanged: true, selectionSet: true })
        assert.equal(harness.status, null)
        assert.equal(harness.clears.length, 1)
        assert.equal(harness.previews.length, 1)
    })

    test('automatic discovery and fast confirmation do not run the witness evaluator', () => {
        let reads = 0
        const h = makeHarness({ getWitness: () => { reads++; return null } })
        const doc = 'let size = 40\nfw si'
        h.runSource(doc)
        h.runSource('let size = 40\nwhen  do', 19)
        h.status = 'pending'
        h.key('Tab')
        assert.equal(reads, 0)
        h.runSource(doc, doc.length, true)
        assert.equal(reads, 1)
    })

    test('a plain edit has one patch from preview to admission and a spent option cannot run twice', () => {
        const h = makeHarness()
        const result = h.runSource('let size = 40\nfw siz')
        const option = h.select('size')
        const preview = h.previews.at(-1)
        const writes = []
        h.view.dispatch = spec => writes.push(spec)
        option.apply(h.view, option, result.from, result.to)
        option.apply(h.view, option, result.from, result.to)
        assert.equal(writes.length, 1)
        assert.equal(writes[0].changes, preview.change)
        assert.equal(writes[0].changes.insert, 'size')
    })

    for (const key of ['Tab', 'Enter']) test(key + ' takes the exact invitation before the popup paints', async () => {
        const h = makeHarness()
        h.setDoc('let size = 40\nfw siz')
        h.status = 'pending'
        h.notify({ docChanged: true, selectionSet: true })
        await Promise.resolve()
        const preview = h.previews.at(-1)
        assert.ok(preview.isCurrent())
        assert.ok(h.field.isOpen(h.view))
        const state = h.view.state
        const cx = { state, pos: state.selection.main.from, explicit: false }
        const invitation = h.source(cx)
        assert.equal(h.source(cx), invitation)
        const writes = []
        h.view.dispatch = spec => writes.push(spec)
        assert.equal(h.key(key), true)
        assert.equal(writes.length, 1)
        assert.equal(writes[0].changes, preview.change)
        assert.equal(writes[0].annotations.value, invitation.options[0])
        assert.equal(preview.isCurrent(), false)
    })
    test('a closed menu cannot be clicked later, even at the identical site', () => {
        const h = makeHarness()
        const result = h.runSource('hi')
        const option = h.select('hide')
        h.blur()
        h.view.dispatch = () => assert.fail('retired option dispatched')
        option.apply(h.view, option, result.from, result.to)
    })

    test('preview carries the exact splice, compact ghost, focus, and readout', () => {
        const harness = makeHarness()
        harness.runSource('f', 1)
        harness.select('fw')
        const preview = harness.previews.at(-1)
        assert.equal(preview.candidateDoc, 'fw 50')
        assert.equal(preview.ghostText, 'w 50')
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
        harness.runSource('f', 1)
        harness.select('fw')
        assert.equal(harness.previews.length, 1)
        harness.field.close(harness.view)
        assert.equal(harness.clears.length, 1)

        harness.runSource('f', 1)
        harness.select('fw')
        harness.blur()
        assert.equal(harness.clears.length, 2)

        harness.runSource('f', 1)
        harness.select('fw')
        harness.field.dispose()
        assert.equal(harness.clears.length, 3)
    })

    test('the face reports open and snippet state', () => {
        const harness = makeHarness()
        harness.runSource('ar', 2)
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
            state = real.EditorState.create({
                doc, selection: { anchor: pos },
                extensions: field.extension.filter(ext => ext instanceof real.StateField),
            })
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
        assert.equal(defForm.snippetActive(), false)
        defForm.type('petal')
        defForm.key('Tab')
        assert.equal(defForm.doc(), '  def petal  do\n    \n  end')
        assert.deepEqual(defForm.sel(), [12, 12])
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

    test('nested expression snippets preserve outer tabstops, Backspace exits empty single-slot snippet, and Enter confirms in place', () => {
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
            state = real.EditorState.create({
                doc, selection: { anchor: pos },
                extensions: field.extension.filter(ext => ext instanceof real.StateField),
            })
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
        const forward = [[12, 13], [15, 16], [17, 17], [18, 18], [19, 21], [21, 21]]
        for (const stop of forward.slice(0, -1).reverse()) {
            assert.equal(composed.key('Shift-Tab'), true)
            assert.deepEqual(composed.sel(), stop)
        }
        composed.type('420')
        for (const [from, to] of forward.slice(1)) {
            assert.equal(composed.key('Tab'), true)
            assert.deepEqual(composed.sel(), [from + 2, to + 2])
        }
        assert.equal(composed.doc(), 'arc sin(mod(420, 3)) 90')
        assert.equal(composed.snippetActive(), false)
        composed.dispose()

        const shared = makeReal('f', 1)
        shared.pick('fw')
        shared.type('si')
        shared.pick('sin')
        shared.key('Tab')
        assert.deepEqual(shared.sel(), [10, 10])
        assert.equal(shared.snippetActive(), false, 'two coincident exits are one landing')
        shared.key('Shift-Tab')
        assert.deepEqual(shared.sel(), [7, 9])
        shared.view.dispatch({ selection: { anchor: 0 } })
        assert.equal(shared.key('Shift-Tab'), false)
        shared.dispose()
        const back = makeReal('f', 1, { onSnippetClear: () => snippetClears.push('cleared') })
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
        assert.equal(enterLine.doc(), 'arc sin(30) 90')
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
        assert.deepEqual(fallbackEnters, [])
        assert.deepEqual(enterBlock.sel(), [14, 14])
        assert.equal(enterBlock.snippetActive(), false)
        enterBlock.dispose()
    })

    test('branching chip strip opens at discrete holes, navigates horizontally, and falls back on non-matching prefix', () => {
        const accepted = []
        const harness = makeHarness({
            onAcceptForm: (_view, item, meta) => accepted.push({ label: item.label, via: meta?.via }),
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
        let state = harness.view.state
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
        assert.deepEqual(accepted.at(-1), { label: 'forever', via: 'enter' })
    })

    test('typing narrows by prefix, without a second section sort in the browser', () => {
        const h = makeHarness()
        for (const [text, first] of [['fw 100\nr', 'rt'], ['fw s', 'sin'], ['fw m', 'mod'], ['fw c', 'cos'],
            ['let steps = 8\nfw s', 'steps'], ['e', 'erase'], ['loop 5 do\n  e', 'end'], ['loop 5 d', 'do']]) {
            const { options } = h.runSource(text)
            assert.equal(options[0].label, first, text)
            assert.ok(options.every(item => !item.section && item.label.startsWith(text.at(-1))), text)
        }
    })
    test('the first ghost precedes the popup and lends it the very same choice', async () => {
        const h = makeHarness()
        const type = text => {
            h.setDoc(text)
            h.status = 'pending'
            h.notify({ docChanged: true, selectionSet: true })
        }
        type('fw 100\nr')
        await Promise.resolve()
        const [first] = h.previews
        assert.equal(first.ghostText, 't 30')
        assert.ok(first.isCurrent())
        const state = h.view.state
        h.lastResult = h.source({ state, pos: state.selection.main.from, explicit: false })
        h.select('rt')
        assert.equal(h.previews.length, 1)
        assert.ok(first.isCurrent())
        h.select('roll')
        assert.equal(first.isCurrent(), false)
        assert.equal(h.previews.at(-1).item.label, 'roll')
        type('fw s')
        type('fw sin(2')
        await Promise.resolve()
        assert.equal(h.previews.length, 2)
        type('fw s')
        h.blur()
        await Promise.resolve()
        assert.equal(h.previews.length, 2)
    })
    test('a handwritten opening parenthesis continues the same call and selects the same argument', () => {
        for (const text of ['fw sin(', 'fw mod(', 'fn wave(t) sin(t)\nfw wave(']) {
            const h = makeHarness()
            const { options } = h.runSource(text)
            assert.equal(options.length, 1)
            h.select(options[0].label)
            const preview = h.previews.at(-1)
            assert.equal(preview.candidateDoc, text + preview.ghostText)
            assert.ok(preview.item.arguments.length)
        }
        for (const text of ['fw (', 'fw unknown(', 'fw A.sin(', 'fw sin(3', "label 'sin("]) {
            assert.equal(makeHarness().runSource(text), null, text)
        }
    })
    test('only a block compresses to an end; a declaration keeps its actual continuation', () => {
        const h = makeHarness()
        h.runSource('le')
        h.select('let')
        assert.equal(h.previews.at(-1).ghostText, 't A ↵ let A.distance=50')
    })
    test('a repair keeps existing arguments and never appends a snippet inside a word', () => {
        for (const doc of ['f|w 80', 'fw s|in(60)', 'fw sin|(60)', 'rt| 75']) {
            assert.equal(makeHarness().runSource(doc.replace('|', ''), doc.indexOf('|')), null, doc)
        }
        for (const [input, label, expected] of [
            ['r| 65', 'rt', 'rt 65'], ['fw s|(60)', 'sin', 'fw sin(60)'],
            ['loop 4 do\n  e|\nend', 'end', 'loop 4 do\nend'],
            ['loop 4 do\n  e|\nend', 'erase', 'loop 4 do\n  erase\nend'],
        ]) {
            const h = makeHarness()
            h.runSource(input.replace('|', ''), input.indexOf('|'))
            h.select(label)
            assert.equal(h.previews.at(-1).candidateDoc, expected)
        }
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
        assert.equal(fuzzy.runSource('fw x', 4), null)
        fuzzy.runSource('fw x', 4, true)
        fuzzy.select('exp')
        assert.equal(fuzzy.key('Enter'), false)
        assert.equal(fuzzy.closed, true)
        assert.equal(fuzzy.accepted, null)

        const navigatedFuzzy = makeHarness()
        navigatedFuzzy.runSource('fw x', 4, true)
        navigatedFuzzy.select('exp')
        assert.equal(navigatedFuzzy.key('ArrowDown'), true)
        assert.equal(navigatedFuzzy.key('Enter'), true)
        assert.equal(navigatedFuzzy.accepted, 'exp')
    })

    test('selectionWrapEligibility accepts code selections and rejects empty, whitespace, or meadow prose', () => {
        assert.equal(selectionWrapEligibility('fw 100', 0, 2), null)
        assert.equal(selectionWrapEligibility('fw 100', 3, 6), null)
        assert.ok(selectionWrapEligibility('  fw 100 # side', 2, 8))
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

    test('wrap stops before a following statement when only its indentation is selected', () => {
        const doc = 'loop 2 do\n  fw 100\n  rt 45\nend'
        const from = doc.indexOf('fw')
        const next = doc.indexOf('rt')
        const h = makeHarness()
        for (const to of [next - 2, next - 1, next]) {
            assert.deepEqual(selectionWrapEligibility(doc, from, to), { from, to, fromLine: 1, toLine: 1 })
            assert.ok(h.runSource(doc, { anchor: to, head: from }))
            const wrap = applyControlWrap(doc, { from, to }, 'loop')
            assert.equal(doc.slice(0, wrap.from) + wrap.insert + doc.slice(wrap.to),
                'loop 2 do\n  loop 5 do\n    fw 100\n  end\n  rt 45\nend')
        }
        assert.equal(selectionWrapEligibility(doc, from, next + 1), null)
    })

    test('the menu and the wrap transform both refuse a selection that crosses a block boundary', () => {
        const doc = 'loop 2 do # open\n  fw 50\nend loop 3 do\n  rt 90\nend'
        const body = doc.indexOf('  fw')
        const sharedLine = doc.indexOf('end loop')
        const partial = [
            { from: 5, to: 6 },
            { from: sharedLine, to: sharedLine + 3 },
            { from: 0, to: doc.indexOf('  rt') },
        ]
        const harness = makeHarness()
        for (const range of partial) {
            assert.equal(harness.runSource(doc, { anchor: range.from, head: range.to }), null)
            assert.equal(applyControlWrap(doc, range, 'loop'), null)
        }
        assert.ok(selectionWrapEligibility(doc, body, sharedLine))
        assert.ok(applyControlWrap(doc, { from: body, to: sharedLine }, 'loop'))
        assert.ok(selectionWrapEligibility(doc, 0, doc.length))
        assert.ok(applyControlWrap(doc, { from: 0, to: doc.length }, 'loop'))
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

    test('selection uses the regular autocomplete list filtered to controls and yields to active snippets or shouldYield', () => {
        const doc = 'fw 50\nrt 90'
        const harness = makeHarness()
        const typed = harness.runSource('lo').options.find(option => option.label === 'loop')
        const typedClass = harness.config.tooltipClass()
        const result = harness.runSource(doc, { anchor: 0, head: doc.length })
        assert.ok(result)
        assert.equal(result.filter, false)
        assert.equal(result.from, doc.length)
        assert.equal(result.to, doc.length)
        assert.deepEqual(result.options.map((o) => o.label), ['loop', 'def', 'as', 'when'])
        assert.equal(typedClass, '')
        assert.match(harness.config.tooltipClass(), /cm-completion-wrap/)
        assert.equal(result.options[0].detail, typed.detail)
        assert.deepEqual(result.options[0].section, typed.section)

        const backward = harness.runSource(doc, { anchor: doc.length, head: 0 })
        assert.ok(backward)
        assert.equal(backward.from, doc.length)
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

    test('selection stays quiet until left arrow opens its wrap, which remembers Escape dismissal', () => {
        const doc = 'fw 50\nrt 90'
        const harness = makeHarness()
        harness.setSelection(doc, 0, 5)
        assert.equal(harness.starts, 0)
        assert.equal(harness.field.isOpen(harness.view), false)

        const result = harness.source({ state: harness.view.state, pos: 0, explicit: true })
        harness.lastResult = result
        harness.options = result.options
        assert.equal(harness.key('ArrowLeft'), true)
        assert.equal(harness.starts, 1)

        harness.field.close(harness.view, { dismissWrap: true })
        assert.equal(harness.source({ state: harness.view.state, pos: 5 }), null)
        assert.equal(harness.key('ArrowLeft'), false)
        assert.equal(harness.starts, 1)

        harness.setSelection(doc, 0, doc.length)
        harness.status = null
        const next = harness.source({ state: harness.view.state, pos: 0, explicit: true })
        harness.lastResult = next
        harness.options = next.options
        assert.equal(harness.key('ArrowLeft'), true)
        assert.equal(harness.starts, 2)
    })

    test('redraws keep one pending preview and an obsolete frame cannot publish', () => {
        const frames = []
        const harness = makeHarness({ schedule: run => { frames.push(run) } })
        const doc = 'fw 50\nrt 90'
        harness.runSource(doc, { anchor: 0, head: doc.length })
        harness.select('loop')
        harness.notify()
        harness.notify()
        assert.equal(frames.length, 1)

        harness.select('when')
        assert.equal(frames.length, 2)
        frames[0]()
        assert.equal(harness.previews.length, 0)
        frames[1]()
        assert.deepEqual(harness.previews.map(preview => preview.item.label), ['when'])
        harness.notify()
        assert.equal(frames.length, 2)
    })

    test('the selected control previews immediately, and Enter applies exactly that wrap', () => {
        const doc = 'fw 50\n\nrt 90'
        const accepted = []
        const harness = makeHarness({
            onAcceptForm: (_view, item, meta) => accepted.push({ label: item.label, wrapControl: item.wrapControl, via: meta?.via }),
        })
        const res = harness.runSource(doc, { anchor: 0, head: doc.length })
        const loopOpt = harness.select('loop')
        const preview = harness.previews.at(-1)
        assert.ok(preview)
        assert.equal(preview.ghostText, preview.change.insert)
        assert.equal(preview.candidateDoc, 'loop 5 do\n  fw 50\n\n  rt 90\nend')
        assert.deepEqual(preview.context, { kind: 'wrap', from: 0, to: doc.length })
        assert.equal(harness.view.state.doc.toString(), doc)

        assert.equal(harness.key('ArrowRight'), true)
        assert.deepEqual(harness.moved, { forward: true, by: 'option' })
        assert.equal(harness.key('ArrowLeft'), true)
        assert.deepEqual(harness.moved, { forward: false, by: 'option' })
        assert.equal(harness.key('ArrowDown'), false)
        assert.equal(harness.key('ArrowUp'), false)
        assert.deepEqual(harness.moved, { forward: false, by: 'option' })
        harness.select('when')
        assert.match(harness.previews.at(-1).candidateDoc, /^when 2>1 do/)
        assert.equal(harness.view.state.doc.toString(), doc)
        harness.select('loop')
        let dispatchedMeta = null
        harness.view.dispatch = (tr) => {
            dispatchedMeta = tr
            harness.view.state = (tr.startState ? tr : harness.view.state.update(tr)).state
            harness.notify({ docChanged: true, selectionSet: true })
        }
        harness.cm6.acceptCompletion = () => {
            loopOpt.apply(harness.view, loopOpt, res.from, res.to)
            harness.status = null
            harness.selected = null
            return true
        }

        assert.equal(harness.key('Enter'), true)
        assert.equal(harness.view.state.doc.toString(), preview.candidateDoc)
        const main = harness.view.state.selection.main
        assert.equal(harness.view.state.doc.toString().slice(main.from, main.to), '5')
        assert.equal(dispatchedMeta.userEvent, 'input.wrap')
        assert.equal(dispatchedMeta.changes, preview.change)
        assert.deepEqual(accepted.at(-1), { label: 'loop', wrapControl: true, via: 'enter' })

        const startsAfterWrap = harness.starts
        harness.notify({ selectionSet: true, docChanged: false })
        assert.equal(harness.starts, startsAfterWrap)
        assert.equal(
            harness.source({ state: harness.view.state, pos: main.head, explicit: false }),
            null,
        )

        assert.equal(real.undo(harness.view), true)
        assert.equal(harness.view.state.doc.toString(), doc)
        assert.equal(real.undo(harness.view), false)
        loopOpt.apply(harness.view, loopOpt, res.from, res.to)
        assert.equal(harness.view.state.doc.toString(), doc)
        assert.equal(real.redo(harness.view), true)
        assert.equal(harness.view.state.doc.toString(), preview.candidateDoc)

        const tabHarness = makeHarness()
        tabHarness.runSource(doc, { anchor: 0, head: doc.length })
        tabHarness.select('def')
        assert.equal(tabHarness.key('Tab'), true)
        assert.equal(tabHarness.accepted, 'def')
    })

    test('a control option cannot wrap a selection that changed before acceptance', () => {
        const doc = 'fw 50\nrt 90'
        const harness = makeHarness()
        const result = harness.runSource(doc, { anchor: 0, head: doc.length })
        const initial = harness.view.state
        harness.view.state = initial.update({ selection: { anchor: 0, head: 5 } }).state
        let dispatched = false
        harness.view.dispatch = () => { dispatched = true }
        const [loop] = result.options
        loop.apply(harness.view, loop, result.from, result.to)
        assert.equal(dispatched, false)

        harness.notify({ selectionSet: true })
        harness.view.state = initial
        loop.apply(harness.view, loop, result.from, result.to)
        assert.equal(dispatched, false)
    })

    test('a change outside the highlight invalidates the rehearsed wrap', () => {
        const doc = 'fw 50\nrt 90'
        const harness = makeHarness()
        const result = harness.runSource(doc, { anchor: 0, head: 5 })
        const loop = harness.select('loop')
        assert.ok(harness.previews.at(-1).candidateDoc.endsWith('rt 90'))

        harness.view.state = harness.view.state.update({ changes: { from: 9, to: 11, insert: '45' } }).state
        assert.equal(harness.view.state.sliceDoc(0, 5), 'fw 50')
        let applied = false
        harness.view.dispatch = () => { applied = true }
        loop.apply(harness.view, loop, result.from, result.to)
        assert.equal(applied, false)
    })

    test('selection wrap stays closed without left arrow, including after close', () => {
        const harness = makeHarness()
        const doc = 'fw 50\nrt 90'
        harness.setSelection(doc, 0, 5)
        assert.equal(harness.starts, 0)
        harness.field.close(harness.view)
        harness.setSelection(doc, 0, doc.length)
        assert.equal(harness.starts, 0)
        const result = harness.source({ state: harness.view.state, pos: 0, explicit: true })
        harness.lastResult = result
        harness.options = result.options
        assert.equal(harness.key('ArrowLeft'), true)
        assert.equal(harness.starts, 1)
    })

    test('moving the caret into an existing branch hole opens its strip without typing', async () => {
        const harness = makeHarness()
        const doc = 'loop  do\n  \nend'
        harness.setDoc(doc, 0)
        assert.equal(harness.starts, 0)
        harness.setSelection(doc, 5, 5)
        await Promise.resolve()
        assert.equal(harness.starts, 1)

        harness.field.close(harness.view, { dismissWrap: true })
        harness.notify({ selectionSet: true })
        await Promise.resolve()
        assert.equal(harness.starts, 1)
    })
    test('a wrap cannot outlive a buffer close, nor open a new buffer from a queued preview', () => {
        const callbacks = []
        const harness = makeHarness({ schedule: run => { callbacks.push(run) } })
        const doc = 'fw 50\nrt 90'
        const result = harness.runSource(doc, { anchor: doc.length, head: 0 })
        const oldLoop = harness.select('loop')
        assert.equal(callbacks.length, 1)

        harness.field.close(harness.view)
        callbacks.shift()()
        assert.deepEqual(harness.previews, [])
        harness.notify({ selectionSet: true })
        assert.equal(callbacks.length, 0)

        const { state } = harness.view
        const fresh = harness.source({ state, pos: state.selection.main.from, explicit: true })
        const [freshLoop] = fresh.options
        const changes = []
        harness.view.dispatch = tr => changes.push(tr.changes)
        oldLoop.apply(harness.view, oldLoop, result.from, result.to)
        assert.deepEqual(changes, [])
        freshLoop.apply(harness.view, freshLoop, fresh.from, fresh.to)
        assert.deepEqual(changes, [{ from: 0, to: doc.length, insert: 'loop 5 do\n  fw 50\n  rt 90\nend' }])
    })

    test('selection stays quiet for Tab and Enter until left arrow opens the wrap menu', () => {
        const doc = 'fw 50\nrt 90'
        const harness = makeHarness({ schedule: run => run() })
        harness.setSelection(doc, 0, doc.length)
        let dispatched = false
        harness.view.dispatch = () => { dispatched = true }

        assert.equal(harness.field.isOpen(harness.view), false)
        assert.equal(harness.key('Enter'), false)
        assert.equal(harness.key('Tab'), false)
        assert.equal(harness.starts, 0)
        assert.equal(dispatched, false)

        harness.status = 'pending'
        assert.equal(harness.key('Enter'), true)
        assert.equal(harness.key('Tab'), true)
        assert.equal(dispatched, false)
        assert.equal(harness.view.state.doc.toString(), doc)

        harness.field.close(harness.view, { dismissWrap: true })
        assert.equal(harness.field.isOpen(harness.view), false)
        assert.equal(harness.key('Enter'), false)
        assert.equal(harness.key('Tab'), false)
    })

    test('Tab and Enter keep a wrapped header seed; text input can still replace it', () => {
        for (const key of ['Tab', 'Enter', 'type']) {
            const harness = makeHarness()
            const result = harness.runSource('fw 50', { anchor: 0, head: 5 })
            const loop = harness.select('loop')
            const updates = []
            harness.view.dispatch = spec => {
                const tr = harness.view.state.update(spec)
                updates.push(tr)
                harness.view.state = tr.state
                harness.notify({ docChanged: tr.docChanged, selectionSet: !!tr.selection })
            }
            loop.apply(harness.view, loop, result.from, result.to)
            const { from, to } = harness.view.state.selection.main
            assert.equal(harness.view.state.sliceDoc(from, to), '5')
            if (key === 'type') {
                harness.view.dispatch({ changes: { from, to, insert: '3' }, selection: { anchor: to } })
                assert.equal(harness.view.state.doc.toString(), 'loop 3 do\n  fw 50\nend')
            } else {
                assert.equal(harness.key(key), true)
                assert.equal(harness.view.state.doc.toString(), 'loop 5 do\n  fw 50\nend')
                assert.equal(harness.view.state.selection.main.from, to)
                assert.equal(harness.view.state.selection.main.to, to)
                assert.equal(updates.filter(tr => tr.docChanged).length, 1)
            }
        }
    })

    test('fast Tab can accept the current wrap before its canvas frame', () => {
        const frames = []
        const harness = makeHarness({ schedule: run => { frames.push(run) } })
        const doc = 'hide\nfw 50\n\nrt 90\nshow'
        const start = doc.indexOf('fw')
        const end = doc.indexOf('show')
        const result = harness.runSource(doc, { anchor: end, head: start })
        const loop = harness.select('loop')
        harness.view.dispatch = tr => {
            harness.view.state = harness.view.state.update(tr).state
            harness.notify({ docChanged: true, selectionSet: true })
        }
        harness.cm6.acceptCompletion = view => {
            loop.apply(view, loop, result.from, result.to)
            return true
        }
        assert.equal(harness.key('Tab'), true)
        assert.equal(harness.view.state.doc.toString(), 'hide\nloop 5 do\n  fw 50\n\n  rt 90\nend\nshow')
        for (const frame of frames) frame()
        assert.deepEqual(harness.previews, [])
    })
})

