import { changedRoleRows } from '../turtling/line_span.js'

const NOOP_HOST = Object.freeze({
    extension: [],
    isOpen: () => false,
    claimsCursor: () => false,
    openAt: () => false,
    syncAuto: () => false,
    close: () => false,
    refreshDecorations: () => {},
    dispose() {},
})

export function createInstrumentSession() {
    let state = {
        active: false,
        instrumentId: null,
        site: null,
        baseline: null,
        currentText: '',
        auditioning: false,
    }

    return {
        get state() { return state },
        get active() { return state.active },

        open(instrumentId, site) {
            if (!site) return null
            const initial = String(site.initialText ?? '')
            state = {
                active: true,
                instrumentId,
                site,
                baseline: { from: site.from, to: site.to, text: initial },
                currentText: initial,
                auditioning: false,
            }
            return state
        },

        syncTypedSite(site) {
            if (!state.active || !site) return null
            const initial = String(site.initialText ?? '')
            state = {
                ...state,
                site,
                baseline: { from: site.from, to: site.to, text: initial },
                currentText: initial,
                auditioning: false,
            }
            return state
        },

        audition(nextText) {
            if (!state.active || !state.baseline) return null
            const insert = String(nextText ?? '')
            if (insert === state.currentText) return null
            const from = state.baseline.from
            const to = from + state.currentText.length
            state = { ...state, currentText: insert, auditioning: insert !== state.baseline.text }
            return {
                changes: { from, to, insert },
                addToHistory: false,
            }
        },

        exhale() {
            if (!state.active || !state.baseline) return null
            if (state.currentText === state.baseline.text) {
                state = { ...state, auditioning: false }
                return null
            }
            const from = state.baseline.from
            const to = from + state.currentText.length
            const insert = state.baseline.text
            state = { ...state, currentText: insert, auditioning: false }
            return {
                changes: { from, to, insert },
                addToHistory: false,
            }
        },

        commit(finalText) {
            if (!state.active || !state.baseline) return null
            const insert = String(finalText ?? state.currentText)
            const from = state.baseline.from
            const revert = state.currentText !== state.baseline.text
                ? { from, to: from + state.currentText.length, insert: state.baseline.text }
                : null
            const commit = {
                from,
                to: from + state.baseline.text.length,
                insert,
                anchor: from + insert.length,
            }
            state = {
                active: false,
                instrumentId: null,
                site: null,
                baseline: null,
                currentText: '',
                auditioning: false,
            }
            return { revert, commit }
        },

        cancel() {
            if (!state.active || !state.baseline) return null
            const edit = state.currentText !== state.baseline.text
                ? {
                    changes: {
                        from: state.baseline.from,
                        to: state.baseline.from + state.currentText.length,
                        insert: state.baseline.text,
                    },
                    addToHistory: false,
                }
                : null
            state = {
                active: false,
                instrumentId: null,
                site: null,
                baseline: null,
                currentText: '',
                auditioning: false,
            }
            return edit
        },
    }
}

