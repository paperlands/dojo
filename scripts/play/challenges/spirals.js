import { examples,recipe,measure,perform,instrument,findClosures,relativeWalk } from './spirals.mjs'

const $=id=>document.getElementById(id)
const el=(tag,parent,cls='',text='')=>{
    const item=document.createElement(tag)
    item.className=cls
    item.textContent=text
    parent.append(item)
    return item
}
function board(parent,width,height,label){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('viewBox','0 0 '+width+' '+height)
    svg.setAttribute('aria-label',label)
    svg.setAttribute('role','img')
    parent.append(svg)
    return svg
}

function plot(svg,points){
    svg.replaceChildren()
    const {width,height}=svg.viewBox.baseVal
    const x=points.map(p=>p[0]),y=points.map(p=>p[1])
    const x0=Math.min(...x),y0=Math.min(...y),dx=Math.max(...x)-x0,dy=Math.max(...y)-y0
    const scale=Math.min((width-54)/Math.max(dx,1),(height-54)/Math.max(dy,1))
    const xy=([x,y])=>[width/2+(x-x0-dx/2)*scale,height/2-(y-y0-dy/2)*scale]
    function ink(tag,attrs){
        const item=document.createElementNS(svg.namespaceURI,tag)
        for(const [k,v] of Object.entries(attrs))item.setAttribute(k,v)
        svg.append(item)
        return item
    }
    function line(path,cls,opacity=1){
        if(path.length>1)ink('polyline',{points:path.map(xy).join(' '),class:cls,opacity})
    }
    function dot(p,r,cls){
        const [cx,cy]=xy(p)
        ink('circle',{cx,cy,r,class:cls})
    }
    function arrow(p,angle,color='var(--blue)'){
        ink('path',{d:'M-7 -7L12 0 -7 7 -4 0Z',transform:'translate('+xy(p)+') rotate('+angle+')',
            fill:color,stroke:'var(--paper)','stroke-width':1.3})
    }
    function gap(p,q){
        const [x,y]=xy(p),[u,v]=xy(q)
        if(Math.hypot(u-x,v-y)<2)return
        line([p,q],'gap')
        ink('path',{d:'M-6 -4L0 0 -6 4',transform:'translate('+[u,v]+') rotate('+Math.atan2(v-y,u-x)*180/Math.PI+')',class:'gap'})
    }
    return {line,dot,arrow,gap}
}

const pretty=p=>Number(Math.hypot(...p).toFixed(3))
const samples=examples.slice(0,2).map(ex=>{
    const plan=recipe(ex), tool=instrument(plan)
    const card=el('article',$('pair'))
    el('h3',card,'',ex.name+' · '+ex.angle+'°')
    const code=el('p',card,'formula')
    const svg=board(card,400,267,'Original and stretched walks, '+ex.name)
    const verdict=el('p',card,'verdict')
    const small=el('div',card,'paired')
    const shadow=board(small,168,133,'One unit per step, '+ex.name)
    const description=el('p',small)
    const table=el('table',$('ledger'))
    el('caption',table,'',ex.name)
    const row=table.insertRow()
    for(const value of ['Turn from east','Length','Count'])el('th',row,'',value)
    const totals=measure(plan)
    for(const [degree,sum] of totals.sums){
        const tr=table.insertRow()
        for(const v of [degree+'°',sum,totals.counts.get(degree)])tr.insertCell().textContent=v
    }
    const cache=new Map([[2,tool.at(2)]])
    return (k,show,step)=>{
        if(!cache.has(k))cache.set(k,tool.at(k))
        const {actual,home}=cache.get(k),{base,unit}=tool
        const i=Math.min(plan.turns.length,step)
        const turned=plan.turns.slice(0,i).reduce((t,a)=>t+a,0)
        const p=base.path[i], q=actual.path[i], u=unit.path[i]
        code.replaceChildren()
        for(const [j,c] of Array.from(ex.word).entries())el(j+1===i && show?'b':'span',code,'',c)
        const art=plot(svg,[...base.path,...cache.get(Math.max(2,k)).actual.path])
        art.line(base.path,'ghost')
        art.line(actual.path.slice(0,i+1),'main')
        art.dot([0,0],12,'home')
        if(k)art.gap(p,q)
        art.arrow(q,turned)
        const d=pretty(q)
        verdict.textContent=i<plan.turns.length?'Step '+i+' · '+d+' from home':home?'Home, facing east':'Misses by '+d+(d===1?' unit':' units')
        small.hidden=!show
        if(!show)return
        const mini=plot(shadow,unit.path)
        mini.line(unit.path.slice(0,i+1),'unit')
        mini.dot([0,0],9,'home')
        mini.gap([0,0],u)
        mini.arrow(u,turned,'var(--plum)')
        description.replaceChildren()
        el('strong',description,'','Unit walk: '+pretty(u)+' from home.')
        const shift=pretty([u[0]*k,u[1]*k])
        description.append(' The old tip moves '+shift+(shift===1?' unit.':' units.'))
    }
})

