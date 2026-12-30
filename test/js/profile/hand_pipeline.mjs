const one = xs => xs?.length === 1 ? xs[0] : undefined
const inside = (e, t) => e.ts <= t && t <= e.ts + e.dur
const main = e => e.args?.main_frame_pipeline
const graphics = e => e.args?.chrome_graphics_pipeline
const end = e => e.ts+e.dur
const nested = (outer, inner) => outer.pid === inner.pid && outer.tid === inner.tid &&
    outer.ts <= inner.ts && end(inner) <= end(outer)
const divide = (times) => {
    let previous
    const parts = {}
    for (const [name,t] of Object.entries(times)) {
        if (!Number.isFinite(t) || t < previous) return null
        if (previous != null) parts[name] = (t-previous)/1000
        previous = t
    }
    return parts
}
const sameFrame = (a, b) => a?.source_id != null && a.sequence_number != null &&
    a.source_id === b?.source_id && a.sequence_number === b.sequence_number
const id = x => typeof x === 'string' && x !== '' || Number.isSafeInteger(x)

export const parseTrace = text => JSON.parse(text, (_,value,context) =>
    typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)
        ? context.source : value).traceEvents

function animations(thread) {
    const spans = [], open = new Map()
    for (const e of thread.filter(e => e.name === 'AnimationFrame').sort((a,b) => a.ts-b.ts)) {
        const key = e.id2?.local
        if (key == null) continue
        if (e.ph === 'b') open.set(key, e)
        if (e.ph === 'e' && open.has(key)) {
            const start = open.get(key)
            spans.push({ts:start.ts, dur:e.ts-start.ts, args:start.args})
            open.delete(key)
        }
    }
    return spans
}

