import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { followHand, parseTrace } from './hand_pipeline.mjs'
import { chromium } from '../../../scripts/vendor/node_modules/@playwright/test/index.mjs'
import { launchProfileBrowser, pasteEditor, readClockSample, saveTimeline, verifyHardwareBackend } from './cdp_profiles.mjs'

const software = process.argv.includes('--software')
const gap = Number(process.env.GAP ?? 32)
const samples = Number(process.env.SAMPLES ?? 48)
const hold = Number(process.env.HOLD ?? 600)
const origin = new URL(process.env.ORIGIN ?? 'http://localhost:4000').origin
const ring = readFileSync(new URL('../../../scripts/play/rungs/two-ways-round.plang', import.meta.url),'utf8').split('fn rim')[0]
const fixture = ring + '\nlet around=trace A world\nlet along=trace B world\n'

function tap(source,mode) {
    function hook(pattern, replacement) {
        assert.equal(source.match(new RegExp(pattern,'g'))?.length,1,'expected one browser tap: '+pattern)
        source = source.replace(pattern,replacement)
    }
    hook(/window\.__probe = \{/, 'window.handTurtle=turtle; $&')
    hook(/this\._recordAcceptedHandMove\(from, to\);/, 'window.handVisit?.accepted(to); $&')
    hook(/if \(events\.length === 0 && !pending\) continue;/, '$& window.handVisit?.paper(events.length,!!pending);')
    const clocks = ['poll','no-hatch-clock','no-flash-clock','neither-clock']
    if (clocks.includes(mode)) {
        const hatch = mode === 'poll' || mode === 'no-flash-clock'
        const flash = mode === 'poll' || mode === 'no-hatch-clock'
        hook(/this\._pinsFading \|\| cueAnimating;([\s\S]*?)if \((verdict\d*)\.owed &&/,
            (hatch ? '$2.owed || ' : '') + 'this._snapOwed || this.stage.hatching || !!this._ghost || ' +
            (flash ? '!!this._handFlash || ' : '') + 'cueAnimating;$1if ($2.owed &&')
        hook(/this\._wakeFrameAt\(wakeAt\);/, '')
    }
    hook(/if \((verdict\d*)\.owed && [^;]*;[^}]*}/,
        '$& window.handVisit?.reasons({walking:walking && !this.compositor?.held,recording,controlsChanged,labelsBreathing,hatch:$1.owed,snap:this._snapOwed,hatching:this.stage.hatching,ghost:!!this._ghost,flash:!!this._handFlash,fading:this._pinsFading,cueAnimating});')
    return source
}

function install(mode) {
    const turtle = window.handTurtle
    const inputs = [], requests = [], draws = [], frames = [], captures = []
    const now = () => performance.now()
    let pending, drawing, live = true
    let views = 0, rects = 0, texts = 0
    const count = (target,name,tick) => {
        const fn = target[name]
        target[name] = function(...args) { tick(); return fn.apply(this,args) }
    }
    count(turtle,'_view',()=>views++)
    count(turtle.stage,'contentRect',()=>rects++)
    count(turtle._overlay.ctx,'measureText',()=>texts++)
    window.handInput = e => {
        if (live) inputs.push({stamp:e.timeStamp, dispatch:now(), samples:e.getCoalescedEvents?.().length || 1})
    }
    window.handVisit = {
        reasons(flags) {
            if (drawing) drawing.reasons = Object.keys(flags).filter(k=>flags[k]).join('+')
        },
        accepted(to) {
            if (!live) return
            pending = {input:inputs.length-1, at:now(), to, views, rects}
            views = rects = 0
            requests.push(pending)
        },
        paper(n, sheet) {
            if (!drawing) return
            drawing.owners++
            drawing.events += n
            drawing.sheetOnly += +(sheet && !n)
        },
    }
    const hatch = turtle.stage.hatch
    turtle.stage.hatch = function(...args) {
        if (!live || this.hatching) return hatch.apply(this,args)
        const cut = {delay:now()-turtle._lastReflectChange, result:'pending'}
        captures.push(cut)
        const pending = hatch.apply(this,args)
        pending.then(value => { cut.result = value ? 'published' : 'failed' })
        return pending
    }
    const original = turtle.onFrame
    turtle.onFrame = function(...args) {
        if (!live) return original.apply(this,args)
        texts = 0
        drawing = {begin:now(), owners:0, events:0, sheetOnly:0}
        try {
            const result = original.apply(this,args)
            frames.push({at:drawing.begin,reasons:drawing.reasons,keep:this._keepRendering,requested:this._renderRequested,
                flash:!!this._handFlash,ghost:!!this._ghost,walking:!this.scheduler.done})
            if (mode === 'quiet') this._keepRendering = false
            return result
        }
        finally { drawing = null; views = rects = 0 }
    }
    for (const [method,label] of [['_renderCompositorFrame','render'],['_drawPins','pins'],['_drawCues','cues']]) {
        const fn = turtle[method]
        turtle[method] = function(...args) {
            if (!drawing) return fn.apply(this,args)
            const begin = now()
            let result
            if (mode === 'stamp') {
                if (label === 'pins' && pending) {
                    const ctx = turtle._overlay.ctx
                    ctx.save()
                    ctx.fillStyle = 'rgb('+ (requests.length % 256) +',50,100)'
                    ctx.fillRect(10,10,16,16)
                    ctx.restore()
                }
            } else if (label === 'render' && (mode === 'no-ink' || (mode === 'ink-on-motion' && !pending))) {
                turtle.compositor?.syncScene?.()
            } else if (mode !== 'no-pins' || label !== 'pins') result = fn.apply(this,args)
            const end = now()
            drawing[label] = end-begin
            if (label === 'render') drawing.advance = begin-drawing.begin
            if (label === 'cues' && pending) {
                draws.push({...drawing, end, texts, ...pending})
                pending = null
            }
            return result
        }
    }
    const start = performance.mark('hand-start').startTime
    return () => {
        live = false
        return {inputs,requests,draws,start,frames,captures}
    }
}

function distribution(rows) {
    const stats = {}
    for (const key of new Set(rows.flatMap(Object.keys))) {
        const xs = rows.map(row => row[key]).filter(Number.isFinite).sort((a,b)=>a-b)
        const pct = p => xs.length ? +xs[Math.floor(xs.length*p)].toFixed(3) : null
        stats[key] = {n:xs.length, p50:pct(.5), p95:pct(.95)}
    }
    return stats
}

function report(events,snapshot,pins,mode) {
    const {draws,requests} = snapshot
    const detailed = !!process.env.PIPELINE
    const {rows,counts,paths,shared} = followHand(events,snapshot,detailed)
    const verified = rows.filter(r => r.path && r.status === 'matched')
    if (process.env.ROWS) {
        console.table(rows.map(r => ({status:r.status,animation:r.key,...r.data})))
        if (detailed) console.table(verified.map(({key,path:p}) => ({animation:key,
            main:p.origin.sequence_number,firstDraw:p.first.sequence_number,...p.parts,...p.evidence})))
    }
    const stats = distribution(rows.map(r=>r.data))
    const phases = distribution(verified.map(r=>({
        ...r.path.parts,...r.path.evidence,tail:r.data.tail,presentation:r.data.presentation,
    })))
    const groups = Object.groupBy(verified,r => r.path.evidence.priorAfterBegin == null ? 'unknown'
        : r.path.evidence.priorAfterBegin ? 'previousAfterBegin' : 'previousBeforeBegin')
    const timing = Object.fromEntries(Object.entries(groups).map(([key,batch]) => [key,{
        n:batch.length, rendererAlreadyActive:batch.filter(r => r.path.evidence.rendererActiveAfterPrevious < 0).length,
        vizAlreadyActive:batch.filter(r => r.path.evidence.activeAfterPrevious < 0).length,
        ...distribution(batch.map(r => ({toAggregate:r.path.parts.toAggregate,
            toReady:r.path.parts.toReady, tail:r.data.tail, presentation:r.data.presentation}))),
    }]))
    console.log(JSON.stringify({pins,mode,gap,hold,sent:samples,...counts,captures:snapshot.captures,shared,stats,phases,timing}))
    assert.ok(requests.length && draws.length && counts.blink)
    if (detailed) assert.ok(paths.length,'no unique complete Chromium paths')
    assert.deepEqual(draws.at(-1).to,requests.at(-1).to)
}

async function run(browser, pins, mode) {
    assert.ok(['normal','poll','no-pins','stamp','quiet','no-flash-clock','no-hatch-clock','neither-clock','no-ink','ink-on-motion'].includes(mode))
    const page = await browser.newPage({viewport:{width:1440,height:900}})
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', e => { if (e.type()==='error' && /draw error|advance error/.test(e.text())) errors.push(e.text()) })
    await page.route('**/*',async route => {
        const url = new URL(route.request().url())
        if (url.origin !== origin) return route.abort()
        if (url.pathname !== '/assets/js/app.js') return route.continue()
        const response = await route.fetch()
        await route.fulfill({response,body:tap(await response.text(),mode)})
    })
    await page.addInitScript(()=>window.addEventListener('pointermove',e=>window.handInput?.(e),true))
    await page.goto(origin+'/shell?perf=trace',{waitUntil:'domcontentloaded'})
    await page.waitForFunction(()=>window.handTurtle && window.__probe)
    const source = fixture+Array.from({length:pins},(_,i)=>`let P${i}=(${-150+10*(i%30)},${-80-6*Math.floor(i/30)},0)`).join('\n')
    await pasteEditor(page.locator('#lefthird .cm-content:visible'), source, {native:true})
    await page.waitForFunction(name=>__probe.read().ambients?.some(f=>f.name===name),pins?'P'+(pins-1):'B',{timeout:90000})
    await sleep(800)
    await page.evaluate(()=>__probe.fit({}))
    await sleep(950)
    const points = await page.evaluate(n=>Array.from({length:n+1},(_,i)=>{
        const phi = 2.6*i/n
        return __probe.project([60*Math.sin(phi),60*Math.cos(phi),0])
    }), samples)
    await page.mouse.move(points[0].x,points[0].y)
    await page.mouse.down()
    await sleep(250)
    assert.equal(await page.evaluate(()=>handTurtle._handle?.grabbed?.frame?.name),'A')
    const cdp = await page.context().newCDPSession(page)
    const folder = mkdtempSync(join(tmpdir(),'dojo-hand-'))
    if (process.env.CPU) {
        await cdp.send('Profiler.enable')
        await cdp.send('Profiler.setSamplingInterval',{interval:200})
    }
    const path = join(folder,'trace.json.gz')
    const categories = ['devtools.timeline','blink.user_timing']
    if (process.env.PIPELINE) categories.push('cc','viz','benchmark','gpu','input','latencyInfo','disabled-by-default-devtools.timeline.frame')
    let events, snapshot
    try {
        const {result} = await saveTimeline(cdp,path,categories,()=>drive(page,cdp,points,mode),{format:'json'})
        snapshot = result
        const trace = gunzipSync(readFileSync(path)).toString()
        events = parseTrace(trace)
    } finally { rmSync(folder,{recursive:true,force:true}) }
    await page.mouse.up()
    await page.close()
    assert.deepEqual(errors,[])
    if (process.env.SAVE) writeFileSync(process.env.SAVE,JSON.stringify({events,snapshot,pins,mode}),{flag:'wx',mode:0o600})
    report(events,snapshot,pins,mode)
}

async function drive(page,cdp,points,mode) {
    const read = await page.evaluateHandle(install,mode)
    if (process.env.CPU) await cdp.send('Profiler.start')
    const clock = readClockSample()
    const moves = [], start = performance.now()
    for (const [i,{x,y}] of points.slice(1).entries()) {
        await sleep(Math.max(0,start+i*gap-performance.now()))
        moves.push(cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'left',buttons:1}))
    }
    await Promise.all(moves)
    if (process.env.CPU) {
        const {profile} = await cdp.send('Profiler.stop')
        const hits = new Map()
        for (const {callFrame:f,hitCount} of profile.nodes) {
            const name = f.functionName || f.lineNumber+1
            hits.set(name,(hits.get(name)??0)+hitCount)
        }
        console.log({ticks:profile.samples.length, top:[...hits].sort((a,b)=>b[1]-a[1]).slice(0,25)})
    }
    await sleep(hold)
    const snapshot = await read.evaluate(fn=>fn())
    const after = readClockSample()
    const world = await page.evaluate(()=>__probe.read().ambients.filter(f=>f.name==='A' || f.name==='B').map(f=>[f.name,f.world.pos]))
    const {A,B} = Object.fromEntries(world)
    assert.ok(Math.abs(A[0]-B[1]) < 1e-5 && Math.abs(Math.hypot(...A)-60)<1e-5 && A[1]<0)
    console.log({cpuMHz:[clock.cpuMhz,after.cpuMhz],gpuMHz:[clock.gpuMhz,after.gpuMhz]})
    return snapshot
}

const browser = await launchProfileBrowser(chromium,{software})
try {
    const {backend,product} = await verifyHardwareBackend(await browser.newBrowserCDPSession(),{software})
    console.log(product,backend.renderer)
    for (const n of (process.env.COUNTS ?? '0,200').split(',').map(Number))
        for (const mode of (process.env.MODES ?? 'normal').split(',')) await run(browser,n,mode)
} finally { await browser.close() }
