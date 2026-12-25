import { paper, whichTurn } from './which-turn.mjs'
import { makeRelationLayer } from '../../../assets/js/turtling/cue_primitives.js'
import { kindleEnvelope } from '../../../assets/js/turtling/cue_light.js'

const $ = id => document.getElementById(id)
const color = name => `var(--${name})`
const paperInk = color('paper'), gold = color('gold'), blue = color('blue'), red = color('red')
const threads = [color('silver'),color('teal')]
const names = ['Closed','Open']
const envelope = kindleEnvelope(0, { reducedMotion: true })
const scale = 2.2, cx = 255, cy = 204
const xy = ([x,y]) => [cx + scale*(x-100), cy - scale*y]
const gap = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1])
const clamp = (x,min,max) => Math.max(min,Math.min(max,x))

function svg(parent, tag, attrs) {
    const child = document.createElementNS('http://www.w3.org/2000/svg',tag)
    for (const [key,value] of Object.entries(attrs)) child.setAttribute(key,value)
    parent.append(child)
    return child
}

function dot(parent, [cx,cy], r, fill, stroke = paperInk, width = 2) {
    return svg(parent,'circle',{cx,cy,r,fill,stroke,'stroke-width':width})
}

function line(parent, points, stroke, width) {
    svg(parent,'polyline',{points:points.join(' '),fill:'none',stroke,'stroke-width':width})
}

function arrows(parent, spans, ink, weight) {
    const layer = makeRelationLayer({ spans, envelope })
    layer.paint({ now: 0, palette: { light:true }, project: (a,b) => [a,b], sink: {
        strokePolyline(runs) {
            for (const run of runs) {
                if (run.length === 2) line(parent,run,ink,weight)
                else {
                    line(parent,run,paperInk,weight+2)
                    line(parent,run,ink,weight*.68)
                }
            }
        },
    } })
}

function turn(parent, {from,peg,to}, ink, weight) {
    arrows(parent,[{from,to:peg,directed:true},{from:peg,to,directed:true}],ink,weight)
}

function miniature(el, t, whole = false) {
    el.replaceChildren()
    const ink = whole ? gold : threads[t.i]
    const angle = Math.atan2(t.from[1]-t.to[1], t.to[0]-t.from[0])
    const size = whole ? Math.min(100,26/Math.abs(Math.sin(angle))) : 30
    const peg = whole ? [122,36] : [40,40]
    const end = sign => [peg[0]+sign*size*Math.cos(angle),peg[1]+sign*size*Math.sin(angle)]
    if (gap(t.from,t.to) > 1e-7) {
        turn(el,{from:end(-1),peg,to:end(1)},ink,whole ? 4 : 3.2)
        for (const sign of [-1,1]) {
            const bead = whole || (t.j === 0 && sign < 0) || (t.j === 2 && sign > 0)
            dot(el,end(sign),whole ? 9 : 4.5,bead ? (t.i === 0 ? gold : red) : ink,paperInk,1.3)
        }
    } else dot(el,peg,14,'none',ink,3)
    dot(el,peg,whole ? 9 : 5.5,whole ? gold : blue)
}

function nearEdge(p, {from:a,to:b}) {
    const dx = b[0]-a[0], dy = b[1]-a[1]
    const u = clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy || 1),0,1)
    return gap(p,[a[0]+u*dx,a[1]+u*dy]) <= 11
}

