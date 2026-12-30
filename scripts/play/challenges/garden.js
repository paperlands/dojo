import { bar, cloth, crossing, puzzle } from './garden.mjs'
import { makeRelationLayer } from '../../../assets/js/turtling/cue_primitives.js'
import { kindleEnvelope } from '../../../assets/js/turtling/cue_light.js'

const $ = id => document.getElementById(id)
const blue = 'var(--blue)', gold = 'var(--gold)', plum = 'var(--plum)', grey = 'var(--faint)'
const xy = ([x,y]) => [x,-y]
const dist = ([x,y],[u,v]) => Math.hypot(x-u,y-v)
const clamp = (x,a,b) => Math.max(a,Math.min(b,x))
const envelope = kindleEnvelope(0,{reducedMotion:true})
const entries = [
    ['threads','Crossed threads','Drag either red bead. Which crossing is tied?',threads],
    ['still','One finger still','Pull B up. Now keep a different bead still and try the same pull.',still],
    ['twins','Two different machines','Pull B in either drawing. Then try the middle with a gold ring.',twins],
    ['shape','Invisible parallelogram','Make the arrows equally long. Can you keep them that way as you move?',shape],
    ['stitch','The missing stitch','Leave out one rule. Pull B. What can you leave out next?',stitch],
    ['carry','Carry a jump'],
]

function node(parent,name,attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg',name)
    for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v)
    parent.append(el)
    return el
}

function line(layer,points,stroke=grey,dash='none',width=2) {
    node(layer,'polyline',{points:points.map(xy).join(' '),stroke,'stroke-width':width,'stroke-dasharray':dash})
}

function arrow(layer,a,b,stroke) {
    const lamp = makeRelationLayer({spans:[{from:a,to:b,directed:true}],envelope})
    lamp.paint({now:0,palette:{light:true},project:(p,q)=>[p,q],sink:{
        strokePolyline(runs) {
            for (const run of runs) line(layer,run,stroke,'none',2.6)
        },
    }})
}

function dot(layer,p,fill,r=5) {
    const [cx,cy] = xy(p)
    node(layer,'circle',{cx,cy,r,style:'fill:'+fill})
}

function label(layer,p,text,dy=21) {
    node(layer,'text',{x:p[0],y:-p[1]+dy,'text-anchor':'middle'}).textContent = text
}

function ring(layer,p,r=11) {
    const [cx,cy] = xy(p)
    node(layer,'circle',{cx,cy,r,class:'ring'})
}

function handle(svg,key,move) {
    const g = node(svg,'g',{class:'handle',tabindex:0,role:'button','aria-label':key+'. Arrow keys move it. Enter lifts.'})
    node(g,'circle',{r:18,fill:'transparent',style:'stroke:none;fill:transparent'})
    const ink = key==='M' ? gold : 'var(--red)'
    node(g,'circle',{class:'rim',r:10,style:'fill:var(--paper);stroke:'+ink,'stroke-width':1.4})
    dot(g,[0,0],ink,8)
    let at, drag
    const local = e => {
        const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse())
        return [p.x,-p.y]
    }
    g.onpointerdown = e => {
        if (drag || e.button!==0) return
        const [x,y] = local(e)
        drag = {id:e.pointerId,dx:x-at[0],dy:y-at[1]}
        g.setPointerCapture(e.pointerId)
    }
    g.onpointermove = e => {
        if (e.pointerId!==drag?.id) return
        const [x,y] = local(e)
        move(key,Math.round(x-drag.dx),Math.round(y-drag.dy))
    }
    g.onlostpointercapture = () => { drag = null }
    g.onkeydown = e => {
        const step = e.shiftKey ? 1 : 4
        const d = {ArrowUp:[0,step],ArrowDown:[0,-step],ArrowLeft:[-step,0],ArrowRight:[step,0],Enter:[0,24],' ':[0,24]}[e.key]
        if (!d) return
        e.preventDefault()
        move(key,at[0]+d[0],at[1]+d[1])
    }
    return p => {
        at = p
        g.setAttribute('transform','translate('+xy(at)+')')
    }
}

