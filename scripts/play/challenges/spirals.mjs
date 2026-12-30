import { captureConditions, createSourceSnapshot, runTrial } from '../../../assets/js/turtling/trial_reading.js'
import { visitMovements } from '../../../assets/js/turtling/witness.js'
import { headingOf } from '../../../assets/js/turtling/laws/relations.js'
import { gcd } from '../../../assets/js/turtling/mafs/rational.js'

export const examples=[
    {name:'Eight steps',word:'RRRLRRRL',angle:90},
    {name:'Eleven steps',word:'RRLLRLLRRRR',angle:120},
    {name:'Square spiral',word:'RRRR',angle:90},
    {name:'Half a turn',word:'RRRL',angle:90},
    {name:'Five-point turn',word:'RRRRRRRR',angle:144},
    {name:'Growing angle · 2°',start:2},
    {name:'Growing angle · 10°',start:10},
]

export function recipe({word,angle,start}){
    if(start===2 || start===10)
        return {turns:Array.from({length:18},(_,i)=>start+20*i),stride:0,start}
    if(!/^[LR]{1,12}$/.test(word) || ![45,60,72,90,120,144].includes(angle))
        throw Error('Choose 1–12 turns and a listed angle.')
    return {turns:Array.from(word,c=>c==='L'?-angle:angle),stride:1}
}

const mod=n=>(n%360+360)%360
const phi360=[[0,1],[12,1],[36,-1],[48,-1],[60,-1],[84,1],[96,1]]

function balanced(totals){
    const p=Array(360).fill(0)
    for(const [degree,length] of totals) p[degree]=length
    for(let i=359;i>=96;i--){
        const top=p[i]
        if(top)for(const [power,c] of phi360)p[i-96+power]-=top*c
    }
    return p.every(x=>x===0)
}

export function measure({turns,stride},extra=0){
    const sums=new Map(), counts=new Map()
    let turn=0
    for(const [i,angle] of turns.entries()){
        const d=mod(turn)
        sums.set(d,(sums.get(d)??0)+1+extra+i*stride)
        counts.set(d,(counts.get(d)??0)+1)
        turn+=angle
    }
    const period=360/Number(gcd(360n,BigInt(turn)))
    const home=balanced(sums), unitHome=balanced(counts)
    function atBoundary(n,grow){
        const net=new Map()
        for(let j=0;j<n;j++){
            for(const [d,sum] of sums){
                const key=mod(d+j*turn)
                const extra=grow?j*turns.length*counts.get(d):0
                net.set(key,(net.get(key)??0)+sum+extra)
            }
        }
        return {home:balanced(net),facing:n%period===0}
    }
    return {turn,rotation:mod(turn),period,home,unitHome,sums,counts,atBoundary}
}

function sourceOf(turns,stride,extra,grow,blocks){
    const body=turns.flatMap((a,i)=>['  fw (first + '+i+'*rise)','  '+(a<0?'lt ':'rt ')+Math.abs(a)])
    const first=grow && blocks>1 ? '('+(extra+1)+' + '+turns.length+'*j)' : String(extra+1)
    const call='piece '+first+' '+stride
    const run=blocks===1 ? call :
        grow ? 'loop j in steps(0..'+(blocks-1)+','+(blocks-1)+') do\n  '+call+'\nend' :
        'loop '+blocks+' do\n  '+call+'\nend'
    return ['def piece first rise do',...body,'end',run].join('\n')
}

export function findClosures(count,angle){
    if(!Number.isInteger(count)||count<1||count>12)throw Error('Choose 1–12 steps.')
    const hits=[]
    for(let i=0;i<2**count;i++){
        const word=i.toString(2).padStart(count,'0').replaceAll('0','R').replaceAll('1','L')
        const m=measure(recipe({word,angle}))
        if(m.period===1 && m.home)hits.push({word,unit:m.unitHome})
    }
    return hits
}
export function perform(plan,{extra=0,grow=false,blocks=1}={}){
    const {turns,stride}=plan
    if(plan.start!==undefined && grow)throw Error('This walk grows its angle, not its lengths.')
    if(!Number.isInteger(extra)||extra<0||extra>12||!Number.isInteger(blocks)||blocks<1||blocks>24)
        throw Error('Outside the drawing window.')
    const source=plan.start===undefined ? sourceOf(turns,stride,extra,grow,blocks) :
        ['def piece start do','  loop i in steps(0..17,17) do','    fw '+(1+extra),
            '    rt (start + 20*i)','  end','end',
            blocks===1?'piece '+plan.start:
                'loop j in steps(0..'+(blocks-1)+','+(blocks-1)+') do\n  piece ('+plan.start+' + 360*j)\nend'].join('\n')
    const trial=runTrial(createSourceSnapshot(source),captureConditions().conditions,
        {witness:true,terms:true,maxSightings:2+blocks*(2*turns.length+2)})
    const w=trial.witness
    if(trial.extent!=='finished'||!w||w.truncated||w.filtered)throw Error('The walk is incomplete.')
    const path=[[0,0]], seams=[{point:path[0],heading:90,step:0}]
    for(const call of w.sightings.filter(r=>r.invocation)){
        const end=call.returnPose
        const moves=visitMovements(w,call.invocation).filter(r=>r.nodeValue==='fw')
        if(!end || moves.length!==turns.length || moves.some(r=>r.displaced || !r.drew))
            throw Error('Missing movement or return.')
        for(const move of moves)path.push(move.endPosition.slice(0,2))
        seams.push({point:end.position.slice(0,2),heading:headingOf(end.rotation),step:path.length-1,seq:end.seq})
    }
    if(seams.length!==blocks+1)throw Error('Missing block.')
    const sample=(skip,phase)=>path.filter((_,i)=>i%skip===phase)
    return {path,seams,source,sample}
}

export function relativeWalk(run,lag){
    const {path,seams}=run,n=path.length-1
    if(seams.length!==2 || Math.abs(seams[1].heading-seams[0].heading)>1e-7)
        throw Error('Use a single piece with its heading restored.')
    if(!Number.isInteger(lag)||lag<0||lag>=n)throw Error('Choose a cyclic offset.')
    const edges=path.slice(1).map(([x,y],i)=>[x-path[i][0],y-path[i][1]])
    const result=[[0,0]]
    for(const [i,[x,y]] of edges.entries()){
        const [u,v]=edges[(i+lag)%n]
        const [a,b]=result.at(-1)
        result.push([a+x*u+y*v,b+x*v-y*u])
    }
    return result
}

export function instrument(plan){
    const base=perform(plan), unit=perform({...plan,stride:0})
    const at=extra=>{
        const actual=extra===0?base:perform(plan,{extra})
        const predicted=base.path.map((p,i)=>p.map((v,j)=>v+extra*unit.path[i][j]))
        if(predicted.some(([x,y],i)=>Math.hypot(x-actual.path[i][0],y-actual.path[i][1])>1e-7))
            throw Error('The unit walk and the measured walk disagree.')
        return {...measure(plan,extra),actual,predicted}
    }
    return {base,unit,at}
}