function displayTurn(events) {
    const slices = name => events.filter(e => e.ph === 'X' && e.name === name)
    const renderer = slices('Scheduler::BeginFrame')
    const viz = slices('DisplayScheduler::BeginFrame')
    const settings = slices('Using new deadline')
    const deadlines = slices('DisplayScheduler::OnBeginFrameDeadline')
    return (begin,agg,latch,prev) => {
        const args = one(renderer.filter(e => nested(begin,e)))?.args.args
        if (!args || args.frame_time_us == null || args.sequence_number !== graphics(begin).frame_sequence) return {}
        const turn = one(viz.filter(e => e.pid === agg.pid && e.tid === agg.tid &&
            sameFrame(e.args.args,args) && e.args.args.frame_time_us === args.frame_time_us))
        if (!turn) return {}
        const initial = one(settings.filter(e => nested(turn,e)))
        const current = one(deadlines.filter(e => nested(e,agg)))
        if (!current || current.ts < turn.ts) return {}
        const skipped = prev && deadlines.some(e => nested(e,prev) && e.ts >= turn.ts && e.ts < current.ts)
        const update = one(settings.filter(e => nested(latch,e)))
        return {
            initialMode:initial?.args.deadline_mode,
            activationMode:update?.args.deadline_mode,
            turnBeforeVizReady:(end(latch)-turn.ts)/1000,
            turnToAggregation:(agg.ts-turn.ts)/1000,
            priorAfterBegin:prev ? +skipped : undefined,
        }
    }
}
function pipeline(events, mark) {
    const renderer = events.filter(e => e.pid === mark.pid)
    const turn = displayTurn(events)
    const steps = Map.groupBy(renderer.filter(e => main(e)), e => main(e).main_frame_id)
    const reports = renderer.filter(e => e.ph === 'b' && e.name === 'PipelineReporter' &&
        e.args.frame_reporter && !e.args.frame_reporter.frame_type)
    const tiles = Map.groupBy(renderer.filter(e => e.name === 'RasterTask' && e.ph === 'X'),
        e => e.args.tileData?.sourceFrameNumber)
    const sources = renderer.filter(e => e.name === 'ActivateLayerTree' && e.ph === 'I')
    const g = Map.groupBy(events.filter(e => e.ph === 'X' && graphics(e)), e => graphics(e).step)
    const byStep = step => g.get('STEP_'+step) ?? []
    const aggregates = byStep('SURFACE_AGGREGATION').sort((a,b) => a.ts-b.ts)
    const swaps = byStep('BUFFER_SWAP_POST_SUBMIT')
    const swapRequests = byStep('SEND_BUFFER_SWAP')
    const received = Map.groupBy(byStep('RECEIVE_COMPOSITOR_FRAME'),e=>graphics(e).surface_frame_trace_id)
    const activations = events.filter(e => e.name === 'Surface::ActivateFrame' && e.ph === 'X')
    const pending = (pid,at) => swapRequests.filter(e => e.pid === pid && e.ts < at &&
        one(finishes.get(graphics(e).display_trace_id))?.ts > at).length
    const finishes = Map.groupBy(byStep('FINISH_BUFFER_SWAP'), e => graphics(e).display_trace_id)
    const begins = renderer.filter(e => e.tid === mark.tid && main(e)?.step === 'BEGIN_MAIN_FRAME')

    return (span, feedback, at) => {
        const origin = span.args.animation_frame_timing_info?.begin_frame_id
        const begin = one(begins.filter(e => inside(e,at)))
        const token = begin && main(begin).main_frame_id
        if (!id(token) || !one(steps.get(token).filter(e => main(e).step === 'BEGIN_MAIN_FRAME'))) return 'main'
        const step = name => one(steps.get(token).filter(e => main(e).step === name))
        const sent = step('SEND_BEGIN_MAIN_FRAME'), commit = step('COMMIT_ON_IMPL')
        const ready = step('READY_TO_ACTIVATE'), active = step('ACTIVATE')
        const draw = one(steps.get(token).filter(e => main(e).step === 'DRAW' && main(e).last_begin_frame_id_during_first_draw))
        if (!sent || !sameFrame(origin,main(sent).begin_frame_id)) return 'begin'
        const report = one(reports.filter(e => {
            const f = e.args.frame_reporter
            return f.frame_source === origin.source_id && f.frame_sequence === origin.sequence_number
        }))?.args.frame_reporter
        if (!report || report.state !== 'STATE_PRESENTED_ALL') return report?.state ?? 'report'
        if (!commit || !active || !draw) return 'activation'
        if (!ready) return 'ambiguousReady'
        const first = main(draw).last_begin_frame_id_during_first_draw
        if (first.source_id !== origin.source_id || first.sequence_number < origin.sequence_number ||
            !sameFrame(first,feedback.args.begin_frame_id)) return 'firstDraw'
        const submit = one(byStep('SUBMIT_COMPOSITOR_FRAME').filter(e => nested(draw,e)))
        const surface = submit && graphics(submit).surface_frame_trace_id
        const display = report.display_trace_id
        if (!id(surface) || !id(display)) return 'identity'
        const beginSurface = one(byStep('RECEIVE_BEGIN_FRAME').filter(e => e.pid === draw.pid &&
            graphics(e).frame_sequence === first.sequence_number && graphics(e).surface_frame_trace_id === surface))
        if (!beginSurface) return 'surfaceOrigin'
        const receive = one(received.get(surface))
        const agg = one(aggregates.filter(e => graphics(e).display_trace_id === display))
        const uses = aggregates.filter(e => graphics(e).aggregated_surface_frame_trace_ids?.includes(surface))
        if (!receive || !agg || uses[0] !== agg || receive.pid !== agg.pid) return 'aggregation'
        const sink = graphics(receive).frame_sink_id
        const latch = sink && one(activations.filter(e => nested(receive,e) &&
            e.args.SurfaceId?.startsWith(`SurfaceId(FrameSinkId(${sink.frame_sink_client_id}, ${sink.frame_sink_id}),`)))
        if (!latch) return 'surface'
        const send = one(swapRequests.filter(e => graphics(e).display_trace_id === display))
        const swap = one(swaps.filter(e => graphics(e).display_trace_id === display))
        const finish = one(finishes.get(display))
        if (!send || !swap || !finish || [send,swap,finish].some(e => e.pid !== agg.pid)) return 'swap'
        const parts = divide({
            at, toCommit:commit.ts, commit:end(commit), toReady:ready.ts, readyWait:active.ts,
            activate:end(active), drawWait:draw.ts, toSubmit:submit.ts, transport:receive.ts,
            vizActivate:end(latch), toAggregate:agg.ts, compose:send.ts, toPost:swap.ts, toFeedback:feedback.ts,
        })
        if (!parts || finish.ts < swap.ts || end(latch) < receive.ts) return 'order'
        const layer = one(sources.filter(e => e.tid === active.tid && inside(active,e.ts) &&
            e.args.layerTreeId === report.layer_tree_host_id))
        const tasks = layer && layer.args.frameId != null && !sources.some(e =>
            e.args.frameId === layer.args.frameId && e.args.layerTreeId !== report.layer_tree_host_id)
            ? tiles.get(layer.args.frameId) ?? [] : null
        const companion = one(graphics(agg).aggregated_surface_frame_trace_ids.filter(x => x !== surface))
        const prev = id(companion) && aggregates.findLast(e => e.pid === agg.pid && e.tid === agg.tid &&
            e.ts < agg.ts && graphics(e).aggregated_surface_frame_trace_ids?.includes(companion))
        const earlier = prev && one(graphics(prev).aggregated_surface_frame_trace_ids.filter(x => x !== companion))
        const prior = id(earlier) && one(received.get(earlier))
        const earlierSink = prior && graphics(prior).frame_sink_id
        const previous = earlierSink && earlierSink.frame_sink_id === sink.frame_sink_id &&
            earlierSink?.frame_sink_client_id === sink.frame_sink_client_id ? prev.ts : NaN
        return {
            display, surface, parts, token, origin, first,
            evidence: {
                ticks:first.sequence_number-origin.sequence_number,
                ...turn(beginSurface,agg,latch,Number.isFinite(previous) && prev),
                tasks:tasks?.length,
                tileWork:tasks?.reduce((n,e) => n+e.dur,0)/1000,
                rasterBeforeReady:tasks?.filter(e => e.ts < ready.ts && end(e) > commit.ts).length,
                uses:uses.length,
                pendingAtSubmit:pending(agg.pid,submit.ts),
                pendingAtActive:pending(agg.pid,end(latch)),
                pendingAtAggregate:pending(agg.pid,agg.ts),
                activeAfterPrevious:(end(latch)-previous)/1000,
                rendererActiveAfterPrevious:(end(active)-previous)/1000,
                aggregateGap:(agg.ts-previous)/1000,
                finishMinusFeedback:(finish.ts-feedback.ts)/1000,
            },
        }
    }
}

