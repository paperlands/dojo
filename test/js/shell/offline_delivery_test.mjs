import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../../../priv/static/sw.js', import.meta.url), 'utf8')
const origin = 'https://desk.test'
const path = version => `/assets/js/app-${version.repeat(32)}.js?vsn=d`
const journal = '/assets/js/keep/journal.worker.js?dev=1-42'
const boot = version => [path(version), journal].join(' ')
const graph = version => [boot(version), '/fonts/label.ttf', '/assets/js/video.js', '/favicon/favicon.svg', '/favicon/site.webmanifest'].join(' ')
const documentFor = (version, preview = '', dawn = 'rise') => new Response(`<!doctype html><head data-desk-template="${dawn}"><!--dojo:head-->
<meta name="csrf-token" content="secret"><meta name="dojo-assets" content="${graph(version)}" data-boot="${boot(version)}">
<!--dojo:assets--><script src="${path(version)}"></script></head><body>
<div id="shell-first-splash"></div><!--dojo:shell-tail--><main data-phx-session="session" data-phx-static="signature">
${preview}<textarea id="coreshell"></textarea></main></body>`, { headers: { 'content-type': 'text/html' } })

function worker() {
    const events = {}
    const state = { version: 'a', bareGets: 0, attempts: [], warnings: [] }
    const key = request => new URL(request.url ?? request, origin).href
    const entries = new Map()
    const cache = {
        async match(request) { return entries.get(key(request))?.clone() },
        async put(request, response) { entries.set(key(request), response) },
        async keys() { return Array.from(entries.keys(), url => new Request(url)) },
        async delete(request) { entries.delete(key(request)) },
        async add(req) {
            assert.equal(req.cache, 'no-cache')
            const url = req.url.slice(origin.length)
            state.attempts.push(url)
            await state.hold?.(req)
            if (state.unavailable?.includes(url)) throw new Error('missing asset')
            await cache.put(req, new Response(state.brand ?? 'original'))
        },
    }
    const pending = []
    const waitUntil = work => pending.push(work)
    vm.runInNewContext(source, {
        self: { location: new URL(origin), addEventListener: (name, run) => { events[name] = run } },
        caches: { open: async () => cache, match: cache.match },
        AbortController, AbortSignal, URL, Headers, Response, TextEncoder, ReadableStream,
        Request: class extends Request { constructor(url, options) { super(key(url), options) } },
        console: { warn: (...args) => state.warnings.push(args) },
        setTimeout: callback => { state.timeout = callback },
        async fetch(url, init) {
            if (state.down) throw new Error('offline')
            if (typeof url === 'string') {
                assert.equal(url, '/shell')
                assert.equal(init.credentials, 'omit')
                state.bareGets++
                if (state.respond) return state.respond()
                return documentFor(state.version, '', state.dawn)
            }
            const target = new URL(url.url).pathname
            if (target !== '/' && target !== '/welcome') assert.fail(`the worker fetched ${target}`)
            state.entries = (state.entries ?? 0) + 1
            return new Response('home', { status: 200, headers: { 'content-type': 'text/html' } })
        },
    })
    state.holdDesk = () => {
        const started = Promise.withResolvers()
        const reply = Promise.withResolvers()
        state.respond = () => {
            state.respond = null
            started.resolve()
            return reply.promise
        }
        return { started: started.promise, send: reply.resolve }
    }
    state.parked = async () => (await cache.match('/shell')).text()
    state.settle = () => Promise.all(pending.splice(0))
    state.warm = version => {
        state.version = version
        return new Promise(waitUntil => events.message({ data: { warm: graph(version) }, waitUntil }))
    }
    state.visit = (url, preloadResponse, method = 'GET', isReloadNavigation = false) => {
        let reply
        events.fetch({
            request: { url: key(url), method, mode: 'navigate', isReloadNavigation, headers: new Headers() },
            preloadResponse, waitUntil, respondWith: response => { reply = response },
        })
        return reply
    }
    return Object.assign(state, { cache })
}

test('a cold editor publishes without fonts or video; the next warm fills both', async () => {
    const w = worker()
    const optional = ['/fonts/label.ttf', '/assets/js/video.js']
    w.unavailable = optional
    await w.warm('a')
    assert.ok(await w.cache.match('/shell'))
    assert.ok(await w.cache.match(path('a')))
    for (const url of optional) assert.equal(await w.cache.match(url), undefined)
    w.unavailable = []
    await w.warm('a')
    for (const url of optional) assert.ok(await w.cache.match(url))
    assert.equal(w.bareGets, 1)
})

