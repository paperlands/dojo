import { buildCompletions, buildBranchCompletions, previewReadout, spliceCompletionCandidate } from '../turtling/vocabulary.js'
import { applyControlWrap, controlWrapTarget as selectionWrapEligibility, FORM_LIST, argumentNames, blockScaffoldAt, requiredSlotsOf } from '../turtling/forms.js'
import { caretAt, sameSite, caretCommand, menuOffer, sectionRank, wantsWords } from './caret.js'
import { argumentStops, createArgumentPassage } from './argument-passage.js'
import { isMetalInk, parseColor } from '../turtling/color_ink.js'
import { applyCheckedSplice, createSourceSnapshot } from '../turtling/trial_reading.js'

const ACTIVE = 'active'
const NOOP = Object.freeze({
    extension: [],
    siteOf: caretAt,
    draftLine: () => null,
    isOpen: () => false,
    isSnippetActive: () => false,
    open: () => false,
    close: () => false,
    clearSnippet: () => false,
    leave: () => null,
    resume() {},
    exhale() {},
    cancelPreview() {},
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
        section: form.section,
        icon: form.icon ?? null,
        detail: form.gloss ?? null,
        form,
        arguments: argumentNames(form),
        wrapControl: true,
    })),
)

export { selectionWrapEligibility }

