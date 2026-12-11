import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '../../../vendor/node_modules/@playwright/test/index.mjs'
import { launchProfileBrowser, pasteEditor, verifyHardwareBackend } from './cdp_profiles.mjs'

const [base = 'http://localhost:4000'] = process.argv.slice(2).filter(arg => !arg.startsWith('--'))
const has = arg => process.argv.includes(`--${arg}`)
const option = key => process.argv.find(arg => arg.startsWith(`--${key}=`))?.slice(key.length + 3)
const software = has('software')
const dprs = (option('dprs') ?? '1,2').split(',').map(Number)
assert.ok(dprs.every(v => Number.isFinite(v) && v > 0), '--dprs must be positive numbers')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const out = option('out') ?? `probe/guide-parity/${stamp}`
mkdirSync(out, { recursive: true, mode: 0o700 })

const SPIRAL = 'def name len do\n  fw len\n  rt 90\n  name len+10\nend\nname\n# quiet'
const ROLL_PROG = 'loop 6 do\n  fw 80\n  roll 90\n  rt 45\nend\n# quiet'
const FULL_TURN_PROG = 'fw 60\nrt 360\nfw 60\n# quiet'

const FIXTURES = [
    { name: 'spiral-wide', code: SPIRAL, lampLine: 3, quietLine: 7, theme: 'dark', pose: { position: [0, 0, 7000], target: [0, 0, 0] } },
    { name: 'spiral-orbit', code: SPIRAL, lampLine: 3, quietLine: 7, theme: 'dark', pose: { position: [0, 0, 3000], target: [0, 0, 0] } },
    { name: 'spiral-mid', code: SPIRAL, lampLine: 3, quietLine: 7, theme: 'dark', pose: { position: [0, 0, 1200], target: [0, 0, 0] } },
    { name: 'spiral-close', code: SPIRAL, lampLine: 3, quietLine: 7, theme: 'dark', pose: { position: [0, 0, 900], target: [0, 0, 0] } },
    {
        name: 'spiral-oblique',
        code: SPIRAL,
        lampLine: 3,
        quietLine: 7,
        theme: 'dark',
        pose: {
            position: [
                +(3000 * Math.cos(1.2) * Math.sin(0.5)).toFixed(2),
                +(3000 * Math.sin(1.2)).toFixed(2),
                +(3000 * Math.cos(1.2) * Math.cos(0.5)).toFixed(2),
            ],
            target: [0, 0, 0],
        },
    },
    { name: 'spiral-orbit-light', code: SPIRAL, lampLine: 3, quietLine: 7, theme: 'light', pose: { position: [0, 0, 3000], target: [0, 0, 0] } },
    { name: 'roll-guides', code: ROLL_PROG, lampLine: 3, quietLine: 6, theme: 'dark', pose: { position: [0, 0, 500], target: [0, 0, 0] } },
    { name: 'full-turn', code: FULL_TURN_PROG, lampLine: 2, quietLine: 4, theme: 'dark', pose: { position: [0, 0, 400], target: [0, 0, 0] }, allowOverlayGpu: true },
]

const browser = await launchProfileBrowser(chromium, { software })
const viewport = { width: 1280, height: 900 }

