import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const program = readFileSync('scripts/play/rungs/two-eyes.plang', 'utf8')
const content = execFileSync(process.env.ESBUILD_PATH ?? '_build/esbuild-linux-x64', ['--bundle', '--format=iife'], {
    encoding: 'utf8', maxBuffer: 16 << 20,
    input: `import { Turtle } from './assets/js/turtling/turtle.js'
        import { createViewPlug } from './assets/js/turtling/plugs/view_plug.js'
        const drawing = window.drawing = new Turtle(document.querySelector('canvas'))
        drawing.plug(createViewPlug())`,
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
    assert.equal((await read({ ...window, paper: 'scout' })).origin, null)
    assert.deepEqual((await read(null)).origin, desk.origin)
    const play = async code => {
        await page.evaluate(source => drawing.upsertAmbient('host','host',source,{ hatch:false, fresh:true }), code)
        await page.waitForFunction(() => drawing.scheduler.done && drawing.lastView()?.status === 'ready')
        return read()
    }
    const inhabited = await play(program + '\nlet eye = scout')
    assert.deepEqual(inhabited.origin, scout.origin)
    assert.ok(inhabited.centres.every((x,i) => Math.abs(x-after.centres[i]) < 3))
    assert.ok(Math.abs(inhabited.gap-after.gap) < 1e-6)
    assert.equal(await page.evaluate(() => drawing.stage.controls.enabled), false)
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
    await page.evaluate(() => drawing.dispose())
    assert.deepEqual(errors, [])
    console.log('Observer: parallax, grip, glass, authored eye, desk and focus across a grip')
} finally {
    await browser.close()
}