export function createSlotInstrumentHost(cm6, {
    instruments = [],
    caretOf = null,
    getWitness = null,
    scheduleWorld = queueMicrotask,
    onOpen = null,
    onClose = null,
    onCommit = null,
    onEscape = null,
} = {}) {
    if (!cm6 || !cm6.StateEffect || !cm6.StateField || !cm6.showTooltip || !cm6.EditorView) {
        return NOOP_HOST
    }

    const { StateEffect, StateField, showTooltip, EditorView, Transaction, Decoration, keymap } = cm6
    const setTooltipEffect = StateEffect.define()
    const refreshDecorEffect = StateEffect.define()

    const session = createInstrumentSession()
    let alive = true
    let internalDispatch = false
    let activeInstrument = null
    let activePanelApi = null
    let activeView = null
    let dismissedAt = null

    const findMatch = (docText, pos, opts = {}) => {
        for (const inst of instruments) {
            const site = inst.match?.(docText, pos, opts)
            if (site) return { instrument: inst, site }
        }
        return null
    }

    const dispatchSilent = (view, changes) => {
        if (!view || view.destroyed || !changes) return
        const docLen = view.state.doc.length
        const from = Math.max(0, Math.min(docLen, changes.from))
        const to = Math.max(from, Math.min(docLen, changes.to))
        const annotations = Transaction?.addToHistory ? [Transaction.addToHistory.of(false)] : undefined
        internalDispatch = true
        try {
            view.dispatch({
                changes: { from, to, insert: changes.insert },
                annotations,
            })
        } finally {
            internalDispatch = false
        }
    }

    const dispatchTooltip = (view, spec) => {
        if (!view || view.destroyed) return
        internalDispatch = true
        try {
            view.dispatch({ effects: setTooltipEffect.of(spec) })
        } finally {
            internalDispatch = false
        }
    }

    const close = (view, { revert = true, markDismissed = false } = {}) => {
        const target = view ?? activeView
        if (!session.active) return false
        const closedAnchor = session.state.baseline?.from ?? null
        const edit = revert ? session.cancel() : (session.commit(session.state.currentText), null)
        activePanelApi?.destroy?.()
        activePanelApi = null
        activeInstrument = null
        if (edit?.changes && target && !target.destroyed) {
            dispatchSilent(target, edit.changes)
        }
        if (target && !target.destroyed) dispatchTooltip(target, null)
        if (markDismissed && closedAnchor != null) dismissedAt = closedAnchor
        onClose?.()
        return true
    }

    const openSite = (view, instrument, site) => {
        if (!alive || !view || view.destroyed || view.state.readOnly || !instrument || !site) return false
        if (session.active) close(view, { revert: true })
        dismissedAt = null
        activeView = view
        activeInstrument = instrument
        session.open(instrument.id, site)

        const api = {
            get site() { return session.state.site },
            get baseline() { return session.state.baseline },
            get currentText() { return session.state.currentText },
            view,
            docText: () => view.state.doc.toString(),
            audition: (text) => {
                if (!alive || !session.active || view.destroyed) return
                const edit = session.audition(text)
                if (edit?.changes) dispatchSilent(view, edit.changes)
            },
            exhale: () => {
                if (!alive || !session.active || view.destroyed) return
                const edit = session.exhale()
                if (edit?.changes) dispatchSilent(view, edit.changes)
            },
            commit: (text, { via = 'click' } = {}) => {
                if (!alive || !session.active || view.destroyed) return false
                const result = session.commit(text)
                activePanelApi?.destroy?.()
                activePanelApi = null
                const committedInstrument = activeInstrument
                activeInstrument = null
                if (!result) return false
                if (result.revert) dispatchSilent(view, result.revert)
                const docLen = view.state.doc.length
                const from = Math.max(0, Math.min(docLen, result.commit.from))
                const to = Math.max(from, Math.min(docLen, result.commit.to))
                internalDispatch = true
                try {
                    view.dispatch({
                        changes: { from, to, insert: result.commit.insert },
                        selection: { anchor: from + result.commit.insert.length },
                        effects: setTooltipEffect.of(null),
                        scrollIntoView: true,
                        userEvent: 'input.complete',
                    })
                } finally {
                    internalDispatch = false
                }
                view.focus?.()
                onCommit?.({ view, instrument: committedInstrument, text: result.commit.insert, via })
                onClose?.()
                return true
            },
            cancel: () => {
                close(view, { revert: true, markDismissed: true })
                view.focus?.()
            },
        }

        const tooltipSpec = {
            pos: site.anchor ?? site.from,
            above: false,
            strictSide: false,
            arrow: instrument.sourceMark === true,
            create() {
                const panel = instrument.createPanel(api)
                activePanelApi = panel
                return {
                    dom: panel.dom,
                    destroy() {
                        if (activePanelApi === panel) activePanelApi = null
                        panel.destroy?.()
                    },
                }
            },
        }

        dispatchTooltip(view, tooltipSpec)
        onOpen?.({ instrument, site })
        return true
    }

    const tooltipField = StateField.define({
        create() { return null },
        update(value, tr) {
            for (const e of tr.effects) {
                if (e.is(setTooltipEffect)) return e.value
            }
            if (!value) return null
            if (tr.docChanged) {
                const pos = tr.changes.mapPos(value.pos)
                if (pos !== value.pos) return { ...value, pos }
            }
            return value
        },
        provide: (f) => showTooltip.from(f),
    })

    const showReadings = StateEffect.define()
    const buildDecorations = (state, previous, tr) => {
        const doc = state.doc
        let fixed = previous ? previous.fixed.map(tr.changes) : Decoration.none
        let queries = previous ? previous.queries.map(tr.changes) : Decoration.none
        const { auditioning, baseline } = session.state
        const provisionalFrom = internalDispatch && auditioning && baseline && baseline.from === baseline.to ? baseline.from : null
        const ranges = previous ? changedRoleRows(tr) : [{ first: 1, last: doc.lines }]
        for (const range of ranges) {
            const literals = [], computed = []
            for (const inst of instruments) {
                const marks = inst.decorations?.(doc, {
                    cm6, range, openSite: (view, site) => openSite(view, inst, site),
                })
                for (const { pos, decoration } of marks ?? []) {
                    if (inst === activeInstrument && pos === provisionalFrom) continue
                    const dest = decoration.spec.read ? computed : literals
                    dest.push(decoration.range(pos))
                }
            }
            const from = doc.line(range.first).from
            const to = doc.line(range.last).to
            const patch = (set, add) => set.update({
                filterFrom: from, filterTo: to, filter: (a, b) => b < from || a > to, add, sort: true,
            })
            fixed = patch(fixed, literals)
            queries = patch(queries, computed)
        }
        return { fixed, queries, visible: queries }
    }

    const decorField = Decoration?.none?.update && instruments.length
        ? StateField.define({
            create: state => buildDecorations(state),
            update(value, tr) {
                if (tr.docChanged) return buildDecorations(tr.state, value, tr)
                for (const e of tr.effects) {
                    if (e.is(refreshDecorEffect)) return { ...value, visible: value.queries }
                    if (e.is(showReadings) && e.value.base === value) return { ...value, visible: e.value.visible }
                }
                return value
            },
            provide: f => [
                EditorView.decorations.from(f, value => value.fixed),
                EditorView.decorations.from(f, value => value.visible),
            ],
        })
        : null

    const readings = decorField && getWitness && cm6.ViewPlugin?.define(view => {
        let cancel, destroyed = false
        const refresh = () => {
            cancel?.()
            const state = view.state
            const base = state.field(decorField)
            if (!base.queries.size) return
            const current = () => alive && !destroyed && !view.destroyed && view.state.field(decorField, false) === base
            const stop = scheduleWorld(() => {
                if (!current()) return
                const witness = getWitness(state.doc.toString(), state)
                if (!current()) return
                if (!witness && base.visible === base.queries) return
                const marks = []
                if (witness) base.queries.between(0, state.doc.length, (pos, _, mark) => {
                    marks.push(mark.spec.read(witness, state.doc.lineAt(pos).number).range(pos))
                })
                const visible = witness ? Decoration.set(marks, true) : base.queries
                view.dispatch({ effects: showReadings.of({ base, visible }) })
            })
            cancel = typeof stop === 'function' ? stop : null
        }
        refresh()
        return {
            update(update) {
                if (update.docChanged || update.transactions.some(t => t.effects.some(e => e.is(refreshDecorEffect)))) refresh()
            },
            destroy() {
                destroyed = true
                cancel?.()
            },
        }
    })

    const syncAuto = (view, { forceOpen = false } = {}) => {
        if (!alive || !view || view.destroyed || view.state.readOnly) return false
        const main = view.state.selection?.main
        if (!main || main.from !== main.to) {
            if (session.active) close(view, { revert: true })
            return false
        }
        const head = main.head
        const caret = caretOf?.(view.state)
        const matched = findMatch(caret?.doc ?? view.state.doc.toString(), head, { explicit: false, caret })
        if (!matched) {
            if (session.active) close(view, { revert: true })
            if (dismissedAt != null && Math.abs(head - dismissedAt) > 1) dismissedAt = null
            return false
        }
        if (session.active && activeInstrument === matched.instrument && session.state.baseline?.from === matched.site.from) {
            session.syncTypedSite(matched.site)
            activePanelApi?.sync?.(matched.site)
            return true
        }
        if (!forceOpen && dismissedAt != null && dismissedAt === matched.site.from) {
            return false
        }
        return openSite(view, matched.instrument, matched.site)
    }

    const updateListener = EditorView.updateListener?.of((update) => {
        if (!alive || internalDispatch) return
        if (update.state.readOnly) {
            if (session.active) close(update.view, { revert: true })
            return
        }
        if (update.docChanged) {
            dismissedAt = null
            syncAuto(update.view)
            return
        }
        if (update.selectionSet) {
            if (!session.active) return
            const main = update.state.selection?.main
            const base = session.state.baseline
            if (!main || !base) {
                close(update.view, { revert: true })
                return
            }
            const curEnd = base.from + session.state.currentText.length
            if (main.head < base.from || main.head > curEnd) {
                close(update.view, { revert: true })
            }
        }
    })

    const handleKey = (key) => (view) => {
        if (!alive || !session.active || !activePanelApi) return false
        if (key === 'Escape') {
            if (typeof onEscape === 'function') return onEscape(view) === true
            close(view, { revert: true, markDismissed: true })
            return true
        }
        return activePanelApi.onKey?.(key) === true
    }

    const bindings = keymap?.of
        ? keymap.of([
            { key: 'ArrowLeft', run: handleKey('ArrowLeft') },
            { key: 'ArrowRight', run: handleKey('ArrowRight') },
            { key: 'ArrowUp', run: handleKey('ArrowUp') },
            { key: 'ArrowDown', run: handleKey('ArrowDown') },
            { key: 'Enter', run: handleKey('Enter') },
            { key: 'Tab', run: handleKey('Tab') },
            { key: 'Escape', run: handleKey('Escape') },
        ])
        : null

    const domHandlers = EditorView.domEventHandlers?.({
        mousedown(event, view) {
            if (!session.active) return false
            const target = event.target
            if (target?.closest?.('.cm-slot-instrument')) return false
            if (target?.closest?.('.cm-ink-drop, .cm-ink-prism')) return false
            close(view, { revert: true })
            return false
        },
    })

    const tooltipParent = globalThis.document?.body
    const tooltipPortal = tooltipParent && cm6.tooltips?.({ parent: tooltipParent })

    const extension = [
        tooltipField,
        ...(tooltipPortal ? [tooltipPortal] : []),
        ...(decorField ? [decorField] : []),
        ...(readings ? [readings] : []),
        ...(bindings ? [bindings] : []),
        ...(updateListener ? [updateListener] : []),
        ...(domHandlers ? [domHandlers] : []),
    ]

    return {
        extension,
        isOpen(view) {
            if (!session.active) return false
            if (!view?.state) return true
            return view.state.field(tooltipField, false) != null
        },
        claimsCursor(docText, pos, caret) {
            if (session.active) return true
            return findMatch(docText, pos, { explicit: false, caret }) != null
        },
        openAt(view, pos = null, opts = {}) {
            if (!alive || !view || view.destroyed || view.state.readOnly) return false
            const head = pos ?? view.state.selection?.main?.head ?? 0
            const matched = findMatch(view.state.doc.toString(), head, { explicit: true, ...opts })
            if (!matched) return false
            return openSite(view, matched.instrument, matched.site)
        },
        syncAuto,
        close(view, opts = {}) {
            return close(view, opts)
        },
        refreshDecorations(view) {
            if (!alive || !view || view.destroyed || !decorField || !view.state.field(decorField, false)?.queries.size) return
            internalDispatch = true
            try {
                view.dispatch({ effects: refreshDecorEffect.of(null) })
            } finally {
                internalDispatch = false
            }
        },
        dispose() {
            if (!alive) return
            alive = false
            activePanelApi?.destroy?.()
            activePanelApi = null
            activeInstrument = null
            activeView = null
            session.cancel()
        },
    }
}
