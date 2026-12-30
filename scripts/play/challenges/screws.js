import { drawing, fold, screws, sides, signs, walk, walkBack } from './screws.mjs'
import { scene, svg, turntable } from './turntable.mjs'

const $ = id=>document.getElementById(id)
const world = $('world')
const corners = Array.from({length:8},(_,n)=>sides.map((length,i)=>n&(1<<i)?length:0))
const axes = [
    [[0,17.5,0],[60,17.5,0]],
    [[0,0,20],[0,70,20]],
    [[15,0,0],[15,0,80]],
]
let garden, word = 'ZYX', stage = 0, folded = false, above = false

function draw(trail) {
    const {seed} = garden
    const {sprigs,route} = drawing(garden,trail,stage,folded)
    const path = route.map(run=>run[0])
    const bounds = [...corners,...sprigs.flat(),...route.flat()]
    const {line,dot,box,project} = scene(world,bounds,Number($('angle').value),above)
    box(corners)
    for (const [i,axis] of axes.entries()) {
        if (above && i===2) continue
        line(axis,'#937b46',1.6,'3 5')
        const [x,y] = project(axis[1])
        svg(world,'text',{x,y:y-5,'text-anchor':'middle'},'XYZ'[i])
    }
    for (const sprig of sprigs) line(sprig,'#10747b',sprigs.length===4?3:1.8,'none',sprigs.length===4?1:0.45)
    line(seed,'#b47709',3)
    for (const visit of route.slice(1,-1)) line(visit,'#754887',2,'none',0.55)
    line(path,'#754887',2,'4 5')
    for (const p of path.slice(1,-1)) dot(p,'#754887',4)
    line(route.at(-1),'#fffdf7',7)
    line(route.at(-1),'#c94433',4)
    dot(path[0],'#b47709',10)
    dot(path.at(-1),'#c94433',6)
}

function show() {
    const trail = walk(word)
    const end = trail.at(-1)
    const address = folded ? fold(end) : end
    const atHome = end.every(n=>!n)
    const same = fold(end).every(n=>!n)
    $('word').textContent = [...word].map(k=>k===k.toUpperCase()?k:k.toUpperCase()+'⁻¹').join(' → ') || 'Start'
    $('word').scrollTop = $('word').scrollHeight
    $('where').textContent = (folded?'Half-cell remainders':'Half-cell address')+': ('+address.join(', ')+')'
    $('signs').textContent = signs(end).map((s,i)=>(s>0?'+':'−')+'xyz'[i]).join('   ')
    $('verdict').textContent = atHome ? (word?'Home again!':'At home.') :
        same ? (folded?'Home only in the folded garden.':'Same way round, different cell.') :
        'Half-turn about the '+('xyz'[signs(end).indexOf(1)])+' direction.'
    $('undo').disabled = $('clear').disabled = !word
    $('back').disabled = atHome
    $('reverse').disabled = word.length<2
    $('fold').setAttribute('aria-pressed',folded)
    $('above').setAttribute('aria-pressed',above)
    for (const b of document.querySelectorAll('[data-word]')) b.setAttribute('aria-pressed',b.dataset.word===word)
    for (const b of document.querySelectorAll('[data-stage]')) {
        b.setAttribute('aria-pressed',Number(b.dataset.stage)===(folded?0:stage))
        b.disabled = folded && Number(b.dataset.stage)>0
    }
    draw(trail)
}

async function start() {
    const response = await fetch('../rungs/three-screws.plang')
    if (!response.ok) throw Error('Could not open the staircase score.')
    garden = screws(await response.text())
    $('code').textContent = garden.code
    for (const b of document.querySelectorAll('[data-word]')) b.onclick = ()=>{ word=b.dataset.word; show() }
    for (const b of document.querySelectorAll('[data-step]')) b.onclick = ()=>{ word+=b.dataset.step; show() }
    for (const b of document.querySelectorAll('[data-stage]')) b.onclick = ()=>{ stage=Number(b.dataset.stage); show() }
    $('fold').onclick = ()=>{ folded=!folded; show() }
    $('above').onclick = ()=>{ above=!above; show() }
    $('undo').onclick = ()=>{ word=word.slice(0,-1); show() }
    $('reverse').onclick = ()=>{ word=[...word].reverse().join(''); show() }
    $('back').onclick = ()=>{ word+=walkBack(word); show() }
    $('clear').onclick = ()=>{ word=''; show() }
    turntable(world,$('angle'),()=>draw(walk(word)))
    show()
    $('error').textContent = ''
}

start().catch(e=>{ $('error').textContent=e.message })
