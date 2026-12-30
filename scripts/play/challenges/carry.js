import { paper } from './paper.mjs'
import { carry, slide, tie } from './carry.mjs'
import { makeRelationLayer } from '../../../assets/js/turtling/cue_primitives.js'
import { kindleEnvelope } from '../../../assets/js/turtling/cue_light.js'
import { createClearance } from '../../../assets/js/turtling/clearance.js'

const $ = id => document.getElementById(id)
const field = $('paper'), hand = $('hand'), drawing = $('drawing')
const blue = 'var(--blue)', gold = 'var(--gold)', plum = 'var(--plum)', page = 'var(--paper)'
const envelope = kindleEnvelope(0, { reducedMotion: true })
const clearance = createClearance()
const xy = ([x,y]) => [x,-y]
const gap = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1])
const clamp = (x,a,b) => Math.min(b,Math.max(a,x))

function mark(tag, attrs) {
    const node = document.createElementNS(field.namespaceURI,tag)
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value)
    drawing.append(node)
    return node
}

function thread(a,b) {
    mark('polyline',{ points:[xy(a),xy(b)].join(' '), stroke:'#93a7a6', 'stroke-width':1.6 })
}

function bead(point, name, dy, ink, r) {
    const [cx,cy] = xy(point)
    mark('circle',{ cx, cy, r, fill:ink, stroke:page, 'stroke-width':1.6 })
    if (name) mark('text',{ x:cx, y:cy+dy, 'text-anchor':'middle', class:ink === plum ? 'small' : '' }).textContent = name
}

function arrow(from, to, ink) {
    const layer = makeRelationLayer({ spans:[{from,to,directed:true}], envelope, trimPins:true })
    layer.paint({ now:0, clearance, palette:{ light:true }, project:(a,b) => [xy(a),xy(b)], sink:{
        strokePolyline(runs) {
            for (const run of runs) {
                const points = run.join(' ')
                mark('polyline',{ points, fill:'none', stroke:page, 'stroke-width':5 })
                mark('polyline',{ points, fill:'none', stroke:ink, 'stroke-width':2.4 })
            }
        },
    } })
}

function draw(view, t, inside) {
    const { at:{A,B,C,D,p,q}, landing, half, necessary } = view
    clearance.reset()
    clearance.reserveCircle({x:B[0],y:-B[1],r:11,kind:'pin'})
    drawing.replaceChildren()
    thread(A,B)
    thread(C,D)
    arrow(A,C,blue)
    const { from, to } = slide(view,t)
    const lift = $('lift')
    lift.setAttribute('x1',from[0])
    lift.setAttribute('y1',-from[1])
    lift.setAttribute('x2',to[0])
    lift.setAttribute('y2',-to[1])
    if (t > 0) {
        arrow(from,to,gold)
        bead(from,null,0,gold,3)
        bead(to,null,0,gold,5.5)
    }
    if (inside) {
        if (!necessary && gap(p,q) > 1) {
            arrow(p,q,plum)
            if (t === 1) {
                arrow(B,half,plum)
                arrow(half,landing,plum)
                bead(half,null,0,plum,3.6)
            }
        }
        if (necessary || gap(p,q) < 1) bead(p, necessary ? 'p' : 'p, q',-11,plum,4.2)
        else {
            const dy = p[1] > q[1] ? -12 : 21
            bead(p,'p',dy,plum,4.2)
            bead(q,'q',9-dy,plum,4.2)
        }
    }
    bead(A,'A',21,blue,5.5)
    bead(C,'C',-12,blue,5.5)
    bead(D,'D',21,gold,5.5)
    hand.setAttribute('transform',`translate(${xy(B)})`)
    hand.querySelector('text').setAttribute('y', B[1] > 100 ? 26 : -15)
}

