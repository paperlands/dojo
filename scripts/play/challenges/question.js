import { paper } from './paper.mjs'
import { fixed, names, opening, pack, unpack, questionPaper } from './question.mjs'
import { makeRelationLayer } from '../../../assets/js/turtling/cue_primitives.js'
import { kindleEnvelope } from '../../../assets/js/turtling/cue_light.js'

const $ = id => document.getElementById(id)
const board = $('board')
const envelope = kindleEnvelope(0,{reducedMotion:true})
const base = paper([...names].map((n,i)=>`jmpto ${i} 0\nlet ${n}`).join('\n'))
const read = questionPaper(base)
base.s.removeChild('host')
const x = i => 36+82*i
const y = h => 190-77*h
const words = ([a,b,c,d]) => `${a} → ${b} = ${c} → ${d}`
const list = bits => [...names].flatMap((_,i)=>bits & 1<<i ? [i+1] : []).join(', ')
let start, state, parent=null

function svg(parent,tag,attrs) {
    const el = document.createElementNS(board.namespaceURI,tag)
    for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,v)
    parent.append(el)
    return el
}

function button(parent,text,act) {
    const el = document.createElement('button')
    el.textContent=text
    el.onclick=act
    parent.append(el)
    return el
}

const beads = [...names].map((n,i)=>{
    const g = svg($('beads'),'g',{class:'bead',tabindex:0,role:'slider','aria-label':'Bead '+n,
        'aria-orientation':'vertical','aria-valuemin':0,'aria-valuemax':2})
    svg(g,'circle',{r:16,style:'fill:var(--blue)'})
    svg(g,'text',{y:5}).textContent=n
    g.onkeydown = e => {
        const delta = {ArrowUp:1,ArrowRight:1,ArrowDown:-1,ArrowLeft:-1}[e.key]
        if (!delta) return
        e.preventDefault()
        place(i,Number(state.pose[i])+delta*(state.shelves===2 ? 2 : 1))
    }
    return g
})

function place(i,h) {
    const height = String(Math.min(2,Math.max(0,h)))
    if (state.pose[i]===height) return
    change({pose:state.pose.slice(0,i)+height+state.pose.slice(i+1)})
}

const local = e => new DOMPoint(e.clientX,e.clientY).matrixTransform(board.getScreenCTM().inverse())
let drag = null
function move(e) {
    if (drag?.id!==e.pointerId) return
    const h = (190-local(e).y)/77
    place(drag.i,state.shelves===2 ? (h>=1 ? 2 : 0) : Math.round(h))
}
board.onpointerdown = e => {
    if (drag || e.button!==0) return
    const i=Math.max(0,Math.min(4,Math.round((local(e).x-x(0))/82)))
    drag={id:e.pointerId,i}
    board.setPointerCapture(e.pointerId)
    move(e)
}
board.onpointermove = move
board.onlostpointercapture = () => { drag=null }

const rules = Array.from({length:5},(_,i)=>{
    const bit = 1<<i
    const keep = button($('rules'),'Keep',()=>change({keep:state.keep^bit}))
    const label = document.createElement('b')
    $('rules').append(label)
    const ask = button($('rules'),'Ask',()=>change({ask:i,keep:state.keep & ~bit}))
    ask.className='query'
    return {keep,label,ask}
})

const picks = ['First tail','First tip','Second tail','Second tip'].map((label,i)=>{
    const el = document.createElement('select')
    el.setAttribute('aria-label',label)
    for (const letter of names) el.add(new Option(letter,letter))
    $('edit').append(['',' → ',' = ',' → '][i],el)
    el.onchange = () => change({jumps:picks.map(p=>p.value).join(''), ask:4, keep:state.keep & ~16})
    return el
})

function light(jumps,stroke,width) {
    const at = name => {
        const i = names.indexOf(name)
        return [x(i),y(state.pose[i])]
    }
    const spans = [0,2].map(i=>({from:at(jumps[i]),to:at(jumps[i+1]),directed:true}))
    makeRelationLayer({spans,envelope}).paint({
        now:0,palette:{ light:true },project:(a,b)=>[a,b],sink:{
            strokePolyline(runs) {
                for (const run of runs) svg($('lines'),'polyline',{points:run.join(' '),stroke,'stroke-width':width})
            },
        },
    })
}

