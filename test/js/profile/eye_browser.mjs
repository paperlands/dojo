import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { chromium } from '../../../scripts/vendor/node_modules/@playwright/test/index.mjs'
import { launchProfileBrowser, pasteEditor, verifyHardwareBackend } from './cdp_profiles.mjs'
import { report, study } from './eye_study.mjs'

const { values } = parseArgs({ options: {
    software: { type: 'boolean' }, json: { type: 'boolean' }, gap: { type: 'string', default: '0' },
    mode: { type: 'string', default: 'base' }, url: { type: 'string', default: 'http://localhost:4000' },
} })
assert.ok(['base', 'timer', 'before-draw', 'gate-second', 'no-ghosts', 'no-guides'].includes(values.mode))
const gap = Number(values.gap)
assert.ok(Number.isFinite(gap) && gap >= 0)
function instrument(body) {
    function tap(pattern, replacement) {
        const hits = [...body.matchAll(new RegExp(pattern, 'g'))]
        assert.equal(hits.length, 1, `expected one development bundle site: ${pattern}`)
        body = body.replace(pattern, replacement)
    }
    tap(/window\.__probe = \{/, '__eye.connect(turtle, startObservatory); $&')
    tap(/onAccepted: \(\{ frame: (\w+), from, to \}\) => \{/, '$& __eye.accept(scheduler.motionRevision, scheduler.poseAt($1, scheduler.time.current).position);')
    tap(/const (step\d*) = run\.next\(\);/, 'const $1 = __eye.step(run, revision);')
    tap(/segments\.push\(\.\.\.uncoveredInk\(after, before\)\);/, '__eye.candidate(after); $&')
    tap(/schedule = nextSlice, beforeDraw = schedule/, 'schedule = __eye.schedule(nextSlice), beforeDraw = schedule')
    if (['timer', 'before-draw', 'gate-second'].includes(values.mode)) {
        tap(/const sketch = visitSketch\(figure, previous, PATHS_PER_POLL\);/, 'const sketch = null;')
    }
    tap(/beforeDraw: \(fn\d*\) => this\.beforeDraw\(fn\d*\),/, values.mode === 'timer' ? '' : 'beforeDraw: __eye.beforeDraw,')
    if (values.mode === 'before-draw') {
        tap(/first \? beforeDraw\(advance\d*\) : schedule\((advance\d*)\);/, 'schedule($1);')
    }
    tap(/this\.setCue\("hand-proposal", cue\)/, '(__eye.publish(cue), $&)')
    tap(/preview\d*\.clear\(!cancelling/, '__eye.release(); $&')
    tap(/\bcue\.paint\(env\);/, '__eye.paint(this, key, cue, env);')
    tap(/sink\.strokePolyline\(runs, \[\s*\{ width: width\d* \+ 0\.85,/, '__eye.wet(runs); $&')
    tap(/renderer\.render\(guideScene, camera\);/, '__eye.submit(() => { $& });')
    tap(/if \((verdict\d*)\.owed && [^;]*;[^}]*}/,
        '$& __eye.frame($1, this.stage.hatching, this._keepRendering, walking && !this.compositor?.held || recording || controlsChanged || labelsBreathing || this._pinsFading || cueAnimating);')
    return body
}

function install(mode) {
    const now = () => performance.now()
    let open, observer, active, painting, frame, revision, center, queued
    let held, firstOffer
    const events = [], authors = new WeakMap()
    const emit = (type, fields) => events.push({ type, at: now(), revision, ...fields })
    window.__eye = {
        connect(turtle, start) {
            open = () => start(turtle, { capacity: 16384 })
            this.beforeDraw = this.schedule(fn => turtle.beforeDraw(fn))
        },
        start() { observer = open(); active = true },
        candidate(segments) {
            if (active && revision != null) held = { revision, center, segments, firstOffer }
        },
        accept(id, to) {
            if (!active) return
            revision = id
            center = [...to]
            firstOffer = null
            emit('accept', { center })
        },
        schedule(next) {
            return callback => {
                const start = now()
                return next(() => { queued = start; callback() })
            }
        },
        step(run, id) {
            const start = now()
            const step = run.next()
            if (active) emit('step', { revision: id, queued, start, done: step.done,
                count: (step.value?.cue ?? step.value)?.segments?.length ?? 0 })
            return step
        },
        publish(cue) {
            if (!active || !cue || !revision) return
            const id = events.length
            if (cue.partial) firstOffer ??= cue.segments
            authors.set(cue, { id, revision, center })
            emit('publish', { id, partial: !!cue.partial, count: cue.segments?.length ?? 0 })
        },
        paint(turtle, key, cue, env) {
            if (!active || !revision) return cue.paint(env)
            if (mode === 'no-ghosts' && key === 'ghosts') return
            const owner = authors.get(cue)
            const row = { key, id: owner?.id, revision: owner?.revision }
            if (owner) {
                row.focus = env.projectPoint(owner.center)
                row.center = env.projectPoint(owner.center.map(x => x / 2))
            }
            const before = turtle.compositor.guideInstances, start = now()
            painting = row
            try { cue.paint(env) } finally { painting = null }
            row.ms = now() - start
            row.instances = turtle.compositor.guideInstances - before
            frame ??= { layers: [] }
            frame.layers.push(row)
        },
        wet(runs) {
            if (painting?.id != null) (painting.rim ??= []).push(...runs.map(run => run[0]))
        },
        submit(render) {
            if (!active || !revision) return render()
            if (mode === 'no-guides') return
            const start = now()
            render()
            if (frame) frame.submit = { start, at: now() }
        },
        frame(verdict, hatching, keep, other) {
            if (!active || !revision) return
            emit('frame', { ...frame, owed: verdict.owed, reason: verdict.reason, hatching, keep, other })
            frame = null
        },
        release() { if (active) emit('release') },
        ready() {
            const last = events.findLast(e => e.type === 'publish')
            return last && last.revision === revision && !last.partial && events.some(e => e.type === 'frame' &&
                e.layers?.some(l => l.id === last.id && l.rim?.length))
        },
        finish() {
            active = false
            const capture = observer.read()
            observer.stop()
            return { events, capture, held: held?.revision === revision ? held : null }
        },
    }
}

async function drag(browser, mode) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const origin = new URL(values.url).origin
    await page.route('**/*', async route => {
        const url = new URL(route.request().url())
        if (url.origin !== origin) return route.abort()
        if (url.pathname !== '/assets/js/app.js') return route.continue()
        const response = await route.fetch()
        await route.fulfill({ response, body: instrument(await response.text()) })
    })
    await page.addInitScript(install, mode)
    await page.goto(origin + '/shell?perf=trace', { waitUntil: 'commit' })
    await page.waitForFunction(() => window.__probe && !!document.querySelector('.cm-content'))
    const source = readFileSync(new URL('../../../scripts/play/shapes/shut-eye.plang', import.meta.url), 'utf8')
    await pasteEditor(page.locator('.cm-content').first(), source, { native: true })
    await page.waitForFunction(() => __probe.read().ambients?.some(f => f.name === 'lace'))
    await page.waitForTimeout(1800)
    await page.evaluate(() => __probe.fit({}))
    await page.waitForTimeout(1200)
    const start = await page.evaluate(() => {
        const b = __probe.read().ambients.find(f => f.name === 'B')
        __eye.start()
        return __probe.project(b.world.pos)
    })
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.waitForTimeout(250)
    for (let i = 1; i <= 12; i++) {
        await page.mouse.move(start.x - 92 * i / 12, start.y - 110 * i / 12)
        if (gap && i < 12) await page.waitForTimeout(gap)
    }
    await page.waitForFunction(() => __eye.ready(), null, { timeout: 15000 })
    await page.waitForTimeout(350)
    await page.mouse.up()
    await page.waitForTimeout(400)
    const history = await page.evaluate(() => __eye.finish())
    assert.deepEqual(errors, [])
    return { mode, gap, source, start, ...history }
}

const browser = await launchProfileBrowser(chromium, values)
try {
    const backend = await verifyHardwareBackend(await browser.newBrowserCDPSession(), values)
    const history = { backend, ...await drag(browser, values.mode) }
    const rows = study(history)
    if (values.json) console.log(JSON.stringify(history))
    else report(history, rows)
} finally { await browser.close() }