test('only a changed dawn nominates a new anonymous document, never a preview', async () => {
    const w = worker()
    await w.warm('a')
    await w.warm('b')
    const settle = async () => {
        const response = await w.visit('/shell?clan=PaperLand', documentFor('b', 'private', w.dawn))
        await response.text()
        await w.settle()
    }
    await settle()
    assert.equal(w.bareGets, 2)
    w.dawn = 'new sky'
    await settle()
    assert.equal(w.bareGets, 3)
    const bare = await w.parked()
    assert.match(bare, /new sky/)
    assert.doesNotMatch(bare, /private|secret/)
    assert.ok(await w.cache.match(path('a')), 'a dawn change does not evict the previous bundle')
    await settle()
    assert.equal(w.bareGets, 3)
})

test('unchanged URLs revalidate independently; a missing icon cannot veto a new desk', async () => {
    const w = worker()
    const icon = async () => (await w.cache.match('/favicon/favicon.svg')).text()
    await w.warm('a')
    assert.equal(await icon(), 'original')
    w.brand = 'new'
    await w.warm('a')
    assert.equal(await icon(), 'new')

    w.unavailable = ['/favicon/favicon.svg']
    w.brand = 'replacement'
    await w.warm('b')
    assert.ok((await w.parked()).includes(path('b')))
    assert.equal(await icon(), 'new')
    assert.equal(await (await w.cache.match('/favicon/site.webmanifest')).text(), 'replacement')
    w.unavailable = []
    await w.warm('b')
    assert.equal(await icon(), 'replacement')
})

test('a stale warm cannot publish another release under the requested name or block its successor', async () => {
    const w = worker()
    await w.warm('a')
    const held = w.holdDesk()
    const stale = w.warm('b')
    await held.started
    const next = w.warm('c')
    held.send(documentFor('c'))
    await Promise.all([stale, next])
    assert.ok((await w.parked()).includes(path('c')))
    assert.ok(await w.cache.match(path('a')))
    assert.equal(await w.cache.match(path('b')), undefined)
})

test('failed warm leaves the prior document usable; successful publication retains exactly two graphs', async () => {
    const w = worker()
    await w.warm('a')
    w.unavailable = [path('b')]
    await w.warm('b')
    assert.equal(w.warnings.length, 1)
    const bare = await w.parked()
    assert.ok(bare.includes(path('a')))
    assert.doesNotMatch(bare, /secret|signature|="session"/)
    w.unavailable = []
    await w.warm('b')
    await w.warm('c')
    assert.equal(await w.cache.match(path('a')), undefined)
    for (const v of ['b', 'c']) assert.ok(await w.cache.match(path(v)))
})

test('a refused boot asset names itself and spares its neighbours; no desk opens without it', async () => {
    const w = worker()
    w.unavailable = [journal]
    await w.warm('a')
    assert.equal(await w.cache.match('/shell'), undefined, 'a desk with a missing boot asset never opens')
    assert.ok(await w.cache.match(path('a')), 'the asset that did answer is kept, not discarded with it')
    assert.deepEqual(structuredClone(w.warnings), [['Desk boot assets refused:', [journal]]])
    w.unavailable = []
    await w.warm('a')
    assert.ok(await w.cache.match('/shell'), 'one warm later the desk exists')
    assert.deepEqual(w.attempts.filter(url => url === path('a')), [path('a')])
    assert.equal(w.attempts.filter(url => url === journal).length, 2)
})

test('rollback republishes the older build; rewarming repairs an evicted dependency', async () => {
    const w = worker()
    for (const v of ['a', 'b', 'c', 'a']) await w.warm(v)
    const bare = await w.parked()
    assert.ok(bare.includes(path('a')))
    assert.equal(await w.cache.match(path('b')), undefined)
    await w.cache.delete(path('a'))
    await w.warm('a')
    assert.ok(await w.cache.match(path('a')))
    assert.ok(await w.cache.match(path('c')))
    assert.equal(await w.parked(), bare)
})

test('successive partial warms can complete a boot set even if no single attempt could', async () => {
    const w = worker()
    w.unavailable = [path('a')]
    await w.warm('a')
    w.unavailable = [journal]
    await w.warm('a')
    assert.ok(await w.cache.match('/shell'))
    assert.deepEqual(w.attempts.filter(url => url === journal), [journal])
})

test('a failed successor cannot write through a boot URL the parked desk uses', async () => {
    const w = worker()
    await w.warm('a')
    w.brand = 'replacement'
    w.unavailable = [path('b')]
    await w.warm('b')
    assert.equal(await (await w.cache.match(journal)).text(), 'original')
    assert.ok((await w.parked()).includes(path('a')))
})

test('a second warm can interrupt extras but never the boot it follows', async () => {
    const w = worker()
    const held = w.holdDesk()
    const first = w.warm('a')
    await held.started
    w.unavailable = [path('b')]
    const next = w.warm('b')
    held.send(documentFor('a'))
    await Promise.all([first, next])
    assert.ok(await w.cache.match(path('a')))
    assert.ok((await w.parked()).includes(path('a')))
})

