import test from 'node:test'
import assert from 'node:assert/strict'
import { followHand, parseTrace } from './hand_pipeline.mjs'

function visit() {
    const events = []
    function event(name, ts, dur, args = {}, tid = 1, pid = 1, ph = 'X') {
        const e = {name,ts,dur,args,tid,pid,ph,id2:{local:'lane'}}
        events.push(e)
        return e
    }
    const origin = {source_id:7,sequence_number:10}
    const first = {source_id:7,sequence_number:11}
    const token = '9223372036854775801'
    const surface = '9223372036854775802'
    const display = '9223372036854775803'
    const main = (step,ts,dur,rest={},tid=2) => event(step,ts,dur,
        {main_frame_pipeline:{step,main_frame_id:token,...rest}},tid)
    const graphics = (step,ts,dur,data,tid=3,pid=2) => event('Graphics.Pipeline',ts,dur,
        {chrome_graphics_pipeline:{step:'STEP_'+step,...data}},tid,pid)
    const animation = (id,from) => {
        const args = {id,animation_frame_timing_info:{begin_frame_id:origin}}
        event('AnimationFrame',from,0,args,1,1,'b')
        event('AnimationFrame',from+3000,0,{},1,1,'e')
        return event('AnimationFrame::Presentation',25000,0,{id,begin_frame_id:first},1,1,'n')
    }
    event('hand-start',0,0)
    const feedback = animation('blink',1000)
    const reporter = {frame_source:7,frame_sequence:10,state:'STATE_PRESENTED_ALL',layer_tree_host_id:3,
        display_trace_id:display,surface_frame_trace_id:'different'}
    event('PipelineReporter',1000,0,{frame_reporter:reporter},2,1,'b')
    event('PipelineReporter',1000,0,{frame_reporter:{...reporter,frame_type:'FORKED',display_trace_id:'fork'}},2,1,'b')
    main('SEND_BEGIN_MAIN_FRAME',900,0,{begin_frame_id:origin})
    main('BEGIN_MAIN_FRAME',1100,3000,{},1)
    main('COMMIT_ON_IMPL',4300,100)
    const ready = main('READY_TO_ACTIVATE',5100,0)
    main('ACTIVATE',5200,100)
    event('ActivateLayerTree',5250,0,{layerTreeId:3,frameId:70},2,1,'I')
    event('RasterTask',4500,200,{tileData:{sourceFrameNumber:70}},4)
    event('RasterTask',4550,1000,{tileData:{sourceFrameNumber:100}},5)
    main('DRAW',8000,900,{last_begin_frame_id_during_first_draw:first})
    main('DRAW',19800,500)
    const s = {surface_frame_trace_id:surface}, d = {display_trace_id:display}
    const args = {source_id:0,sequence_number:11,frame_time_us:6800}
    graphics('RECEIVE_BEGIN_FRAME',7000,300,{...s,frame_sequence:11},2,1)
    event('Scheduler::BeginFrame',7100,50,{args},2)
    event('DisplayScheduler::BeginFrame',7060,100,{args},3,2)
    event('Using new deadline',7070,10,{deadline_mode:0},3,2)
    const sink = {frame_sink_id:{frame_sink_client_id:6,frame_sink_id:3}}
    graphics('RECEIVE_COMPOSITOR_FRAME',5000,100,{...sink,surface_frame_trace_id:'prior'})
    event('DisplayScheduler::OnBeginFrameDeadline',7200,500,{},3,2)
    graphics('SURFACE_AGGREGATION',7300,100,{display_trace_id:'old',aggregated_surface_frame_trace_ids:['prior','other']})
    graphics('SUBMIT_COMPOSITOR_FRAME',8500,100,s,2,1)
    graphics('RECEIVE_COMPOSITOR_FRAME',9000,500,{...s,...sink})
    const latch = event('Surface::ActivateFrame',9100,100,{SurfaceId:'SurfaceId(FrameSinkId(6, 3), local)'},3,2)
    event('DisplayScheduler::OnBeginFrameDeadline',19900,500,{},3,2)
    const aggregate = graphics('SURFACE_AGGREGATION',20000,100,{...d,aggregated_surface_frame_trace_ids:[surface,'other']})
    graphics('SEND_BUFFER_SWAP',21000,200,d)
    graphics('BUFFER_SWAP_POST_SUBMIT',22200,2800,d,6)
    const finish = graphics('FINISH_BUFFER_SWAP',25010,5,d,6)
    const snapshot = {start:0,inputs:[{stamp:0,dispatch:1,samples:2}],requests:[{},{}],
        draws:[{input:0,at:1.5,begin:2,end:3}]}
    const follow = () => followHand(events,snapshot,true)
    return {events,follow,feedback,reporter,ready,aggregate,latch,finish,animation,snapshot}
}

test('adjacent 64-bit tokens survive JSON decoding without becoming the same surface', () => {
    assert.deepEqual(parseTrace('{"traceEvents":[9223372036854775801,9223372036854775802,42]}'),
        ['9223372036854775801','9223372036854775802',42])
})

test('a later first draw joins by surface membership, not the originating frame or the fork', () => {
    const {paths,counts} = visit().follow()
    assert.equal(counts.verified,1)
    assert.equal(counts.coalescedBeforeDraw,1)
    const [{evidence,parts}] = paths
    assert.equal(evidence.ticks,1)
    assert.equal(evidence.tasks,1)
    assert.equal(evidence.priorAfterBegin,1)
    assert.equal(evidence.rendererActiveAfterPrevious,-2)
    assert.equal(evidence.activeAfterPrevious,1.9)
    assert.equal(parts.toAggregate,10.8)
    assert.ok(Math.abs(Object.values(parts).reduce((a,b)=>a+b)-22)<1e-9)
})

for (const [reason,change] of [
    ['STATE_DROPPED',v=>v.reporter.state='STATE_DROPPED'],
    ['firstDraw',v=>v.feedback.args.begin_frame_id={source_id:7,sequence_number:10}],
    ['aggregation',v=>v.aggregate.args.chrome_graphics_pipeline.aggregated_surface_frame_trace_ids=['other']],
    ['surface',v=>v.latch.tid=4],
    ['swap',v=>v.finish.args.chrome_graphics_pipeline.display_trace_id='other'],
    ['ambiguousReady',v=>v.events.push(v.ready)],
    ['order',v=>v.ready.ts=2000],
    ['missing',v=>v.events.splice(v.events.indexOf(v.feedback),1)],
    ['repeatFeedback',v=>v.events.push(v.feedback)],
]) test('do not infer a complete path from time proximity: '+reason, () => {
    const v = visit()
    change(v)
    const {counts,paths} = v.follow()
    assert.equal(counts.status[reason],1)
    assert.equal(paths.length,0)
})

test('two callbacks at one feedback timestamp are not two distinct images', () => {
    const v = visit()
    v.animation('second',12000)
    v.snapshot.draws.push({input:0,at:11,begin:13,end:14})
    const {counts,shared,paths} = v.follow()
    assert.equal(counts.timestamps,1)
    assert.equal(counts.status.sharedTimestamp,2)
    assert.deepEqual(shared,[{count:2,oldest:22,newest:11}])
    assert.equal(paths.length,0)
})
