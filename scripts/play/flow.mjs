import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

function observe(targets) {
    const describe = el => el.id || el.getAttribute('aria-label') || el.classList[0] || el.localName
    const read = selector => {
        const el = document.querySelector(selector)
        if (!el || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return null
        const { x, y, width, height } = el.getBoundingClientRect()
        if (!width || !height) return null
        const hit = document.elementFromPoint(x + width / 2, y + height / 2)
        return {
            box: [x, y, width, height].map(Math.round),
            center: hit && el.contains(hit) ? 'inside' : hit ? describe(hit) : 'outside viewport',
            disabled: el.matches(':disabled, [aria-disabled=true]'),
            pressed: el.getAttribute('aria-pressed'), value: el.getAttribute('aria-valuenow'),
            text: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 90),
        }
    }
    return {
        ms: Math.round(performance.timeOrigin + performance.now()), viewport: [innerWidth, innerHeight],
        focus: document.activeElement && describe(document.activeElement),
        targets: Object.fromEntries(Object.entries(targets).map(([name, selector]) => [name, read(selector)])),
    }
}

export async function withFlow(page, { out, targets = {} }, journey) {
    if (!out) return journey(async () => {})
    await mkdir(out, { recursive: true })
    const dir = await mkdtemp(join(out, 'run-'))
    console.log(`Flow: ${dir}`)
    const run = { targets, status: 'recording', frames: [] }
    const save = () => writeFile(join(dir, 'flow.json'), JSON.stringify(run, null, 2))
    const mark = async name => {
        if (run.frames.some(frame => frame.name === name)) throw Error(`Repeated flow moment: ${name}`)
        const file = `${String(run.frames.length + 1).padStart(2, '0')}.png`
        const before = await page.evaluate(observe, targets)
        await page.screenshot({ path: join(dir, file), scale: 'css', caret: 'initial' })
        const after = await page.evaluate(observe, targets)
        run.frames.push({ name, file, before, after })
        await save()
    }
    try {
        const result = await journey(mark)
        run.status = 'complete'
        return result
    } catch (error) {
        run.status = 'failed'
        run.error = String(error.message ?? error).slice(0, 500)
        await mark('Failure').catch(() => {})
        throw error
    } finally {
        await save()
        await report([dir], join(dir, 'index.html'))
    }
}

function gallery(runs) {
    const add = (parent, tag, label = '') => {
        const el = document.createElement(tag)
        el.textContent = label
        parent.append(el)
        return el
    }
    const header = add(document.body, 'header')
    add(header, 'strong', 'Dojo / Flow')
    const select = add(header, 'select')
    select.setAttribute('aria-label', 'Frame around')
    add(select, 'option', 'Whole view').value = ''
    for (const name of new Set(runs.flatMap(run => Object.keys(run.targets)))) add(select, 'option', name)
    const names = new Set(runs.flatMap(run => run.frames.map(f => f.name)))
    const grid = add(document.body, 'main')
    grid.style.gridTemplateColumns = `repeat(${runs.length}, minmax(0, 1fr))`
    const samples = runs.flatMap(run => run.frames.flatMap(f => [f.before, f.after]))
    const crop = (viewport, target) => {
        const boxes = samples.filter(s => String(s.viewport) === String(viewport))
            .map(s => s.targets[target]?.box).filter(Boolean)
        if (!target || !boxes.length) return null
        const x = Math.max(0, Math.min(...boxes.map(b => b[0])) - 36)
        const y = Math.max(0, Math.min(...boxes.map(b => b[1])) - 32)
        return [x, y, Math.max(...boxes.map(b => b[0] + b[2])) + 36 - x, Math.max(...boxes.map(b => b[1] + b[3])) + 32 - y]
    }
    function draw() {
        grid.replaceChildren()
        const target = select.value
        for (const run of runs) {
            const size = run.frames[0]?.before.viewport.join(' × ') ?? 'no frames'
            add(grid, 'h2', `${run.label} · ${size} · ${run.status}${run.error ? ' · ' + run.error : ''}`)
        }
        for (const name of names) runs.forEach(run => {
            const row = add(grid, 'article')
            const frame = run.frames.find(f => f.name === name)
            if (!frame) return add(row, 'span', `${name} · not recorded`)
            const { before, after, src } = frame
            const start = run.frames[0].before.ms
            add(row, 'h3', name)
            add(row, 'span', `${before.ms - start}–${after.ms - start} ms · focus: ${before.focus}`)
            const [w, h] = before.viewport
            const [x, y, width, height] = crop(before.viewport, target) ?? [0, 0, w, h]
            const link = add(row, 'a')
            link.href = src
            link.style.cssText = `width:${width}px;aspect-ratio:${width}/${height}`
            const image = add(link, 'img')
            image.alt = name
            image.src = src
            image.style.cssText = `width:${100*w/width}%;left:${-100*x/width}%;top:${-100*y/height}%`
            if (target) {
                const a = before.targets[target], b = after.targets[target]
                const state = a ? `${a.box.join(' ')} · center: ${a.center}${a.disabled ? ' · disabled' : ''}` : 'absent'
                const caption = add(row, 'small', state + (JSON.stringify(a) !== JSON.stringify(b) ? ' · changed during capture' : ''))
                caption.title = JSON.stringify({ before: a, after: b }, null, 2)
            }
        })
    }
    select.onchange = draw
    draw()
}

