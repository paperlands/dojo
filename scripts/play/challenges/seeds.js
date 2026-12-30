import { tales } from './fables.mjs'
import { seeds, grow } from './seeds.mjs'

const $ = id=>document.getElementById(id)
const page = $('page'), source = $('source')
const drafts = new Map()
const colours = { '#000000':'#1d434c',coral:'#c04735',goldenrod:'#ac680c' }
const arrows = { ArrowUp:[0,1],ArrowDown:[0,-1],ArrowLeft:[-1,0],ArrowRight:[1,0] }
let key, seed, step, worker, timer, busy, pending, history, drag, picture, writing, cursor
const clamp = (v,n)=>Math.max(-n,Math.min(n,v))
const slot = i=>key+':'+i

function svg(tag,attrs) {
    const node = document.createElementNS(page.namespaceURI,tag)
    for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v)
    return node
}

function draw({marks,points,message}) {
    const focus = document.activeElement?.dataset?.name
    const lines = [], dots = []
    for (const {run,color,thickness} of marks) {
        const d = 'M'+run.map(([x,y])=>x+','+(-y)).join(' ')+(run.length===1?'l0 0':'')
        lines.push(svg('path',{d,stroke:colours[color]??color,'stroke-width':Math.max(1.7,thickness/2)}))
        if (key==='kings-gifts') for (const [x,y] of run) lines.push(svg('circle',{cx:x,cy:-y,r:2.3,class:'bead'}))
    }
    for (const {name,position:[x,y],heading,handle} of points.sort((a,b)=>a.handle-b.handle)) {
        const g = svg('g',{transform:'translate('+x+' '+(-y)+')','data-name':name})
        if (handle) {
            g.classList.add('grip')
            g.setAttribute('tabindex',0)
            g.setAttribute('aria-label','Move '+name)
            g.append(svg('circle',{r:9,class:'halo'}))
        }
        if (Number.isFinite(heading)) g.append(svg('path',{d:'M0 0V-24M-4 -18L0 -24L4 -18',transform:'rotate('+heading+')',class:'nose'}))
        g.append(svg('circle',{r:handle?4:2.7,class:'point'}))
        const text = svg('text',{x:x>110?-8:8,y:handle?-9:11,'text-anchor':x>110?'end':'start'})
        text.textContent = name
        g.append(text)
        if (handle) g.append(svg('circle',{r:12,class:'hit'}))
        dots.push(g)
    }
    $('lines').replaceChildren(...lines)
    $('dots').replaceChildren(...dots)
    if (focus) dots.find(g=>g.dataset.name===focus)?.focus({preventScroll:true})
    $('notice').textContent = message || (!dots.length&&!lines.length&&!seed.pen&&source.value.trim()?'No visible marks yet. Check the names in your drawing.':'')
}

function stop(message) {
    clearTimeout(timer)
    worker?.terminate()
    worker = null
    page.removeAttribute('aria-busy')
    busy = false
    drag = null
    writing = false
    $('notice').textContent = message
}

function send(data) {
    busy = true
    timer = setTimeout(()=>stop('This walk took too long. Try fewer steps and run again.'),5000)
    worker.postMessage(data)
}

function run() {
    stop('')
    picture = null
    pending = []
    cursor = [0,35]
    $('lines').replaceChildren()
    $('dots').replaceChildren()
    $('run').textContent = 'Run'
    worker = new Worker('./seed-worker.js',{type:'module'})
    const current = worker
    page.setAttribute('aria-busy','true')
    worker.onerror = e=>{ if (worker===current) stop(e.message || 'Could not start this page.') }
    worker.onmessage = ({data})=>{
        if (worker!==current) return
        page.removeAttribute('aria-busy')
        clearTimeout(timer)
        busy = false
        if (data.error) return stop(data.error)
        picture = data
        draw(data)
        if (pending.length) send({events:pending.splice(0)})
    }
    send({code:source.value,events:history})
}

function play(move) {
    if (!worker || !picture) return
    if (move.length===1 && history.at(-1)?.length===1) return
    if (history.length>=300) {
        $('notice').textContent = 'The page has 300 moves. Forget moves to play again.'
        return
    }
    history.push(move)
    if (busy) pending.push(move)
    else send({events:[move]})
}

