// Regenerate the manifest's install screenshots from a running desk.
// Usage: node scripts/verify/install_shots.mjs [base] [out]
import { mkdir } from 'node:fs/promises'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const base = process.argv[2] ?? 'http://localhost:4000'
const out = process.argv[3] ?? 'priv/static/images'
const shots = [
    { name: 'desk-wide', width: 1280, height: 800, scale: 1, deck: true },
    { name: 'desk-narrow', width: 412, height: 915, scale: 2, deck: false },
]

await mkdir(out, { recursive: true })
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
})
try {
    for (const shot of shots) {
        const context = await browser.newContext({
            viewport: { width: shot.width, height: shot.height },
            deviceScaleFactor: shot.scale,
            reducedMotion: 'reduce',
        })
        const page = await context.newPage()
        await page.goto(new URL('/shell', base).href, { waitUntil: 'domcontentloaded' })
        await page.waitForSelector('#coreshell', { state: 'attached', timeout: 30000 })
        await page.waitForFunction(() => document.documentElement.dataset.arrival === 'living', null, { timeout: 30000 })
        await page.waitForTimeout(4000)
        if (!shot.deck) {
            // The deck is a phx-update=ignore flag, so this is client state only.
            await page.evaluate(() => document.getElementById('deck-state')?.classList.remove('deck-open'))
            await page.waitForTimeout(800)
        }
        await page.screenshot({ path: `${out}/${shot.name}.png` })
        console.log(`${shot.name}: sizes ${shot.width * shot.scale}x${shot.height * shot.scale}`)
        await context.close()
    }
} finally {
    await browser.close()
}