async function report(dirs, output) {
    const runs = await Promise.all(dirs.map(async dir => {
        const data = JSON.parse(await readFile(join(dir, 'flow.json'), 'utf8'))
        for (const frame of data.frames) {
            const file = resolve(dir, basename(frame.file))
            frame.src = relative(resolve(output, '..'), file).split('/').map(encodeURIComponent).join('/')
        }
        return { ...data, label: basename(dir) }
    }))
    const data = JSON.stringify(runs).replaceAll('<', '\\u003c')
    await writeFile(output, `<!doctype html><meta charset="utf-8"><title>Dojo / Flow</title>
<style>
body{background:#16151b;color:#eee9dc;margin:0;font:14px system-ui}header{position:sticky;top:0;z-index:1;padding:14px 20px;background:#242229}
select{margin-left:24px;font:inherit}main{display:grid;gap:16px;padding:20px}article{min-width:0}h2,h3{font-size:14px;margin:0 0 5px}h2{color:#ffbe66;overflow-wrap:anywhere}
span,small{color:#c9becf;font:12px monospace}a{display:block;position:relative;overflow:hidden;max-width:100%;margin:8px 0;background:#09080c}img{position:absolute}
</style><body><script>(${gallery})(${data})</script>`)
    console.log(pathToFileURL(output).href)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const { positionals: dirs, values } = parseArgs({ allowPositionals: true, options: {
        out: { type: 'string', default: 'tmp/flows/compare.html' }, sheet: { type: 'string' },
    } })
    if (!dirs.length) throw Error('flow.mjs RUN [RUN …] [--out path.html] [--sheet target]')
    await mkdir(resolve(values.out, '..'), { recursive: true })
    await report(dirs, values.out)
    if (values.sheet) {
        const { chromium } = await import('../vendor/node_modules/@playwright/test/index.mjs')
        const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium' })
        try {
            const page = await browser.newPage({ viewport: { width: 560 * dirs.length, height: 600 } })
            await page.goto(pathToFileURL(values.out).href)
            await page.locator('select').selectOption({ label: values.sheet }, { timeout: 2000 })
            await page.evaluate(() => Promise.all(Array.from(document.images, image => image.decode())))
            const path = values.out.replace(/\.html$/, '') + '.png'
            await page.screenshot({ path, fullPage: true })
            console.log(path)
        } finally { await browser.close() }
    }
}
