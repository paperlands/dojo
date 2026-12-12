import { showConnection } from './hooks/shell/connection-dot.js'
const assets = doc => doc.querySelector('meta[name="dojo-assets"]')?.content

async function warm(build) {
    try {
        if (!navigator.serviceWorker || !build) return
        await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
        const { active } = await navigator.serviceWorker.ready
        active.postMessage({ warm: build })
    } catch (error) {
        console.warn('Desk cache unavailable:', error)
    }
}

export function connectDesk(live, csrf, life) {
    if (!life.alive) return live.connect()
    const root = document.querySelector('[data-phx-main]')
    const build = assets(document)
    const room = life.child()
    const here = () => room.alive && root.isConnected && root.contains(document.getElementById('coreshell'))
    const { redirect, reloadWithJitter } = live
    let recovery
    let delay = 0

    const status = state => showConnection(document.getElementById('conn-dot'), state)

    function recover() {
        if (recovery || !here()) return
        recovery = room.child()
        live.disconnect()
        status('offline')
        schedule()
    }

    function schedule() {
        recovery.clear()
        if (navigator.onLine === false) recovery.on(window, 'online', renew, { once: true })
        else recovery.timer(renew, delay)
    }

    async function renew() {
        if (!here()) return
        delay = Math.min(30000, Math.max(1000, delay * 2))
        const request = new AbortController()
        recovery.add(() => request.abort())
        recovery.timer(() => request.abort(), 10000)
        try {
            const response = await fetch('/shell', {
                cache: 'no-store', redirect: 'error', headers: { 'x-dojo-lv-id': root.id },
                signal: request.signal,
            })
            if (!response.ok) throw new Error(`Shell renewal: ${response.status}`)
            const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
            const fresh = doc.querySelector('[data-phx-main]')
            const token = doc.querySelector('meta[name="csrf-token"]')?.content
            const next = assets(doc)
            if (!here()) return
            if (!token || !next || fresh?.id !== root.id ||
                !fresh.dataset.phxSession || !fresh.dataset.phxStatic) throw new Error('Invalid shell renewal')
            if (next !== build) void warm(next)
            csrf.content = token
            root.dataset.phxSession = fresh.dataset.phxSession
            root.dataset.phxStatic = fresh.dataset.phxStatic
            status('connecting')
        } catch (error) {
            if (!here()) return
            if (delay === 1000) console.warn('Desk could not rejoin:', error)
            schedule()
            return
        }
        recovery.destroy()
        recovery = null
        live.connect()
    }

    live.redirect = (to, ...args) => {
        if (!room.alive && (to === '/shell/update' || to === live.main?.href)) return
        if (to === '/shell/update' && here()) {
            room.destroy()
            live.disconnect()
            status('incompatible')
            const button = document.getElementById('desk-update')
            button.hidden = false
            life.on(button, 'click', () => window.location.reload())
            return
        }
        if (here() && to === live.main?.href && !live.hasPendingLink()) return recover()
        return redirect.call(live, to, ...args)
    }
    live.reloadWithJitter = (view, log) => {
        if (!room.alive) return
        if (here() && !live.hasPendingLink()) return recover()
        return reloadWithJitter.call(live, view, log)
    }
    life.add(() => Object.assign(live, { redirect, reloadWithJitter }))
    room.on(window, 'phx:deskAssets', event => { void warm(event.detail.assets) })
    room.on(window, 'phx:page-loading-stop', () => {
        if (root.classList.contains('phx-connected')) delay = 0
    })
    if (csrf.content) {
        live.connect()
        void warm(build)
    } else recover()
}
