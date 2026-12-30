import { captureConditions, createSourceSnapshot, runTrial } from '../../../assets/js/turtling/trial_reading.js'
import { directVisits, encounterOrder, instantSlice, stepEncounter } from '../../../assets/js/turtling/witness.js'
import { reading, strideSource } from './turn-watch.mjs'

export function strides(delay) {
    const source=strideSource(delay)
    const trial=runTrial(createSourceSnapshot(source),captureConditions().conditions,{witness:true,terms:true})
    const {witness}=trial
    if(trial.extent!=='finished' || !witness || witness.filtered || witness.truncated)
        throw Error('This reading needs the complete walk.')
    const definition=witness.sightings.find(r=>r.nodeType==='Define' && r.nodeValue==='stride')
    const calls=witness.sightings.filter(r=>r.invocation && r.nodeValue==='stride')
    const events=[]
    function keep(stage,line,n,clock,position,rotation) {
        if(!Number.isFinite(clock.atMs) || !Number.isInteger(clock.seq) || !position || !rotation)
            throw Error('Missing occasion.')
        events.push(Object.freeze({stage,line,seq:clock.seq,atMs:clock.atMs,...reading(n,position,rotation)}))
    }
    for(const call of calls){
        const n=call.vars.n
        keep('call',call.line,n,call,call.position,call.rotation)
        for(const row of directVisits(witness,call.invocation)){
            if(row.displaced) throw Error('The walk was interrupted.')
            keep(row.nodeValue,row.line,n,row,row.endPosition,row.endRotation)
        }
        const end=call.returnPose
        if(!end) throw Error('Stride has not returned.')
        keep('return',definition.endLine,n,end,end.position,end.rotation)
    }
    const order=encounterOrder(events)
    const stages=delay===null ? ['call','fw','rt','return'] : ['call','fw','wait','rt','return']
    if(order.size!==8*stages.length || events.some((e,i)=>e.stage!==stages[i%stages.length] ||
        e.n!==1+Math.floor(i/stages.length) || order.rankOf(i)!==i))
        throw Error('Unexpected order of stride visits.')
    Object.freeze(events)

    function focus(n,stage){
        const index=events.findIndex(e=>e.n===n && e.stage===stage)
        if(index<0)throw Error('No such occasion.')
        const slice=instantSlice(events,index)
        const later=(slice?.last ?? index)+1
        return {
            event:events[index], slice, rows:events.filter(e=>e.stage===stage),
            instant:events.slice(slice?.first??index,later),
            before:events[stepEncounter(events,index,-1)?.index],
            after:events[stepEncounter(events,index,1)?.index],
            later:later<order.size ? events[order.index(later)] : null,
        }
    }
    return {source,events,stages,focus}
}
