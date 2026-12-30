import { captureConditions, createSourceSnapshot, runTrial } from '../../../assets/js/turtling/trial_reading.js'
import { visitEdges } from '../../../assets/js/turtling/witness.js'
import { headingOf } from '../../../assets/js/turtling/laws/relations.js'

const lap=`def lap side spin do
  rt (90 - 90*side)
  fw 1
  lt (90*spin)
  fw 2
  rt (90*spin)
  fw 4
  rt (90*spin)
  fw 4
  rt (90*spin)
  fw 4
  rt (90*spin)
  fw 2
  lt (90*spin)
  fw 1
  rt (90 + 90*side)
end`
const steps={A:'-1 1',B:'1 1',a:'-1 -1',b:'1 -1'}

export function journey(word,split=false){
    if(!/^[ABab]{1,8}$/.test(word)) throw Error('Choose one to eight laps.')
    const body=split ? lap.replaceAll('fw 4','fw 2\n  fw 2') : lap
    const source=[body,...Array.from(word,k=>'lap '+steps[k])].join('\n')
    const trial=runTrial(createSourceSnapshot(source),captureConditions().conditions,{witness:true,terms:true})
    const {witness}=trial
    if(trial.extent!=='finished'||!witness||witness.truncated||witness.filtered)
        throw Error('A complete walk is needed.')
    const edges=[], exits=[], crossings=[], returns=[]
    let length=0
    for(const row of witness.sightings){
        if(row.displaced) throw Error('The thread broke.')
        if(row.invocation){
            const pose=row.returnPose
            if(!pose || pose.position.some(x=>x!==0) || headingOf(pose.rotation)!==90)
                throw Error('The turtle did not return home facing east.')
            returns.push(pose)
        }
        visitEdges(row,(from,to,draw)=>{
            const [x,y,z]=from,[u,v,w]=to
            if(!draw || z || w || ![x,y,u,v].every(Number.isSafeInteger) || (x!==u && y!==v))
                throw Error('Expected a planar grid walk.')
            const edge={x,y,u,v,length,line:row.line,seq:row.seq}
            edges.push(edge)
            if(y===v && y>0){
                for(const gate of [-3,3]){
                    if(x<gate && gate<=u || u<=gate && gate<x){
                        const name=gate<0?'A':'B'
                        crossings.push({...edge,gate,key:u>x?name:name.toLowerCase(),distance:length+Math.abs(gate-x)})
                    }
                }
            }
            length+=Math.abs(u-x)+Math.abs(v-y)
        })
        if(row.nodeValue==='fw' && row.endPosition[1]>0 && Math.abs(row.endPosition[0])===3)
            exits.push(row)
    }
    if(returns.length!==word.length || crossings.length!==word.length) throw Error('Expected one gate per lap.')
    const laps=returns.map(pose=>({
        ...pose, distance:edges.find(edge=>edge.seq>pose.seq)?.length??length,
    }))
    return {source,edges,exits,crossings,returns:laps,length}
}

export const readers={
    swap:['213','132'],
    roll:['231','132'],
    four:['2314','1342'],
}

const triples=['123','132','213','231','312','321']
export const allThree=triples.flatMap(a=>triples.map(b=>[a,b]))

export const startingOrder=reader=>Array.from(reader[0],(_,i)=>i+1).join('')

export function buildReader(crossings){
    const {thread}=remember(crossings)
    if(thread.length>8)throw Error('The display has room for nine beads.')
    return ['A','B'].map(gate=>{
        const rule=Array(thread.length+1).fill(null)
        Array.from(thread).forEach((key,i)=>{
            if(key.toUpperCase()!==gate)return
            const forward=key===gate
            const source=forward?i:i+1, target=forward?i+1:i
            rule[target]=source+1
        })
        const unused=rule.map((_,i)=>i+1).filter(i=>!rule.includes(i))
        return rule.map(source=>source??unused.shift()).join('')
    })
}

export function remember(crossings,reader=readers.swap){
    const winding=[0,0], thread=[]
    let beads=startingOrder(reader)
    for(const {key} of crossings){
        const gate=key.toUpperCase(), slot=gate==='A'?0:1
        winding[slot]+=key===gate?1:-1
        const rule=reader[slot]
        beads=Array.from(rule,(source,i)=>beads[key===gate?Number(source)-1:rule.indexOf(String(i+1))]).join('')
        const last=thread.at(-1)
        if(last && last!==key && last.toUpperCase()===gate) thread.pop()
        else thread.push(key)
    }
    return {beads,winding,thread:thread.join('')}
}
