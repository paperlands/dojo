import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { complete } from './inquiry.mjs'

const sum = (items, fn) => items.reduce((n, item) => n + fn(item), 0)
const peak = (items, fn) => items.reduce((n, item) => Math.max(n, fn(item)), 0)
const round = n => Math.round(n * 10) / 10

export function coverage(center, rim) {
    const bins = Array(12).fill('.')
    if (!center || !rim?.length) return null
    const angles = []
    for (const [x,y] of rim) {
        const dx = x - center[0], dy = center[1] - y
        if (!(Math.hypot(dx, dy) > 0)) continue
        const a = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360
        bins[Math.floor(a / 30)] = '#'
        angles.push(a)
    }
    if (!angles.length) return null
    angles.sort((a,b) => a - b)
    let gap = angles[0] + 360 - angles.at(-1)
    for (let i = 1; i < angles.length; i++) gap = Math.max(gap, angles[i] - angles[i - 1])
    return { sectors: bins.join(''), gap: round(gap) }
}

export function equalBudget({ center, rim }, n = 32) {
    if (!center || rim.length < n) return null
    const spaced = Array.from({ length: n }, (_, i) => rim[Math.floor(i * rim.length / n)])
    return { n, prefix: coverage(center, rim.slice(0,n)), spaced: coverage(center, spaced) }
}

function costs(work, first, last) {
    const duration = step => step.at - step.start
    const through = paint => paint ? work.indexOf(paint.step) : -1
    const a = through(first), b = through(last)
    return {
        work: round(sum(work, duration)),
        byFirst: first ? round(sum(work.filter(step => step.at <= first.submit.at), duration)) : null,
        initial: round(sum(work.slice(0, a + 1), duration)),
        refinement: round(sum(work.slice(a + 1, b + 1), duration)),
        unseen: round(sum(work.slice(b + 1), duration)),
        parked: round(sum(work, step => step.wait)),
    }
}

export function interiorEye({ center: [x,y], segments, firstOffer }, n = 32) {
    const d = Math.hypot(x,y)
    if (!(d < 100) || segments.length !== 193 || !Number.isInteger(n) || n < 1 || 192 % n) return null
    const visits = segments.slice(0,192)
    const [a,b] = d ? [x/d, y/d] : [1,0]
    const minor = Math.sqrt(10000 - d*d) / 2
    const proximity = lines => lines.map(({ from: [u,v], to: [p,q] }) => {
        const dx = p-u, dy = q-v, length2 = dx*dx + dy*dy
        return (px,py) => {
            const h = length2 ? Math.max(0, Math.min(1, ((px-u)*dx + (py-v)*dy) / length2)) : 0
            return (px-u-h*dx)**2 + (py-v-h*dy)**2 <= 1
        }
    })
    const edges = proximity(visits)
    const offered = firstOffer?.length ? proximity(firstOffer) : null
    const prefix = edges.slice(0,n), spaced = edges.filter((_, i) => i % (192/n) === 0)
    const distance = ({ from: [u,v] }) => Math.hypot(u-x, v-y)
    const closest = visits.reduce((j, p, i) => distance(p) < distance(visits[j]) ? i : j, 0)
    const start = (closest - Math.floor(n/2) + 192) % 192
    const centered = Array.from({ length: n }, (_, i) => edges[(start + i) % 192])
    let nearPrefix = 0, nearSpaced = 0, nearCentered = 0, nearFull = 0, nearOffered = 0
    for (let i = 0; i < 4096; i++) {
        const t = 2*Math.PI*i/4096, u = 50*Math.cos(t), v = minor*Math.sin(t)
        const px = x/2 + a*u - b*v, py = y/2 + b*u + a*v
        const near = edge => edge(px,py)
        if (prefix.some(near)) nearPrefix++
        if (spaced.some(near)) nearSpaced++
        if (centered.some(near)) nearCentered++
        if (edges.some(near)) nearFull++
        if (offered?.some(near)) nearOffered++
    }
    const percent = count => round(100 * count / 4096)
    return { n, prefix: percent(nearPrefix), spaced: percent(nearSpaced),
        centered: percent(nearCentered), start, full: percent(nearFull),
        ...(offered ? { firstOffer: percent(nearOffered), firstCount: offered.length } : {}) }
}

