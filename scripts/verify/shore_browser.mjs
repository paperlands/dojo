// Real-browser gate for Two Shores and Two Answers.
// Run against a dev server serving this branch at DOJO_URL (default http://localhost:4000),
// or set SHORE_APP_JS to an esbuild output for assets/js/app.js (the page intercepts it).
// Usage: node scripts/verify/shore_browser.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const BASE = process.env.DOJO_URL ?? 'http://localhost:4000'
const APP = process.env.SHORE_APP_JS ? readFileSync(resolve(process.env.SHORE_APP_JS)) : null
const OUT = process.env.SHORE_OUT ? resolve(process.env.SHORE_OUT) : null
if (OUT) mkdirSync(OUT, { recursive: true })
const rung = name => readFileSync(new URL(`../play/rungs/${name}`, import.meta.url), 'utf8')
const sourceShores = rung('two-shores.plang')
const sourceAnswers = rung('two-answers.plang')

const failures = []
const measurements = {}
const must = (ok, why) => { if (!ok) failures.push(why); return ok }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const near = (a, b, eps = 1e-6) => Math.hypot(...a.map((v, i) => v - (b[i] ?? 0))) <= eps
const round = (v, d = 6) => +Number(v).toFixed(d)

const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
})
async function open() {
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, hasTouch: true })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`))
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`) })
    if (APP) await page.route('**/assets/js/app.js*', route => route.fulfill({
        status: 200, contentType: 'application/javascript', body: APP,
    }))
    await page.goto(new URL('/shell?perf=1', BASE).href, { waitUntil: 'commit', timeout: 20000 })
    await page.waitForFunction(() => window.__probe && document.querySelector('.cm-content'), null, { timeout: 30000 })
    const cdp = await context.newCDPSession(page)
    return { page, errors, cdp, context }
}

async function edit(page, text) {
    await page.locator('.cm-content:visible').evaluate((editor, source) => {
        editor.focus()
        document.execCommand('selectAll')
        if (!document.execCommand('insertText', false, source)) throw Error('editor rejected source')
    }, text)
}

async function apply(page, text) {
    const prev = await page.evaluate(() => Number(window.__probe.read()?.lastHatchAt ?? 0))
    await edit(page, text)
    await page.waitForFunction(prev => {
        const r = window.__probe.read()
        return r && r.done && Number(r.lastHatchAt) > prev && r.ambients.some(a => a.name === 'P')
    }, prev, { timeout: 20000 })
    await sleep(600)
}

async function snap(page) {
    return page.evaluate(() => {
        const r = window.__probe.read()
        const p = r.ambients.find(a => a.name === 'P')
        const s = p?.state
        return {
            at: s?.at ?? null, tag: s?.tag ?? null, dof: s?.dof ?? null,
            movable: s?.interaction?.movable ?? null, offered: s?.interaction?.offered ?? null,
            choices: s?.truth?.choices ?? null, locus: s?.locus?.kind ?? null,
            parts: s?.locus?.parts?.length ?? null, status: s?.status ?? null,
            problem: s?.truth?.problem ?? null, error: p?.error ?? null, unresolved: p?.unresolved ?? null,
            held: r.held, controls: r.controlsEnabled, camera: r.camera, revision: r.revision,
            attempt: r.attempt ? {
                outcome: r.attempt.outcome ?? null, requested: r.attempt.requested ?? null,
                candidate: r.attempt.candidate ?? null, gate: r.attempt.gate ?? null,
            } : null,
            laws: r.laws.map(l => ({
                f: l.feature, axis: l.axis ?? null, pred: l.predicate ?? null, radius: l.radius ?? null,
            })),
        }
    })
}

const project = (page, point) => page.evaluate(point => window.__probe.project(point), point)
const sameCamera = (a, b, eps = 1e-6) =>
    JSON.stringify(a) === JSON.stringify(b) ||
    (Math.hypot(...a.pos.map((v, i) => v - b.pos[i])) <= eps &&
        Math.hypot(...a.target.map((v, i) => v - b.target[i])) <= eps)

