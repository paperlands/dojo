import { bindName } from '../box.js'
import { mountRoomEscape, setOuterOpen, syncDeckToggle } from './room-chrome.js'
import { sessionName } from './session-name.js'

export function showRecording(doc, state) {
    const start = doc.getElementById('startrecording')
    const stop = doc.getElementById('endrecording')
    if (!start || !stop) return
    const active = state === 'recording' || state === 'paused' || state === 'finalizing'
    start.disabled = state === 'starting'
    stop.disabled = state === 'finalizing'
    start.classList.toggle('hidden', active)
    stop.classList.toggle('hidden', !active)
    doc.getElementById('recording-error').hidden = state !== 'error'
}

export function mountToolbar(box, arena) {
    if (!box) return
    bindName(box, arena)
    const doc = box.ownerDocument
    const byId = id => doc.getElementById(id)
    const send = (name, detail) => box.dispatchEvent(new CustomEvent(`phx:${name}`, { bubbles: true, detail }))

    syncDeckToggle(doc)
    mountRoomEscape(doc, arena, {
        closeOuter: () => send('outerClose', { local: true }),
    })

    function camera(command) {
        send('relayCamera', { command })
        if (command === 'pan' || command === 'endtrack') {
            byId('centering').classList.toggle('hidden', command === 'pan')
            byId('centered').classList.toggle('hidden', command !== 'pan')
        }
        const follow = byId('centered')
        if (command === 'track') follow.setAttribute('aria-pressed', String(follow.getAttribute('aria-pressed') !== 'true'))
        if (command === 'endtrack') follow.setAttribute('aria-pressed', 'false')
    }

    const deck = byId('commanddeck')
    function write(target) {
        const card = target.closest('[data-write]')
        if (!card) return
        send('writeShell', JSON.parse(card.dataset.write))
        const icon = card.querySelector('.deck-icon')
        if (!icon) return
        const glow = ['fill-secondary-content', 'drop-shadow-md', 'drop-shadow-secondary-content']
        icon.classList.add(...glow)
        arena.timer(() => icon.classList.remove(...glow), 1200)
    }
    arena.on(deck, 'click', ({ target }) => {
        const mode = target.closest('[data-deck-select]')?.dataset.deckSelect
        if (mode) deck.dataset.deckMode = mode
        else write(target)
    })
    arena.on(deck, 'keydown', event => {
        if (event.key === 'Enter' && !event.isComposing && event.target.matches('input')) write(event.target)
    })

    arena.on(box, 'click', event => {
        const button = event.target.closest('button')
        if (!button) return
        if (button.id === 'toggle-deck') {
            const outerOpen = byId('outer-open')
            const deckState = byId('deck-state')
            if (outerOpen?.classList.contains('is-open')) {
                deckState.classList.add('deck-open')
                setOuterOpen(doc, false)
                send('outerClose', { local: true })
            } else {
                deckState.classList.toggle('deck-open')
                syncDeckToggle(doc)
            }
        }
        if (button.id === 'riverbutton') {
            const flag = byId('river-state')
            if (flag) {
                const open = flag.classList.toggle('is-open')
                if (open) flag.dataset.openEpoch = String((Number(flag.dataset.openEpoch) || 0) + 1)
            }
        }
        if (button.dataset.camera) camera(button.dataset.camera)
    })

    arena.on(box, 'contextmenu', event => {
        const button = event.target.closest('button')
        if (!button) return
        if (button.id === 'startrecording') {
            event.preventDefault()
            const title = button.dataset.outerTitle
            if (title) send('outerkeepCanvas', { title })
            else send('selfkeepCanvas', { title: `${sessionName() || 'PaperLand'}'s creation` })
        } else if (button.dataset.cameraAlt) {
            event.preventDefault()
            camera(button.dataset.cameraAlt)
        }
    })
}