try {
    const host = await browser.newBrowserCDPSession()
    const envInfo = await verifyHardwareBackend(host, { software })
    const rows = []
    const artifacts = []
    const errors = []

    for (const dpr of dprs) {
        const page = await browser.newPage({ viewport, deviceScaleFactor: dpr, reducedMotion: 'reduce' })
        page.setDefaultTimeout(20_000)
        page.on('pageerror', err => errors.push(`dpr=${dpr} pageerror: ${err.message}`))
        page.on('console', msg => {
            if (msg.type() === 'error') errors.push(`dpr=${dpr} console.error: ${msg.text()}`)
        })
        await page.goto(new URL('/shell?perf=trace', base).href)
        await page.waitForFunction(() => window.__probe?.profileState().done)
        const editor = page.locator('#runenv .cm-content')

        async function edit(code) {
            const before = await page.evaluate(() => window.__probe.profileState())
            await pasteEditor(editor, code)
            await page.waitForFunction(({ run, frame }) => {
                const next = window.__probe.profileState()
                return next.done && next.run && next.run !== run && next.frame > frame
            }, { run: before.run, frame: before.frame })
        }

        async function selectLine(line) {
            await editor.locator('.cm-line').nth(line - 1).click()
            await page.waitForTimeout(80)
        }

        async function settlePose(pose, force2d) {
            const prevFrame = await page.evaluate(({ pose, force2d }) => {
                const before = window.__probe.profileState().frame
                window.__probe.guideAblation(force2d)
                window.__probe.look(pose)
                return before
            }, { pose, force2d })
            await page.waitForFunction(prev => {
                const s = window.__probe?.profileState()
                return s && s.frame > prev && s.idle && !s.hatching && !s.recording
            }, prevFrame)
            await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
        }

        let currentCode = null
        for (const fx of FIXTURES) {
            if (currentCode !== fx.code) {
                await edit(fx.code)
                currentCode = fx.code
            }
            await page.evaluate(theme => {
                document.documentElement.dataset.theme = theme
            }, fx.theme)

            const box = await page.locator('#core-canvas').boundingBox()
            assert.ok(box && box.width > 100 && box.height > 100, 'canvas bounding box missing')

            const setChromeHidden = (hidden) => page.evaluate(hide => new Promise(resolve => {
                const canvas = document.getElementById('core-canvas')
                const overlay = document.getElementById('core-overlay')
                for (const el of canvas?.parentElement?.children ?? []) {
                    if (el === canvas || el === overlay) continue
                    el.style.transition = hide ? 'none' : ''
                    el.style.opacity = hide ? '0' : ''
                }
                requestAnimationFrame(() => resolve())
            }), hidden)

            await selectLine(fx.quietLine)
            await settlePose(fx.pose, false)
            await setChromeHidden(true)
            const pngQuiet = await page.screenshot({ clip: box })
            await setChromeHidden(false)

            await selectLine(fx.lampLine)
            await settlePose(fx.pose, true)
            await setChromeHidden(true)
            const png2d = await page.screenshot({ clip: box })

            await settlePose(fx.pose, false)
            const pngGpu = await page.screenshot({ clip: box })
            await setChromeHidden(false)
            const overlayNonZero = await page.evaluate(() => {
                const canvas = document.querySelector('#core-overlay canvas')
                if (!canvas || !canvas.width || !canvas.height) return 0
                const ctx = canvas.getContext('2d')
                const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
                let n = 0
                for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++
                return n
            })

            const stats = await page.evaluate(async ({ b64Q, b642d, b64Gpu }) => {
                async function decode(b64) {
                    const bin = atob(b64)
                    const arr = new Uint8Array(bin.length)
                    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
                    const bmp = await createImageBitmap(new Blob([arr], { type: 'image/png' }))
                    const c = document.createElement('canvas')
                    c.width = bmp.width
                    c.height = bmp.height
                    const ctx = c.getContext('2d')
                    ctx.drawImage(bmp, 0, 0)
                    const img = ctx.getImageData(0, 0, bmp.width, bmp.height)
                    bmp.close()
                    return img
                }
                const [q, a, b] = await Promise.all([decode(b64Q), decode(b642d), decode(b64Gpu)])
                const total = a.width * a.height
                const diffCanvas = document.createElement('canvas')
                diffCanvas.width = a.width
                diffCanvas.height = a.height
                const dctx = diffCanvas.getContext('2d')
                const diffImg = dctx.createImageData(a.width, a.height)
                let maxDelta = 0
                let over8 = 0
                let active = 0
                let over8Active = 0
                let sumDeltaActive = 0
                for (let p = 0; p < total; p++) {
                    const o = p * 4
                    const dr = Math.abs(a.data[o] - b.data[o])
                    const dg = Math.abs(a.data[o + 1] - b.data[o + 1])
                    const db = Math.abs(a.data[o + 2] - b.data[o + 2])
                    const da = Math.abs(a.data[o + 3] - b.data[o + 3])
                    const dm = Math.max(dr, dg, db, da)
                    if (dm > maxDelta) maxDelta = dm
                    if (dm > 8) over8++

                    const qA = Math.max(
                        Math.abs(a.data[o] - q.data[o]),
                        Math.abs(a.data[o + 1] - q.data[o + 1]),
                        Math.abs(a.data[o + 2] - q.data[o + 2]),
                    )
                    const qB = Math.max(
                        Math.abs(b.data[o] - q.data[o]),
                        Math.abs(b.data[o + 1] - q.data[o + 1]),
                        Math.abs(b.data[o + 2] - q.data[o + 2]),
                    )
                    if (qA > 4 || qB > 4) {
                        active++
                        sumDeltaActive += dm
                        if (dm > 8) over8Active++
                    }
                    diffImg.data[o] = Math.min(255, dr * 8)
                    diffImg.data[o + 1] = Math.min(255, dg * 8)
                    diffImg.data[o + 2] = Math.min(255, db * 8)
                    diffImg.data[o + 3] = 255
                }
                dctx.putImageData(diffImg, 0, 0)
                const diffDataUrl = diffCanvas.toDataURL('image/png')
                return {
                    width: a.width,
                    height: a.height,
                    totalPixels: total,
                    activePixels: active,
                    maxChannelDelta: maxDelta,
                    over8Pixels: over8,
                    fracOver8Viewport: +(over8 / Math.max(1, total)).toFixed(6),
                    fracOver8Active: +(over8Active / Math.max(1, active)).toFixed(6),
                    meanDeltaActive: +(sumDeltaActive / Math.max(1, active)).toFixed(2),
                    diffBase64: diffDataUrl.slice(diffDataUrl.indexOf(',') + 1),
                }
            }, {
                b64Q: pngQuiet.toString('base64'),
                b642d: png2d.toString('base64'),
                b64Gpu: pngGpu.toString('base64'),
            })

            const id = `${fx.name}-dpr${dpr}`
            const row = {
                id,
                fixture: fx.name,
                theme: fx.theme,
                dpr,
                width: stats.width,
                height: stats.height,
                activePixels: stats.activePixels,
                maxChannelDelta: stats.maxChannelDelta,
                fracOver8Viewport: stats.fracOver8Viewport,
                fracOver8Active: stats.fracOver8Active,
                meanDeltaActive: stats.meanDeltaActive,
                overlayNonZeroOnGpu: overlayNonZero,
                overlayClean: fx.allowOverlayGpu ? true : overlayNonZero === 0,
            }
            rows.push(row)
            artifacts.push({ id, score: stats.fracOver8Active * 1000 + stats.maxChannelDelta / 255, png2d, pngGpu, diffBuf: Buffer.from(stats.diffBase64, 'base64') })
        }
        await page.close()
    }

    const worst = artifacts.toSorted((a, b) => b.score - a.score).slice(0, 3)
    for (const item of worst) {
        writeFileSync(join(out, `${item.id}-2d.png`), item.png2d)
        writeFileSync(join(out, `${item.id}-gpu.png`), item.pngGpu)
        writeFileSync(join(out, `${item.id}-diff.png`), item.diffBuf)
    }

    writeFileSync(join(out, 'report.json'), JSON.stringify({
        backend: envInfo.backend,
        dprs,
        worstSaved: worst.map(w => w.id),
        rows,
        errors,
    }, null, 2))
    console.table(rows.map(({ id, activePixels, maxChannelDelta, fracOver8Viewport, fracOver8Active, meanDeltaActive, overlayNonZeroOnGpu, overlayClean }) => ({
        id, activePixels, maxChannelDelta, fracOver8Viewport, fracOver8Active, meanDeltaActive, overlayNonZeroOnGpu, overlayClean,
    })))
    console.log('worst saved:', worst.map(w => w.id).join(', '))
    console.log(out)
    assert.deepEqual(errors, [])
} finally {
    await browser.close()
}
