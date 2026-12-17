const SHELL = '/shell'
const ENTRY = new Set(['/', '/welcome'])
const DESK = 'dojo-desk-v1'
const PICTURES = 'dojo-pictures-v1'
const ASSETS = 'x-dojo-assets'
const BOOT = 'x-dojo-boot'
const HEAD = '<!--dojo:head-->'
const LINKS = '<!--dojo:assets-->'
const TAIL = '<!--dojo:shell-tail-->'
const assetPath = /^\/(assets|vendor|fonts|images|favicon)\//
const href = path => self.location.origin + path
const pathOf = url => url.pathname + url.search
const isAsset = path => assetPath.test(path) && pathOf(new URL(href(path))) === path
const immutable = /-[a-f0-9]{32}\.[\w.]+(?:\?vsn=d)?$|^\/vendor\/cm6\.js\?v=[\w.-]+$/

self.addEventListener('activate', event => {
    event.waitUntil(self.registration.navigationPreload?.enable() ?? Promise.resolve())
})

function parts(html) {
    const head = html.indexOf(HEAD)
    const links = html.indexOf(LINKS)
    const end = html.indexOf('</head>')
    const tail = html.indexOf(TAIL)
    if (!(head > 0 && head < links && links < end && end < tail)) return null
    const meta = html.slice(head + HEAD.length, links)
    const tag = meta.match(/<meta[^>]*\bname="dojo-assets"[^>]*>/)?.[0] ?? ''
    // Attribute order is not stable: dev prepends data-phx-loc (id:off-desk-delivery).
    const build = tag.match(/\bcontent="([^"]+)"/)?.[1]
    const boot = tag.match(/\bdata-boot="([^"]+)"/)?.[1]
    if (!build || !html.includes('id="coreshell"')) return null
    return {
        build, boot,
        dawn: html.slice(0, head) + html.slice(end, tail),
        desk: `<template id="dojo-head">${meta}</template>` + html.slice(links, end) + html.slice(tail),
    }
}

const isHTML = response => response?.status === 200 && response.headers.get('content-type')?.startsWith('text/html')

async function readShell(response) {
    if (response?.redirected) {
        const target = new URL(response.url)
        if (target.origin !== self.location.origin || target.pathname === SHELL) return null
        const destination = JSON.stringify(target.href).replaceAll('<', '\\u003c')
        return { desk: `<script>location.replace(${destination})</script>` }
    }
    if (!isHTML(response)) return null
    return parts(await response.text())
}

async function bareDesk(expected) {
    const response = await fetch(SHELL, {
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout?.(10000),
    })
    if (!isHTML(response)) return
    const html = await response.text()
    const page = parts(html)
    if (page?.build !== expected || html.includes('id="keep-entry-preview"')) return
    // The csrf tag is rewritten whole: dev's data-phx-loc sits ahead of its name (id:off-desk-delivery).
    const bare = html
        .replace(/<meta[^>]*\bname="csrf-token"[^>]*>/, '<meta name="csrf-token" content="">')
        .replace(/(data-phx-(?:session|static))="[^"]*"/g, '$1=""')
    if (!bare.includes('name="csrf-token" content=""') || !bare.includes('data-phx-session=""') ||
        !bare.includes('data-phx-static=""')) return

    const headers = new Headers(response.headers)
    for (const key of ['content-length', 'content-encoding', 'vary', 'etag']) headers.delete(key)
    headers.set(ASSETS, expected)
    headers.set(BOOT, page.boot ?? expected)
    return new Response(bare, { headers })
}

function assetPlan(build, boot, previous, keys) {
    const urls = build.split(' ')
    const required = (boot ?? build).split(' ')
    if (!urls.every(isAsset) || !required.every(url => urls.includes(url))) return null

    const optional = urls.filter(url => !required.includes(url))

    const present = new Set(keys.map(key => key.url))
    const missing = url => !present.has(href(url))
    const keep = new Set([SHELL, ...urls, ...(previous?.split(' ') ?? [])].map(href))
    return {
        boot: required.filter(missing),
        extras: optional.filter(url => !immutable.test(url) || missing(url)),
        retire: build === previous ? [] : keys.filter(key => !keep.has(key.url)),
    }
}

// All-or-nothing fill reports only "Failed to fetch"; isolate and name the URL (id:off-desk-delivery).
async function fill(cache, urls, signal) {
    if (!urls.length) return []
    const timeout = AbortSignal.timeout?.(30000)
    const options = {
        cache: 'no-cache', redirect: 'error',
        signal: AbortSignal.any?.([signal, timeout].filter(Boolean)) ?? timeout,
    }
    const results = await Promise.allSettled(urls.map(url => cache.add(new Request(url, options))))
    return urls.filter((_, index) => results[index].status === 'rejected')
}

