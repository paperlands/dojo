import { cell, period, vine, signal } from './vine.mjs'
import { svg, stroke, turntable } from './turntable.mjs'

const $ = id => document.getElementById(id)
const plant = $('plant'), echo = $('echo')
const palette = ['#34659c','#087a72','#b07506','#be4536']
const beats = Array.from({length:8}, (_,i)=>i+1)
const drawings = new Map()
let rise = 1, beat = 1, mode = 'both', folded = false, reversed = false, sources

function number(parent,x,y,i) {
    svg(parent,'circle',{cx:x,cy:y,r:10,style:'fill:'+palette[i]})
    svg(parent,'text',{x,y:y+4,'text-anchor':'middle',style:'stroke:none;fill:white'},i+1)
}

function garden() {
    if (!drawings.has(rise)) {
        const normal = vine(sources[0],rise)
        const reverse = vine(sources[0].replace('roll 90','roll -90'),rise)
        const lights = beats.map(b=>signal(sources[1],rise,b))
        drawings.set(rise,{normal,reverse,lights})
    }
    const {normal,reverse,lights} = drawings.get(rise)
    return {plant:reversed?reverse:normal,lights}
}

function drawPlant() {
    const {leaves,error,code} = garden().plant
    const angle = Number($('angle').value)*Math.PI/180
    const c = Math.cos(angle), s = Math.sin(angle)
    const last = folded ? period : rise*period
    const scale = Math.min(4.8,296/(Math.abs(last)+24))
    const tilt = rise===0 ? 0.6 : 0.25
    const level = x => 174 - (x-last/2)*scale
    const centre = 216
    const depth = ([,y,z]) => s*y+c*z
    const project = (p,leaf) => [
        centre+scale*(c*p[1]-s*p[2]),
        level(p[0]-(folded?leaf.storey*period:0)+depth(p)*tilt),
    ]
    plant.replaceChildren()
    for (let i=Math.min(0,last/period);i<=Math.max(0,last/period);i++) {
        const y = level(i*period)
        stroke(plant,[[52,y],[400,y]],'#b2c3bc',1,'3 6')
        svg(plant,'text',{x:10,y:y+4},'F '+i)
    }
    const foot = level(0), top = level(last)
    stroke(plant,[[centre,Math.max(foot,top)+9],[centre,Math.min(foot,top)-9]],'#6b8776',3)
    const primary = mode==='fold'?'fold':'walk'
    const order = leaves.map((leaf,i)=>({leaf,i})).sort((a,b)=>depth(a.leaf[primary][7])-depth(b.leaf[primary][7]))
    const labels = []
    for (const {leaf,i} of order) {
        const ghost = i===4
        const points = leaf[primary].map(p=>project(p,leaf))
        if (!ghost) {
            const [x,y] = points[7]
            const dx = x-centre, dy = y-points[0][1]
            const n = Math.hypot(dx,dy)
            labels.push([x+15*dx/n,y+15*dy/n,i])
        }
        const g = svg(plant,'g',{opacity:ghost?0.65:1})
        if (!ghost) svg(g,'polygon',{points:points.slice(0,-1).map(p=>p.join(',')).join(' '),
            fill:palette[i], 'fill-opacity':0.15,stroke:'none'})
        if (mode!=='fold') stroke(g,points,'#cf563f',mode==='both'?4:2.5,ghost?'5 6':'none')
        if (mode!=='walk') stroke(g,leaf.fold.map(p=>project(p,leaf)),'#0a706f',mode==='both'?2:2.5,ghost?'5 6':'none')
        svg(g,'circle',{cx:points[0][0],cy:points[0][1],r:4,style:'fill:#23434b;stroke-width:1'})
    }
    for (const label of labels) number(plant,...label)
    const end = leaves[4].storey
    const move = end===0 ? 'back at the start' : Math.abs(end)+' storey'+(Math.abs(end)>1?'s':'')+(end>0?' up':' down')
    $('travel').textContent = folded ? 'Layers: '+leaves.map(l=>['0','¼','½','¾'][l.layer]).join(' → ')+'.' :
        'Same way round, '+move+'.'
    const split = leaves.flatMap((leaf,i)=>leaf.error<1e-7?[]:[i===4?'the return':i+1])
    $('agreement').textContent = error<1e-7 ? 'Walk and mirrors agree at every vertex in 3D.' :
        'Coral and teal disagree at '+split.join(' and ')+'. '+(leaves[4].error<1e-7?'The return still agrees.':'')
    $('vineCode').textContent = code
}

