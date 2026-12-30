// Assert the browser still accepts the served manifest, and still deems the app installable.
// Usage: node scripts/verify/manifest_install.mjs [base]
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '../vendor/node_modules/@playwright/test/index.mjs'

const base = process.argv[2] ?? 'http://localhost:4000'
const profile = await mkdtemp(join(tmpdir(), 'dojo-manifest-'))
const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox'],
    viewport: { width: 1280, height: 800 },
})
try {
    const page = await context.newPage()
    await page.goto(new URL('/shell', base).href)
    const manifest = await page.evaluate(async () => {
        const response = await fetch(document.querySelector('link[rel=manifest]').href)
        return { contentType: response.headers.get('content-type'), json: await response.json() }
    })
    assert.match(manifest.contentType, /^application\/manifest\+json/)
    assert.equal(manifest.json.id, '/shell')
    assert.equal(manifest.json.start_url, '/shell')
    assert.deepEqual(
        manifest.json.screenshots.map(shot => shot.form_factor).sort(),
        ['narrow', 'wide'],
        'the rich install card needs one wide and one narrow screenshot',
    )
    const cdp = await context.newCDPSession(page)
    const parsed = await cdp.send('Page.getAppManifest')
    assert.deepEqual(parsed.errors, [], 'the manifest parser rejected fields')
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
    assert.deepEqual(installabilityErrors, [], 'the browser no longer considers the app installable')
    console.log(`manifest: ${parsed.url} parsed clean; installable; ${manifest.json.screenshots.length} screenshots`)
} finally {
    await context.close()
    await rm(profile, { recursive: true, force: true })
}