function panel(keys,move) {
    const fig = document.createElement('figure')
    const svg = node(fig,'svg',{viewBox:'-168 -115 336 230'})
    const ink = node(svg,'g',{})
    const hands = new Map([...keys].map(key=>[key,handle(svg,key,move)]))
    const caption = document.createElement('figcaption')
    fig.append(caption)
    $('boards').append(fig)
    return (at,title,paint) => {
        ink.replaceChildren()
        paint(ink)
        for (const [key,p] of Object.entries(at)) {
            if (key===key.toLowerCase()) continue
            if (hands.has(key)) hands.get(key)(p)
            else dot(ink,p,key==='M'||key==='P' ? gold : blue)
            label(ink,p,key,key==='P' ? -10 : p[1] > 80 ? 24 : ['B','C'].includes(key) ? -15 : 22)
        }
        caption.textContent = title
    }
}

function button(text,action) {
    const b = document.createElement('button')
    b.textContent = text
    b.onclick = action
    $('tools').append(b)
    return b
}
function press(b,on) { b.setAttribute('aria-pressed',String(on)) }
function answer(text) { if ($('answer').textContent!==text) $('answer').textContent=text }
function book(why,...boards) {
    $('why').textContent = why
    $('book').replaceChildren(...boards.map(b=>{
        const pre = document.createElement('pre')
        pre.textContent = b.source
        return pre
    }))
}

function threads(source) {
    const boards = [crossing(source,false),crossing(source,true)]
    if (Math.random()<.5) boards.reverse()
    let peek = false
    const views = boards.map(()=>panel('B',move))
    const reveal = button('See the middles',()=>{peek=!peek;paint()})
    button('Lift both',()=>move('B',52,81))
    button('Bring them home',()=>move('B',100,55))
    function move(key,x,y) {
        for (const b of boards) b.pull(key,clamp(x,18,135),clamp(y,-24,83))
        paint()
    }
    function paint() {
        press(reveal,peek)
        boards.forEach((b,i)=>{
            const {at,necessary} = b.compare()
            const {A,B,C,D,p,q} = at
            views[i](at,peek ? necessary ? 'One middle' : 'Two middles' : 'Thread '+(i+1),ink=>{
                line(ink,[A,B],blue)
                line(ink,[C,D],gold)
                if (!peek) return
                dot(ink,p,plum)
                if (necessary) ring(ink,p,8)
                else dot(ink,q,plum)
            })
        })
        answer(peek ? 'Can you put the two middles together without tying them?' : 'Watch C and D. Which pair moves when you lift B?')
    }
    book('The same pull goes to two drawings. One repeats a point; the other starts two different points in the same place.',...boards)
    paint()
}

function still() {
    let board, held, target=[90,0]
    const show = panel('B',(_,x,y)=>{target=[clamp(x,36,132),clamp(y,-72,72)];pull()})
    const choices = ['A','M',''].map(k=>[k,button(k ? 'Hold '+k : 'Let go',()=>choose(k))])
    function choose(key) {
        held=key
        board?.close()
        board=bar(key)
        for (const [k,b] of choices) press(b,k===held)
        book('Each choice starts at the same three marks and repeats your last pull on B. Holding a bead fixes its starting position. The middle rule never changes.',board)
        pull()
    }
    function pull() {
        board.pull('B',...target)
        const at=board.read()
        show(at,'',ink=>{
            line(ink,[[-90,0],[90,0]],grey,'2 5',1.5)
            arrow(ink,at.A,at.M,blue)
            arrow(ink,at.M,at.B,blue)
            if (held) ring(ink,at[held])
        })
        answer(held==='M' ? 'What does A do when B goes up?' : held==='A' ? 'If B goes up two dots, how far does M go?' : 'No finger is holding A or M. Which way does each move?')
    }
    choose('A')
}

function twins() {
    const boards = [bar('A',true),bar('A')]
    const views = boards.map(b=>panel(b.offers('M') ? 'BM' : 'B',move))
    function move(key,x,y) {
        if (key==='B') for (const b of boards) b.pull('B',clamp(x,30,135),clamp(y,-70,70))
        else boards[1].pull('M',clamp(x,-30,22),clamp(y,-35,35))
        paint()
    }
    function paint() {
        const ends=boards.map((b,i)=>{
            const at=b.read()
            views[i](at,i ? 'Keep both halves equal' : 'Read the middle',ink=>{
                ring(ink,at.A)
                line(ink,[at.A,at.B],blue)
            })
            return at.B
        })
        answer(dist(...ends)<.001 ? 'Can you move B by pulling M?' : 'Only one machine takes a request at M. Pull B to bring them together.')
    }
    button('Move both ends',()=>move('B',90,boards[0].read().B[1]>0 ? -44 : 44))
    button('Move the middle',()=>move('M',0,boards[1].read().M[1]>0 ? -30 : 30))
    book('A stays put. Both machines place M halfway along AB. A reading gives M a position; an equality also lets your hand start at M.',...boards)
    paint()
}

