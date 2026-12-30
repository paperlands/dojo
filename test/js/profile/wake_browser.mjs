import assert from 'node:assert/strict'
import { chromium } from '../../../scripts/vendor/node_modules/@playwright/test/index.mjs'
import { launchProfileBrowser, pasteEditor } from './cdp_profiles.mjs'
import { inspectCapture } from '../../../assets/js/turtling/profile/observatory_report.js'
import { wakeSummary } from '../../../assets/js/turtling/profile/wake.js'

const url = new URL('/shell?perf=trace', process.env.ORIGIN ?? 'http://localhost:4000')
const browser = await launchProfileBrowser(chromium,{software:process.argv.includes('--software')})
const errors = []

function instrument(source, policy) {
    function tap(pattern, replacement) {
        assert.equal(source.match(new RegExp(pattern,'g'))?.length,1,'expected one site: '+pattern)
        source = source.replace(pattern,replacement)
    }
    tap(/window\.__probe = \{/, 'window.wakeTurtle=turtle; $&')
    if (policy === 'padding') {
        tap(/this\.requestRender\("controls"\);/, 'this.padUntil = performance.now() + 700; $&')
        tap(/this\._keepRendering = walking &&/, 'const pad = performance.now() < this.padUntil; this._keepRendering = pad || walking &&')
        tap(/controls: controlsChanged,/, '$& settle: pad,')
    }
    return source
}

async function gesture(page, policy, action) {
    const pose = ()=>page.evaluate(()=>{
        const {camera,controls} = wakeTurtle.stage
        return [...camera.position.toArray(),...camera.quaternion.toArray(),...controls.target.toArray()]
    })
    const x=820, y=430
    await page.mouse.move(x,y)
    const before = await pose()
    await page.evaluate(()=>__probe.observatory(true))
    await page.locator('#dojo-observatory [data-action=minimize]').evaluate(b=>b.click())
    await page.waitForFunction(()=>document.elementFromPoint(820,430)?.id==='core-canvas')
    if (action==='wheel') await page.mouse.wheel(0,80)
    else {
        const button = action==='orbit' ? 'right' : 'left'
        await page.mouse.down({button})
        if (action!=='click') await page.mouse.move(x+60,y+25)
        await page.mouse.up({button})
    }
    await page.waitForFunction(()=>__probe.profileState().idle)
    await page.waitForTimeout(120)
    const after = await pose()
    const report = await page.evaluate(()=>__probe.inspect('wake'))
    const data = await page.evaluate(()=>__probe.observatory(false))
    const {decisions,groups,unknown} = wakeSummary(data)
    const views = data.events.filter(e=>e.stage==='view')
    assert.ok(decisions.length)
    assert.equal(decisions.length,views.length)
    assert.equal(unknown,0)
    if (policy === 'settled') {
        assert.ok(!groups.has('settle'))
        if (action === 'click' || action === 'wheel') assert.ok(decisions.length <= 2)
        else assert.ok(decisions.some(e=>e.reasons.includes('controls')))
    } else assert.ok(groups.get('settle')?.next > 0)
    assert.deepEqual(data.gaps,[])
    assert.equal(decisions.at(-1).status,'rest')
    assert.equal(after.some((x,i)=>Math.abs(x-before[i])>1e-6),action!=='click')
    assert.equal(report,inspectCapture(data,'wake'))
    if (process.env.ROWS) console.log(report)
    console.log(JSON.stringify({policy,action,draws:decisions.length,
        same:views.filter(v=>v.changed===false).length, groups:Object.fromEntries(groups)}))
    return after
}

async function auditWait(page) {
    await page.waitForFunction(()=>wakeTurtle.scheduler.waitProof != null)
    await page.waitForTimeout(1000)
    const result = await page.evaluate(async () => {
        const t = wakeTurtle, s = t.scheduler, registry = s.root._registry
        const proof = s.waitProof
        const walks = {}
        let pulses = 0
        const advance = t._advanceWait
        const keys = ['values', 'entries', Symbol.iterator]
        try {
            for (const key of keys) {
                const read = registry[key]
                registry[key] = function(...args) {
                    const site = new Error().stack.split('\n').slice(2,7)
                        .map(line => line.trim().split(/ [(]|http/)[0]).join(' > ')
                    walks[site] = (walks[site] ?? 0) + 1
                    return read.apply(this,args)
                }
            }
            t._advanceWait = function(ms) {
                const ok = advance.call(this,ms)
                if (ok) pulses++
                return ok
            }
            await new Promise(resolve=>setTimeout(resolve,1100))
            return { pulses, walks, same:proof === s.waitProof }
        } finally {
            for (const key of keys) delete registry[key]
            delete t._advanceWait
        }
    })
    console.log('Warm wait without Observatory:', result)
    assert.ok(result.pulses > 0 && result.same)
    assert.deepEqual(result.walks,{})
}
async function watchWalk(page, instruction, policy) {
    await page.waitForTimeout(1000)
    await page.evaluate(()=>__probe.observatory(true))
    await page.locator('#dojo-observatory [data-action=minimize]').evaluate(b=>b.click())
    const point = ()=>page.evaluate(()=>({
        x:__probe.read().ambients.find(x=>x.name==='A').world.pos[0],
        time:wakeTurtle.scheduler.time.current,
    }))
    const start = await point()
    await page.waitForTimeout(650)
    const end = await point()
    const data = await page.evaluate(()=>__probe.observatory(false))
    const { groups, clocks, arrivals } = wakeSummary(data)
    console.log(policy, instruction, start, end, data.rendering.total+' draws', inspectCapture(data,'wake'))
    assert.ok(end.time > start.time)
    assert.deepEqual(data.gaps,[])
    if (instruction === 'wait 12') {
        assert.equal(start.x,end.x)
        if (policy === 'draw') {
            assert.equal(clocks.length,0)
            assert.ok(groups.get('walk')?.same > 0)
            return
        }
        assert.ok(clocks.length > 0)
        assert.ok(clocks.every(e=>e.fromMs < e.toMs && e.toMs < e.dueMs))
        assert.ok(clocks.some(e=>e.checked === 0))
        assert.ok(clocks.filter(e=>e.checked > 0).length <= 1)
        assert.equal(data.rendering.total,0)
        assert.ok(!groups.has('walk+request'))
    } else {
        assert.ok(end.x > start.x)
        assert.ok(Math.abs(end.x-start.x-(end.time-start.time)/100) < 1e-6)
        assert.equal(clocks.length,0)
        assert.ok(arrivals.get('stage') > 0 && groups.get('walk+request')?.same > 0)
    }
}
async function visit(policy, instruction) {
    const page = await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
    page.on('pageerror', e=>errors.push(e.message))
    page.on('console', e=>{ if (e.type()==='error' && /draw error|loop error|advance error/.test(e.text())) errors.push(e.text()) })
    try {
        await page.route('**/*',async route=>{
            const req = new URL(route.request().url())
            if (req.origin!==url.origin || req.pathname.includes('live_reload')) return route.abort()
            if (req.pathname!=='/assets/js/app.js') return route.continue()
            const response = await route.fetch()
            await route.fulfill({response,body:instrument(await response.text(),policy)})
        })
        await page.goto(url.href,{waitUntil:'domcontentloaded'})
        const score = instruction ? 'let A\nas A do\n'+instruction+'\nend' : 'let A=(1,2,0)\nfw 45'
        await pasteEditor(page.locator('#lefthird .cm-content:visible'),score,{native:true})
        await page.waitForFunction(()=>window.__probe?.read().ambients?.some(f=>f.name==='A'))
        if (policy === 'draw') await page.evaluate(()=>{ wakeTurtle._advanceWait = ()=>false })
        if (policy === 'audit') return await auditWait(page)
        if (instruction) return await watchWalk(page,instruction,policy)
        await page.waitForFunction(()=>__probe.profileState().idle)
        const poses = []
        for (const action of ['click','wheel','pan','orbit']) poses.push(await gesture(page,policy,action))
        return poses
    } finally { await page.close() }
}

try {
    if (process.argv.includes('--audit-wait')) {
        await visit('audit','wait 12')
    } else if (process.argv.includes('--walk')) {
        await visit('draw','wait 12')
        await visit('settled','wait 12')
        await visit('settled','speed 10\nfw 120')
    } else {
        const padded = await visit('padding')
        const settled = await visit('settled')
        for (let i=0;i<padded.length;i++) {
            const drift = Math.max(...padded[i].map((x,j)=>Math.abs(x-settled[i][j])))
            assert.ok(drift<1e-8,'camera drift: '+drift)
        }
    }
    assert.deepEqual(errors,[])
} finally { await browser.close() }