export function jumpIntoBlockBody(view, jump, open) {
    const changes = []
    if (jump.trim) changes.push({ ...jump.trim, insert: '' })
    if (jump.insert) changes.push({ from: jump.at, insert: jump.insert })
    view.dispatch({ changes, selection: { anchor: jump.targetOffset }, scrollIntoView: true })
    if (jump.bodyEmpty) open?.(view)
    return true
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

const sameWrapSite = (basis, state) => basis.doc === state.doc &&
    basis.anchor === state.selection.main.anchor && basis.head === state.selection.main.head

function prepareControlWrap(snapshot, target, form) {
    const wrapped = applyControlWrap(snapshot.source, target, form)
    if (!wrapped) return null
    const { from, to, insert } = wrapped
    const checked = applyCheckedSplice(snapshot, { from, to, insert, expectedText: snapshot.source.slice(from, to) })
    if (!checked.ok) return null
    return Object.freeze({
        change: checked.edit.change,
        candidateDoc: checked.toSnapshot.source,
        selection: headerSeedSelection(wrapped, form),
        focus: Object.freeze({ line: wrapped.flashFromLine + 1, endLine: wrapped.flashToLine + 1 }),
    })
}


const sectionSpec = name => name == null ? undefined : { name, rank: sectionRank(name) }

function slotHint(site, activate) {
    if (site.phase !== 'invite' || site.dismissed) return null
    return {
        pos: site.head,
        create(view) {
            const doc = view.dom.ownerDocument
            const dom = doc.createElement('div')
            dom.className = 'cm-slot-hint'
            const action = (label, key, glyph) => {
                const button = doc.createElement('button')
                button.type = 'button'
                button.tabIndex = -1
                button.setAttribute('aria-keyshortcuts', key)
                button.textContent = label
                const kbd = doc.createElement('kbd')
                kbd.setAttribute('aria-hidden', 'true')
                kbd.textContent = glyph
                button.append(kbd)
                button.addEventListener('mousedown', event => event.preventDefault())
                button.addEventListener('click', () => activate(view, site, key))
                dom.append(button)
            }
            action(site.slot.invite, 'Space', 'Space')
            if (site.jump) action('go inside', 'Enter', '↵')
            return { dom }
        },
    }
}

const statusOf = (cm6, state) => cm6.completionStatus?.(state) ?? null
const optionAt = (cm6, state) => cm6.selectedCompletion?.(state) ?? null

export function createCompletionField(cm6, {
    getWitness = null,
    getAmbients = null,
    getBeings = null,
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
    const dismiss = cm6.StateEffect?.define()
    const passage = createArgumentPassage(cm6)
    const field = cm6.StateField?.define({
        create: state => caretAt(state),
        update(site, tr) {
            const declined = tr.effects.find(effect => effect.is(dismiss))
            if (declined && !tr.docChanged && !tr.selection) return Object.freeze({ ...site, ...declined.value })
            if (!tr.state) return site
            const next = caretAt(tr.state, site, tr.changes, passage.read(tr.state))
            if (tr.docChanged && tr.isUserEvent?.('input.complete') && next.phase === 'branch' &&
                next.branch.inBlockHeader && !next.branch.prefix) {
                const retreat = { changes: tr.changes.invert(tr.startState.doc), selection: tr.startState.selection }
                return Object.freeze({ ...next, retreat })
            }
            return next
        },
        provide: f => cm6.showTooltip?.from(f, site => slotHint(site, activateHint)) ?? [],
    })
    let fallback = null
    const siteOf = state => {
        const site = field && state.field?.(field, false)
        if (site && sameSite(site, state)) return site
        fallback = caretAt(state, fallback)
        return fallback
    }
    function decline(view, site, value) {
        if (!view || !site || site !== siteOf(view.state)) return
        if (field && view.state.field?.(field, false) === site) view.dispatch({ effects: dismiss.of(value) })
        else fallback = Object.freeze({ ...site, ...value })
    }
    const choices = new WeakMap()
    const selected = state => choices.get(optionAt(cm6, state))
    let current = null
    const live = (offer, state) => alive && offer != null && current?.offer === offer && offer.site === siteOf(state)
    const wrapOpen = state => statusOf(cm6, state) === ACTIVE && current?.offer.kind === 'wrap' && live(selected(state)?.offer, state)
    let wrapSeed = null
    let alive = true
    let navigated = null
    let acceptVia = null
    let pendingPreview = null
    let publishedPreview = null
    let wrapSyncPending = null
    let pointerSelecting = false
    let pointerWin = null
    let pointerUpHandler = null

    const winOf = (view) => view?.dom?.ownerDocument?.defaultView ?? globalThis.window ?? null

    const isCm6SnippetActive = (state) => Boolean(
        state && (cm6.hasNextSnippetField?.(state) || cm6.hasPrevSnippetField?.(state))
    )

    const inPassage = state => passage.active(state) || isCm6SnippetActive(state)

    const clearPassage = view => {
        const cleared = passage.clear(view)
        return (view && cm6.clearSnippet?.(view) === true) || cleared
    }
    const wrapSelectionOf = (state, docText) => {
        const main = state.selection?.main
        if (!main || main.from === main.to || state.readOnly || pointerSelecting ||
            inPassage(state) ||
            (wrapSeed && sameWrapSite(wrapSeed, state)) ||
            shouldYield?.(docText, main.from, { selection: main }) === true) return null
        return main
    }

    const wrapTargetOf = (state, docText) => {
        const main = wrapSelectionOf(state, docText)
        return main && selectionWrapEligibility(docText, main.from, main.to)
    }

    const wrapPending = (state) => {
        if (state.selection.main.from === state.selection.main.to || wrapOpen(state)) return false
        if (!wrapSyncPending && statusOf(cm6, state) !== 'pending') return false
        const docText = state.doc.toString()
        const target = wrapTargetOf(state, docText)
        return !!target && !siteOf(state).dismissed
    }

    const finishWrapSeed = (view) => {
        if (!wrapSeed || !sameWrapSite(wrapSeed, view.state)) return false
        wrapSeed = null
        view.dispatch({ selection: { anchor: view.state.selection.main.to } })
        return true
    }

    const wrapPlanOf = (state, completion) => {
        const choice = choices.get(completion)
        if (!live(choice?.offer, state)) return null
        const { snapshot, target } = choice.offer
        if (!wrapSelectionOf(state, snapshot.source)) return null
        if (choice.plan === undefined) choice.plan = prepareControlWrap(snapshot, target, choice.item.form)
        return choice.plan
    }

    const clearPointerWait = () => {
        if (pointerWin && pointerUpHandler) {
            pointerWin.removeEventListener?.('pointerup', pointerUpHandler)
            pointerWin.removeEventListener?.('pointercancel', pointerUpHandler)
        }
        pointerWin = null
        pointerUpHandler = null
        pointerSelecting = false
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
        const pending = pendingPreview
        pendingPreview = null
        pending?.cancel?.()
    }

    const clearPreview = () => {
        cancelScheduled()
        if (!publishedPreview) return
        publishedPreview = null
        onPreviewClear?.()
    }

    const matchesPreview = (job, view, state, completion) =>
        job?.view === view && job.completion === completion && live(job.offer, state)

    const showing = job => {
        const state = job.view.state
        return live(job.offer, state) && (statusOf(cm6, state) === 'pending'
            ? job.immediate : job.completion === optionAt(cm6, state))
    }

    const schedulePreview = (view, state, completion, immediate = false) => {
        if (matchesPreview(pendingPreview, view, state, completion)) return
        cancelScheduled()
        if (matchesPreview(publishedPreview, view, state, completion)) return
        if (publishedPreview) {
            publishedPreview = null
            onPreviewClear?.({ switching: true })
        }

        const choice = choices.get(completion)
        const job = { view, offer: choice.offer, completion, immediate, cancel: null }
        pendingPreview = job
        const fire = () => {
            if (pendingPreview !== job) return
            pendingPreview = null
            const state = view.state
            if (!alive || view.destroyed || state.readOnly || !showing(job)) return
            const preview = previewOption(state, choice)
            if (!preview) {
                clearPreview()
                return
            }
            publishedPreview = job
            onPreview?.({
                ...preview,
                isCurrent: () => alive && !view.destroyed && publishedPreview === job && showing(job),
            })
        }
        if (immediate) return fire()
        if (typeof schedule === 'function') {
            const cancel = schedule(fire)
            if (typeof cancel === 'function') job.cancel = cancel
        } else if (typeof requestAnimationFrame === 'function') {
            const id = requestAnimationFrame(fire)
            job.cancel = () => cancelAnimationFrame(id)
        } else {
            fire()
        }
    }

    const makeOption = (item, offer) => {
        const branch = offer.kind === 'branch'
        const spec = item.applySpec
        const change = offer.kind === 'wrap' ? null : spec?.change ?? Object.freeze({
            from: offer.from, to: offer.to, insert: spec?.text ?? item.label,
        })
        const detail = branch
            ? (item.kind === 'color' ? undefined : item.readout ?? item.detail)
            : (item.readout
                ? (item.detail ? `${item.readout} · ${item.detail}` : item.readout)
                : item.detail)
        const option = {
            label: item.label,
            detail,
            section: offer.kind === 'words' && !offer.context.prefix ? sectionSpec(item.section) : undefined,
            type: item.kind,
            boost: item.boost,
            apply(view, completion, from, to) {
                if (view.destroyed || view.composing || !live(offer, view.state) || offer.from !== from || offer.to !== to) return
                const via = acceptVia
                if (offer.kind === 'wrap') {
                    const plan = wrapPlanOf(view.state, option)
                    if (!plan || !live(offer, view.state)) return
                    const { change, selection, candidateDoc } = plan
                    const nextFrom = Math.min(selection.anchor, selection.head)
                    const nextTo = Math.max(selection.anchor, selection.head)
                    current = null
                    const completeMeta = cm6.pickedCompletion
                        ? { userEvent: 'input.wrap', annotations: cm6.pickedCompletion.of(completion) }
                        : { userEvent: 'input.wrap' }
                    const stops = [{ from: nextFrom, to: nextTo, caption: item.arguments[0] }]
                    view.dispatch({ changes: change, selection, effects: passage.enter(stops), scrollIntoView: true, ...completeMeta })
                    const landed = view.state
                    const seed = { doc: landed.doc, ...selection }
                    if (nextFrom !== nextTo && sameWrapSite(seed, landed) && landed.doc.toString() === candidateDoc) {
                        wrapSeed = { ...seed, wrapped: true }
                    }
                    onAcceptForm?.(view, item, { via })
                    return
                }
                current = null
                const stops = spec?.snippet ? argumentStops(spec.snippet, change, item.arguments) : []
                const completeMeta = cm6.pickedCompletion
                    ? { userEvent: 'input.complete', annotations: cm6.pickedCompletion.of(completion) }
                    : { userEvent: 'input.complete' }
                const cursor = change.from + (spec?.cursorOffset ?? change.insert.length)
                const first = stops[0]
                const selection = first ? { anchor: first.from, head: first.to }
                    : spec?.selectFrom == null ? { anchor: cursor } : { anchor: from + spec.selectFrom, head: cursor }
                view.dispatch({
                    changes: change, selection, effects: passage.enter(stops), scrollIntoView: true, ...completeMeta,
                })
                if (first ? item.isBlock : selection.head != null) wrapSeed = { doc: view.state.doc, ...selection }
                onAcceptForm?.(view, item, { via })
            },
        }
        choices.set(option, { offer, item, change, option })
        return option
    }

    const syncSelectionWrap = (view) => {
        if (!alive || !view || view.destroyed || view.state.readOnly || pointerSelecting) return false
        const main = view.state.selection?.main
        if (!main || main.from === main.to || siteOf(view.state).dismissed) return false
        const docText = view.state.doc.toString()
        const eligible = wrapTargetOf(view.state, docText)
        if (!eligible) return false
        if (wrapOpen(view.state)) return false
        return cm6.startCompletion?.(view) === true
    }

    const scheduleSelectionWrap = (view) => {
        if (!alive || !view || view.destroyed || wrapSyncPending) return
        const run = () => {
            if (wrapSyncPending !== run) return
            wrapSyncPending = null
            syncSelectionWrap(view)
        }
        wrapSyncPending = run
        if (typeof schedule === 'function') schedule(run)
        else if (typeof queueMicrotask === 'function') queueMicrotask(run)
        else Promise.resolve().then(run)
    }

    function discover(state, explicit) {
        const site = siteOf(state)
        if (site.phase === 'inert' || site.phase === 'structure' || site.phase === 'invite' ||
            site.bare || (site.dismissed && !explicit)) return null
        const { context, head, branch } = site
        if (site.phase === 'selection') {
            const text = state.doc.toString()
            const target = wrapTargetOf(state, text)
            if (!target) return null
            return Object.freeze({ site, kind: 'wrap', target, from: target.to, to: target.to,
                snapshot: createSourceSnapshot(text), items: WRAP_ITEMS })
        }
        const words = wantsWords(site, explicit)
        if (!site.finish && !branch && !words) return null
        if (shouldYield?.(site.doc, head, { caret: site })) return null
        if (site.finish) {
            const { from, to } = site.finish
            const item = Object.freeze({ label: 'do', kind: 'keyword', role: 'delimiter', detail: 'go inside', applySpec: site.finish })
            return Object.freeze({ site, kind: 'header', from, to, context, items: [item] })
        }
        const ambients = getAmbients?.()
        const witnessAt = explicit && getWitness ? (source, basis) => {
            try { return getWitness(source, state, basis) } catch { return null }
        } : null
        if (branch) {
            const result = buildBranchCompletions(site.doc, head, {
                site, branch, ambients, getBeings, getWitness: witnessAt && (trial => witnessAt(trial, 'condition')),
            })
            if (result) return menuOffer(site, result.items, 'branch')
        }
        if (!words) return null
        const witness = context.kind === 'expression' ? witnessAt?.(site.doc.toString(), 'expression') : null
        const items = buildCompletions(site.doc, head, { site, witness, context, ambients, readouts: explicit })
        const palette = context.kind === 'statement' && !context.prefix
        return menuOffer(site, palette
            ? items.filter(item => item.core || (context.inBlock && item.label === 'end') || item.kind === 'def')
            : items, 'words', explicit)
    }

    function invitation(state, explicit = false) {
        if (!explicit && live(current?.offer, state)) return current
        const offer = discover(state, explicit)
        current = null
        if (!offer) return null
        const options = offer.items.map(item => makeOption(item, offer))
        current = { offer, result: { from: offer.from, to: offer.to, options, filter: false } }
        return current
    }

    const source = cx => {
        if (!alive || cx.pos !== cx.state.selection.main.from) return null
        return invitation(cx.state, cx.explicit)?.result ?? null
    }

    const move = (forward, by = 'option') => (view) => {
        if (statusOf(cm6, view.state) !== ACTIVE) return false
        navigated = current?.offer
        cm6.moveCompletionSelection?.(forward, by)?.(view)
        return true
    }

    const moveHorizontal = forward => view => (current?.offer.kind === 'branch' || current?.offer.kind === 'wrap') && move(forward)(view)

    const accept = (view, via, { offer, option }, painted) => {
        clearPreview()
        if (!live(offer, view.state)) return false
        acceptVia = via
        try {
            if (painted) return optionAt(cm6, view.state) === option && cm6.acceptCompletion?.(view) === true
            option.apply(view, option, offer.from, offer.to)
            return true
        } finally {
            acceptVia = null
        }
    }

    const openGap = (view, site) => {
        if (shouldYield?.(site.doc, site.head, { caret: site })) return false
        view.dispatch({ changes: { from: site.head, insert: ' ' }, selection: { anchor: site.head + 1 },
            userEvent: 'input.complete', scrollIntoView: true })
        cm6.startCompletion?.(view)
        return true
    }

    const openBlock = (view) => {
        const { state } = view
        const { from, to } = state.selection.main
        const site = siteOf(state)
        if (view.composing || from !== to || !site.form?.wrap) return false
        if (site.phase === 'invite') return openGap(view, site)
        if (inPassage(state)) return false
        if (state.doc.lineAt(to).to !== to) return false
        const plan = blockScaffoldAt(site.doc, to)
        if (!plan || shouldYield?.(site.doc, to, { caret: site })) return false
        cm6.closeCompletion?.(view)
        clearPreview()
        view.dispatch({ ...plan, userEvent: 'input.complete', scrollIntoView: true })
        const { anchor, head } = plan.selection
        if (anchor !== head) wrapSeed = { doc: view.state.doc, anchor, head }
        else cm6.startCompletion?.(view)
        return true
    }

    const confirm = via => view => {
        const { state } = view
        if (view.composing || state.readOnly || state.selection.ranges?.length > 1) return false
        if (wrapPending(state)) return true
        const site = siteOf(state)
        const status = statusOf(cm6, state)
        let choice = selected(state)
        const painted = status === ACTIVE && live(choice?.offer, state)
        if (!painted) {
            const immediate = site.phase !== 'selection' && !site.dismissed && (site.finish || site.branch || status)
            choice = immediate ? choices.get(invitation(state)?.result.options[0]) : null
        }
        const { offer, item } = choice ?? {}
        const command = caretCommand(via, site, {
            offer, item, navigated: navigated === offer, seed: wrapSeed && sameWrapSite(wrapSeed, state) ? wrapSeed : null,
            nested: passage.active(state),
        })
        switch (command) {
            case 'pass': return false
            case 'land': return finishWrapSeed(view)
            case 'accept': return accept(view, via, choice, painted)
            case 'decline':
                cm6.closeCompletion?.(view)
                clearPreview()
                return false
            case 'fill':
                if (status) cm6.closeCompletion?.(view)
                if (via === 'enter') return onFallbackEnter?.(view) === true
                onFallbackTab?.(view)
                return true
            case 'open-gap': return openGap(view, site)
            case 'cross':
                if (status) cm6.closeCompletion?.(view)
                wrapSeed = null
                clearPassage(view)
                return jumpIntoBlockBody(view, site.jump, cm6.startCompletion)
            default: return via === 'tab' ? continueTab(view) : continueEnter(view)
        }
    }

    const continueTab = view => {
        if (passage.step(view, 1)) {
            if (!passage.active(view.state)) finishAfterStop(view)
            return true
        }
        if (cm6.hasNextSnippetField?.(view.state)) {
            cm6.nextSnippetField?.(view)
            if (!cm6.hasNextSnippetField?.(view.state)) finishAfterStop(view)
            return true
        }
        if (onFallbackTab?.(view) === true) return true
        const main = view.state.selection.main
        const line = view.state.doc.lineAt(main.head)
        return main.from === main.to && /\S/.test(line.text.slice(0, main.head - line.from)) &&
            siteOf(view.state).phase !== 'inert'
    }

    const continueEnter = view => {
        if (inPassage(view.state)) {
            clearPassage(view)
            const main = view.state.selection?.main
            if (main && main.from !== main.to) {
                view.dispatch({ selection: { anchor: main.to }, scrollIntoView: true })
            }
            return true
        }
        if (onFallbackEnter?.(view) === true) return true
        return false
    }

    function activateHint(view, site, key) {
        if (!alive || view.destroyed || view.composing || siteOf(view.state) !== site) return
        view.focus()
        if (siteOf(view.state) !== site) return
        if (key === 'Space') openBlock(view)
        else confirm('enter')(view)
    }

    function retreat(view) {
        const site = siteOf(view.state)
        if (!site.retreat || view.composing || view.state.readOnly) return false
        cm6.closeCompletion?.(view)
        if (site !== siteOf(view.state)) return false
        view.dispatch({ ...site.retreat, userEvent: 'delete.backward', scrollIntoView: true })
        return true
    }
    const bindings = [
        { key: 'Backspace', run: retreat },
        { key: 'ArrowDown', run: move(true) },
        { key: 'ArrowUp', run: move(false) },
        { key: 'ArrowRight', run: moveHorizontal(true) },
        { key: 'ArrowLeft', run: moveHorizontal(false) },
        { key: 'PageDown', run: move(true, 'page') },
        { key: 'PageUp', run: move(false, 'page') },
        { key: 'Space', run: openBlock },
        { key: 'Tab', run: confirm('tab') },
        {
            key: 'Shift-Tab',
            run: (view) => {
                if (passage.step(view, -1)) return true
                if (!cm6.hasPrevSnippetField?.(view.state)) return false
                cm6.prevSnippetField?.(view)
                return true
            },
        },
        { key: 'Enter', run: confirm('enter') },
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
            if (event.target?.closest?.('.cm-tooltip-autocomplete, .cm-slot-hint')) return false
            clearPointerWait()
            pointerSelecting = true
            if (wrapOpen(view.state)) {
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

    const previewOption = (state, { option, item, offer, change: patch }) => {
        if (!live(offer, state) || item.role === 'spelling') return null
        const { from, to, context } = offer
        if (item.wrapControl) {
            const plan = wrapPlanOf(state, option)
            if (!plan) return null
            return Object.freeze({
                candidateDoc: plan.candidateDoc,
                change: plan.change,
                focus: plan.focus,
                ghostText: plan.change.insert,
                ghostAnchor: Object.freeze({ from: plan.change.from, to: plan.change.to }),
                mentionsRandom: false,
                item,
                context: Object.freeze({ kind: 'wrap', from: offer.target.from, to: offer.target.to }),
                readout: null,
            })
        }

        if (item.role === 'delimiter') {
            const change = patch
            const doc = state.doc.toString()
            const { head } = offer.site
            return {
                item, context, change,
                candidateDoc: doc.slice(0, change.from) + change.insert + doc.slice(change.to),
                ghostText: item.label.slice(head - from), ghostAnchor: { from: head, to: item.applySpec.tail },
                focus: { line: context.line, endLine: context.line },
            }
        }
        const branch = offer.kind === 'branch' && offer.site.branch
        if (!context.prefix && navigated !== offer && branch?.slot?.kind !== 'target') return null
        if (offer.kind === 'words' && navigated !== offer && !item.label.toLowerCase().startsWith(context.prefix.toLowerCase())) return null
        const docText = state.doc.toString()

        const spliced = spliceCompletionCandidate(docText, context, item)
        if (context.kind === 'statement' && spliced.candidateDoc === docText) return null
        const ghostText = item.isBlock && spliced.ghostText.includes('\n')
            ? `${spliced.ghostText.split('\n')[0]} … end`
            : spliced.ghostText.replace(/\n\s*/g, ' ↵ ')
        const change = spliced.change?.insert === patch.insert ? patch : spliced.change
        return Object.freeze({ ...spliced, change, ghostText: branch?.optional ? null : ghostText, item, context, readout: previewReadout(item) })
    }

    const updateListener = EditorView.updateListener?.of((update) => {
        if (update.docChanged && inPassage(update.state) && update.state.selection.main.empty) {
            const open = siteOf(update.state).open
            if (open && !open.optional && !open.inBlockHeader) {
                clearPassage(update.view)
                onSnippetClear?.(update.view)
            }
        }
        const status = statusOf(cm6, update.state)
        const site = siteOf(update.state)
        if (current && (!status || !live(current.offer, update.state))) current = null
        if (wrapSeed && !sameWrapSite(wrapSeed, update.state)) wrapSeed = null
        if (status && site.bare && !inPassage(update.state)) {
            cm6.closeCompletion?.(update.view)
            clearPreview()
            return
        }
        if (status !== ACTIVE || navigated !== current?.offer) navigated = null

        if (update.selectionSet && !update.docChanged && !inPassage(update.state)) {
            const main = update.state.selection?.main
            if (main && main.from !== main.to && !pointerSelecting) {
                scheduleSelectionWrap(update.view)
            }
        }

        if (status === 'pending') {
            if (publishedPreview?.immediate && live(publishedPreview.offer, update.state)) return
            if (update.docChanged && (site.finish || (!site.branch && wantsWords(site, false)))) {
                const { view } = update
                queueMicrotask(() => {
                    if (!alive || view.destroyed || view.composing || site !== siteOf(view.state) ||
                        statusOf(cm6, view.state) !== 'pending' || current) return
                    const result = source({ state: view.state, pos: site.head, explicit: false })
                    if (result) schedulePreview(view, view.state, result.options[0], true)
                })
            }
        }
        const completion = optionAt(cm6, update.state)
        const choice = choices.get(completion)
        if (!live(choice?.offer, update.state) || status !== ACTIVE) {
            clearPreview()
            return
        }
        schedulePreview(update.view, update.state, completion)
    })

    const optionClass = (completion) => {
        const item = choices.get(completion)?.item
        if (!item) return ''
        const classes = ['cm-dojo-opt', `cm-dojo-kind-${item.kind}`]
        if (item.role) classes.push(`cm-dojo-role-${item.role}`)
        return classes.join(' ')
    }

    const renderParam = completion => {
        const param = choices.get(completion)?.item.param
        if (!param || typeof document === 'undefined') return null
        const name = document.createElement('span')
        name.className = 'cm-dojo-param'
        name.textContent = param
        return name
    }

    const renderIcon = (completion) => {
        if (typeof document === 'undefined') return null
        const item = choices.get(completion)?.item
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
        return null
    }

    const extension = [
        ...(field ? [field] : []),
        ...(passage.field ? [passage.field] : []),
        cm6.autocompletion({
            override: [source],
            defaultKeymap: false,
            interactionDelay: 0,
            activateOnTyping: true,
            activateOnTypingDelay: 0,
            closeOnBlur: true,
            icons: false,
            maxRenderedOptions: 12,
            tooltipClass: () => current?.offer.kind === 'wrap' ? 'cm-completion-branch cm-completion-wrap'
                : current?.offer.kind === 'branch' ? 'cm-completion-branch' : '',
            optionClass,
            addToOptions: [{ render: renderIcon, position: 20 }, { render: renderParam, position: 60 }],
        }),
        ...(cm6.EditorState?.allowMultipleSelections ? [cm6.EditorState.allowMultipleSelections.of(true)] : []),
        ...(cm6.snippetKeymap ? [cm6.snippetKeymap.of([])] : []),
        ...(typeof cm6.keymap?.of === 'function' ? [cm6.keymap.of(bindings)] : []),
        ...(updateListener ? [updateListener] : []),
        ...(EditorView.inputHandler ? [EditorView.inputHandler.of((view, from, to, text) => {
            if (from !== to || to !== view.state.selection.main.head || view.composing) return false
            if (text === ' ') return openBlock(view)
            if (text !== 'o' && text !== 'd') return false
            const { finish, closer, context, dismissed } = siteOf(view.state)
            if (text === 'd' && closer && context.prefix === 'en' && !dismissed) {
                view.dispatch({
                    changes: closer.change,
                    selection: { anchor: closer.change.from + closer.cursorOffset }, userEvent: 'input.type',
                })
                return true
            }
            if (text !== 'o') return false
            if (!finish || dismissed || finish.tail <= to || !['loop', 'when'].includes(context.command)) return false
            view.dispatch({
                changes: { from, to: finish.tail, insert: text },
                selection: { anchor: from + 1 }, userEvent: 'input.type',
            })
            return true
        })] : []),
        ...(domHandlers ? [domHandlers] : []),
    ]

    return {
        extension,
        siteOf,
        draftLine(view) {
            if (!alive || !view?.hasFocus || view.destroyed) return null
            const state = view.state
            const status = statusOf(cm6, state)
            if (!status) return null
            const site = siteOf(state)
            if (site.dismissed || site.anchor !== site.head || site.multiple) return null
            if (!site.finish && !site.branch && !wantsWords(site, false)) return null
            if (status === ACTIVE && !live(selected(state)?.offer, state)) return null
            return site.context.line
        },
        isOpen(view) {
            if (!view?.state) return false
            const site = siteOf(view.state)
            return (site.phase === 'invite' && !site.dismissed) || !!publishedPreview?.immediate || statusOf(cm6, view.state) === ACTIVE || wrapPending(view.state)
        },
        isSnippetActive(view) {
            if (!view?.state) return false
            return inPassage(view.state)
        },
        open(view) {
            if (!view?.state || view.state.readOnly) return false
            return cm6.startCompletion?.(view) === true
        },
        exhale(view, site) {
            decline(view, site, { exhaled: true })
        },
        leave(view) {
            if (!view) return null
            const { state } = view
            const site = siteOf(state)
            const path = passage.read(state)
            const seed = wrapSeed && sameWrapSite(wrapSeed, state) ? wrapSeed : null
            this.close(view, { leaving: true })
            this.clearSnippet(view)
            return { site, path, seed }
        },
        resume(view, saved) {
            const site = siteOf(view.state)
            if (!saved || site !== saved.site || site.readOnly || site.multiple) return
            wrapSeed = saved.seed
            passage.restore(view, saved.path)
            if (!site.dismissed && site.phase === 'branch') this.open(view)
        },
        close(view, { dismissWrap = false, leaving = false } = {}) {
            current = null
            const hint = view?.state && siteOf(view.state).phase === 'invite'
            if (view?.state && !leaving && (hint || dismissWrap)) {
                decline(view, siteOf(view.state), { dismissed: true })
            }
            wrapSeed = null
            wrapSyncPending = null
            clearPointerWait()
            if (!view) {
                clearPreview()
                return false
            }
            const closed = cm6.closeCompletion?.(view) === true
            clearPreview()
            return closed || !!hint
        },
        clearSnippet(view) {
            return clearPassage(view)
        },
        cancelPreview() {
            cancelScheduled()
            publishedPreview = null
        },
        dispose() {
            if (!alive) return
            alive = false
            clearPointerWait()
            clearPreview()
            current = null
            wrapSeed = null
            wrapSyncPending = null
        },
    }
}
