import { classifyCursor, buildCompletions, buildBranchCompletions, spliceCompletionCandidate } from '../turtling/vocabulary.js'
import { applyControlWrap, branchSlotAt, FORM_LIST, openSlotAt, requiredSlotsOf } from '../turtling/forms.js'
import { classify, ROLE, splitLines } from '../turtling/parse.js'
import { isMetalInk, parseColor } from '../turtling/color_ink.js'

const ACTIVE = 'active'
const NOOP = Object.freeze({
    extension: [],
    isOpen: () => false,
    isSnippetActive: () => false,
    open: () => false,
    close: () => false,
    clearSnippet: () => false,
    dispose() {},
})

const WRAP_FORMS = Object.freeze(
    FORM_LIST.filter((form) => form.role === 'control' && form.deck === true),
)

const WRAP_ITEMS = Object.freeze(
    WRAP_FORMS.map((form) => Object.freeze({
        label: form.id,
        kind: 'keyword',
        role: 'control',
        icon: form.icon ?? null,
        detail: form.gloss ?? null,
        form,
        wrapControl: true,
    })),
)

function lineColAt(docText, offset) {
    let line = 0
    let lastNl = -1
    for (let i = 0; i < offset; i++) {
        if (docText[i] === '\n') {
            line += 1
            lastNl = i
        }
    }
    return { line, col: offset - lastNl - 1 }
}

export function selectionWrapEligibility(docText, from, to) {
    if (typeof docText !== 'string' || !Number.isFinite(from) || !Number.isFinite(to)) return null
    const selFrom = Math.max(0, Math.min(docText.length, Math.floor(from)))
    const selTo = Math.max(selFrom, Math.min(docText.length, Math.floor(to)))
    if (selTo <= selFrom) return null
    if (docText.slice(selFrom, selTo).trim().length === 0) return null

    const lines = splitLines(docText)
    const rows = classify(lines)
    const startPos = lineColAt(docText, selFrom)
    const endPos = lineColAt(docText, selTo)
    const fromLine = startPos.line
    let toLine = endPos.line
    if (endPos.col === 0 && toLine > fromLine) toLine -= 1

    let codeLineCount = 0
    for (let ln = fromLine; ln <= toLine; ln++) {
        const lineText = lines[ln] ?? ''
        if (lineText.trim().length === 0) continue
        if ((rows[ln]?.role ?? ROLE.code) !== ROLE.code) return null
        codeLineCount += 1
    }
    if (codeLineCount === 0) return null

    return Object.freeze({
        from: selFrom,
        to: selTo,
        fromLine,
        toLine,
    })
}

export function headerSeedSelection(wrapped, form) {
    if (!wrapped) return null
    const firstSlot = requiredSlotsOf(form)[0]
    const seed = firstSlot?.seed
    if (seed !== undefined && seed !== null && seed !== '' && seed !== '?') {
        const seedText = String(seed)
        const head = wrapped.insert.split('\n')[0] ?? ''
        const idIdx = head.indexOf(form.id)
        if (idIdx >= 0) {
            const seedStart = idIdx + form.id.length + 1
            const seedEnd = seedStart + seedText.length
            if (head.slice(seedStart, seedEnd) === seedText) {
                return Object.freeze({
                    anchor: wrapped.from + seedStart,
                    head: wrapped.from + seedEnd,
                })
            }
        }
    }
    return Object.freeze({
        anchor: wrapped.cursorOffset,
        head: wrapped.cursorOffset,
    })
}

const wrapSigOf = (docText, from, to) => `${from}-${to}:${docText.slice(from, to)}`

const SECTION_RANK = Object.freeze({
    Move: 0,
    Turn: 1,
    Control: 2,
    Style: 3,
    Defined: 4,
    Math: 5,
    'Here now': 0,
    Branch: 0,
    Facet: 0,
})

const sectionSpec = (name) => name == null ? undefined : Object.freeze({
    name,
    rank: SECTION_RANK[name] ?? 9,
})

const statusOf = (cm6, state) => cm6.completionStatus?.(state) ?? null
const optionAt = (cm6, state) => cm6.selectedCompletion?.(state) ?? null