const HIDE = `(() => {
    const canvases = [...document.querySelectorAll('canvas')]
    let n = 0
    document.querySelectorAll('body *').forEach(el => {
        if (el.tagName === 'CANVAS') return
        if (canvases.some(c => el.contains(c) || c.contains(el))) return
        if (el.offsetParent !== null) {
            el.dataset._hid = el.style.visibility || '_'
            el.style.visibility = 'hidden'
            n++
        }
    })
    return n
})()`
const RESTORE = `(() => {
    let n = 0
    document.querySelectorAll('[data-_hid]').forEach(el => {
        el.style.visibility = el.dataset._hid === '_' ? '' : el.dataset._hid
        delete el.dataset._hid
        n++
    })
    return n
})()`
const hide = page => page.evaluate(HIDE)
const restore = page => page.evaluate(RESTORE)

async function mouse(cdp, type, x, y) {
    await cdp.send('Input.dispatchMouseEvent', {
        type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse',
    })
}
async function touch(cdp, type, x, y) {
    await cdp.send('Input.dispatchTouchEvent', {
        type, modifiers: 0,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 2, radiusY: 2, force: 1 }],
    })
}

async function shot(page) {
    return page.screenshot({ type: 'png' })
}
async function pixelStats(page, world, radius = 8) {
    const p = await project(page, world)
    if (!p) return null
    const clip = {
        x: Math.max(0, Math.round(p.x - radius)), y: Math.max(0, Math.round(p.y - radius)),
        width: radius * 2, height: radius * 2, scale: 1,
    }
    const png = await page.screenshot({ clip, type: 'png' })
    return page.evaluate(async png => {
        const img = new Image()
        img.src = `data:image/png;base64,${png}`
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        const context = canvas.getContext('2d')
        context.drawImage(img, 0, 0)
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data
        const bg = [data[0], data[1], data[2]]
        let lit = 0
        for (let i = 0; i < data.length; i += 4)
            if (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 40) lit++
        return { lit, samples: canvas.width * canvas.height, background: bg }
    }, png.toString('base64'))
}

async function compareRegion(page, before, after, [x0, y0], [x1, y1], threshold = 8) {
    const corners = await Promise.all([[x0, y0, 0], [x1, y0, 0], [x0, y1, 0], [x1, y1, 0]].map(p => project(page, p)))
    const xs = corners.map(p => p.x), ys = corners.map(p => p.y)
    const rect = {
        x: Math.max(0, Math.floor(Math.min(...xs))), y: Math.max(0, Math.floor(Math.min(...ys))),
        x1: Math.min(1200, Math.ceil(Math.max(...xs))), y1: Math.min(800, Math.ceil(Math.max(...ys))),
    }
    rect.width = rect.x1 - rect.x
    rect.height = rect.y1 - rect.y
    return page.evaluate(async ({ a, b, rect, threshold }) => {
        const load = async base64 => {
            const img = new Image()
            img.src = `data:image/png;base64,${base64}`
            await img.decode()
            const canvas = document.createElement('canvas')
            canvas.width = img.width
            canvas.height = img.height
            const context = canvas.getContext('2d')
            context.drawImage(img, 0, 0)
            return context.getImageData(0, 0, canvas.width, canvas.height).data
        }
        const left = await load(a), right = await load(b)
        let changed = 0, total = 0, max = 0
        for (let y = rect.y; y < rect.y1; y++) for (let x = rect.x; x < rect.x1; x++) {
            const i = (y * 1200 + x) * 4
            const d = Math.abs(left[i] - right[i]) + Math.abs(left[i + 1] - right[i + 1]) + Math.abs(left[i + 2] - right[i + 2])
            if (d > threshold) changed++
            if (d > max) max = d
            total++
        }
        return { changed, total, max, rect }
    }, { a: before.toString('base64'), b: after.toString('base64'), rect, threshold })
}

function assertShoresBaseline(s, label) {
    must(s.locus === 'circle' && s.parts === 2, `${label}: expected a circle with two parts, got ${s.locus}/${s.parts}`)
    must(s.dof === 1 && s.movable === 'point' && s.offered === true, `${label}: expected one continuous offered point`)
    must(near(s.at, [0, 100, 0], 1e-4), `${label}: P should start at the upper shore`)
    must(s.laws.some(l => l.f === 'distance' && l.radius === 100), `${label}: distance 100 law absent`)
}