function drawEcho() {
    const {chain, heads, code, bright} = garden().lights[beat-1]
    const count = Number($('count').value)
    const xs = chain.map(p=>p[0]), ys = chain.map(p=>p[1])
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    const scale = Math.min(2.95,332/(x1-x0))
    const project = ([x,y])=>[210+(x-(x1+x0)/2)*scale,103-(y-(y1+y0)/2)*scale]
    echo.replaceChildren()
    const [x,y] = project(chain[0])
    svg(echo,'circle',{cx:x,cy:y,r:9,style:'stroke:#83938c;stroke-width:1.5;fill:none'})
    svg(echo,'text',{x,y:y+(y<102?-19:26),'text-anchor':'middle'},'start')
    for (let i=0;i<count;i++) {
        const a=project(chain[i]), b=project(chain[i+1])
        stroke(echo,[a,b],palette[i],3.5)
        stroke(echo,heads[i].map(project),palette[i],3.5)
    }
    const [u,v]=project(chain[count])
    svg(echo,'circle',{cx:u,cy:v,r:5,style:'fill:'+palette[count-1]})
    const retrace = cell(beat*rise).layer === 2
    $('answer').textContent = count<4 ? 'Arrow '+count+' of 4. Will the chain close?' :
        bright ? 'Four arrows in a row. The star shines.' :
        retrace ? 'They retrace one line. No light.' : 'They close a square. No light.'
    $('frequency').textContent = 'Beat '+beat
    $('howmany').textContent = count
    $('skyCode').textContent = code
}

function show() {
    const {lights} = garden()
    for (const b of document.querySelectorAll('[data-rise]')) b.setAttribute('aria-pressed',Number(b.dataset.rise)===rise)
    for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed',b.dataset.mode===mode)
    $('wrap').setAttribute('aria-pressed',folded)
    $('reverse').setAttribute('aria-pressed',reversed)
    for (const [i,b] of [...$('sky').children].entries()) {
        b.setAttribute('aria-pressed',i+1===beat)
        b.setAttribute('aria-label','Beat '+(i+1)+(lights[i].bright?', lit':', dark'))
        b.classList.toggle('lit',lights[i].bright)
    }
    drawPlant()
    drawEcho()
}

async function start() {
    sources = await Promise.all(['spiral-vine','invisible-floors'].map(async name=>{
        const r = await fetch('../rungs/'+name+'.plang')
        if (!r.ok) throw Error('Could not open '+name)
        return r.text()
    }))
    for (const n of beats) {
        const button = document.createElement('button')
        button.textContent = n
        button.onclick = ()=>{ beat=n; show() }
        $('sky').append(button)
    }
    for (const b of document.querySelectorAll('[data-rise]')) b.onclick = ()=>{rise=Number(b.dataset.rise); show()}
    for (const b of document.querySelectorAll('[data-mode]')) b.onclick = ()=>{mode=b.dataset.mode; show()}
    $('wrap').onclick = ()=>{folded=!folded; show()}
    $('reverse').onclick = ()=>{reversed=!reversed; mode='both'; show()}
    $('count').oninput = drawEcho
    turntable(plant,$('angle'),drawPlant)
    show()
}
start().catch(e=>{ $('error').textContent = e.message })