const parseSnippetStops = (template, baseOffset, indent = '') => {
    const numbered = []
    let finalPos = null
    let pos = baseOffset
    let i = 0
    while (i < template.length) {
        const ch = template[i]
        if (ch === '\\' && i + 1 < template.length) {
            pos += 1
            i += 2
            continue
        }
        if (ch === '$' && template[i + 1] === '{') {
            let j = i + 2
            let body = ''
            while (j < template.length && template[j] !== '}') {
                if (template[j] === '\\' && j + 1 < template.length) {
                    body += template[j + 1]
                    j += 2
                } else {
                    body += template[j]
                    j += 1
                }
            }
            if (j < template.length && template[j] === '}') {
                if (body === '' || body === '0') {
                    finalPos = pos
                } else {
                    const colon = body.indexOf(':')
                    const numStr = colon >= 0 ? body.slice(0, colon) : body
                    const num = Number(numStr)
                    const text = colon >= 0 ? body.slice(colon + 1) : ''
                    const start = pos
                    for (let k = 0; k < text.length; k++) {
                        pos += text[k] === '\n' ? 1 + indent.length : 1
                    }
                    if (Number.isInteger(num) && num > 0) {
                        numbered.push({ num, from: start, to: pos })
                    }
                }
                i = j + 1
                continue
            }
        }
        pos += ch === '\n' ? 1 + indent.length : 1
        i += 1
    }
    numbered.sort((a, b) => a.num - b.num)
    const stops = numbered.map(({ from, to }) => ({ from, to }))
    if (finalPos !== null) stops.push({ from: finalPos, to: finalPos })
    return { stops, start: baseOffset, end: pos }
}

const mapFrame = (frame, changes) => {
    const start = changes.mapPos(frame.start, -1)
    const end = Math.max(start, changes.mapPos(frame.end, 1))
    const stops = frame.stops.map((stop) => {
        if (stop.from === stop.to) {
            const p = changes.mapPos(stop.from, 1)
            return { from: p, to: p }
        }
        const from = changes.mapPos(stop.from, 1)
        const to = Math.max(from, changes.mapPos(stop.to, -1))
        return { from, to }
    })
    return { stops, start, end }
}

const lineIndentAt = (state, pos) => {
    try {
        const lineText = state.doc.lineAt(pos).text
        const match = /^[ \t]*/.exec(lineText)
        return match ? match[0] : ''
    } catch {
        return ''
    }
}

