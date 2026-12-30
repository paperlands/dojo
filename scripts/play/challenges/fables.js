import { tales, story } from './fables.mjs'

const $ = id => document.getElementById(id)
const page = $('page')
const paint = {teal:'#08776e',coral:'#c44736',steelblue:'#335f87',goldenrod:'#be7611',gold:'#d29313',silver:'#a8aa9b'}
const washes = {wing:'#ace1cd',twin:'#ace1cd',eye:'#ffcd69',eyes:'#ffcd69',crown:'#ffd374',homes:'#c5e1ed',glow:'#ffda70',ears:'#f7b18a',face:'#9bd2c4',whiskers:'#abe3d9',fins:'#99d8ce',star:'#ffd471'}
const pens = {yours:6,mine:6,eyes:4,whispers:2.5,rays:2}
const keys = {ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}
let tale, source, world, alternate, demo, drag, size, generation = 0
let cursor, writing, strokes, steps

function svg(tag,attrs) {
    const node = document.createElementNS(page.namespaceURI,tag)
    for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v)
    return node
}

function draw() {
    const paths = []
    for (const {name,color,thickness,runs} of world.ink()) {
        for (const run of runs) {
            if (!run.length) continue
            const leaf = name === 'branches' && run.length === 5
            const stroke = leaf ? paint.gold : paint[color] ?? color
            const width = thickness ? Math.max(1.35,thickness/2) : pens[name] ?? 2
            const d = 'M'+run.map(([x,y])=>x+','+y).join(' ')+(run.length===1?'l0 0':'')
            paths.push(svg('path',{d,stroke,'stroke-width':width,fill:leaf?'#ffe2a1':washes[name]??'none','fill-opacity':.56}))
        }
    }
    $('ink').replaceChildren(...paths)
    for (const grip of $('hands').children) {
        const [x,y] = world.position(grip.dataset.name)
        grip.setAttribute('transform',`translate(${x} ${y})`)
    }
    $('cursor')?.remove()
    if (tale.pen && document.activeElement===page) {
        page.append(svg('circle',{id:'cursor',cx:cursor[0],cy:-cursor[1],r:3,opacity:writing?1:.6}))
    }
    if (tale.key==='kings-gifts') {
        const a = world.reading('first'), b = world.reading('last')
        $('hint').textContent = `Teal: ${a} then ${b} → ${world.lines('yours').length} coins · Gold: ${b} then ${a} → ${world.lines('mine').length} coins`
    }
}

function restart(change = false) {
    $('issue').textContent = ''
    const fresh = story(tale,source,alternate)
    if (change && tale.key!=='tag-you') {
        const leaders = tale.cottages ? ['one'] : Object.keys(tale.grips ?? {})
        for (const name of leaders) fresh.move(name,...world.position(name))
    }
    if (!change) strokes = demo ? tale.sample : []
    for (const run of strokes) {
        for (const p of run) fresh.pen(p)
        fresh.pen(null)
    }
    world = fresh
    steps = strokes.reduce((n,run)=>n+run.length,0)
    cursor = [0,30]
    writing = false
    $('code').textContent = world.code
    $('copy').textContent = 'Copy drawing'
    const edit = tale.edit?.[+alternate]
    $('line').textContent = tale.lines ?? (edit.includes('\n') ? edit : world.code.split('\n').find(s=>s.includes(edit)).trim())
    if (tale.choices) [...$('rules').children].forEach((b,i)=>b.setAttribute('aria-pressed',i===+alternate))
    draw()
}

function move(name,x,y) {
    if (tale.key==='tag-you') {
        const [a,b] = world.position(name)
        if (Math.hypot(x-a,y-b)<3) return
        if (++steps>350) {
            $('issue').textContent = 'A long round! Start again for a fresh trail.'
            return
        }
    }
    world.move(name,x,y)
    draw()
}

function pen(p, start = false) {
    if (start) {
        if (demo) {
            demo = false
            restart()
        }
        strokes.push([])
    }
    writing = !!p
    if (p) {
        if (steps>=800) {
            $('issue').textContent = 'This sheet is full. Start again for a fresh sheet.'
            return
        }
        cursor = p
        strokes.at(-1).push(p)
        steps++
    }
    world.pen(p)
    draw()
}

function button(label,act) {
    const b = document.createElement('button')
    b.textContent = label
    b.onclick = act
    $('rules').append(b)
}