test('a new build need not wait out the video timeout for the previous desk', async () => {
    const w = worker()
    const started = Promise.withResolvers()
    w.hold = req => {
        if (!req.url.endsWith('/video.js')) return
        w.hold = null
        started.resolve(req.signal)
        return new Promise((_, reject) => req.signal.addEventListener('abort', reject, { once: true }))
    }
    const first = w.warm('a')
    const video = await started.promise
    const next = w.warm('b')
    assert.equal(video.aborted, true)
    await Promise.all([first, next])
    assert.ok((await w.parked()).includes(path('b')))
    assert.ok(await w.cache.match('/assets/js/video.js'))
})

test('a deliberate reload can escape an obsolete stream format without sacrificing offline reload', async () => {
    const w = worker()
    await w.warm('a')
    const reload = async reply => (await w.visit('/shell', Promise.resolve(reply), 'GET', true)).text()
    assert.equal(await reload(new Response('new document grammar')), 'new document grammar')
    assert.ok((await reload(new Response('', { status: 503 }))).includes(path('a')))
    assert.ok((await reload(null)).includes(path('a')))
})

test('an explicit reload also refreshes the anonymous desk on a template-only change', async () => {
    const w = worker()
    await w.warm('a')
    w.dawn = 'new template stamp'
    const fresh = documentFor('a', 'private', w.dawn)
    const response = await w.visit('/shell', fresh, 'GET', true)
    assert.match(await response.text(), /private/)
    await w.settle()
    const bare = await w.parked()
    assert.match(bare, /new template stamp/)
    assert.doesNotMatch(bare, /private|secret/)
})

test('a visit or reload repairs unreadable markup without parking the visitor', async () => {
    for (const reload of [false, true]) {
        const w = worker()
        await w.warm('a')
        const { headers } = await w.cache.match('/shell')
        await w.cache.put('/shell', new Response('obsolete grammar', { headers }))
        const response = await w.visit('/shell', documentFor('a', 'private'), 'GET', reload)
        assert.match(await response.text(), /private/)
        await w.settle()
        const bare = await w.parked()
        assert.match(bare, /coreshell/)
        assert.doesNotMatch(bare, /private|secret/)
    }
})

test('the first chunk arrives before preload; fresh shared tail wins but cannot become the fallback', async () => {
    const w = worker()
    await w.warm('a')
    w.version = 'b'
    const network = Promise.withResolvers()
    const response = await w.visit('/shell?addr=/keeps/42', network.promise)
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    const dawn = (await reader.read()).value
    assert.match(dawn, /id="shell-first-splash"/)
    assert.doesNotMatch(dawn, /csrf|coreshell|app-/)
    network.resolve(documentFor('b', '<details id="keep-entry-preview"></details>'))
    const desk = (await reader.read()).value
    assert.ok(desk.includes(path('b')) && desk.includes('secret') && desk.includes('keep-entry-preview'))
    await w.settle()
    const bare = await w.parked()
    assert.ok(bare.includes(path('b')) && !bare.includes('keep-entry-preview'))
})

test('a late build warms the next visit without replacing the editing document', async () => {
    const w = worker()
    await w.warm('a')
    const network = Promise.withResolvers()
    const response = await w.visit('/shell', network.promise)
    w.timeout()
    assert.ok((await response.text()).includes(path('a')))
    w.version = 'b'
    network.resolve(documentFor('b'))
    await w.settle()
    assert.ok((await w.parked()).includes(path('b')))
    for (const url of ['/live/longpoll', '/phoenix/live_reload', '/frames/1', '/codex/foo', '/shell/update']) {
        assert.equal(w.visit(url), undefined)
    }
    assert.equal(w.visit('/shell', null, 'POST'), undefined)
})

test('a typed address answers from the server, and detours only when the transport failed', async () => {
    const w = worker()
    await w.warm('a')
    const home = await w.visit('/')
    assert.equal(home.status, 200)
    assert.equal(await home.text(), 'home')
    assert.equal(w.entries, 1, 'the server answers the entry, not the cache')
    const refusal = new Response('down', { status: 500 })
    assert.equal(await w.visit('/', refusal), refusal, 'even an HTTP error is an answer')

    w.down = true
    const settled = await w.visit('/welcome')
    assert.equal(settled.status, 302)
    assert.equal(settled.headers.get('location'), `${origin}/shell`)
    assert.equal(w.visit('/shell/update'), undefined, 'a refusal stays outside the cache')

    const bare = worker()
    bare.down = true
    const unreachable = await bare.visit('/')
    assert.equal(unreachable.status, 0)
    assert.equal(unreachable.type, 'error')
})