function inspect() {
    const result = read(state)
    const fits = result.allowed-result.breaks.length
    $('count').textContent = `Of ${state.shelves**5} arrangements, ${result.allowed} keep all the promises. ${fits} fit the question. ${result.breaks.length} break it.`
    $('cases').replaceChildren()
    if (result.breaks.length) {
        button($('cases'),'Try a break',()=>{
            const next = (result.breaks.indexOf(state.pose)+1)%result.breaks.length
            change({pose:result.breaks[next]})
        })
    }
    if (parent) button($('cases'),'Undo the variation',()=>{
        const saved=parent
        parent=null
        change(saved)
    })
    if (result.variations.length && !parent) {
        const hint=document.createElement('p')
        hint.textContent='What is just enough to let it break? Try a different paper:'
        $('cases').append(hint)
        for (const {drop,addShelf,pose} of result.variations) {
            const label=[addShelf && 'Add a shelf',drop && 'Release '+list(drop)].filter(Boolean).join(' + ')
            button($('cases'),label,()=>{
                parent=state
                change({keep:state.keep & ~drop,shelves:addShelf ? 3 : state.shelves,pose})
            })
        }
    }
    const explanation = result.supports().map(({terms,scale})=>{
        const sum = terms.map(({index,weight},j)=>(weight<0?' − ':j?' + ':'')+'line '+(index+1)).join('')
        return (sum||'Zero')+' gives '+(scale===2?'twice ':'')+'line '+(state.ask+1)+'.'
    })
    if (!result.allowed) explanation.unshift('No arrangement qualifies on these shelves. There was nothing to test.')
    else if (!explanation.length) explanation.push(result.breaks.length
        ? 'A single break is enough. Check all the blue promises in that picture.'
        : 'No break on these shelves. No proof found by adding or subtracting the promises.')
    $('proof').replaceChildren()
    for (const text of explanation) {
        const p = document.createElement('p')
        p.textContent=text
        $('proof').append(p)
    }
}

function change(update) {
    state = {...state,...update}
    const result = read(state)
    const jump = [...fixed,state.jumps]
    const [a,b,c,d] = jump[state.ask]
    $('title').textContent = b===c ? `Must ${b} be halfway from ${a} to ${d}?` : `Must ${a} → ${b} equal ${c} → ${d}?`
    $('receipt').textContent=''
    $('letter').hidden=true
    $('middle').style.display = state.shelves===3 ? '' : 'none'
    $('scope').textContent = state.shelves===2 ? 'Add a middle shelf' : 'Remove middle shelf'
    $('stops').replaceChildren()
    $('lines').replaceChildren()
    for (const [i,bead] of beads.entries()) {
        for (const h of state.shelves===2 ? [0,2] : [0,1,2])
            svg($('stops'),'circle',{cx:x(i),cy:y(h),r:5,style:'fill:#d6cdb7'})
        bead.setAttribute('transform',`translate(${x(i)},${y(state.pose[i])})`)
        bead.setAttribute('aria-valuenow',state.pose[i])
    }
    rules.forEach(({keep,ask,label},i)=>{
        const held = Boolean(state.keep & 1<<i), query = state.ask===i
        label.textContent = (i+1)+'. '+words(jump[i])
        label.dataset.ask = query
        keep.disabled=query
        keep.setAttribute('aria-pressed',held)
        keep.setAttribute('aria-label','Keep line '+(i+1))
        keep.classList.toggle('miss',Boolean(result.broken & 1<<i))
        ask.setAttribute('aria-pressed',query)
        ask.setAttribute('aria-label','Ask line '+(i+1))
        if (held) light(jump[i],result.broken & 1<<i ? 'var(--red)' : 'var(--blue)',4)
    })
    light(jump[state.ask],'var(--plum)',2)
    picks.forEach((p,i)=>{p.value=state.jumps[i]})
    $('source').textContent = result.clauses.map((text,i)=>`${i+1}. ${i===state.ask?'Ask ':state.keep & 1<<i?'Keep':'Rest'}   ${text}`).join('\n')
    $('report').textContent = result.offShelf ? 'Some beads are between shelves. Move them or put the shelf back.' :
        result.status==='outside' ? 'Not yet. Fix the red promises: '+list(result.broken)+'.' :
        result.status==='fits' ? 'It fits here. Can you find a way to break it?' :
        'A counterexample! Every promise holds, but the question fails.'
    if ($('clues').open) inspect()
}

$('clues').ontoggle = ()=>{ if ($('clues').open) inspect() }
$('flat').onclick = ()=>change({pose:'00000'})
$('scope').onclick = ()=>change({shelves:5-state.shelves})
$('return').onclick = ()=>{parent=null;change(start)}
$('send').onclick = async () => {
    const url = new URL(location.href)
    url.hash = pack(state)
    $('letter').value = url.href
    $('letter').hidden=false
    $('letter').select()
    try {
        await navigator.clipboard.writeText(url.href)
        $('receipt').textContent='Copied. Open on this host.'
    } catch {
        $('receipt').textContent='Copy the link below.'
    }
}
function receive() {
    const token = location.hash.slice(1)
    parent=null
    start = unpack(token) ?? opening
    $('clues').open=false
    change(start)
    if (token && !unpack(token)) $('receipt').textContent='Unknown link. Showing the original question.'
}
window.onhashchange=receive
receive()
