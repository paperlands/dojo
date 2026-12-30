import test from 'node:test'
import assert from 'node:assert/strict'
import { createCapture } from '../../../assets/js/turtling/profile/capture.js'
import { startObservatory } from '../../../assets/js/turtling/profile/observatory.js'
import { experience } from '../../../assets/js/turtling/profile/world_flow.js'
import { inspectCapture, needsInventory } from '../../../assets/js/turtling/profile/observatory_report.js'
import { captureFrames } from '../../../assets/js/turtling/profile/trace_spans.js'
import { wakeSummary } from '../../../assets/js/turtling/profile/wake.js'
import { drawing } from './force_journey.mjs'

function example(t) {
    const scheduler = { root:{} }
    const trace = startObservatory({ scheduler },{ local:true })
    t.after(trace.stop)
    const input = experience(scheduler)
    const view = { status:'ready' }
    const draw = (id,reasons,held={}) => {
        const requests = input.arrivals()
        input.view(id,null,false,view,view,input.cursor())
        input.cadence(id,requests,reasons,held)
    }
    input.requestDraw('controls')
    input.requestDraw('controls')
    input.requestDraw({ target:'not evidence' })
    draw(8,{ controls:true, recording:true },{ flash:true })
    draw(9,{ fade:true },{ reflection:'later' })
    draw(10,{},{ alarm:300, reflection:'later' })
    input.requestDraw('alarm')
    draw(11,{},{ capture:true })
    return { ...trace.read(), rendering:{ recent:[
        { id:8,duration:100 }, { id:9,duration:5 }, { id:10,duration:3 }, { id:11,duration:17 },
    ] } }
}

test('demand, coalesced arrivals, deadlines and captures are different observations', t => {
    const data = example(t)
    const { decisions, groups, combined, received, pending, arrivals, unknown } = wakeSummary(data)
    assert.equal(unknown,0)
    assert.equal(received,2)
    assert.equal(combined,1)
    assert.deepEqual(Object.fromEntries(arrivals),{ controls:2,other:1,alarm:1 })
    assert.equal(pending.get('future reflection'),2)
    assert.equal(pending.get('flash without fade'),1)
    assert.deepEqual(decisions.map(e=>e.status),['again','again','park','capture'])
    assert.ok(Object.isFrozen(decisions[0].arrivals))
    assert.ok(Object.isFrozen(decisions[0].reasons))
    assert.deepEqual(groups.get('controls+recording'),{decisions:1,next:1,compared:1,same:1,timed:1,ms:5})
    assert.equal(groups.get('fade').ms,3)
    assert.equal(groups.get('park').next,0)
    assert.deepEqual(data.gaps,[])
    const report = inspectCapture(data,'wake')
    assert.match(report,/v10 .*alarm in 300ms/)
    assert.equal(report,inspectCapture(JSON.parse(JSON.stringify(data)),'journey wake'))
    assert.doesNotMatch(report,/not evidence/)
})

test('wake distinguishes proving a wait from reusing it and counts only the successful pulses', t => {
    const { view, scheduler, actor, trace, dispose } = drawing('let P\nwait 12', { local:true })
    t.after(dispose)
    view.flush()
    view.advance(0)
    assert.ok(view.advanceWait(10))
    assert.ok(view.advanceWait(20))
    actor.resumeAt = 50
    assert.ok(view.advanceWait(40))
    assert.equal(view.advanceWait(50), false)
    const data = trace.read()
    const { clocks } = wakeSummary(data)
    const n = scheduler.registry.size
    assert.deepEqual(clocks.map(e => [e.dueMs, e.checked]), [[12000,n], [12000,0], [50,n]])
    assert.match(inspectCapture(data, 'wake'), new RegExp('built 2 · reused 1 · registry entries read ' + (2*n)))
})
test('a clock pulse is not a draw, and the next later draw is not charged to it', t => {
    const scheduler = { root:{} }
    const trace = startObservatory({ scheduler }, { local:true })
    t.after(trace.stop)
    const input = experience(scheduler)
    input.cadence(4,undefined,{ walk:true },{})
    input.waitClock(0,16,32)
    input.view(5,null,false,null,{ status:'ready' },trace.read().total)
    input.cadence(5,undefined,{}, {})
    const data = trace.read()
    const result = wakeSummary(data)
    assert.equal(result.clocks.length,1)
    assert.equal(result.unknown,0)
    assert.equal(result.groups.get('walk').next,0)
    assert.match(inspectCapture(data,'wake'),/Clock only +1 pulse without/)
    const clocks = { ...data, events:result.clocks }
    assert.match(inspectCapture(clocks,'wake'),/next turn 32.0 ms/)
    assert.match(inspectCapture(clocks,'wake'),/No draw decisions in this window/)
})
test('an older timing window, an eviction or an ambiguous render cannot pay a newer bill', t => {
    const data = example(t)
    const missing = data.events.filter(e=>e.roles?.to?.render !== 'v9')
    assert.equal(wakeSummary({...data,events:missing}).unknown,1)
    const short = wakeSummary({...data,events:data.events.slice(0,2)})
    assert.equal(short.unknown,1)
    assert.equal(short.groups.get('controls+recording').timed,0)
    const recent = [...data.rendering.recent,{ id:9,duration:5000 }]
    const group = wakeSummary({...data,rendering:{recent}}).groups.get('controls+recording')
    assert.equal(group.next,1)
    assert.equal(group.timed,0)
    assert.match(inspectCapture({...data,events:[]},'wake'),/No frame decisions/)
})

test('identical cadence counts can hide a different obligation; timing alone is not a different reason', t => {
    const before = example(t)
    const after = JSON.parse(JSON.stringify(before))
    const draws = after.events.filter(e => e.stage === 'cadence')
    draws[2].alarm += 8
    assert.match(inspectCapture(after,'diff',before), /Same retained work shape/)
    draws[1].reasons = ['cue']
    assert.match(inspectCapture(after,'diff',before), /First work difference/)
})
test('an event question needs no inventory; a world and a comparison still do', () => {
    for (const k of ['wake','timeline view','event #1','journey wake','upstream v3','profile','hot','flow h1'])
        assert.equal(needsInventory(k),false,k)
    for (const k of ['why A','diff','memory','wakeful','']) assert.equal(needsInventory(k),true,k)
})

test('unchanged frozen rings are shared until an event, gap, draw or stop changes the cut', () => {
    const trace = createCapture({capacity:1})
    trace.emit({stage:'first'})
    const first = trace.read()
    assert.equal(first,trace.read())
    trace.gap('missing')
    const incomplete = trace.read()
    assert.deepEqual(incomplete.gaps,['missing'])
    assert.deepEqual(first.gaps,[])
    trace.emit({stage:'later'})
    const last = trace.read()
    assert.equal(last.events[0].stage,'later')
    assert.equal(first.events[0].stage,'first')
    assert.equal(last.dropped,1)
    trace.stop()
    assert.equal(trace.read().active,false)
    assert.equal(last.active,true)
    const world = { _frameSeq:0,onFrame(){ this._frameSeq++ } }
    const frames = captureFrames(world)
    world.onFrame()
    const prior = frames.read()
    assert.equal(frames.read(),prior)
    world.onFrame()
    assert.equal(frames.read().recent[0].id,2)
    assert.equal(prior.recent[0].id,1)
    frames.stop()
})