function select(i) {
    step = i
    const [text,change] = i<0 ? [drafts.get(slot(i))??'',''] : grow(seed.steps,i,n=>drafts.get(slot(n)))
    source.value = text
    source.scrollTop = source.scrollHeight
    $('question').textContent = i<0 ? 'Start with a move of your own. Try fw 50, or give someone a name: let fox.' : seed.steps[i][0]
    $('change').textContent = change
    $('previous').disabled = i===-1
    $('next').disabled = i===seed.steps.length-1
    $('example').textContent = i<0?'Clear paper':'Restore example'
    for (const [k,b] of [...$('steps').children].entries()) b.setAttribute('aria-pressed',k===i+1)
    run()
}

function visit() {
    const tale = tales.find(t=>'#'+t.key===location.hash) ?? tales[0]
    key = tale.key
    seed = seeds[key]
    step = undefined
    history = []
    for (const a of $('places').children) {
        if (a.hash==='#'+key) a.setAttribute('aria-current','page')
        else a.removeAttribute('aria-current')
    }
    $('title').textContent = tale.place
    $('flower').href = $('full').href = 'fables.html#'+key
    $('cut').textContent = seed.cut
    $('cut').parentElement.open = false
    $('steps').replaceChildren()
    for(let i=-1;i<seed.steps.length;i++){
        const b = document.createElement('button')
        b.textContent = i<0?'Blank':i===0?'Seed':i+1
        b.onclick = ()=>select(i)
        $('steps').append(b)
    }
    $('gesture').textContent = seed.pen?'Draw here. Lift between strokes. Or use Space and arrows.'
        : key==='kings-gifts'?'The dots mark the end of each stride. Edit a number and run.'
        :'Move a dotted point with your hand or the arrow keys.'
    page.setAttribute('viewBox','-160 -108 320 216')
    select(0)
}

const xy = e=>{
    const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(page.getScreenCTM().inverse())
    return [p.x,-p.y]
}
function pen(p) {
    writing = !!p
    if (p) cursor = p
    play(p?['',...p]:[''])
}
page.onpointerdown = e=>{
    if (drag || e.button!==0 || !picture) return
    const [x,y] = xy(e)
    const name = e.target.closest('.grip')?.dataset.name
    const dot = picture.points.find(p=>p.name===name)
    if (writing) pen(null)
    if (dot) {
        drag = {id:e.pointerId,name,dx:x-dot.position[0],dy:y-dot.position[1]}
    } else {
        drag = {id:e.pointerId}
        pen([x,y])
    }
    page.setPointerCapture(e.pointerId)
}
page.onpointermove = e=>{
    if (drag?.id!==e.pointerId) return
    const [x,y] = xy(e)
    if (drag.name) play([drag.name,x-drag.dx,y-drag.dy])
    else if (Math.abs(x)<=160&&Math.abs(y)<=108) pen([x,y])
    else if (writing) pen(null)
}
page.onlostpointercapture = e=>{
    if (drag?.id!==e.pointerId) return
    drag = null
    if (writing) pen(null)
}
page.tabIndex = 0
page.onkeydown = e=>{
    if (!picture || drag) return
    const name = e.target.dataset.name
    if (!name && e.key===' ') {
        e.preventDefault()
        if (!e.repeat) pen(writing?null:cursor)
        return
    }
    if (!Object.hasOwn(arrows,e.key)) return
    e.preventDefault()
    const [dx,dy] = arrows[e.key], d = e.shiftKey?15:5
    if (name) {
        const [x,y] = picture.points.find(p=>p.name===name).position
        play([name,x+d*dx,y+d*dy])
    } else {
        cursor = [clamp(cursor[0]+d*dx,150),clamp(cursor[1]+d*dy,100)]
        if (writing) pen(cursor)
        $('gesture').textContent = 'Pen '+(writing?'down':'up')+' at '+cursor.join(', ')+'. Space to change.'
    }
}
page.onblur = ()=>{ if(writing) pen(null) }
source.oninput = ()=>{
    drafts.set(slot(step),source.value)
    $('run').textContent = 'Run changes'
}
source.onkeydown = e=>{
    if ((e.ctrlKey||e.metaKey)&&e.key==='Enter') {
        e.preventDefault()
        run()
    }
}
$('reset').onclick = ()=>{ history=[]; run() }
$('example').onclick = ()=>{ drafts.set(slot(step),seed.steps[step]?.[1]??'');select(step) }
$('previous').onclick = ()=>select(step-1)
$('next').onclick = ()=>select(step+1)
$('run').onclick = run
for(const tale of tales) {
    const a = document.createElement('a')
    a.href = '#'+tale.key
    a.textContent = tale.place
    $('places').append(a)
}
window.onhashchange = visit
visit()