function shape(source) {
    let round=0, board, reveal=false
    const show=panel('B',move)
    const clue=button('Show the other sides',()=>{reveal=!reveal;paint()})
    button('Borrow the jump',()=>{
        const {landing}=board.inspect()
        move('B',...landing)
    })
    button('Another jump',()=>{round++;begin()})
    function begin() {
        board?.close()
        board=puzzle(source,round)
        reveal=false
        book('The red tip is free. The pale dots remember places where your jump was within two units of the blue length. Only one landing gives the same direction too. The figure below starts before the four corners are moved into this puzzle.',board)
        paint()
    }
    function move(_,x,y) {
        board.pull('B',clamp(x,-40,150),clamp(y,-88,88))
        paint()
    }
    function paint() {
        const {at,trace,fixed,moving,close,meets}=board.inspect()
        const {A,B,C,D}=at
        press(clue,reveal)
        show(at,'Blue '+fixed.toFixed(1)+'   ·   Gold '+moving.toFixed(1),ink=>{
            for (const p of trace) dot(ink,p,'#9d81b8',2.8)
            if (reveal || meets) {
                line(ink,[A,D],grey,'4 4')
                line(ink,[C,B],grey,'4 4')
            }
            arrow(ink,A,C,blue)
            arrow(ink,D,B,gold)
            if (close) ring(ink,B,14)
        })
        answer(meets ? 'Same jump. Trace A → C → B → D → A. Can you find another landing of the same length?' :
            close ? 'Close in length. Can you match the direction too?' :
            moving>fixed ? 'Shorten the gold jump. Watch for purple dots.' : 'Stretch the gold jump. Watch for purple dots.')
    }
    begin()
}

function stitch() {
    const active=[true,true,true]
    let board, target=[78,46]
    const show=panel('B',(_,x,y)=>{target=[clamp(x,22,128),clamp(y,-18,78)];pull()})
    const labels=['P halves AB','P halves CD','A → C = D → B']
    const buttons=labels.map((label,i)=>button(label,()=>{active[i]=!active[i];sew()}))
    function sew() {
        board?.close()
        board=cloth(active)
        buttons.forEach((b,i)=>press(b,active[i]))
        book('A filled button installs a rule. An outline leaves it out. Each change rebuilds from the original paper and repeats the same pull. The two midpoint equations subtract to give the arrow equation; any two recover the third.',board)
        pull()
    }
    function pull() {
        board.pull('B',...target)
        const at=board.read(),{A,B,C,D,P}=at
        const rules=board.inspect()
        show(at,'',ink=>{
            for (const [i,[a,b]] of [[A,B],[C,D]].entries()) {
                line(ink,[a,b],active[i]?blue:grey,active[i]?'none':'4 4')
                const middle=a.map((v,k)=>(v+b[k])/2)
                if (dist(middle,P)>1) ring(ink,middle,5)
            }
            arrow(ink,A,C,active[2]?gold:grey)
            arrow(ink,D,B,active[2]?gold:grey)
        })
        const missing=rules.flatMap((r,i)=>active[i]?[]:[labels[i]+': '+(r.entailed?'follows from the others':r.status==='holds'?'fits now':r.status==='misses'?'broken':'unknown')])
        answer(missing.join('   ·   ') || 'All three are sewn in. Tap a rule to take it out.')
    }
    sew()
}

const requested = new URLSearchParams(location.search).get('bed')
const index = entries.findIndex(([id])=>id===requested)
const entry = entries[index], next = entries[index+1]
async function open() {
    if (!entry?.[3]) { location.replace('index.html');return }
    const [id,title,ask,build]=entry
    document.title=title+' · Dojo'
    $('title').textContent=title
    $('ask').textContent=ask
    $('next').href=next[0]==='carry' ? 'carry.html' : 'play.html?bed='+next[0]
    $('next').textContent=next[1]+' →'
    $('reset').onclick=()=>location.reload()
    let source
    if (id==='threads'||id==='shape') {
        const r=await fetch('../rungs/crossed-threads.plang')
        if (!r.ok) throw Error('Could not open the drawing')
        source=await r.text()
    }
    build(source)
}
open().catch(e=>answer(e.message))