export function play(code) {
    const world = paper(code), study = whichTurn(world)
    const field = $('field'), ink = $('ink'), grid = $('grid'), whole = $('whole')
    const start = [134,47]
    let drawing, focus = [], apart = start
    const hit = ({i,j}) => focus.some(([r,c]) => (r == null || r === i) && (c == null || c === j))
    const together = () => gap(drawing.shortcut.from,drawing.shortcut.to) < 1e-7
    const single = () => focus[0]?.[0] === 2
    const choices = [], tiles = []
    function choose(i,j) {
        const pair = [i,j]
        if (i !== 2 && !single() && focus.length && (i === null || j === null)) {
            const axis = i === null ? 1 : 0, other = 1-axis
            if (focus.every(p => p[other] === focus[0][other])) pair[other] = focus[0][other]
            if (focus.length === 1 && pair[axis] === focus[0][axis]) pair[axis] = null
        } else if (focus.length === 1 && focus[0][0] === i && focus[0][1] === j) pair.fill(null)
        focus = pair.every(x => x === null) ? [] : [pair]
        paint()
    }
    function button(parent, text, i, j, label = text) {
        const b = document.createElement('button')
        b.textContent = text
        b.setAttribute('aria-label',label)
        b.onclick = () => choose(i,j)
        parent.append(b)
        choices.push({b,i,j})
        return b
    }
    grid.append(document.createElement('span'))
    study.steps.forEach((_,j) => {
        const b = button(grid,'',null,j,`Both turns through peg ${j+1}`)
        b.className = 'peg'
        b.append(document.createElement('span'))
        b.firstChild.textContent = j+1
    })
    study.walks.forEach((_,i) => {
        const b = button(grid,names[i],i,null)
        b.className = 'walk'
        b.style.color = threads[i]
        study.steps.forEach((_,j) => {
            const tile = button(grid,'',i,j,`${names[i]} walk, turn ${j+1}`)
            tiles.push(svg(tile,'svg',{viewBox:'0 0 80 80'}))
        })
    })
    whole.onclick = () => choose(2,null)
    choices.push({b:whole,i:2,j:null})
    const source = $('source')
    study.walks.forEach(({text},i) => button(source,text,i,null))
    study.steps.forEach(({text},j) => button(source,text,null,j))
    button(source,world.select('let shortcut =').text,2,null)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([code], { type: 'text/plain;charset=utf-8' }))
    link.target = '_blank'
    link.rel = 'noopener'
    link.textContent = 'Read One Peg in PaperLang'
    source.append(link)

    function paint() {
        ink.replaceChildren()
        const {walks,shortcut} = drawing
        const project = t => ({...t,from:xy(t.from),peg:xy(t.peg),to:xy(t.to)})
        const turns = walks.flat().map(project), short = project(shortcut)
        const lit = turns.filter(hit), quiet = focus.length > 0
        for (const {b,i,j} of choices) {
            const active = i !== null && j !== null ? hit({i,j}) :
                focus.some(([r,c]) => (i == null || r === i) && (j == null || c === j))
            b.setAttribute('aria-pressed',active)
        }
        const backdrop = svg(ink,'g',{opacity:quiet ? .23 : 1})
        for (const t of turns) {
            if (!hit(t)) line(backdrop,[t.from,t.to],threads[t.i],t.i ? 5 : 2.8)
        }
        if (!single()) line(backdrop,[short.from,short.to],gold,3.5)
        for (const t of single() ? [short] : lit) {
            line(ink,[t.from,t.to],paperInk,12)
            turn(ink,t,t === short ? gold : threads[t.i],6)
            for (const p of [t.from,t.to]) dot(ink,p,5,t === short ? gold : threads[t.i])
        }
        const twins = lit.length === 2 && lit[0].j === lit[1].j
        if ((twins || single()) && !together()) {
            const first = twins ? lit[0].j : 1
            const steps = drawing.jumps.slice(first,first+2).map(({from,to}) => ({
                from: xy(from), to: xy(to), directed: true,
            }))
            arrows(ink,steps,gold,twins ? 4 : 3)
        }
        for (const {peg,j} of turns.slice(0,3)) {
            if (lit.some(t => t.j === j)) dot(ink,peg,19,'none',color('ink'),2.4)
            dot(ink,peg,13,blue)
            svg(ink,'text',{x:peg[0],y:peg[1]+5,fill:'white','font-size':14,'font-weight':650,'text-anchor':'middle'}).textContent = j+1
        }
        if (single()) dot(ink,short.peg,19,'none',color('ink'),2.4)
        dot(ink,short.peg,together() ? 16 : 11,gold)
        for (const [id,p] of [['X',short.from],['W',short.to]]) {
            const bead = $(id)
            bead.setAttribute('transform',`translate(${p})`)
            if (!bead.childElementCount) {
                dot(bead,[0,0],23,'transparent','none')
                dot(bead,[0,0],15,'none',red,1.6)
                dot(bead,[0,0],11,red)
            }
        }
        $('meet').textContent = together() ? 'Draw apart' : 'Bring together'
        let answer = 'Touch a blue peg to see both turns through it.'
        if (single()) answer = 'Two equal jumps through gold. Where else do you see the same jump?'
        if (lit.length === 3) answer = lit[0].i ? 'Three turns from one red bead to the other.' : 'Start at gold. Three turns bring you home.'
        if (lit.length === 1) answer = `Turn ${lit[0].j+1} of the ${names[lit[0].i].toLowerCase()} walk. Two equal steps.`
        if (twins) {
            const up = Math.abs(short.from[0]-short.peg[0]) < 4 && short.from[1] > short.peg[1]+16
            answer = up ? 'Both point up. What will the shortcut do?' : 'Can you make both gold arrows point straight up?'
        }
        else if (lit.length === 2) answer = 'Two turns meet here. Touch one in the recipe.'
        if (together()) answer = lit.length === 1 ? 'Draw them apart. Which walk will keep the light?' :
            'Two walks, one trace. Choose a turn, then draw them apart.'
        if ($('answer').textContent !== answer) $('answer').textContent = answer
    }

    function move(name, x, y) {
        world.pull(name,clamp(x,54,146),clamp(y,10,70))
        drawing = study.compose()
        if (!together()) apart = drawing.shortcut.from
        drawing.walks.flat().forEach((t,k) => miniature(tiles[k],t))
        miniature(whole.querySelector('svg'), drawing.shortcut,true)
        paint()
    }
    const local = event => {
        const p = new DOMPoint(event.clientX,event.clientY).matrixTransform(field.getScreenCTM().inverse())
        return [p.x,p.y]
    }
    let drag = null
    field.onpointerdown = event => {
        if (drag || event.button !== 0) return
        const p = local(event), bead = event.target.closest('.handle')
        if (bead) {
            const at = xy(bead.id === 'X' ? drawing.shortcut.from : drawing.shortcut.to)
            drag = { id:event.pointerId, name:bead.id, dx:p[0]-at[0], dy:p[1]-at[1] }
            field.setPointerCapture(event.pointerId)
            return
        }
        const turns = drawing.walks.flat()
        const peg = turns.find(t => gap(p,xy(t.peg)) <= 18)
        if (peg) return choose(null,peg.j)
        if (gap(p,xy(drawing.shortcut.peg)) < 17) return choose(2,null)
        const on = t => nearEdge(p,{from:xy(t.from),to:xy(t.to)})
        focus = turns.filter(on).map(t => [t.i,t.j])
        if (!focus.length && on(drawing.shortcut)) focus = [[2,null]]
        paint()
    }
    field.onpointermove = event => {
        if (drag?.id !== event.pointerId) return
        const [x,y] = local(event)
        const end = [100+(x-drag.dx-cx)/scale,(cy-y+drag.dy)/scale]
        if (Math.abs(end[0]-drawing.shortcut.peg[0]) < 1.5) end[0] = drawing.shortcut.peg[0]
        move(drag.name, ...(gap(end,drawing.shortcut.peg) < 4 ? drawing.shortcut.peg : end))
    }
    field.onlostpointercapture = () => { drag = null }
    field.onkeydown = event => {
        const directions = {ArrowUp:[0,1],ArrowDown:[0,-1],ArrowLeft:[-1,0],ArrowRight:[1,0]}
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); $('meet').click(); return }
        const d = directions[event.key]
        if (!d) return
        event.preventDefault()
        const name = event.target.id, [x,y] = name === 'X' ? drawing.shortcut.from : drawing.shortcut.to
        move(name,x+3*d[0],y+3*d[1])
    }
    $('clear').onclick = () => { focus = []; paint() }
    document.onkeydown = e => { if (e.key === 'Escape') $('clear').click() }
    $('meet').onclick = () => move('X',...(together() ? apart : drawing.shortcut.peg))
    $('reset').onclick = () => { focus = []; move('X',...start) }
    move('X',...start)
}
