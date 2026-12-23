import { isTextTarget } from '../../utils/focus.js'
import { selection } from './selection-intent.js'
import { get as getTerm } from './term-cell.js'

export function deckButtonState({ deckRequested, outerOpen }) {
    const visible = Boolean(deckRequested) && !Boolean(outerOpen)
    return {
        visible,
        label: visible ? 'close command deck' : 'open command deck',
        expanded: String(visible),
    }
}

export function syncDeckToggle(doc) {
    if (!doc) return null
    const button = doc.getElementById('toggle-deck')
    const deckRequested = doc.getElementById('deck-state')?.classList?.contains('deck-open') ?? false
    const outerOpen = doc.getElementById('outer-open')?.classList?.contains('is-open') ?? false
    const next = deckButtonState({ deckRequested, outerOpen })
    if (button) {
        button.title = next.label
        button.setAttribute('aria-label', next.label)
        button.setAttribute('aria-expanded', next.expanded)
    }
    return next
}

export function setOuterOpen(doc, open) {
    if (!doc) return null
    const flag = doc.getElementById('outer-open')
    if (flag) flag.classList.toggle('is-open', Boolean(open))
    return syncDeckToggle(doc)
}

export function shouldReturnFocusToCore({ active, body, departedContainers = [] }) {
    if (!active || active === body) return true
    return departedContainers.some(el => Boolean(el && (el === active || el.contains?.(active))))
}

export function returnFocusToCore(doc, departedContainers, focusCore) {
    if (!doc || typeof focusCore !== 'function') return false
    if (!shouldReturnFocusToCore({ active: doc.activeElement, body: doc.body, departedContainers })) {
        return false
    }
    focusCore()
    return true
}

export function isElementVisible(el, win = typeof window !== 'undefined' ? window : null) {
    if (!el) return false
    if (el.hidden === true) return false
    const inlineDisplay = el.style?.display
    if (inlineDisplay === 'none') return false
    const inlineVisibility = el.style?.visibility
    if (inlineVisibility === 'hidden') return false
    if (win && typeof win.getComputedStyle === 'function') {
        try {
            const cs = win.getComputedStyle(el)
            if (cs?.display === 'none' || cs?.visibility === 'hidden') return false
        } catch {}
    }
    return true
}

function isExternalEditable(target, { coreContainer, outerContainer, outerDrafting }) {
    if (!target) return false
    if (coreContainer?.contains?.(target)) return false
    if (outerContainer?.contains?.(target)) return Boolean(outerDrafting)
    return isTextTarget(target) || Boolean(target.closest?.('input, textarea, select'))
}

export function pickRoomEscapeTarget({
    target = null,
    isComposing = false,
    repeat = false,
    defaultPrevented = false,
    riverOpen = false,
    riverVisible = true,
    riverDrafting = false,
    outerOpen = false,
    outerVisible = true,
    outerDrafting = false,
    outerSubject = null,
    coreContainer = null,
    outerContainer = null,
} = {}) {
    if (isComposing || repeat || defaultPrevented) return null
    if (isExternalEditable(target, { coreContainer, outerContainer, outerDrafting })) return null
    if (riverOpen && riverVisible) {
        if (riverDrafting) return null
        return { kind: 'river' }
    }
    if (outerOpen && outerVisible) {
        if (outerDrafting) return null
        return { kind: 'outer', subject: outerSubject }
    }
    return null
}

function defaultReadRoom(doc, win, { getOuterSubject, isOuterDrafting }) {
    const riverFlag = doc.getElementById('river-state')
    const riverEl = doc.getElementById('keep-river')
    const outerFlag = doc.getElementById('outer-open')
    const outerEnv = doc.getElementById('outerenv')
    const outerContainer = outerEnv?.closest?.('.outershell') ?? outerEnv
    const coreContainer = doc.getElementById('runenv')
    const riverOpen = Boolean(riverFlag?.classList?.contains('is-open'))
    const riverVisible = riverEl ? isElementVisible(riverEl, win) : riverOpen
    const riverDrafting = riverEl?.dataset?.seat === 'draft' || riverEl?.dataset?.centered === 'draft'
    const outerOpen = Boolean(outerFlag?.classList?.contains('is-open'))
    const outerVisible = outerContainer ? isElementVisible(outerContainer, win) : outerOpen
    const outerDrafting = Boolean(
        isOuterDrafting?.() || outerEnv?.dataset?.outerState === 'draft'
    )
    const outerSubject = getOuterSubject ? getOuterSubject() : (selection()?.subject?.() ?? null)
    return {
        riverFlag,
        riverEl,
        riverOpen,
        riverVisible,
        riverDrafting,
        outerFlag,
        outerContainer,
        outerOpen,
        outerVisible,
        outerDrafting,
        outerSubject,
        coreContainer,
    }
}

export function mountRoomEscape(doc, arena, options = {}) {
    const win = options.win ?? doc?.defaultView ?? (typeof window !== 'undefined' ? window : null)
    if (!doc || !arena || !win) return
    const {
        getOuterSubject = () => selection()?.subject?.() ?? null,
        isOuterDrafting = () => Boolean(getTerm('outershell')?.drafting?.()),
        focusCore = () => getTerm('coreshell')?.shell?.focus?.(),
        closeOuter = () => {
            const target = doc.body ?? doc.documentElement
            target?.dispatchEvent?.(new CustomEvent('phx:outerClose', { bubbles: true, detail: { local: true } }))
        },
        closeRiver = ({ riverFlag, riverEl }) => {
            riverFlag?.classList?.remove('is-open')
            returnFocusToCore(doc, [riverEl], focusCore)
        },
    } = options

    const read = () => defaultReadRoom(doc, win, { getOuterSubject, isOuterDrafting })

    arena.on(win, 'keydown', (e) => {
        if (e.key !== 'Escape' || e.isComposing || e.repeat || e.defaultPrevented) return
        const snap = read()
        const captured = pickRoomEscapeTarget({
            target: e.target,
            isComposing: e.isComposing,
            repeat: e.repeat,
            defaultPrevented: e.defaultPrevented,
            riverOpen: snap.riverOpen,
            riverVisible: snap.riverVisible,
            riverDrafting: snap.riverDrafting,
            outerOpen: snap.outerOpen,
            outerVisible: snap.outerVisible,
            outerDrafting: snap.outerDrafting,
            outerSubject: snap.outerSubject,
            coreContainer: snap.coreContainer,
            outerContainer: snap.outerContainer,
        })
        if (!captured) return
        const capturedRiverCentered = snap.riverEl?.dataset?.centered ?? null
        const capturedRiverEpoch = snap.riverFlag?.dataset?.openEpoch ?? null

        arena.timer(() => {
            if (!arena.alive || e.defaultPrevented) return
            const live = read()
            if (captured.kind === 'river') {
                if (!live.riverOpen || !live.riverVisible || live.riverDrafting) return
                if ((live.riverEl?.dataset?.centered ?? null) !== capturedRiverCentered) return
                if ((live.riverFlag?.dataset?.openEpoch ?? null) !== capturedRiverEpoch) return
                closeRiver(live)
                return
            }
            if (captured.kind === 'outer') {
                if (!live.outerOpen || !live.outerVisible || live.outerDrafting) return
                if (live.outerSubject !== captured.subject) return
                closeOuter(live)
            }
        }, 0)
    })
}
