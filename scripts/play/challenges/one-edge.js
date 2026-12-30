import { answer, strip, walkRim } from './one-edge.mjs'
import { scene, svg, turntable } from './turntable.mjs'

const $ = id=>document.getElementById(id)
const world = $('world'), cache = new Map()
const deny = [true,false]
let source, shape, above = false, dent = false, copy = false
let labels = [true,true], history = []

function draw() {
    const {first,second,runs} = shape
    const step = Number($('lap').value)
    const angle = Number($('angle').value)
    const {line,project,dot} = scene(world,[...first,...second],angle,above)
    const radians = angle*Math.PI/180
    const depth = ([x,y,z])=>above?z:z*Math.sin(0.48)-(x*Math.sin(radians)+y*Math.cos(radians))*Math.cos(0.48)
    const cells = first.slice(1).map((p,i)=>{
        const vertices = [first[i],p,second[i+1],second[i]]
        return {i,vertices,z:vertices.reduce((sum,p)=>sum+depth(p),0)}
    })
    for (const {i,vertices} of cells.sort((a,b)=>a.z-b.z)) {
        const paint = i%2?'#e6dcbf':'#ece4cb'
        svg(world,'polygon',{points:vertices.map(p=>project(p).join(',')).join(' '),
            stroke:paint,fill:paint,'stroke-width':1})
        if (i%6===0) line([first[i],second[i]],'#b3ab94',1)
        line([first[i],first[i+1]],'#10747b',4)
        line([second[i],second[i+1]],'#c94433',4)
    }
    line([first[0],second[0]],'#694276',2,'4 4')
    dot(first[0],'#b47709',11)
    dot(walkRim(shape,step),'#593967',7)
    $('travel').textContent = step===0?'Purple starts on gold.':
        step===96 && runs.length===1?'At the seam, on the opposite rim.':
        step%96===0?'Back on gold.':'Lap '+Math.ceil(step/96)+' · '+Math.round(100*(step%96)/96)+'%'
    for (const b of document.querySelectorAll('[data-stop]')) b.setAttribute('aria-pressed',Number(b.dataset.stop)===step)
}

const truth = x=>x?'true':'false'
function check() {
    const replies = answer(labels,deny)
    const fits = replies.map((x,i)=>x===labels[i])
    $('labelA').textContent = 'A: '+truth(labels[0])
    $('labelB').textContent = 'B: '+truth(labels[1])
    $('word').textContent = fits.every(Boolean)?'Both labels fit.':fits.some(Boolean)?
        'Only '+(fits[0]?'A':'B')+' fits.':'Neither fits.'
    $('where').textContent = 'With these labels, A says something '+truth(replies[0])+' and B says something '+truth(replies[1])+'.'
    history.push(labels.map(x=>x?'T':'F').join(''))
    $('history').textContent = history.slice(-9).join(' → ')
}

function show() {
    const k = [deny.filter(Boolean).length,dent,copy].join(':')
    if (!cache.has(k)) cache.set(k,strip(source,deny,dent,copy))
    shape = cache.get(k)
    for (const [i,id] of ['a','b'].entries()) {
        $(id).querySelector('b').textContent = truth(!deny[i])
        $(id).setAttribute('aria-pressed',deny[i])
    }
    for (const [id,value] of [['above',above],['dent',dent],['copy',copy]]) $(id).setAttribute('aria-pressed',value)
    $('count').textContent = shape.twists+' half-twist'+(shape.twists===1?'':'s')+' · '+shape.runs.length+' edge'+(shape.runs.length===1?'':'s')
    $('code').textContent = shape.code
    $('source').textContent = copy?'Coral reads a template: path(model,turns).':'Coral reads the turtle’s own visits: my.path.'
    draw()
}

async function start() {
    const res = await fetch('../rungs/one-edge.plang')
    if (!res.ok) throw Error('Could not open the walk.')
    source = await res.text()
    for (const [i,id] of ['a','b'].entries()) {
        $(id).onclick = ()=>{deny[i]=!deny[i]; history=[]; show(); check()}
        $(i?'labelB':'labelA').onclick = ()=>{labels[i]=!labels[i]; history=[]; check()}
    }
    $('next').onclick = ()=>{labels=answer(labels,deny); check()}
    $('reset').onclick = ()=>{labels=[true,true]; history=[]; check()}
    $('above').onclick = ()=>{above=!above; show()}
    $('copy').onclick = ()=>{copy=!copy; show()}
    $('dent').onclick = ()=>{dent=!dent; show()}
    for (const b of document.querySelectorAll('[data-stop]')) b.onclick = ()=>{ $('lap').value=b.dataset.stop; draw() }
    $('lap').oninput = draw
    turntable(world,$('angle'),draw)
    show()
    check()
    $('error').textContent = ''
}
start().catch(e=>{ $('error').textContent=e.message })
