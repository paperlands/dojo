import { garden, trace } from './glide.mjs'
import { scene, svg, turntable } from './turntable.mjs'

const $ = id=>document.getElementById(id)
const world = $('world')
const gardens = new Map()
let slide = 1, word = 'GG', above = false, wide = false, shadow = true, source
let drag, direction

function current() {
    if (!gardens.has(slide)) gardens.set(slide,garden(source,slide))
    return gardens.get(slide)
}

function sheet(a,b) {
    return [[...a,-10],[...b,-10],[...b,63],[...a,63]]
}

function draw() {
    const mid = 25*slide
    const offset = Number($('distance').value)
    const visits = trace(current(),offset,word)
    const points = visits.map(run=>run[0])
    const diagonal = word.includes('D')
    const mirror = sheet([mid-64,mid+64],[mid+64,mid-64])
    const glide = sheet([mid,mid-32],[mid,mid+(word==='GG'?133:88)])
    const plane = diagonal ? mirror : glide
    const axis = [[0,0,-10],[0,0,65]]
    const paired = word==='G' || word==='RD'
    const bounds = paired ? [...mirror,...glide,...axis] : [...plane,...axis]
    for (const limit of [-30,30]) bounds.push(...trace(current(),limit,paired?'RD':word).flat())
    const {project,line,dot} = scene(world,bounds,Number($('angle').value),above)
    const [x0,y0] = project([0,0,0])
    const [x1,y1] = project([1,0,0])
    direction = [x1-x0,y1-y0]
    svg(world,'polygon',{points:plane.map(p=>project(p).join(',')).join(' '),
        fill:'#7fc8d3','fill-opacity':0.28,stroke:'#45879e','stroke-width':1.6})
    line(plane.slice(0,2).map(([x,y])=>[x,y,6]),'#45879e',2,'4 5')
    if (word==='RD') {
        line(axis,'#53706c',1.8,'3 5')
        const [x,y] = points[0]
        const arc = Array.from({length:25},(_,i)=>{
            const angle = i*Math.PI/48, c = Math.cos(angle), s = Math.sin(angle)
            return [c*x-s*y,s*x+c*y,6]
        })
        line(arc,'#754887',2.5)
        dot([0,0,6],'#53706c',5)
    }
    const path = word==='RD'?points.slice(1):points
    line(path,'#754887',2.5,'5 5')
    for (const [i,run] of visits.entries()) {
        const last = i===visits.length-1
        const color = last?'#c94433':i===0?'#b47709':'#754887'
        line(run,'#fffdf7',6)
        line(run,color,last?3.5:3)
        dot(run[0],color,i===0?11:7)
    }
    const [cx,cy] = project(points[0])
    svg(world,'circle',{cx,cy,r:15,class:'bead',style:'fill:transparent;stroke:transparent'})
    const [start] = points, end = points.at(-1)
    const delta = end.map((x,i)=>x-start[i])
    const gap = Math.hypot(...delta)
    const still = gap===0
    $('gap').textContent = 'Start to finish: '+Number(gap.toFixed(2))+' units'
    $('offset').textContent = offset===0?'On plane':offset
    $('word').textContent = word==='RD'?'R → D = G':word==='GG'?'G → G':word
    $('where').textContent = points.map(([x,y])=>'('+x+', '+y+')').join(' → ')
    $('verdict').textContent = still ? (word==='GG'?'Back at the start.':'The bead stays put.') :
        word==='GG'?'One whole cell along y.':word==='D'?'Reflected across the diagonal.':
        slide?'Half a cell along y, even on the plane.':'Reflected without a slide.'
    $('caption').textContent = (diagonal?'Blue: the diagonal mirror D.':'Blue: the plane of G.')+' Gold starts. Coral finishes.'
}

function drawGarden() {
    if (!$('garden').open) return
    const {patch,cluster,group} = current()
    const runs = wide?patch:cluster
    const {line} = scene($('patch'),runs.flatMap(p=>p.run),Number($('spin').value),shadow)
    for (const {run,g} of runs) line(run,g.flip?'#c94433':'#10747b',wide?1.6:3.5,'none',wide?0.72:1)
    $('count').textContent = group.name+' · '+runs.length+' sprigs'
}

function show() {
    const {group,code} = current()
    $('group').textContent = group.name+' · № '+group.number
    $('code').textContent = code
    for (const b of document.querySelectorAll('[data-slide]')) b.setAttribute('aria-pressed',Number(b.dataset.slide)===slide)
    for (const b of document.querySelectorAll('[data-word]')) b.setAttribute('aria-pressed',b.dataset.word===word)
    for (const [id,state] of [['above',above],['wide',wide],['shadow',shadow]]) $(id).setAttribute('aria-pressed',state)
    draw()
    drawGarden()
}

function move(value) {
    $('distance').value = value
    draw()
}

async function start() {
    const response = await fetch('../rungs/glide-plane.plang')
    if (!response.ok) throw Error('Could not open the glide score.')
    source = await response.text()
    for (const b of document.querySelectorAll('[data-slide]')) b.onclick = ()=>{slide=Number(b.dataset.slide); show()}
    for (const b of document.querySelectorAll('[data-word]')) b.onclick = ()=>{word=b.dataset.word; show()}
    $('on').onclick = ()=>move(0)
    $('off').onclick = ()=>move(-18)
    $('distance').oninput = draw
    $('above').onclick = ()=>{above=!above; show()}
    $('wide').onclick = ()=>{wide=!wide; show()}
    $('shadow').onclick = ()=>{shadow=!shadow; show()}
    $('garden').ontoggle = drawGarden
    turntable($('patch'),$('spin'),drawGarden)
    turntable(world,$('angle'),draw)
    world.addEventListener('pointerdown',e=>{
        if (!e.target.classList.contains('bead') || e.button!==0) return
        e.stopImmediatePropagation()
        drag = {id:e.pointerId,x:e.clientX,y:e.clientY,offset:Number($('distance').value)}
        world.setPointerCapture(e.pointerId)
    },true)
    world.addEventListener('pointermove',e=>{
        if (drag?.id!==e.pointerId) return
        const [u,v] = direction
        const delta = ((e.clientX-drag.x)*u+(e.clientY-drag.y)*v)/(u*u+v*v)
        move(Math.round(drag.offset+delta/world.getScreenCTM().a))
    })
    world.addEventListener('lostpointercapture',e=>{ if (e.pointerId===drag?.id) drag=null })
    show()
    $('error').textContent = ''
}

start().catch(e=>{ $('error').textContent=e.message })
