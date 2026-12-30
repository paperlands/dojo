import { act, crystal, home, width } from './crystal.mjs'
import { cell, period } from './vine.mjs'
import { scene, svg, turntable } from './turntable.mjs'

const $ = id=>document.getElementById(id)
const world = $('world'), gardens = new Map()
let source, rise = 1, hand = 1, word = '', wide = false, above = false

function garden() {
    const key = rise+':'+hand
    if (!gardens.has(key)) gardens.set(key,crystal(source,rise,hand))
    return gardens.get(key)
}


function draw(trail) {
    const {patch,seed} = garden()
    const now = trail.at(-1)
    const shift = {...home,a:now.a,b:now.b,h:4*cell(now.h).storey}
    const block = patch.filter(({g})=>wide || !(g.a || g.b || cell(g.h).storey))
    const centre = block.map(({run})=>run.map(p=>act(shift,p)))
    const path = trail.map(g=>act(g,seed[0]))
    const active = seed.map(p=>act(now,p))
    const corners = Array.from({length:8},(_,i)=>act(shift,[(i&1?1:-1)*width/2,(i&2?1:-1)*width/2,i&4?period:0]))
    const axis = [[0,0,0],[0,0,period]]
    const bounds = [...corners,...centre.flat(),...path,...axis,...seed]
    const {line,dot,box,project} = scene(world,bounds,Number($('angle').value),above)
    box(corners)
    for (const [i,label] of [[1,'A'],[2,'B'],[4,'C']]) {
        if (above && i===4) continue
        const [x,y] = project(corners[0].map((v,k)=>(v+corners[i][k])/2))
        svg(world,'text',{x,y:y+5,'text-anchor':'middle'},label)
    }
    line(axis,'#b47709',2,'4 5')
    for (const [i,{g}] of block.entries()) {
        const local = !g.a && !g.b && !cell(g.h).storey
        line(centre[i],'#147477',local?3.5:1.7,'none',local?0.9:0.36)
    }
    if (word) line(seed,'#b47709',3)
    line(path,'#754887',2,'4 5')
    for (const p of path.slice(1,-1)) dot(p,'#754887',4)
    line(active,'#fffdf7',7)
    line(active,'#c94433',4)
    dot(path[0],'#b47709',10)
    dot(path.at(-1),'#c94433',6)
}

function height(h) {
    const {storey,layer} = cell(Math.abs(h))
    return (h<0?'−':'')+(storey || (layer?'':'0'))+['','¼','½','¾'][layer]
}

function show() {
    const {group,code} = garden()
    const trail = group.walk(word)
    const {a,b,h,q} = trail.at(-1)
    for (const b of document.querySelectorAll('[data-rise]')) b.setAttribute('aria-pressed',Number(b.dataset.rise)===rise)
    $('above').setAttribute('aria-pressed',above)
    $('wide').setAttribute('aria-pressed',wide)
    $('group').textContent = group.name+' · № '+group.number
    $('hand').textContent = 'Sprig: '+(hand===1?'original':'reflected')+' · '+(group.m?'nonsymmorphic':'symmorphic')
    $('word').textContent = [...word].map(k=>k===k.toUpperCase()?k:k.toUpperCase()+'⁻¹').join(' · ') || 'Start'
    $('word').scrollTop = $('word').scrollHeight
    $('where').textContent = `A: ${a} · B: ${b} · C: ${height(h)} · turn: ${q*90}°`
    $('verdict').textContent = !(a||b||h||q) ? (word?'Home again!':'At home.') :
        q ? 'The sprig has turned.' : 'Facing the same way, but not home.'
    $('clear').disabled = $('undo').disabled = !word
    $('swap').disabled = word.length<2
    $('code').textContent = code
    draw(trail)
}

function redraw() { draw(garden().group.walk(word)) }

async function start() {
    const response = await fetch('../rungs/crystal-garden.plang')
    if (!response.ok) throw Error('Could not open the garden score.')
    source = await response.text()
    show()
    $('error').textContent = ''
    for (const b of document.querySelectorAll('[data-rise]')) b.onclick = ()=>{ rise=Number(b.dataset.rise); show() }
    for (const b of document.querySelectorAll('[data-step]')) b.onclick = ()=>{ word+=b.dataset.step; show() }
    for (const b of document.querySelectorAll('[data-word]')) b.onclick = ()=>{ word=b.dataset.word; show() }
    $('undo').onclick = ()=>{ word=word.slice(0,-1); show() }
    $('clear').onclick = ()=>{ word=''; show() }
    $('swap').onclick = ()=>{ word=word.slice(0,-2)+word.at(-1)+word.at(-2); show() }
    $('wide').onclick = ()=>{ wide=!wide; show() }
    $('above').onclick = ()=>{ above=!above; show() }
    $('flip').onclick = ()=>{ hand=-hand; show() }
    $('mirror').onclick = ()=>{ hand=-hand; rise=cell(-rise).layer; word=''; show() }
    turntable(world,$('angle'),redraw)
}
start().catch(e=>{ $('error').textContent = e.message })