async function publish(build, refresh, extrasSignal) {
    const cache = await caches.open(DESK)
    const current = await cache.match(SHELL)
    const previous = current?.headers.get(ASSETS)
    const next = (refresh || build !== previous) ? await bareDesk(build) : current
    if (!next) return

    const plan = assetPlan(build, next.headers.get(BOOT), previous, await cache.keys())
    if (!plan) return console.warn('Invalid desk asset inventory')
    const refused = await fill(cache, plan.boot)
    if (refused.length) return console.warn('Desk boot assets refused:', refused)

    if (next !== current) await cache.put(SHELL, next)
    for (const key of plan.retire) await cache.delete(key)
    if (!extrasSignal.aborted) await fill(cache, plan.extras, extrasSignal)
}

let publishing = Promise.resolve()
let pendingExtras
function warm(build, refresh = false) {
    pendingExtras?.abort()
    pendingExtras = new AbortController()
    const { signal } = pendingExtras
    publishing = publishing
        .then(() => publish(build, refresh, signal))
        .catch(error => console.warn('Desk not cached:', error))
    return publishing
}

self.addEventListener('message', event => {
    if (typeof event.data?.warm === 'string') event.waitUntil(warm(event.data.warm))
})

const lookup = (request, cacheName = DESK) => caches.match(request, { cacheName }).catch(() => null)
const within = (promise, ms) => Promise.race([promise, new Promise(resolve => setTimeout(resolve, ms))])

async function network(event) {
    return await event.preloadResponse ?? fetch(event.request)
}

async function navigate(event) {
    const online = network(event).catch(() => null)
    const cached = await lookup(SHELL)
    if (!cached) return await online ?? Response.error()

    const reload = event.request.isReloadNavigation
    const local = await readShell(reload ? cached.clone() : cached).catch(() => null)
    const canStream = local && !reload
    const fresh = online.then(response => readShell(canStream ? response : response?.clone())).catch(() => null)
    event.waitUntil(fresh.then(page => {
        if (!page?.build) return
        if (page.build !== local?.build || page.dawn !== local?.dawn) return warm(page.build, true)
    }))

    if (canStream) return streamDesk(cached.headers, local, fresh)
    if (!reload) return await online ?? Response.error()
    const response = await within(online, 4000)
    return response?.ok ? response : cached
}

function streamDesk(cachedHeaders, local, fresh) {
    const encoder = new TextEncoder()
    const body = new ReadableStream({
        async start(controller) {
            controller.enqueue(encoder.encode(local.dawn))
            const page = await within(fresh, 400)
            controller.enqueue(encoder.encode((page ?? local).desk))
            controller.close()
        },
    })
    const headers = new Headers(cachedHeaders)
    headers.delete(ASSETS)
    headers.delete(BOOT)
    return new Response(body, { headers })
}

// A typed address is not an entry unless the transport failed (id:off-desk-entry).
async function entry(event) {
    const response = await network(event).catch(() => null)
    if (response) return response
    return await lookup(SHELL) ? Response.redirect(href(SHELL), 302) : Response.error()
}

async function asset(request, path) {
    const cached = await lookup(request)
    if (cached && immutable.test(path)) return cached
    return fetch(request).catch(() => cached ?? Response.error())
}

async function picture(event) {
    const request = event.request
    const cached = await lookup(request, PICTURES)
    if (cached) return cached
    const response = await fetch(request)
    if (response.ok && !response.redirected && response.headers.get('cache-control')?.includes('immutable')) {
        const copy = response.clone()
        event.waitUntil(caches.open(PICTURES).then(async cache => {
            await cache.put(request, copy)
            for (const key of (await cache.keys()).slice(0, -64)) await cache.delete(key)
        }))
    }
    return response
}

self.addEventListener('fetch', event => {
    const request = event.request
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.origin !== self.location.origin || request.headers.has('range')) return
    if (request.mode === 'navigate' && url.pathname === SHELL) event.respondWith(navigate(event))
    else if (request.mode === 'navigate' && ENTRY.has(url.pathname)) event.respondWith(entry(event))
    else if (assetPath.test(url.pathname)) event.respondWith(asset(request, pathOf(url)))
    else if (/^\/keeps\/[a-f0-9]{64}\/(image|card\.png)$/.test(url.pathname)) event.respondWith(picture(event))
})