function assertOnUpper(at, w = 60) {
    return Math.abs(Math.hypot(...at) - 100) <= 0.05 &&
        Math.abs(at[2]) <= 0.02 && Math.abs(at[0]) <= w + 0.05 && at[1] >= 80 - 0.05
}
function assertOnLower(at, w = 60) {
    return Math.abs(Math.hypot(...at) - 100) <= 0.05 &&
        Math.abs(at[2]) <= 0.02 && Math.abs(at[0]) <= w + 0.05 && at[1] <= -80 + 0.05
}
function assertOnShore(at, w = 60) {
    return assertOnUpper(at, w) || assertOnLower(at, w)
}

try {
    {
        const { page, errors, cdp, context } = await open()
        await apply(page, rung('moving-shores.plang'))
        await page.evaluate(() => window.__probe.look({ position: [0, 0, 500], target: [0, 0, 0] }))
        await sleep(250)
        await hide(page)
        const initial = await snap(page)
        must(initial.parts === 2 && initial.offered, 'moving shores did not start with two arcs')
        const start = await project(page, [0,-140,0])
        await mouse(cdp, 'mousePressed', start.x, start.y)
        measurements.moving = []
        let cursor = start
        for (const x of [50, 95, 135, 50]) {
            cursor = await project(page, [x,-140,0])
            await mouse(cdp, 'mouseMoved', cursor.x, cursor.y)
            await page.waitForFunction(x => {
                const w = window.__probe.read().ambients.find(a => a.name === 'W')
                return Math.abs(w?.state?.at[0] - x) < 1
            }, x, { timeout: 4000 })
            await sleep(150)
            const { at, status, locus, parts, offered, held, controls, camera } = await snap(page)
            measurements.moving.push({ x, at, status, locus, parts, offered })
            must(held === 'W' && !controls && sameCamera(camera,initial.camera), 'lost window grip or camera moved')
            if (x === 135) {
                must(status === 'previous' && !offered && !locus, 'the previous answer is still offered')
                must(near(at, measurements.moving.at(-2).at), 'absence moved the accepted point')
            } else {
                must(status === 'accepted' && offered && locus === 'circle', 'no current answer inside the window')
                must(x === 50 ? parts === 2 : !parts, 'wrong number of arcs')
                must(Math.abs(at[0]-x) < 21 && Math.abs(Math.hypot(...at)-100) < 1e-5, 'point outside the window or circle')
            }
        }
        await mouse(cdp, 'mouseReleased', cursor.x, cursor.y)
        await sleep(200)
        const end = await snap(page)
        must(!end.held && end.controls, 'window release did not restore camera controls')
        must(!errors.length, JSON.stringify(errors))
        await context.close()
    }
    // ---------- Two Shores ----------
    {
        const { page, errors, cdp, context } = await open()
        await apply(page, sourceShores)
        await page.waitForFunction(() => {
            const r = window.__probe.read()
            const xs = r?.laws.filter(l => l.feature === 'coordinate' && l.axis === 'x').map(l => l.predicate) ?? []
            return r?.laws.some(l => l.feature === 'distance' && l.radius === 100) && xs.includes(-60) && xs.includes(60)
        }, null, { timeout: 12000 })
        await sleep(350)
        await page.evaluate(() => window.__probe.look({ position: [0, 0, 500], target: [0, 0, 0] }))
        await sleep(250)
        let s = await snap(page)
        assertShoresBaseline(s, 'shores initial')
        measurements.shoresInitial = {
            at: s.at, locus: s.locus, parts: s.parts, dof: s.dof, movable: s.movable,
            laws: s.laws.map(l => l.f), camera: s.camera,
        }

        await hide(page)
        const arcSamples = [[0, 100, 0], [45, Math.sqrt(10000 - 45 * 45), 0], [-45, Math.sqrt(10000 - 45 * 45), 0],
            [0, -100, 0], [-45, -Math.sqrt(10000 - 45 * 45), 0], [45, -Math.sqrt(10000 - 45 * 45), 0]]
        const arcLit = []
        for (const p of arcSamples) arcLit.push((await pixelStats(page, p)).lit)
        measurements.shoresArcLit = arcLit
        must(arcLit.every(n => n > 0), `two-shores contour samples not painted: ${JSON.stringify(arcLit)}`)
        const before = await shot(page)
        if (OUT) writeFileSync(resolve(OUT, 'two-shores-before.png'), before)

        const camera0 = s.camera
        const pTop = await project(page, [0, 100, 0])
        await mouse(cdp, 'mousePressed', pTop.x, pTop.y)
        await sleep(180)
        s = await snap(page)
        must(s.held === 'P', `two-shores press did not capture P (held=${s.held})`)
        must(s.controls === false, 'two-shores hand did not take the camera during grab')

        const upperAngles = [75, 60, Math.atan2(80, 60) * 180 / Math.PI]
        const upperGaps = []
        for (const deg of upperAngles) {
            const rad = deg * Math.PI / 180
            const target = [100 * Math.cos(rad), 100 * Math.sin(rad), 0]
            const screen = await project(page, target)
            await mouse(cdp, 'mouseMoved', screen.x, screen.y)
            await sleep(180)
            s = await snap(page)
            const gotScreen = await project(page, s.at)
            upperGaps.push(round(Math.hypot(gotScreen.x - screen.x, gotScreen.y - screen.y), 3))
            must(s.held === 'P' && s.controls === false, 'two-shores lost capture during upper-shore drag')
            must(assertOnUpper(s.at), `two-shores left upper shore at ${JSON.stringify(s.at)}`)
            must(sameCamera(s.camera, camera0), 'two-shores camera moved during upper-shore drag')
        }
        measurements.shoresUpper = { gapsCssPx: upperGaps, at: s.at, cameraUnchanged: sameCamera(s.camera, camera0) }
        must(Math.max(...upperGaps) <= 2.5, `two-shores upper-shore follow gap too large: ${JSON.stringify(upperGaps)}`)

        const center = await project(page, [0, 0, 0])
        await mouse(cdp, 'mouseMoved', center.x, center.y)
        await sleep(180)
        const hold = await snap(page)
        const holdAt = hold.at
        measurements.shoresCentreTie = { at: holdAt, held: hold.held, controls: hold.controls }
        must(hold.held === 'P' && hold.controls === false, 'two-shores centre hold lost capture/controls')
        must(assertOnUpper(holdAt), `two-shores centre tie jumped off the held upper shore: ${JSON.stringify(holdAt)}`)
        must(sameCamera(hold.camera, camera0), 'two-shores camera moved while holding over centre')

        const pLower = await project(page, [0, -100, 0])
        await mouse(cdp, 'mouseMoved', pLower.x, pLower.y)
        await sleep(180)
        s = await snap(page)
        must(assertOnLower(s.at), `two-shores did not switch to the lower shore: ${JSON.stringify(s.at)}`)
        must(sameCamera(s.camera, camera0), 'two-shores camera moved while switching shores')
        await mouse(cdp, 'mouseReleased', pLower.x, pLower.y)
        await sleep(700)
        s = await snap(page)
        must(s.held === null && s.controls === true, 'two-shores release did not restore pointer/camera controls')
        must(sameCamera(s.camera, camera0), 'two-shores camera moved after release')
        measurements.shoresLower = { at: s.at, released: { held: s.held, controls: s.controls }, cameraUnchanged: sameCamera(s.camera, camera0) }

        const after = await shot(page)
        if (OUT) writeFileSync(resolve(OUT, 'two-shores-after.png'), after)
        const arcDiff = await compareRegion(page, before, after, [-60, 80], [60, 100])
        const bridgeSamples = []
        for (const p of [[0, 40, 0], [0, 20, 0], [45, 35, 0], [30, -10, 0], [15, -55, 0]])
            bridgeSamples.push({ p, lit: (await pixelStats(page, p, 6)).lit })
        measurements.shoresInk = { upperArc: arcDiff, bridgeSamples }
        must(bridgeSamples.every(s => s.lit === 0),
            `two-shores drew ink on a possible bridge across the gap: ${JSON.stringify(bridgeSamples)}`)
        must(arcDiff.changed > 0, 'two-shores drag left no visible ink on the upper arc')
        await restore(page)

        // live width changes
        for (const [w, check] of [
            [30, s => s.locus === 'circle' && s.parts === 2 && s.dof === 1],
            [0, s => s.locus === 'points' && s.movable === 'choice' && s.dof === 0 &&
                JSON.stringify(s.choices) === JSON.stringify([[0, -100, 0], [0, 100, 0]])],
            [100, s => s.locus === 'circle' && s.parts == null && s.dof === 1],
            [60, s => s.locus === 'circle' && s.parts === 2 && s.dof === 1],
        ]) {
            await apply(page, sourceShores.replace('w = 60', `w = ${w}`))
            await page.waitForFunction(w => {
                const r = window.__probe.read()
                const xs = r.laws.filter(l => l.feature === 'coordinate' && l.axis === 'x').map(l => l.predicate)
                return xs.includes(-w) && xs.includes(w)
            }, w, { timeout: 12000 })
            await sleep(350)
            s = await snap(page)
            measurements[`shoresWidth${w}`] = { at: s.at, locus: s.locus, parts: s.parts, dof: s.dof, movable: s.movable, choices: s.choices }
            must(check(s), `two-shores width ${w} state is wrong: ${JSON.stringify(measurements[`shoresWidth${w}`])}`)
            must(Math.abs(Math.hypot(...s.at) - 100) <= 0.05, `two-shores width ${w} moved P off circle: ${JSON.stringify(s.at)}`)
        }

        // oblique camera drag + orbit
        await page.evaluate(() => window.__probe.look({ position: [220, 300, 260], target: [0, 0, 0] }))
        await sleep(400)
        const oblique0 = await snap(page)
        await hide(page)
        const p0 = await project(page, oblique0.at)
        await mouse(cdp, 'mousePressed', p0.x, p0.y)
        await sleep(180)
        const targetAngle = Math.min(125 * Math.PI / 180, Math.atan2(oblique0.at[1], oblique0.at[0]) + 0.18)
        const target = [100 * Math.cos(targetAngle), 100 * Math.sin(targetAngle), 0]
        const p1 = await project(page, target)
        await mouse(cdp, 'mouseMoved', p1.x, p1.y)
        await sleep(220)
        const oblique1 = await snap(page)
        const got1 = await project(page, oblique1.at)
        const obliqueGap = round(Math.hypot(got1.x - p1.x, got1.y - p1.y), 3)
        measurements.shoresOblique = {
            from: oblique0.at, to: oblique1.at, gapCssPx: obliqueGap,
            held: oblique1.held, controls: oblique1.controls, cameraUnchanged: sameCamera(oblique0.camera, oblique1.camera),
        }
        must(oblique1.held === 'P' && oblique1.controls === false, 'two-shores oblique grab lost capture/controls')
        must(assertOnShore(oblique1.at) && Math.sign(oblique1.at[1]) === Math.sign(oblique0.at[1]),
            `two-shores oblique drag left its held shore: ${JSON.stringify(oblique1.at)}`)
        must(obliqueGap <= 3, `two-shores oblique follow gap too large: ${obliqueGap} CSS px`)
        must(sameCamera(oblique0.camera, oblique1.camera), 'two-shores camera moved during oblique grab')
        await mouse(cdp, 'mouseReleased', p1.x, p1.y)
        await sleep(250)
        // camera orbit on empty canvas
        const camBeforeOrbit = (await snap(page)).camera
        await mouse(cdp, 'mousePressed', 140, 680)
        await mouse(cdp, 'mouseMoved', 220, 630)
        await sleep(180)
        await mouse(cdp, 'mouseReleased', 220, 630)
        await sleep(350)
        const orbited = await snap(page)
        measurements.shoresOrbit = { before: camBeforeOrbit, after: orbited.camera, controls: orbited.controls }
        must(!sameCamera(camBeforeOrbit, orbited.camera, 1e-3), 'two-shores background drag did not move the camera')
        must(orbited.held === null && orbited.controls === true, 'two-shores orbit left a grab/controls disabled')
        await restore(page)
        must(errors.length === 0, `two-shores page errors: ${JSON.stringify(errors)}`)
        await page.close()
        await context.close()
    }

    // ---------- Two Answers ----------
    {
        const { page, errors, cdp, context } = await open()
        await apply(page, sourceAnswers)
        await page.waitForFunction(() => {
            const r = window.__probe.read()
            const p = r?.ambients.find(a => a.name === 'P')?.state
            return r?.laws.filter(l => l.feature === 'distance').length === 2 &&
                p?.locus?.kind === 'points' && p?.truth?.choices?.length === 2
        }, null, { timeout: 12000 })
        await sleep(350)
        await page.evaluate(() => window.__probe.look({ position: [0, 0, 500], target: [0, 0, 0] }))
        await sleep(250)
        let s = await snap(page)
        must(s.locus === 'points' && s.dof === 0 && s.movable === 'choice' && s.offered === true,
            `two-answers initial state is wrong: ${JSON.stringify(s)}`)
        must(near(s.at, [0, 80, 0], 1e-6), `two-answers initial P should be upper: ${JSON.stringify(s.at)}`)
        must(JSON.stringify(s.choices) === JSON.stringify([[0, -80, 0], [0, 80, 0]]),
            `two-answers choices wrong: ${JSON.stringify(s.choices)}`)
        measurements.answersInitial = { at: s.at, dof: s.dof, movable: s.movable, choices: s.choices }

        await hide(page)
        const before = await shot(page)
        if (OUT) writeFileSync(resolve(OUT, 'two-answers-before.png'), before)
        const pUpper = await project(page, [0, 80, 0])
        const pCentre = await project(page, [0, 0, 0])
        const pLower = await project(page, [0, -80, 0])
        const camera0 = s.camera
        await mouse(cdp, 'mousePressed', pUpper.x, pUpper.y)
        await sleep(180)
        s = await snap(page)
        must(s.held === 'P' && s.controls === false, 'two-answers mouse press did not capture P/take controls')

        await mouse(cdp, 'mouseMoved', pCentre.x, pCentre.y)
        await sleep(180)
        const centreFromUpper = await snap(page)
        measurements.answersCentreFromUpper = { at: centreFromUpper.at, requested: centreFromUpper.attempt?.requested ?? null }
        must(near(centreFromUpper.at, [0, 80, 0], 1e-6),
            `two-answers centre tie from upper flipped: ${JSON.stringify(centreFromUpper.at)}`)

        await mouse(cdp, 'mouseMoved', pCentre.x, pCentre.y + 1)
        await sleep(180)
        const oneBelow = await snap(page)
        measurements.answersOnePixelBelow = { at: oneBelow.at, requested: oneBelow.attempt?.requested ?? null }
        must(near(oneBelow.at, [0, -80, 0], 1e-6),
            `two-answers one CSS pixel below centre did not choose lower: ${JSON.stringify(oneBelow.at)}`)

        await mouse(cdp, 'mouseMoved', pCentre.x, pCentre.y)
        await sleep(180)
        const centreFromLower = await snap(page)
        must(near(centreFromLower.at, [0, -80, 0], 1e-6),
            `two-answers centre tie from lower flipped: ${JSON.stringify(centreFromLower.at)}`)

        await mouse(cdp, 'mouseMoved', pCentre.x, pCentre.y - 1)
        await sleep(180)
        const oneAbove = await snap(page)
        must(near(oneAbove.at, [0, 80, 0], 1e-6),
            `two-answers one CSS pixel above centre did not choose upper: ${JSON.stringify(oneAbove.at)}`)

        await mouse(cdp, 'mouseMoved', pLower.x, pLower.y)
        await sleep(180)
        s = await snap(page)
        must(near(s.at, [0, -80, 0], 1e-6), `two-answers decisive lower move failed: ${JSON.stringify(s.at)}`)
        await mouse(cdp, 'mouseReleased', pLower.x, pLower.y)
        await sleep(700)
        s = await snap(page)
        must(s.held === null && s.controls === true && sameCamera(s.camera, camera0),
            'two-answers release did not restore controls/camera')
        measurements.answersMouse = {
            centreUpper: centreFromUpper.at, oneBelow: oneBelow.at,
            centreLower: centreFromLower.at, oneAbove: oneAbove.at,
            final: s.at, cameraUnchanged: sameCamera(s.camera, camera0),
        }
        const after = await shot(page)
        if (OUT) writeFileSync(resolve(OUT, 'two-answers-after.png'), after)
        const gapDiff = await compareRegion(page, before, after, [-20, -50], [20, 50])
        measurements.answersInk = { gap: gapDiff }
        must(gapDiff.changed === 0, `two-answers drew ${gapDiff.changed} changed pixels in the bridge gap`)
        await restore(page)

        // live radius changes
        for (const [r, check] of [
            [80, s => s.locus === 'points' && s.movable === 'choice' && s.choices?.length === 2 &&
                Math.abs(s.at[1] - Math.sqrt(80 * 80 - 60 * 60)) < 0.02],
            [60, s => s.locus === 'point' && s.movable === 'none' && s.dof === 0 &&
                near(s.at, [0, 0, 0], 1e-6) && s.choices == null],
            [50, s => s.status === 'previous' && s.offered === false && s.movable === 'none' &&
                near(s.at, [-10, 0, 0], 1e-6) && s.attempt?.outcome === 'contradiction' &&
                s.laws.filter(l => l.f === 'distance').length === 1],
            [100, s => s.locus === 'points' && s.movable === 'choice' && s.choices?.length === 2 &&
                near(s.at, [0, 80, 0], 1e-6) && s.attempt?.outcome === 'commit'],
        ]) {
            await apply(page, sourceAnswers.replace('r = 100', `r = ${r}`))
            await page.waitForFunction(r => {
                const x = window.__probe.read()
                const p = x?.ambients.find(a => a.name === 'P')?.state
                if (r === 50) return x?.attempt?.outcome === 'contradiction' && p?.status === 'previous'
                return x?.laws.filter(l => l.feature === 'distance').length === 2 &&
                    x.laws.filter(l => l.feature === 'distance').every(l => Math.abs((l.radius ?? l.predicate) - r) < 1e-6)
            }, r, { timeout: 12000 })
            await sleep(450)
            s = await snap(page)
            measurements[`answersRadius${r}`] = {
                at: s.at, locus: s.locus, dof: s.dof, movable: s.movable,
                offered: s.offered, status: s.status, choices: s.choices,
                distances: s.laws.filter(l => l.f === 'distance').map(l => l.radius ?? l.pred),
                attempt: s.attempt?.outcome ?? null,
            }
            must(check(s), `two-answers radius ${r} state is wrong: ${JSON.stringify(measurements[`answersRadius${r}`])}`)
        }
        must(errors.length === 0, `two-answers page errors before touch: ${JSON.stringify(errors)}`)

        // real touch branch choice and centre tie
        await page.evaluate(() => window.__probe.look({ position: [0, 0, 500], target: [0, 0, 0] }))
        await sleep(250)
        await hide(page)
        const touchUpper = await project(page, [0, 80, 0])
        const touchCentre = await project(page, [0, 0, 0])
        const touchLower = await project(page, [0, -80, 0])
        await touch(cdp, 'touchStart', touchUpper.x, touchUpper.y)
        await sleep(200)
        let t = await snap(page)
        must(t.held === 'P' && t.controls === false, 'two-answers touchStart did not capture P/take controls')
        await touch(cdp, 'touchMove', touchCentre.x, touchCentre.y)
        await sleep(200)
        t = await snap(page)
        must(near(t.at, [0, 80, 0], 1e-6), `two-answers touch centre tie flipped upper: ${JSON.stringify(t.at)}`)
        await touch(cdp, 'touchMove', touchLower.x, touchLower.y)
        await sleep(200)
        t = await snap(page)
        must(near(t.at, [0, -80, 0], 1e-6), `two-answers touch did not choose lower: ${JSON.stringify(t.at)}`)
        await touch(cdp, 'touchEnd', touchLower.x, touchLower.y)
        await sleep(250)
        t = await snap(page)
        must(t.held === null && t.controls === true, 'two-answers touchEnd did not release/restore controls')
        measurements.answersTouch = { centre: t.at, released: { held: t.held, controls: t.controls } }
        await restore(page)
        must(errors.length === 0, `two-answers page errors: ${JSON.stringify(errors)}`)
        await page.close()
        await context.close()
    }
} finally {
    await browser.close()
}

console.log(JSON.stringify({ ok: failures.length === 0, failures, measurements }, null, 2))
if (failures.length) process.exitCode = 1