export function createCompletionField(cm6, {
    getWitness = null,
    getAmbients = null,
    shouldYield = null,
    onPreview = null,
    onPreviewClear = null,
    onAcceptForm = null,
    onSnippetClear = null,
    onFallbackTab = null,
    onFallbackEnter = null,
    onEscape = null,
    schedule = null,
} = {}) {
    if (!cm6 || typeof cm6.autocompletion !== 'function' || typeof cm6.EditorView !== 'function') return NOOP

    const { EditorView } = cm6
    const vocab = new WeakMap()
    let alive = true
    let navigated = false
    let popupMode = 'list'
    let acceptVia = null
    let previewToken = 0
    let scheduled = null
    let previewActive = false
    let lastPublished = null
    let lastResult = null
    let activeFrame = null
    let outerFrames = []
    let snippetDispatching = false
    let dismissedWrapSig = null
    let wrapSyncPending = false
    let pointerSelecting = false
    let pointerWin = null
    let pointerUpHandler = null

    const winOf = (view) => view?.dom?.ownerDocument?.defaultView ?? globalThis.window ?? null

    const isCm6SnippetActive = (state) => Boolean(
        state && (cm6.hasNextSnippetField?.(state) || cm6.hasPrevSnippetField?.(state))
    )

    const clearPointerWait = () => {
        if (pointerWin && pointerUpHandler) {
            pointerWin.removeEventListener?.('pointerup', pointerUpHandler)
            pointerWin.removeEventListener?.('pointercancel', pointerUpHandler)
        }
        pointerWin = null
        pointerUpHandler = null
        pointerSelecting = false
    }

    const clearOuterFrames = () => {
        activeFrame = null
        outerFrames = []
    }

    const pruneOuterAt = (from, to) => {
        while (outerFrames.length > 0) {
            const top = outerFrames[outerFrames.length - 1]
            while (top.stops.length > 0 && top.stops[0].from === from && top.stops[0].to === to) {
                top.stops.shift()
            }
            if (top.stops.length === 0) outerFrames.pop()
            else break
        }
    }

    const finishAfterStop = (view) => {
        const main = view.state.selection?.main
        if (!main || main.from !== main.to) return
        try {
            const lineText = view.state.doc.lineAt(main.head).text
            if (lineText.trim() === '' && lineText.length > 0) {
                cm6.startCompletion?.(view)
                return
            }
        } catch {}
        onFallbackTab?.(view)
    }

    const cancelScheduled = () => {
        previewToken += 1
        if (scheduled != null) {
            if (typeof scheduled === 'function') scheduled()
            else if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(scheduled)
        }
        scheduled = null
    }

    const clearPreview = () => {
        cancelScheduled()
        lastPublished = null
        if (!previewActive) return
        previewActive = false
        onPreviewClear?.()
    }

    const schedulePreview = (view, docText, head, completion, run) => {
        cancelScheduled()
        const token = previewToken
        const fire = () => {
            scheduled = null
            if (!alive || token !== previewToken || view.destroyed) return
            const state = view.state
            if (state.readOnly || state.doc.toString() !== docText ||
                state.selection.main.head !== head || optionAt(cm6, state) !== completion) return
            run()
        }
        if (typeof schedule === 'function') scheduled = schedule(fire) ?? null
        else if (typeof requestAnimationFrame !== 'function') fire()
        else scheduled = requestAnimationFrame(fire)
    }

    const makeOption = (item, mode) => {
        const iconic = mode === 'iconic'
        const branch = mode === 'branch'
        const wrap = mode === 'wrap'
        const detail = (iconic || wrap)
            ? undefined
            : branch
                ? (item.kind === 'color' ? undefined : item.detail)
                : (item.readout
                    ? (item.detail ? `${item.readout} · ${item.detail}` : item.readout)
                    : item.detail)
        const option = {
            label: item.label,
            detail,
            section: (iconic || branch || wrap) ? undefined : sectionSpec(item.section),
            type: item.kind,
            boost: item.boost,
            apply(view, completion, from, to) {
                const via = acceptVia
                if (item.wrapControl && item.form) {
                    const docText = view.state.doc.toString()
                    const main = view.state.selection?.main
                    const selFrom = main && main.from !== main.to ? main.from : from
                    const selTo = main && main.from !== main.to ? main.to : to
                    const wrapped = applyControlWrap(docText, { from: selFrom, to: selTo }, item.form)
                    if (!wrapped) return
                    const nextSel = headerSeedSelection(wrapped, item.form)
                    const targetSel = nextSel ?? { anchor: wrapped.cursorOffset, head: wrapped.cursorOffset }
                    const nextDoc = docText.slice(0, wrapped.from) + wrapped.insert + docText.slice(wrapped.to)
                    const nextFrom = Math.min(targetSel.anchor, targetSel.head ?? targetSel.anchor)
                    const nextTo = Math.max(targetSel.anchor, targetSel.head ?? targetSel.anchor)
                    dismissedWrapSig = nextTo > nextFrom ? wrapSigOf(nextDoc, nextFrom, nextTo) : null
                    const completeMeta = cm6.pickedCompletion
                        ? { userEvent: 'input.wrap', annotations: cm6.pickedCompletion.of(completion) }
                        : { userEvent: 'input.wrap' }
                    view.dispatch({
                        changes: { from: wrapped.from, to: wrapped.to, insert: wrapped.insert },
                        selection: targetSel,
                        scrollIntoView: true,
                        ...completeMeta,
                    })
                    onAcceptForm?.(view, item, { via })
                    return
                }
                const spec = item.applySpec
                if (spec?.snippet && typeof cm6.snippetCompletion === 'function' && typeof view.state?.update === 'function') {
                    const compiled = cm6.snippetCompletion(spec.snippet, { label: item.label })
                    if (typeof compiled?.apply === 'function') {
                        const indent = lineIndentAt(view.state, from)
                        if (activeFrame && isCm6SnippetActive(view.state)) {
                            const remaining = activeFrame.stops.filter((stop) => stop.from >= to)
                            if (remaining.length > 0) {
                                outerFrames.push({ stops: remaining, start: activeFrame.start, end: activeFrame.end })
                            }
                        }
                        snippetDispatching = true
                        try {
                            compiled.apply(view, completion, from, to)
                        } finally {
                            snippetDispatching = false
                        }
                        activeFrame = parseSnippetStops(spec.snippet, from, indent)
                        onAcceptForm?.(view, item, { via })
                        return
                    }
                }
                const completeMeta = cm6.pickedCompletion
                    ? { userEvent: 'input.complete', annotations: cm6.pickedCompletion.of(completion) }
                    : { userEvent: 'input.complete' }
                const text = spec ? spec.text : item.label
                const cursor = from + (spec ? spec.cursorOffset : text.length)
                view.dispatch({
                    changes: { from, to, insert: text },
                    selection: { anchor: cursor },
                    scrollIntoView: true,
                    ...completeMeta,
                })
                onAcceptForm?.(view, item, { via })
            },
        }
        vocab.set(option, item)
        return option
    }

    const syncSelectionWrap = (view) => {
        if (!alive || !view || view.destroyed || view.state.readOnly || pointerSelecting) return false
        const main = view.state.selection?.main
        if (!main || main.from === main.to) {
            dismissedWrapSig = null
            return false
        }
        if (isCm6SnippetActive(view.state) || outerFrames.length > 0) return false
        const docText = view.state.doc.toString()
        if (typeof shouldYield === 'function' && shouldYield(docText, main.from, { selection: main }) === true) return false
        const eligible = selectionWrapEligibility(docText, main.from, main.to)
        if (!eligible) {
            dismissedWrapSig = null
            return false
        }
        const sig = wrapSigOf(docText, eligible.from, eligible.to)
        if (dismissedWrapSig === sig) return false
        if (dismissedWrapSig !== null && dismissedWrapSig !== sig) dismissedWrapSig = null
        if (statusOf(cm6, view.state) === ACTIVE && popupMode === 'wrap') return false
        return cm6.startCompletion?.(view) === true
    }

    const scheduleSelectionWrap = (view) => {
        if (!alive || !view || view.destroyed || wrapSyncPending) return
        wrapSyncPending = true
        const run = () => {
            wrapSyncPending = false
            syncSelectionWrap(view)
        }
        if (typeof schedule === 'function') schedule(run)
        else if (typeof queueMicrotask === 'function') queueMicrotask(run)
        else Promise.resolve().then(run)
    }

    const source = (cx) => {
        try {
            if (cx.state.readOnly) return null
            const docText = cx.state.doc.toString()
            const main = cx.state.selection?.main
            if (main && main.from !== main.to) {
                if (pointerSelecting || isCm6SnippetActive(cx.state) || outerFrames.length > 0) return null
                if (typeof shouldYield === 'function' && shouldYield(docText, main.from, { selection: main }) === true) return null
                const eligible = selectionWrapEligibility(docText, main.from, main.to)
                if (!eligible) return null
                const sig = wrapSigOf(docText, eligible.from, eligible.to)
                if (dismissedWrapSig === sig) return null
                popupMode = 'wrap'
                const options = WRAP_ITEMS.map((item) => makeOption(item, 'wrap'))
                lastResult = { from: eligible.from, to: eligible.to, options }
                return { ...lastResult, filter: false }
            }
            if (typeof shouldYield === 'function' && shouldYield(docText, cx.pos) === true) return null
            const context = classifyCursor(docText, cx.pos)
            if (context.kind === 'inert' || context.kind === 'block-open') return null
            const ambients = typeof getAmbients === 'function' ? getAmbients() : undefined
            const branch = buildBranchCompletions(docText, cx.pos, { ambients })
            if (branch && branch.items.length > 0) {
                const q = branch.prefix.toLowerCase()
                const matching = q.length === 0
                    ? branch.items
                    : branch.items.filter((item) => item.label.toLowerCase().startsWith(q))
                if (matching.length > 0) {
                    popupMode = 'branch'
                    const options = matching.map((item) => makeOption(item, 'branch'))
                    lastResult = { from: branch.from, to: branch.to, options }
                    return { ...lastResult, validFor: /^[\w.'"-]*$/ }
                }
            }
            if (context.kind === 'statement' && /\s/.test(context.prefix)) return null
            if (!cx.explicit && context.kind !== 'facet' && (context.prefix.length < 1 || !/^[A-Za-z_]/.test(context.prefix))) return null
            if (!cx.explicit && context.kind === 'expression' && /\d\.$/.test(docText.slice(0, context.from))) return null
            let witness = null
            if (typeof getWitness === 'function') {
                try {
                    witness = getWitness(docText, cx.state) ?? null
                } catch {
                    witness = null
                }
            }
            const allItems = buildCompletions(docText, cx.pos, { witness, context, ambients })
            const iconic = context.kind === 'statement' && context.prefix.length === 0
            const items = iconic
                ? allItems.filter((item) => item.core || (context.inBlock && item.label === 'end') || item.kind === 'def')
                : allItems
            if (items.length === 0) return null
            popupMode = iconic ? 'iconic' : 'list'
            const options = items.map((item) => makeOption(item, popupMode))
            lastResult = { from: context.from, to: context.to, options }
            return { ...lastResult, validFor: /^[\w-]*$/ }
        } catch {
            return null
        }
    }

    const move = (forward, by = 'option') => (view) => {
        if (statusOf(cm6, view.state) !== ACTIVE) return false
        navigated = true
        cm6.moveCompletionSelection?.(forward, by)?.(view)
        return true
    }

    const moveHorizontal = (forward) => (view) => {
        if ((popupMode !== 'iconic' && popupMode !== 'branch' && popupMode !== 'wrap') || statusOf(cm6, view.state) !== ACTIVE) return false
        navigated = true
        cm6.moveCompletionSelection?.(forward, 'option')?.(view)
        return true
    }

    const accept = (view, via = 'enter') => {
        navigated = false
        clearPreview()
        acceptVia = via
        try {
            cm6.acceptCompletion?.(view)
        } finally {
            acceptVia = null
        }
        return true
    }

    const fallbackTab = (view) => {
        if (statusOf(cm6, view.state) === ACTIVE) return accept(view, 'tab')
        if (cm6.hasNextSnippetField?.(view.state)) {
            snippetDispatching = true
            try {
                cm6.nextSnippetField?.(view)
            } finally {
                snippetDispatching = false
            }
            if (!cm6.hasNextSnippetField?.(view.state)) {
                activeFrame = null
                const main = view.state.selection?.main
                if (main) pruneOuterAt(main.from, main.to)
                if (outerFrames.length === 0) finishAfterStop(view)
            }
            return true
        }
        if (outerFrames.length > 0) {
            const main = view.state.selection?.main
            if (main) pruneOuterAt(main.from, main.to)
            if (outerFrames.length > 0) {
                const top = outerFrames[outerFrames.length - 1]
                const stop = top.stops.shift()
                if (top.stops.length === 0) outerFrames.pop()
                if (stop) {
                    const len = view.state.doc.length
                    const anchor = Math.max(0, Math.min(len, stop.from))
                    const head = Math.max(anchor, Math.min(len, stop.to))
                    snippetDispatching = true
                    try {
                        view.dispatch({ selection: { anchor, head }, scrollIntoView: true })
                    } finally {
                        snippetDispatching = false
                    }
                    if (outerFrames.length === 0 && anchor === head) finishAfterStop(view)
                    return true
                }
            }
        }
        if (onFallbackTab?.(view) === true) return true
        return false
    }

    const handleEnter = (view) => {
        if (statusOf(cm6, view.state) === ACTIVE) {
            if (popupMode === 'wrap') {
                if (navigated) return accept(view, 'enter')
                cm6.closeCompletion?.(view)
                clearPreview()
                return false
            }
            if (popupMode === 'branch') return accept(view, 'enter')
            if (navigated) return accept(view, 'enter')
            const completion = optionAt(cm6, view.state)
            const item = completion ? vocab.get(completion) : null
            const context = classifyCursor(view.state.doc.toString(), view.state.selection.main.head)
            const isBlank = context.prefix.length === 0
            const isExactComplete = Boolean(
                item && item.label === context.prefix && !item.opensSlot && !item.applySpec?.snippet
            )
            const isPrefixMatch = Boolean(
                item &&
                context.prefix.length > 0 &&
                item.label.toLowerCase().startsWith(context.prefix.toLowerCase())
            )
            if (isBlank || isExactComplete || !completion || !isPrefixMatch) {
                cm6.closeCompletion?.(view)
                clearPreview()
                return false
            }
            return accept(view, 'enter')
        }
        if (isCm6SnippetActive(view.state) || outerFrames.length > 0) {
            clearOuterFrames()
            cm6.clearSnippet?.(view)
            const main = view.state.selection?.main
            if (main && main.from !== main.to) {
                view.dispatch({ selection: { anchor: main.to }, scrollIntoView: true })
            }
            if (onFallbackEnter?.(view) === true) return true
            const head = view.state.selection?.main?.head ?? 0
            const line = view.state.doc.lineAt(head)
            const pad = lineIndentAt(view.state, head)
            const insert = `\n${pad}`
            view.dispatch({
                changes: { from: line.to, to: line.to, insert },
                selection: { anchor: line.to + insert.length },
                scrollIntoView: true,
            })
            cm6.startCompletion?.(view)
            return true
        }
        if (onFallbackEnter?.(view) === true) return true
        return false
    }

    const bindings = [
        { key: 'ArrowDown', run: move(true) },
        { key: 'ArrowUp', run: move(false) },
        { key: 'ArrowRight', run: moveHorizontal(true) },
        { key: 'ArrowLeft', run: moveHorizontal(false) },
        { key: 'PageDown', run: move(true, 'page') },
        { key: 'PageUp', run: move(false, 'page') },
        { key: 'Tab', run: fallbackTab },
        {
            key: 'Shift-Tab',
            run: (view) => {
                if (!cm6.hasPrevSnippetField?.(view.state)) return false
                cm6.prevSnippetField?.(view)
                return true
            },
        },
        { key: 'Enter', run: handleEnter },
        {
            key: 'Escape',
            run: (view) => onEscape?.(view) === true,
        },
        {
            key: 'Ctrl-Space',
            run: (view) => cm6.startCompletion?.(view) === true,
        },
    ]

    const domHandlers = EditorView.domEventHandlers?.({
        pointerdown(event, view) {
            if (!alive || view.state.readOnly || event.button !== 0) return false
            if (event.target?.closest?.('.cm-tooltip-autocomplete')) return false
            clearPointerWait()
            pointerSelecting = true
            if (statusOf(cm6, view.state) === ACTIVE && popupMode === 'wrap') {
                cm6.closeCompletion?.(view)
                clearPreview()
            }
            const win = winOf(view)
            if (win?.addEventListener) {
                pointerWin = win
                pointerUpHandler = () => {
                    clearPointerWait()
                    scheduleSelectionWrap(view)
                }
                win.addEventListener('pointerup', pointerUpHandler)
                win.addEventListener('pointercancel', pointerUpHandler)
            } else {
                pointerSelecting = false
            }
            return false
        },
    })

    const updateListener = EditorView.updateListener?.of((update) => {
        if (update.docChanged && typeof update.changes?.mapPos === 'function') {
            if (activeFrame) activeFrame = mapFrame(activeFrame, update.changes)
            if (outerFrames.length > 0) outerFrames = outerFrames.map((frame) => mapFrame(frame, update.changes))
        }
        if (!snippetDispatching) {
            if (!isCm6SnippetActive(update.state)) activeFrame = null
            if (outerFrames.length > 0 && update.selectionSet) {
                const main = update.state.selection?.main
                const root = outerFrames[0]
                if (!main || main.from < root.start || main.to > root.end) outerFrames = []
            }
            if (update.docChanged && isCm6SnippetActive(update.state) && outerFrames.length === 0) {
                const main = update.state.selection?.main
                if (main && main.from === main.to) {
                    const open = openSlotAt(update.state.doc.toString(), main.head)
                    if (open && !open.optional && !open.inBlockHeader) {
                        clearOuterFrames()
                        cm6.clearSnippet?.(update.view)
                        onSnippetClear?.(update.view)
                    }
                }
            }
        }
        if (update.docChanged || statusOf(cm6, update.state) !== ACTIVE) navigated = false
        if (statusOf(cm6, update.state) !== ACTIVE) popupMode = 'list'

        if (update.selectionSet && !update.docChanged && !snippetDispatching) {
            const main = update.state.selection?.main
            if (!main || main.from === main.to) {
                dismissedWrapSig = null
            } else if (!pointerSelecting) {
                scheduleSelectionWrap(update.view)
            }
        }

        const completion = optionAt(cm6, update.state)
        if (!completion || update.state.readOnly) {
            clearPreview()
            return
        }
        const item = vocab.get(completion)
        if (!item) {
            clearPreview()
            return
        }
        const docText = update.state.doc.toString()
        const main = update.state.selection.main
        const head = main.head

        if (item.wrapControl && item.form) {
            if (!navigated || main.from === main.to) {
                clearPreview()
                return
            }
            if (lastPublished && lastPublished.docText === docText && lastPublished.head === head && lastPublished.completion === completion) return
            const wrapped = applyControlWrap(docText, { from: main.from, to: main.to }, item.form)
            if (!wrapped) {
                clearPreview()
                return
            }
            const candidateDoc = docText.slice(0, wrapped.from) + wrapped.insert + docText.slice(wrapped.to)
            const view = update.view
            schedulePreview(view, docText, head, completion, () => {
                lastPublished = { docText, head, label: item.label, completion }
                previewActive = true
                onPreview?.(Object.freeze({
                    candidateDoc,
                    ghostText: null,
                    ghostAnchor: Object.freeze({ from: main.from, to: main.to }),
                    focus: Object.freeze({ line: wrapped.flashFromLine + 1, endLine: wrapped.flashToLine + 1 }),
                    mentionsRandom: false,
                    item,
                    context: Object.freeze({ kind: 'wrap', from: main.from, to: main.to }),
                    readout: null,
                }))
            })
            return
        }

        const rawContext = classifyCursor(docText, head)
        if (rawContext.kind === 'inert' || rawContext.kind === 'block-open') {
            clearPreview()
            return
        }
        const branch = popupMode === 'branch' ? branchSlotAt(docText, head) : null
        const context = branch
            ? { ...rawContext, from: branch.from, to: branch.to, prefix: branch.prefix, indent: branch.indent }
            : rawContext
        if (popupMode === 'iconic' && context.prefix.length === 0 && !navigated) {
            clearPreview()
            return
        }
        if (lastPublished && lastPublished.docText === docText && lastPublished.head === head && lastPublished.completion === completion) return
        const view = update.view
        const spliced = spliceCompletionCandidate(docText, context, item)
        const compact = spliced.ghostText.includes('\n')
            ? `${spliced.ghostText.split('\n')[0]} … end`
            : spliced.ghostText
        schedulePreview(view, docText, head, completion, () => {
            lastPublished = { docText, head, label: item.label, completion }
            previewActive = true
            onPreview?.(Object.freeze({
                ...spliced,
                ghostText: compact,
                item,
                context,
                readout: item.readout ?? null,
            }))
        })
    })

    const optionClass = (completion) => {
        const item = vocab.get(completion)
        if (!item) return ''
        const classes = ['cm-dojo-opt', `cm-dojo-kind-${item.kind}`]
        if (item.role) classes.push(`cm-dojo-role-${item.role}`)
        return classes.join(' ')
    }

    const renderIcon = (completion) => {
        if (typeof document === 'undefined') return null
        const item = vocab.get(completion)
        if (!item) return null
        if (item.icon) {
            const sourceSvg = document.querySelector(`#cmdicon-${item.icon} svg`)
            if (sourceSvg) {
                const wrap = document.createElement('span')
                wrap.className = 'cm-dojo-icon'
                const clone = sourceSvg.cloneNode(true)
                clone.setAttribute('class', 'cm-dojo-icon-svg')
                clone.setAttribute('aria-hidden', 'true')
                wrap.appendChild(clone)
                return wrap
            }
        }
        if (item.kind === 'color' || item.swatch) {
            const swatch = document.createElement('span')
            swatch.className = 'cm-dojo-swatch'
            const key = String(item.label).replace(/^['"]|['"]$/g, '')
            const meta = item.swatch ?? null
            const special = meta?.special ?? (key === 'random' || key === 'invisible' ? key : null)
            if (special === 'random') {
                swatch.style.background = 'conic-gradient(#ff5f6d, #ffc371, #a0ea00, #00d2ff, #b06ab3, #ff5f6d)'
            } else if (special === 'invisible') {
                swatch.style.background = 'repeating-linear-gradient(135deg, rgba(255,255,255,0.22) 0 2px, transparent 2px 4px)'
            } else {
                swatch.style.backgroundColor = meta?.css ?? parseColor(key)?.css ?? key
                if (isMetalInk(key)) swatch.setAttribute('data-metal', '')
            }
            swatch.setAttribute('aria-hidden', 'true')
            return swatch
        }
        if (popupMode === 'iconic' && (item.kind === 'def' || item.label === 'end')) {
            const glyph = document.createElement('span')
            glyph.className = 'cm-dojo-icon cm-dojo-glyph'
            glyph.textContent = item.label === 'end' ? '┘' : '◇'
            glyph.setAttribute('aria-hidden', 'true')
            return glyph
        }
        return null
    }

    const extension = [
        cm6.autocompletion({
            override: [source],
            defaultKeymap: false,
            activateOnTyping: true,
            closeOnBlur: true,
            icons: false,
            maxRenderedOptions: 12,
            tooltipClass: () => (
                popupMode === 'iconic'
                    ? 'cm-completion-iconic'
                    : popupMode === 'wrap'
                        ? 'cm-completion-branch cm-completion-wrap'
                        : (popupMode === 'branch' ? 'cm-completion-branch' : '')
            ),
            optionClass,
            addToOptions: [{ render: renderIcon, position: 20 }],
        }),
        ...(cm6.EditorState?.allowMultipleSelections ? [cm6.EditorState.allowMultipleSelections.of(true)] : []),
        ...(typeof cm6.keymap?.of === 'function' ? [cm6.keymap.of(bindings)] : []),
        ...(updateListener ? [updateListener] : []),
        ...(domHandlers ? [domHandlers] : []),
    ]

    return {
        extension,
        isOpen(view) {
            if (!view?.state) return false
            return statusOf(cm6, view?.state) === ACTIVE
        },
        isSnippetActive(view) {
            if (!view?.state) return false
            return isCm6SnippetActive(view.state) || outerFrames.length > 0
        },
        open(view) {
            if (!view?.state || view.state.readOnly) return false
            return cm6.startCompletion?.(view) === true
        },
        close(view, { dismissWrap = false } = {}) {
            if (dismissWrap && view?.state) {
                const main = view.state.selection?.main
                if (main && main.from !== main.to) {
                    const docText = view.state.doc.toString()
                    const eligible = selectionWrapEligibility(docText, main.from, main.to)
                    if (eligible) dismissedWrapSig = wrapSigOf(docText, eligible.from, eligible.to)
                }
            }
            if (!view) {
                clearPreview()
                return false
            }
            const closed = cm6.closeCompletion?.(view) === true
            clearPreview()
            return closed
        },
        clearSnippet(view) {
            const hadOuter = outerFrames.length > 0
            clearOuterFrames()
            if (!view) return hadOuter
            const cleared = cm6.clearSnippet?.(view) === true
            return cleared || hadOuter
        },
        dispose() {
            if (!alive) return
            alive = false
            clearPointerWait()
            clearOuterFrames()
            cancelScheduled()
            if (previewActive) {
                previewActive = false
                onPreviewClear?.()
            }
            lastPublished = null
            lastResult = null
            dismissedWrapSig = null
            wrapSyncPending = false
        },
    }
}
