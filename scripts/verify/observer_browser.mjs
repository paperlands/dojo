import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'
import { followJourney } from '../../assets/js/turtling/profile/journey.js'
import { inspectCapture } from '../../assets/js/turtling/profile/observatory_report.js'

const program = readFileSync('scripts/play/rungs/two-eyes.plang', 'utf8')
const json = process.argv.includes('--json')
const tracing = json || process.argv.includes('--experience')
const content = execFileSync(process.env.ESBUILD_PATH ?? '_build/esbuild-linux-x64', ['--bundle', '--format=iife'], {
    encoding: 'utf8', maxBuffer: 16 << 20,
    input: `import { Turtle } from './assets/js/turtling/turtle.js'
        import { createViewPlug } from './assets/js/turtling/plugs/view_plug.js'
        import { startObservatory } from './assets/js/turtling/profile/observatory.js'
        import { createPointerPlug } from './assets/js/turtling/plugs/pointer_plug.js'
        window.observe = () => { window.recording = startObservatory(drawing, { capacity: 8192 }) }
        const drawing = window.drawing = new Turtle(document.querySelector('canvas'))
        drawing.plug(createViewPlug())
        drawing.plug(createPointerPlug())`,
})
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
})
try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1.5 })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', e => { if (e.type() === 'error') errors.push(e.text()) })
    await page.setContent('<canvas id="core-canvas" style="position:fixed;inset:0;width:100%;height:100%"></canvas>')
    await page.addScriptTag({ content })
    await page.evaluate(code => {
        drawing.attachHand()
        drawing.upsertAmbient('host','host',code,{ hatch:false, fresh:true })
    }, program)
    await page.waitForFunction(() => drawing.scheduler.done && drawing.lastView()?.status === 'ready')
    const read = spec => page.evaluate(spec => new Promise(resolve => {
        if (spec !== undefined) drawing.setEye(spec)
        const stop = drawing.onViewFrame(({ view }) => {
            stop()
            const gl = drawing.stage.renderer.getContext()
            const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
            const pixels = new Uint8Array(w*h*4)
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
            const sums = [0,0], counts = [0,0]
            for (let i = 0; i < pixels.length; i += 4) {
                const r = pixels[i], g = pixels[i+1], b = pixels[i+2]
                const color = b > r+60 && g > r ? 0 : r > b+90 && g > b+60 ? 1 : -1
                if (color < 0) continue
                sums[color] += (i/4 % w) * innerWidth/w
                counts[color]++
            }
            resolve({ centres: sums.map((sum,i) => sum/counts[i]), status: view.status,
                gap: drawing.readScalar('gap').value,
                origin: drawing.rayAtClient(innerWidth/2, innerHeight/2)?.origin ?? null })
        })
    }), spec)
    if (tracing) await page.evaluate(() => observe())
    const desk = await read(null)
    const side = await read('side')
    assert.ok(side.centres[1] - side.centres[0] > 100)
    const scout = await read('scout')
    const [blue,gold] = scout.centres
    assert.ok(Math.abs(blue-gold) < 3)
    assert.ok(Math.abs(scout.gap) < 1e-6 && side.gap > 100, JSON.stringify([scout,side]))
    assert.ok(Math.hypot(scout.origin[0]+200, scout.origin[1], scout.origin[2]) < 1e-6)
    await page.mouse.move(480,300)
    await page.mouse.down()
    await page.mouse.move(554,300, { steps: 4 })
    await page.mouse.up()
    const after = await read('scout')
    const [moved,fixed] = after.centres
    assert.ok(moved-blue > 60 && Math.abs(fixed-gold) < 3)
    assert.ok(Math.abs(after.gap - (moved-fixed)) < 3, JSON.stringify(after))
    const y = await page.evaluate(() => drawing.liveBeings().find(b => b.name === 'bead').pose.position[1])
    assert.ok(Math.abs(y + 74*160*Math.tan(Math.PI/6)/300) < 1, y)
    const window = { pinhole: 'scout', paper: 'glass', halfWidth: 128, halfHeight: 80, facePinhole: true }
    assert.equal((await read(window)).status, 'ready')
    assert.equal(await page.evaluate(() => drawing.stage.controls.enabled), false)
    assert.equal((await read({ ...window, paper: 'scout' })).origin, null)
    assert.deepEqual((await read(null)).origin, desk.origin)
    const target = await page.evaluate(() => drawing._fitTargets().bounds.center)
    const play = async code => {
        await page.evaluate(source => drawing.upsertAmbient('host','host',source,{ hatch:false, fresh:true }), code)
        await page.waitForFunction(() => drawing.scheduler.done && drawing.lastView()?.status === 'ready')
        return read()
    }
    const inhabited = await play(program + '\nlet eye = scout')
    assert.deepEqual(inhabited.origin, scout.origin)
    assert.ok(inhabited.centres.every((x,i) => Math.abs(x-after.centres[i]) < 3))
    assert.ok(Math.abs(inhabited.gap-after.gap) < 1e-6)
    assert.equal(await page.evaluate(() => drawing.stage.controls.enabled), true)
    await page.mouse.move(120,100)
    await page.mouse.down()
    await page.mouse.move(180,100, { steps: 4 })
    await page.mouse.up()
    await page.waitForFunction(() => !drawing._keepRendering)
    const panned = await read()
    const px = 300 / Math.tan(Math.PI/6)
    assert.ok(Math.abs(panned.origin[1] * px/500 - 60) < 1)
    for (const [i,depth] of [160,280].entries()) {
        const shift = panned.origin[1] * px/depth
        assert.ok(Math.abs(panned.centres[i] - inhabited.centres[i] - shift) < 3, JSON.stringify(panned))
    }
    assert.ok(Math.abs(panned.gap - Math.abs(panned.centres[0]-panned.centres[1])) < 3)
    await page.mouse.move(480,300)
    await page.mouse.wheel(0,120)
    await page.waitForFunction(x => Math.abs(drawing.rayAtClient(480,300).origin[0]-x) > 1, panned.origin[0])
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(500,300, { steps: 4 })
    await page.mouse.up({ button: 'right' })
    await page.waitForFunction(() => !drawing._keepRendering)
    const orbited = await read()
    assert.ok(Math.abs(orbited.origin[1]-panned.origin[1]) > 1)
    assert.ok(Math.abs(orbited.gap - Math.abs(orbited.centres[0]-orbited.centres[1])) < 3, JSON.stringify(orbited))
    assert.deepEqual(await page.evaluate(() => drawing.liveBeings().find(b => b.name === 'scout').pose.position), [-200,0,0])
    const fit = await page.evaluate(() => drawing.fit())
    await read()
    const ray = await page.evaluate(() => drawing.rayAtClient(480,300))
    const miss = target.map((v,i) => v - ray.origin[i] - ray.direction[i]*fit.distance)
    assert.ok(Math.hypot(...miss) < 1e-5, JSON.stringify({ target, fit, ray }))
    await page.evaluate(() => drawing.stage.command(['recenter']))
    await page.waitForFunction(() => !drawing._keepRendering)
    assert.deepEqual((await read()).origin, scout.origin)
    const changed = await play(program + '\nlet eye = side')
    assert.deepEqual(changed.origin, side.origin)
    assert.ok(changed.centres[1] - changed.centres[0] > 100)
    assert.deepEqual((await play(program)).origin, desk.origin)
    assert.equal(await page.evaluate(() => drawing.stage.controls.enabled), true)
    await page.evaluate(() => {
        drawing.upsertAmbient('west','west','let eye = scout',{ hatch:false, fresh:true })
        drawing.upsertAmbient('east','east','let eye = side',{ hatch:false, fresh:true })
        drawing.light({ kindled:'west' })
    })
    await page.waitForFunction(() => drawing.scheduler.done)
    assert.deepEqual((await read('eye')).origin, scout.origin)
    await page.mouse.move(554,300)
    await page.mouse.down()
    assert.equal(await page.evaluate(() => drawing.handGrabbing), true)
    await page.evaluate(() => drawing.light({ kindled:'east' }))
    assert.deepEqual((await read()).origin, scout.origin)
    await page.mouse.up()
    assert.deepEqual((await read()).origin, side.origin)
    await page.evaluate(() => {
        drawing.light({ kindled: 'host' })
        drawing.setEye(null)
        drawing.upsertAmbient('tap', 'tap', 'let P=(pointer.x,pointer.y,0)\nlet ink=trace P\nlet V=[40,P.x,0]', { hatch: false, fresh: true })
    })
    await page.waitForFunction(() => drawing.scheduler.ambients.isObserved('pointer'), null, { timeout: 5000 })
    let ordinate
    for (const [x, y] of [[115, 85], [190, 85], [380, 300]]) {
        await page.mouse.move(x, y)
        const next = await page.waitForFunction(previous => {
            const v = drawing.scheduler.root.children.get('tap')?.sheet.marks.get('vector:V')?.to[1]
            return Number.isFinite(v) && v !== previous && { ordinate: v }
        }, ordinate, { timeout: 5000 })
        ordinate = (await next.jsonValue()).ordinate
    }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    if (tracing) {
        const capture = await page.evaluate(() => { recording.stop(); return recording.read() })
        const { events, gaps } = capture
        assert.deepEqual(gaps, [])
        const grip = events.find(e => e.stage === 'grip')
        const movement = followJourney(events, grip.roles.to.grip)
        assert.ok(movement.some(e => e.stage === 'reply' && e.status === 'accept'))
        assert.ok(movement.some(e => e.stage === 'write' && e.moved))
        const landing = movement.findLast(e => e.stage === 'landing')
        assert.equal(landing.status, 'accepted')
        assert.ok(Math.abs(landing.landed[1] - y) < 1e-6)
        assert.ok(movement.some(e => e.stage === 'pose' && e.status === 'deliver'))
        assert.ok(events.some(e => e.stage === 'view' && e.kind === 'window' && e.fixed && e.status === 'unavailable'))
        assert.ok(events.some(e => e.stage === 'view' && e.roles.from.eye && !e.fixed))
        for (const field of ['shifted', 'zoomed', 'rotated']) assert.ok(events.some(e => e.stage === 'camera' && e[field]), field)
        const start = events.find(e => e.stage === 'camera' && e.status === 'start')
        const camera = followJourney(events, start.roles.about.control)
        assert.ok(camera.some(e => e.stage === 'ambient' && e.name === 'view' && e.observed))
        assert.ok(camera.some(e => e.stage === 'readout'))
        assert.ok(events.some(e => e.stage === 'view' && e.origin === 'authored'))
        assert.ok(events.some(e => e.stage === 'view' && e.held && e.roles.about.grip))
        const [pointer, engaged] = events.filter(e => e.stage === 'pointer').slice(-2)
        const contact = followJourney(events, engaged.roles.to.pointer)
        assert.ok(contact.some(e => e.stage === 'ambient' && e.roles.about.delegate))
        assert.ok(contact.some(e => e.stage === 'passage' && e.separated && e.steps === 0))
        assert.ok(!contact.some(e => e.stage === 'deposit'))
        const route = followJourney(events, pointer.roles.to.pointer)
        for (const stage of ['pointer-move', 'ambient', 'react', 'passage', 'queue', 'publish', 'deposit', 'mark', 'reconcile']) {
            assert.ok(route.some(e => e.stage === stage), stage)
        }
        const passage = route.find(e => e.stage === 'deposit').passage
        const ink = followJourney(events, passage)
        assert.ok(ink.some(e => e.stage === 'reconcile' && e.kind === 'pathmark'))
        assert.match(inspectCapture(capture, 'journey rhythm'), /sealed · \d+ places/)
        if (json) console.log(JSON.stringify(capture))
        else {
            console.log(inspectCapture(capture, 'journey ' + pointer.roles.to.pointer))
            console.log(inspectCapture(capture, 'journey ' + engaged.roles.to.pointer))
            console.log(inspectCapture(capture, 'journey ' + grip.roles.to.grip))
        }
    }
    await page.evaluate(() => drawing.dispose())
    assert.deepEqual(errors, [])
    if (!json) console.log('Observatory: parallax, grip, glass, authored eye, desk and focus across a grip')
} finally {
    await browser.close()
}