export function study({ events, capture }) {
    const world = complete(capture)
    const accepts = events.filter(e => e.type === 'accept')
    const release = events.find(e => e.type === 'release')
    assert.ok(accepts.length && release, 'need a drag and release')
    const replies = world.filter(e => e.stage === 'reply' && e.status === 'accept' && e.roles?.about?.grip)
    const landings = world.filter(e => e.stage === 'landing' && e.status === 'accepted')
    assert.equal(replies.length, accepts.length, 'missing acceptance')
    assert.equal(landings.length, accepts.length, 'missing landing')
    const rows = [], producers = new Map()
    let row
    for (const e of events) {
        if (e === release) break
        if (e.type === 'accept') {
            row = { accept: e, steps: [], offers: [], frames: [], paints: [] }
            rows.push(row)
        } else if (row && e.type === 'step') {
            const wait = e.start - Math.max(row.accept.at, e.queued)
            assert.ok(wait >= 0 && e.at >= e.start, 'invalid slice clock')
            row.steps.push({ ...e, wait })
        } else if (row && e.type === 'publish') {
            row.offers.push(e)
            producers.set(e, row.steps.at(-1))
        } else if (row && e.type === 'frame') {
            row.frames.push(e)
            for (const layer of e.layers ?? []) {
                if (layer.key !== 'hand-proposal' || !layer.rim?.length) continue
                const offer = events[layer.id]
                assert.equal(offer?.type, 'publish')
                assert.equal(offer.revision, layer.revision)
                assert.ok('focus' in layer, 'capture predates the distinction between focus and rim centre')
                const step = producers.get(offer)
                assert.equal(step?.revision, layer.revision, 'missing producer')
                row.paints.push({ layer, offer, step, submit: e.submit })
            }
        }
    }
    return rows.map(({ accept, steps, offers, frames, paints }, i) => {
        const { at, revision } = accept
        const end = (accepts[i + 1] ?? release).at
        const work = steps.filter(s => s.revision === revision)
        const submitted = paints.filter(p => p.submit && p.layer.instances > 0)
        const current = submitted.filter(p => p.layer.revision === revision)
        const first = current[0], last = current.at(-1)
        const proof = current.find(p => !p.offer.partial)
        const lastStep = work.at(-1)
        const layers = frames.flatMap(f => f.layers ?? [])
        const reply = replies[i], landing = landings[i]
        const request = world.find(e => e.stage === 'request' && e.roles?.to?.request === reply.roles.from.request)
        assert.ok(request && request.at <= reply.at, 'missing request')
        const firstOffer = offers.find(o => o.count && o.revision === revision)
        assert.equal(reply.revision, revision)
        assert.equal(reply.roles.about.grip, landing.roles.from.grip)
        assert.ok(reply.at <= at && landing.at >= at && landing.at <= end, 'misaligned clocks')
        assert.deepEqual(accept.center, landing.landed, 'focus must be the world landing')
        const ms = p => p ? round(p.submit.at - at) : null
        return {
            revision, landing: landing.seq, requestMs: round(at - request.at), window: round(end - at),
            afterOffer: firstOffer ? frames.filter(f => f.at > firstOffer.at).length : 0,
            state: lastStep?.done ? 'done' : lastStep ? (accepts[i+1] ? 'restarted' : 'released') : 'unserved',
            steps: work.length, ...costs(work, first, last),
            yielded: lastStep?.count ?? 0, offered: offers.at(-1)?.count ?? 0,
            wet: peak(paints.filter(p => p.layer.revision === revision), p => p.layer.rim.length),
            first: first?.layer.rim.length ?? 0,
            last: last?.layer.rim.length ?? 0, firstMs: ms(first), lastMs: ms(last), fullMs: ms(proof),
            firstRim: first ? coverage(first.layer.center, first.layer.rim) : null,
            lastRim: last ? coverage(last.layer.center, last.layer.rim) : null,
            firstFocus: first ? coverage(first.layer.focus, first.layer.rim) : null,
            budget: !accepts[i+1] && proof ? equalBudget(proof.layer) : null,
            stale: submitted.length - current.length, staleSteps: steps.length - work.length,
            frames: frames.length, hatchOnly: frames.filter(f => f.keep && f.owed && !f.other).length,
            ghosts: peak(layers.filter(l => l.key === 'ghosts'), l => l.instances),
            proposal: peak(layers.filter(l => l.key === 'hand-proposal'), l => l.instances),
            paintMs: round(sum(layers, l => l.ms)),
            submitMs: round(sum(frames, f => f.submit ? f.submit.at - f.submit.start : 0)),
        }
    })
}

export function report(history, rows = study(history)) {
    console.log(history.mode, '· gap', history.gap, '·', history.backend.backend.renderer,
        '· ms from acceptance · guide submission, not scanout')
    console.table(rows.map(r => ({
        rev: r.revision, landing: r.landing, state: r.state, requestMs: r.requestMs, window: r.window,
        yielded: r.yielded, offered: r.offered, wet: r.wet, first: r.first, last: r.last,
        firstMs: r.firstMs, lastMs: r.lastMs, fullMs: r.fullMs,
        rim: r.firstRim?.sectors ?? '—', gap: r.firstRim?.gap ?? null, lastGap: r.lastRim?.gap ?? null,
        focusGap: r.firstFocus?.gap ?? null,
    })))
    console.table(rows.map(({ revision, steps, work, parked, byFirst, initial, refinement, unseen,
        frames, afterOffer, hatchOnly, ghosts, proposal, paintMs, submitMs, stale, staleSteps }) => ({
        revision, steps, work, parked, byFirst, initial, refinement, unseen,
        frames, afterOffer, hatchOnly, ghosts, proposal, paintMs, submitMs, stale, staleSteps,
    })))
    const moving = rows.slice(0,-1)
    console.log({ moving: moving.length, submitted: moving.filter(r => r.first).length,
        finished: moving.filter(r => r.state === 'done').length,
        fullSubmitted: moving.filter(r => r.fullMs != null).length,
        unseenMs: round(sum(moving, r => r.unseen)),
        offlineHeldComparison: rows.at(-1).budget,
        interiorNearPercent: history.held ? interiorEye(history.held) : null })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    report(JSON.parse(readFileSync(0, 'utf8')))
}