export function followHand(events,{inputs,requests,draws,start,frames=[]}, detailed=false) {
    const mark = one(events.filter(e => e.name === 'hand-start'))
    if (!mark) throw Error('Need one hand-start clock anchor')
    const traceTime = t => mark.ts+(t-start)*1000
    const thread = events.filter(e => e.pid === mark.pid && e.tid === mark.tid)
    const spans = animations(thread)
    const ids = Map.groupBy(spans, s => s.args.id)
    const presentations = Map.groupBy(thread.filter(e => e.name === 'AnimationFrame::Presentation'), e => e.args.id)
    const join = detailed && pipeline(events,mark)
    const rows = draws.map(d => {
        const event = inputs[d.input]
        if (!event) throw Error('no captured pointer event for this draw')
        const data = {queue:event.dispatch-event.stamp, toAccept:d.at-event.dispatch, wait:d.begin-d.at,
            advance:d.advance, render:d.render, pins:d.pins, cues:d.cues, frame:d.end-d.begin,
            owners:d.owners, events:d.events, sheetOnly:d.sheetOnly, views:d.views,rects:d.rects,texts:d.texts}
        const at = traceTime(d.end)
        const span = one(spans.filter(f => inside(f,at)))
        if (!span || !id(span.args.id)) return {data,status:'animation'}
        const key = span.args.id
        if (!one(ids.get(key))) return {data,status:'repeatAnimation'}
        const matches = presentations.get(key)
        if (!matches?.length) return {data,status:'missing'}
        const feedback = one(matches)
        if (!feedback) return {data,status:'repeatFeedback'}
        const end = span.ts+span.dur
        if (feedback.ts < end) return {data,status:'early'}
        Object.assign(data,{afterCues:(end-at)/1000, feedback:(feedback.ts-end)/1000,
            tail:(feedback.ts-at)/1000, presentation:(feedback.ts-traceTime(event.stamp))/1000})
        const path = join && join(span,feedback,at)
        return {data, at, ts:feedback.ts, key, status:typeof path === 'string' ? path : 'matched',
            path:typeof path === 'object' ? path : undefined}
    })
    const linked = rows.filter(r => r.ts != null)
    const groups = Map.groupBy(linked,r=>r.ts)
    const displays = Map.groupBy(rows.filter(r=>r.path),r=>r.path.display)
    for (const group of displays.values()) if (group.length > 1)
        for (const row of group) row.status = 'sharedDisplay'
    for (const group of groups.values()) if (group.length > 1)
        for (const row of group) row.status = 'sharedTimestamp'
    const paths = rows.filter(r => r.status === 'matched' && r.path).map(r=>r.path)
    const shared = [...groups.values()].filter(g=>g.length > 1).map(group => ({
        count:group.length, oldest:group[0].data.tail, newest:group.at(-1).data.tail,
    }))
    const during = frames.filter(f => f.at >= inputs[0]?.dispatch && f.at <= draws.at(-1)?.end)
    const after = frames.filter(f => f.at > draws.at(-1)?.end)
    const reasons = fs => Object.fromEntries(Object.entries(Object.groupBy(fs,f=>f.reasons ?? 'unknown'))
        .map(([k,v])=>[k||'none',v.length]))
    const counts = {
        delivered:inputs.length, samples:inputs.reduce((n,e)=>n+e.samples,0), accepted:requests.length,
        drawn:draws.length, coalescedBeforeDraw:requests.length-draws.length, callbacks:during.length,
        keptWithFlash:during.filter(f=>f.keep && f.flash).length,
        reasons:reasons(during), afterLastDraw:reasons(after),
        blink:linked.length, timestamps:groups.size, displays:displays.size, verified:paths.length,
        status:Object.fromEntries(Object.entries(Object.groupBy(rows,r=>r.status)).map(([k,v])=>[k,v.length])),
    }
    return {rows,counts,paths,shared}
}
