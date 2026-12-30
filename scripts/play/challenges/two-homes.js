import { trip, opening, bearings, secret, compare, swing } from './two-homes.mjs'

const $=id=>document.getElementById(id)
const board=$('board')
const label=p=>'('+p.join(', ')+')'
const homes=new Map()
let start, prediction, actual, grid
const limit=n=>Math.max(-6,Math.min(6,n))

function mark(tag,attrs,text,parent=board) {
    const node=document.createElementNS(board.namespaceURI,tag)
    for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v)
    if (text) node.textContent=text
    parent.append(node)
}

function paint() {
    const {x,y,turn}=start
    const pin=[x,y]
    const points=[pin,...(prediction?.path??[]),...(actual?.path??[]),...homes.values()]
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1])
    const l=Math.min(-3,...xs),r=Math.max(6,...xs),b=Math.min(-3,...ys),t=Math.max(5,...ys)
    const unit=Math.min(412/(r-l),350/(t-b))
    const ox=240-unit*(l+r)/2,oy=208+unit*(t+b)/2
    const at=([a,b])=>[ox+a*unit,oy-b*unit]
    grid=(a,b)=>[limit(Math.round((a-ox)/unit)),limit(Math.round((oy-b)/unit))]
    board.replaceChildren()
    for(let a=l;a<=r;a++){
        if(a>=-6 && a<=6) for(let b0=Math.max(-6,b);b0<=Math.min(6,t);b0++){
            const [cx,cy]=at([a,b0])
            mark('circle',{cx,cy,r:2.4,class:'dot'})
        }
        if(unit>26 || a%2===0) mark('text',{x:at([a,0])[0],y:at([0,b])[1]+25},String(a))
    }
    for(let v=b;v<=t;v++)
        if(unit>26 || v%2===0) mark('text',{x:at([l,0])[0]-22,y:at([0,v])[1]+5},String(v))
    for(const p of homes.values()){
        const [cx,cy]=at(p)
        mark('circle',{cx,cy,r:10,class:'home'})
    }
    if(actual) mark('polyline',{points:actual.path.map(at).join(' '),stroke:'var(--blue)','stroke-width':6})
    if(prediction) mark('polyline',{points:prediction.path.map(at).join(' '),stroke:'#efb339','stroke-dasharray':'6 6','stroke-width':3})
    if(actual){
        const [cx,cy]=at(actual.landing)
        mark('circle',{cx,cy,r:7,class:'tip'})
    }
    const [a,c]=at(pin)
    mark('path',{transform:'translate('+a+' '+c+') rotate('+(-turn*90)+')',d:'M-11 -10 L14 0 -11 10 -6 0 Z',stroke:'var(--paper)','stroke-width':2,fill:'var(--plum)'})
    for(const [i,el] of [...$('compass').children].entries()) el.setAttribute('aria-pressed',turn===i)
    $('call').textContent='jmpto '+x+' '+y+'\nlt '+90*turn+'\n\nloop 2 do\n  wing\nend'
    $('copy').textContent=prediction?.source??''
    $('known').textContent='Homes found: '+[...homes].map(([k,p])=>bearings[k]+' '+label(p)).join(' · ')
    $('land').hidden=!actual || actual.home
    $('test').disabled=!prediction
    $('test').textContent=actual?'Run again':'Run my walk'
}

function predict(next) {
    start=next
    actual=null
    prediction=null
    try {
        prediction=trip(start,$('line').value)
        $('note').textContent='Your walk lands at '+label(prediction.landing)+'. Where will mine land?'
        $('invite').textContent='The gold dashes come from running your line. Test it against mine.'
    } catch(e) {
        $('note').textContent=e.message
        $('invite').textContent=''
    }
    paint()
}

function test() {
    if(!prediction) return
    actual=trip(start,secret)
    if(actual.home) homes.set(start.turn,actual.landing)
    const gap=compare(prediction,actual)
    $('note').textContent=gap===null ? 'Every corner agrees here.' :
        'First split at move '+gap+': yours '+label(prediction.path[gap])+', mine '+label(actual.path[gap])+'.'
    $('invite').textContent='I landed at '+label(actual.landing)+'. '+
        (!actual.home?'Can you find a start where I come home with this heading?':
         homes.size===4?'Four homes. What do they turn around?':
         start.x===0 && start.y===0 && gap===null?'Can you make the two walks disagree without changing either instruction?':
         'Turn the starting arrow. Where is home now?')
    paint()
}

for(const [turn,name] of bearings.entries()){
    const el=document.createElement('button')
    el.textContent=name
    el.onclick=()=>predict({...start,turn})
    $('compass').append(el)
}
board.onclick=e=>{
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(board.getScreenCTM().inverse())
    const [x,y]=grid(p.x,p.y)
    predict({...start,x,y})
}
board.onkeydown=e=>{
    if(e.key==='Enter') return test()
    const step={ArrowUp:[0,1],ArrowDown:[0,-1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key]
    if(!step)return
    e.preventDefault()
    predict({...start,x:limit(start.x+step[0]),y:limit(start.y+step[1])})
}
$('line').oninput=()=>predict(start)
$('line').onkeydown=e=>{if(e.key==='Enter')test()}
$('test').onclick=test
$('land').onclick=()=>predict({...start,x:actual.landing[0],y:actual.landing[1]})
$('peek').textContent=secret
$('reset').onclick=()=>{
    $('line').value='fw 1'
    predict(opening)
    test()
}
$('reset').click()

const dial=$('dial')
for (const id of ['across','up']) {
    for (let i=-4;i<=4;i++) $(id).add(new Option(i,i))
    $(id).value=0
}

function placeNest(reveal) {
    const angle=Number($('angle').value)
    $('degrees').textContent=angle+'°'
    $('theta').textContent=angle
    const result=swing(angle,Number($('across').value),Number($('up').value),!reveal)
    $('made').textContent=result.source
    const project=([x,y])=>[180+(x-2)*21,160-(y-1)*21]
    const bead=(p,r,style)=>{
        const [cx,cy]=project(p)
        mark('circle',{cx,cy,r,class:style},null,dial)
    }
    dial.replaceChildren()
    const path=reveal?result.path:[result.nest]
    mark('polyline',{points:[[2,1],result.nest].map(project).join(' '),stroke:'var(--plum)','stroke-dasharray':'3 6'},null,dial)
    if(reveal) mark('polyline',{points:path.map(project).join(' '),stroke:'var(--blue)','stroke-width':3},null,dial)
    bead(result.nest,10,'nest')
    bead([2,1],6,'peg')
    if(reveal) bead(result.landing,5,'landing')
    $('measure').textContent=!reveal?'Where will the turtle land?':
        result.miss<1e-8?'Home at '+angle+'°. What about another angle?':
        'Missed by '+Number(result.miss.toFixed(3))+'. Does that distance change when you turn?'
}
$('generator').ontoggle=()=>{ if ($('generator').open) placeNest(false) }
for(const id of ['angle','across','up']) $(id).oninput=()=>placeNest(false)
$('try').onclick=()=>placeNest(true)