function compare(){
    const show=!$('proof').hidden,k=Number($('add').value),n=Number($('tick').value)
    $('amount').textContent=k
    $('tickLabel').textContent=n
    $('one').disabled=k===6
    $('zero').disabled=k===0
    for(const paint of samples)paint(k,show,show?n:11)
}
$('add').oninput=$('tick').oninput=compare
$('one').onclick=()=>{$('add').stepUp();compare()}
$('zero').onclick=()=>{$('add').value=0;compare()}
$('end').onclick=()=>{$('tick').value=11;compare()}
$('reveal').onclick=()=>{
    const button=$('reveal')
    $('proof').hidden=!$('proof').hidden
    button.setAttribute('aria-pressed',!$('proof').hidden)
    button.textContent=$('proof').hidden?'Walk just the extra pieces':'Hide the measuring turtles'
    compare()
}

let design,grow=false,trial
function render(){
    const plan=recipe(design),n=Number($('blocks').value)
    const m=measure(plan)
    const run=perform(plan,{blocks:n,grow})
    const unit=trial?.design===design?trial.unit:perform({...plan,stride:0})
    trial={run,m,design,unit}
    $('count').textContent=n
    $('restart').setAttribute('aria-pressed',!grow)
    $('carry').setAttribute('aria-pressed',grow)
    $('program').textContent=run.source
    $('meter').textContent=plan.start===undefined?'piece 1 0':'piece '+plan.start
    const why=$('why')
    why.replaceChildren()
    const inspi=plan.stride===0
    const result=m.period===1?(m.home?'The first piece closes':'Same heading, different place'):
        'Heading returns after '+m.period+' pieces'
    el('h3',why,'',result)
    if(!inspi){
        const mini=el('div',why,'paired')
        const plotter=plot(board(mini,168,133,'Unit steps with these turns'),unit.path)
        plotter.line(unit.path,'unit')
        plotter.dot([0,0],10,'home')
        const last=unit.seams.at(-1)
        plotter.gap([0,0],last.point)
        plotter.arrow(last.point,last.heading-90,'var(--plum)')
        el('p',mini,'',m.unitHome?'Unit walk: back at the start'+(m.period===1?'.':', new heading.'):'Unit walk: '+pretty(last.point)+' from home.')
    }
    el('p',why,'',plan.turns.length+' steps · '+m.turn+'° total · '+m.rotation+'° after full turns.')
    const p=el('p',why)
    el('strong',p,'','After '+n+(n===1?' piece: ':' pieces: '))
    const end=run.seams.at(-1)
    const {home,facing}=m.atBoundary(n,grow)
    const gap=pretty(end.point)
    p.append((home?'home':(gap||'<0.001')+' from home')+(facing?', facing east.':', heading '+Math.round(end.heading)%360+'°.'))
    let explanation
    if(inspi){
        explanation='Turn 19 is turn 1 plus 360°. The 18 moves repeat in effect. '+
            (m.period===1?'The same nonzero jump repeats along a line.':'Five rotated jumps make a star. The 90th step closes it.')
    }else if(!grow){
        explanation=m.period>1?'The next jump is a rotated copy. All '+m.period+' jumps cancel.':
            m.home?'Every piece ends where it began. The jump itself is zero.':
            'The next jump has the same direction and length. No number of pieces will bring the turtle home.'
    }else if(m.unitHome){
        explanation='The unit steps balance. Growth changes the ink but leaves every jump alone. '+
            (m.period>1?'The jumps still close.':m.home?'Every piece comes home.':'The spiral keeps drifting by the same jump.')
    }else if(m.period>1){
        explanation='The unit steps do not balance. Growth spoils the cancellation. Each group of '+m.period+' pieces drifts by the same nonzero amount.'
    }else{
        explanation='Each new jump adds '+plan.turns.length+' copies of the unit walk’s displacement to the preceding jump. '+(m.home?'Only the first piece comes home.':'Compare the successive gaps.')
    }
    el('p',why,'',explanation)
    draw()
}

function draw(){
    const {run}=trial
    const art=plot($('big'),run.path)
    const mode=$('join').value
    $('sampling').hidden=mode!=='skip'
    if(mode==='skip' && $('dots').checked){
        for(const p of run.path)art.dot(p,3,'main')
    }else{
        art.line(run.path,'main',.58)
        art.line(run.path.slice(0,run.seams[1].step+1),'main')
    }
    const first=Number($('phase').value),skip=Number($('skip').value)
    const stops=mode==='return'?run.seams.map(s=>s.point):
        mode==='skip'?run.sample(skip,first):[]
    $('stamp').textContent=mode==='skip'?'Selected step numbers: '+(stops.slice(0,10).map((_,i)=>i*skip+first).join(', ')||'none yet')+(stops.length>10?', …':'')+' · '+stops.length+' dots.':
        'Teal marks the first piece.'+(mode==='return'?' Purple joins the procedure returns.':'')
    if(stops.length){
        art.line(stops,'seam')
        for(const point of stops)art.dot(point,5,'red')
    }
    art.dot([0,0],12,'home')
    const last=run.seams.at(-1)
    art.arrow(last.point,last.heading-90)
}