function play(source) {
    let w, study, view, drag = null
    function load(code, position) {
        const world = paper(code)
        if (position) world.pull('B', ...position)
        const trial = carry(world)
        const initial = trial.read()
        if (!initial) throw Error('Cannot read both threads together')
        w?.s.removeChild('host')
        w = world
        study = trial
        view = initial
        const [first,second] = study.lines
        const [start,a,m,b] = second.split(' ')
        const middle = document.createElement('strong')
        middle.textContent = ' '+m+' '
        $('lines').replaceChildren(first+'\n'+start+' '+a,middle,b)
        $('switch').textContent = view.necessary ? 'Untie' : 'Tie'
        $('join').setAttribute('aria-label',`${$('switch').textContent} the middles. Now ${first}, ${second}.`)
        paint()
    }

    function paint() {
        const t = $('travel').valueAsNumber/100
        const inside = !$('reason').hidden
        draw(view,t,inside)
        const { meets, necessary } = view
        const question = t < 1 ? 'Slide the arrow across, or tap D on the slider.'
            : !meets ? 'It missed! Can you bring B back to the gold tip?'
            : necessary ? 'Can you pull the red bead B away from the landing?'
            : 'It lands on B now. Can you make it miss?'
        if ($('question').textContent !== question) $('question').textContent = question
        if (inside) $('reason').textContent = necessary
            ? 'Both threads use p. Their middles cannot part. Try untying them.'
            : meets ? 'Two different middles in the same place. Now move B.'
            : t < 1 ? 'Watch the little step from p to q. Carry the jump all the way to D.'
            : 'Follow the step from p to q. Take it twice from B to reach the gold tip.'
    }

    function move(x,y) {
        w.pull('B',clamp(x,12,155),clamp(y,-25,105))
        view = study.read()
        if (!view) throw Error('The threads have not settled')
        paint()
    }

    function local(e) {
        const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(field.getScreenCTM().inverse())
        return [p.x,-p.y]
    }
    field.onpointerdown = e => {
        if (drag || e.button !== 0) return
        const lift = e.target === $('lift')
        if (!lift && !hand.contains(e.target)) return
        const [x,y] = local(e)
        drag = { id:e.pointerId, lift, x, y, start:view.at.B, t:$('travel').valueAsNumber }
        field.setPointerCapture(e.pointerId)
    }
    field.onpointermove = e => {
        if (e.pointerId !== drag?.id) return
        const [x,y] = local(e)
        if (drag.lift) {
            const [a,b] = view.at.A, [d,f] = view.at.D
            const dx = d-a, dy = f-b
            const t = drag.t + 100*((x-drag.x)*dx+(y-drag.y)*dy)/(dx*dx+dy*dy)
            $('travel').value = t > 97 ? 100 : t < 3 ? 0 : t
            paint()
        } else {
            const end = [x-drag.x+drag.start[0],y-drag.y+drag.start[1]]
            move(...(gap(end,[100,55]) < 4 ? [100,55] : end))
        }
    }
    field.onlostpointercapture = () => { drag = null }
    hand.onkeydown = e => {
        const [x,y] = view.at.B
        const target = { ArrowUp:[x,y+4],ArrowDown:[x,y-4],ArrowLeft:[x-4,y],ArrowRight:[x+4,y],
            Enter:[x,y+24],' ':[x,y+24],Home:[100,55] }[e.key]
        if (!target) return
        e.preventDefault()
        move(...target)
    }
    $('travel').oninput = paint
    $('back').onclick = () => { $('travel').value = 0; paint() }
    $('there').onclick = () => { $('travel').value = 100; paint() }
    $('peek').onclick = () => {
        $('reason').hidden = !$('reason').hidden
        $('peek').setAttribute('aria-pressed',String(!$('reason').hidden))
        $('peek').textContent = $('reason').hidden ? 'See the middles' : 'Hide the middles'
        paint()
    }
    $('join').onclick = () => load(view.necessary ? source : tie(source), view.at.B)
    $('reset').onclick = () => {
        if (!$('reason').hidden) $('peek').click()
        $('travel').value = 0
        load(tie(source))
    }
    load(tie(source))
}

try {
    const result = await fetch('../rungs/crossed-threads.plang')
    if (!result.ok) throw Error('Cannot open Crossed Threads')
    play(await result.text())
} catch (error) {
    $('question').textContent = error.message
}