function open(index,code) {
    drag = null
    source = code
    tale = tales[index]
    alternate = false
    demo = !!tale.sample
    size = tale.size ?? 152
    const prev = tales.at(index-1), next = tales[(index+1)%tales.length]
    $('prev').textContent = '← '+prev.place
    $('prev').href = '#'+prev.key
    $('seed').href = 'seeds.html#'+tale.key
    $('next').textContent = next.place+' →'
    $('next').href = '#'+next.key
    for (const a of $('places').children) {
        if (a.hash==='#'+tale.key) a.setAttribute('aria-current','page')
        else a.removeAttribute('aria-current')
    }
    $('chapter').textContent = `${String(index+1).padStart(2,'0')}   /   ${tale.place.toUpperCase()}`
    $('title').textContent = tale.title
    $('story').textContent = tale.story
    $('invitation').textContent = tale.play
    $('hint').textContent = tale.pen ? 'Draw to replace the example. Keys: Space lifts or lowers the pen, arrows move.' : 'Drag a dotted ring or use the arrow keys.'
    page.setAttribute('viewBox',[-size,-.75*size,2*size,1.5*size].join(' '))
    page.classList.toggle('night',tale.key==='moon-face')
    page.tabIndex = tale.pen ? 0 : -1
    $('hands').replaceChildren()
    for (const name in tale.grips) {
        const handle = svg('g',{class:'handle','data-name':name,tabindex:0,'aria-label':name+' · move with arrows'})
        handle.append(svg('circle',{r:13,class:'halo'}),svg('circle',{r:17}))
        $('hands').append(handle)
    }
    $('rules').replaceChildren()
    if (tale.choices) tale.choices.forEach((name,i)=>button(name,()=>{
        if (+alternate===i) return
        if (writing) pen(null)
        alternate = !!i
        restart(true)
    }))
    else {
        button('Let it rain',()=>move('river',0,24))
        button('Let it dry',()=>move('river',0,-10))
    }
    restart()
}

function local(e) {
    const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(page.getScreenCTM().inverse())
    return [p.x,-p.y]
}
page.onpointerdown = e=>{
    if (!world || drag || e.button!==0) return
    const [x,y] = local(e)
    if (tale.pen) {
        if (writing) pen(null)
        pen([x,y],true)
        drag = {id:e.pointerId}
    } else {
        const handle = e.target.closest('.handle')
        if (!handle) return
        handle.focus({preventScroll:true})
        const name = handle.dataset.name
        const [a,b] = world.position(name)
        drag = {id:e.pointerId,name,dx:x-a,dy:y-b}
    }
    page.setPointerCapture(e.pointerId)
}
page.onpointermove = e=>{
    if (drag?.id!==e.pointerId) return
    const [x,y] = local(e)
    if (!tale.pen) move(drag.name,x-drag.dx,y-drag.dy)
    else if (Math.abs(x)<=size && Math.abs(y)<=size*.75) pen([x,y],!writing)
    else if (writing) pen(null)
}
page.onlostpointercapture = e=>{
    if (drag?.id!==e.pointerId) return
    drag = null
    if (writing) pen(null)
}
page.onfocus = ()=>{ if (tale?.pen) draw() }
page.onblur = ()=>{ if (writing) pen(null); $('cursor')?.remove() }
page.onkeydown = e=>{
    if (!world || drag) return
    if (tale.pen && e.key===' ') {
        e.preventDefault()
        if (!e.repeat) pen(writing?null:cursor,!writing)
        return
    }
    if (!Object.hasOwn(keys,e.key)) return
    e.preventDefault()
    const name = e.target.dataset.name
    const [dx,dy] = keys[e.key], step = e.shiftKey?12:4
    if (name) {
        const [x,y] = world.position(name)
        move(name,x+dx*step,y+dy*step)
    } else if (tale.pen) {
        cursor = [cursor[0]+dx*step,cursor[1]+dy*step].map((v,i)=>{
            const limit = i ? size*.75 : size
            return Math.min(limit,Math.max(-limit,v))
        })
        if (writing) pen(cursor)
        else draw()
    }
}
$('clear').onclick = ()=>{ demo=false; restart() }
$('copy').onclick = async ()=>{
    try {
        await navigator.clipboard.writeText(world.code)
        $('copy').textContent = 'Copied'
    } catch {
        window.getSelection().selectAllChildren($('code'))
        $('copy').textContent = 'Selected · copy now'
    }
}
async function visit() {
    const token = ++generation
    const i = Math.max(0,tales.findIndex(t=>'#'+t.key===location.hash))
    const file = await fetch('../rungs/'+tales[i].key+'.plang')
    if (!file.ok) throw Error('Could not open this drawing')
    const code = await file.text()
    if (token===generation) open(i,code)
}
for (const t of tales) {
    const link = document.createElement('a')
    link.href = '#'+t.key
    link.textContent = t.place
    $('places').append(link)
}
window.onunhandledrejection = e=>{ $('issue').textContent = e.reason.message }
window.onerror = message=>{ $('issue').textContent = message }
window.onhashchange = visit
visit()