function hunt(){
    const area=$('hunt')
    area.replaceChildren()
    if(!$('search').open||!design.word)return
    const count=design.word.length,hits=findClosures(count,design.angle)
    el('p',area,'',hits.length+' of '+2**count+' turn patterns close in one piece. '+hits.filter(h=>h.unit).length+' survive any equal addition (✧). '+(hits.length?'Pick one to try it.':'Try 9 steps at 120°.'))
    for(const {word,unit} of hits){
        const b=el('button',area,'',word+(unit?' ✧':''))
        b.onclick=()=>custom({word})
    }
}

function configure(keepCount=false){
    const inspi=!design.word
    $('sizeLabel').hidden=$('angleLabel').hidden=$('search').hidden=inspi
    $('carry').disabled=inspi
    if(inspi)grow=false
    const plan=recipe(design),{turns}=plan
    const {period}=measure(plan)
    if(!keepCount)$('blocks').value=period===1?4:period
    $('keys').replaceChildren()
    if(inspi){
        $('hint').textContent='Walk one unit each time. Begin with '+design.start+'°, then add 20° to every next turn. Where does the pattern repeat?'
        el('span',$('keys'),'formula',turns[0]+'°, '+turns[1]+'°, '+turns[2]+'°, … '+turns.at(-1)+'° | '+(turns[0]+360)+'°, …')
    }else{
        $('angle').value=design.angle
        $('size').value=design.word.length
        $('hint').textContent='Each button is a length and its following turn. Click to switch right and left.'
        for(const [i,t] of turns.entries()){
            const button=el('button',$('keys'),t<0?'left':'right',t<0?'L':'R')
            el('small',button,'',i+1)
            button.setAttribute('aria-label','Step '+(i+1)+': turn '+(t<0?'left':'right')+'. Switch direction.')
            button.onclick=()=>{
                const w=design.word
                custom({word:w.slice(0,i)+(t<0?'R':'L')+w.slice(i+1)})
                $('keys').children[i].focus()
            }
        }
    }
    render()
    hunt()
}

function custom(changes){
    design={...design,...changes}
    $('example').value='custom'
    configure(true)
}
examples.forEach((ex,i)=>$('example').add(new Option(ex.name,i)))
const customOption=new Option('Your walk','custom')
customOption.disabled=true
$('example').add(customOption)
for(const a of [45,60,72,90,120,144])$('angle').add(new Option(a+'°',a))
for(let i=1;i<=12;i++)$('size').add(new Option(i,i))
$('example').onchange=()=>{
    design=examples[Number($('example').value)]
    grow=false
    $('join').value='return'
    configure()
}
$('angle').onchange=()=>custom({angle:Number($('angle').value)})
$('size').onchange=()=>custom({word:design.word.padEnd(12,'R').slice(0,Number($('size').value))})
$('restart').onclick=()=>{grow=false;render()}
$('carry').onclick=()=>{grow=true;render()}
for(let i=1;i<=18;i++)$('skip').add(new Option(i,i))
$('skip').value=4
let angleWalk
function showPairs(){
    if(!$('relative').open)return
    angleWalk??=perform(recipe({start:10}))
    const h=Number($('lag').value), path=angleWalk.path
    const relative=relativeWalk(angleWalk,h)
    $('offset').textContent=h
    function highlight(svg,points,partner){
        const art=plot(svg,points)
        art.line(points,'main',.65)
        for(const p of points)art.dot(p,3,'main')
        art.dot(points[0],8,'home')
        if(partner)art.line(points.slice(partner,partner+2),'unit')
        art.gap(points[0],points[1])
    }
    highlight($('original'),path,h)
    highlight($('differences'),relative,0)
    $('sum').textContent='Turn '+20*h+'° each time · eastward total '+Number(relative.at(-1)[0].toFixed(6))+' units.'
}
$('relative').ontoggle=$('lag').oninput=showPairs

function phases(){
    const start=Number($('phase').value)%Number($('skip').value)
    $('phase').replaceChildren()
    for(let i=0;i<Number($('skip').value);i++)$('phase').add(new Option(i,i))
    $('phase').value=start
}
phases()
$('skip').onchange=()=>{phases();draw()}
$('join').onchange=$('phase').onchange=$('dots').onchange=draw
$('arms').onclick=()=>{
    $('example').value=2
    design=examples[2]
    $('join').value='skip'
    $('skip').value=4
    $('dots').checked=true
    phases()
    $('phase').value=0
    $('blocks').value=14
    grow=true
    configure(true)
    $('workshop').scrollIntoView()
}
let pending
$('blocks').oninput=()=>{
    cancelAnimationFrame(pending)
    pending=requestAnimationFrame(render)
}
$('first').onclick=()=>{$('blocks').value=1;render()}
$('cycle').onclick=()=>{$('blocks').value=trial.m.period;render()}
$('search').ontoggle=hunt
compare()
$('example').value=3
$('example').onchange()
