import { wheel, steps } from './wheel.mjs'
import { readings, sources, recipe, recipes, chain, compose, strokes, sketch, camView, paperInk } from './machines.mjs'

const $ = id => document.getElementById(id)
const palette = ['#006e66','#aa531e','#7760a1','#37739a','#ad4b65','#709446','#bf872b']
const joins = { mix:'Mix on bar', carry:'Carry B on A', weave:'Across A, up B', cam:'Follow A, across B' }
const sliders = {
    speed:['Rate A',-6,6], rate:['Rate B',-6,6], lag:['Lag B',-36,36],
    amount:['Mix %',-100,250], spin:['Spin',-4,4], copies:['Pens',1,12],
    delay:['Delay',-18,18], variation:['Taper %',0,90],
}
const button = (id,label,on) => {
    const b = document.createElement('button')
    b.textContent = label
    b.onclick = on
    $(id).append(b)
    return b
}
const pos = ([x,y]) => x + ',' + y
const path = (points,color,width=1.5) => points.length && points.every(Boolean)
    ? `<path d="M${points.map(pos).join('L')}" stroke="${color}" stroke-width="${width}"/>` : ''
const circle = ([x,y],r,color,fill='none') =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${color}" stroke-width="1.6"/>`
const mark = (p,color,r) => p ? circle(p,r,color,color) : ''
const ink = (track,color,width) => strokes(track).map(run => path(run,color,width)).join('')
const radius = tracks => Math.max(19,...tracks.flat().filter(Boolean).map(p => Math.hypot(...p))) * 1.09
const fit = (id,r) => $(id).setAttribute('viewBox', [-r,-r,2*r,2*r].join(' '))
const local = (e,id) => {
    const p = new DOMPoint(e.clientX,e.clientY).matrixTransform($(id).getScreenCTM().inverse())
    return [p.x,-p.y,0]
}

let state = { jobs:[recipe('Garden')], index:0, extra:{}, ghost:null }
const history = []
let base, stages, size, inside, frame, gesture, drawing = false
const job = () => state.jobs[state.index]
const selected = () => stages[state.index]
const last = () => stages.at(-1).pens
const time = () => +$('phase').value % steps
const remember = () => {
    if (history.length === 40) history.shift()
    history.push(structuredClone(state))
    $('undo').disabled = false
}
function change(edit) {
    remember()
    edit()
    controls()
}

function field(id,key,title,options) {
    const label = document.createElement('label')
    const caption = document.createElement('span')
    caption.textContent = title
    const input = document.createElement(options ? 'select' : 'input')
    input.id = key
    label.append(caption,input)
    $(id).append(label)
    if (options) {
        for (const [value,text] of Object.entries(options)) input.add(new Option(text,value))
        input.onchange = () => change(() => job()[key] = input.value)
    } else {
        input.type = 'range'
        input.min = sliders[key][1]
        input.max = sliders[key][2]
        label.append(document.createElement('output'))
        let editing = false
        input.oninput = () => {
            if (!editing) remember()
            editing = true
            job()[key] = +input.value
            refresh()
        }
        input.onchange = () => { editing = false }
    }
    input.value = job()[key]
}

function controls() {
    drawing = false
    $('draw').setAttribute('aria-pressed',false)
    $('stages').replaceChildren()
    state.jobs.forEach((j,i) => {
        const b = button('stages', (i+1) + ' · ' + joins[j.kind].split(' ')[0], () => {
            state.index = i
            controls()
        })
        b.setAttribute('aria-pressed', i === state.index)
    })
    const bank = { ...sources }
    for (const key of Object.keys(state.extra)) bank[key] = key
    for (let i=0; i<state.index; i++) bank['pen'+i] = 'Pen ' + (i+1) + ' · live'
    for (const id of ['inputs','settings']) $(id).querySelectorAll('label').forEach(el => el.remove())
    field('inputs','kind','Join',joins)
    field('inputs','a','A',bank)
    field('inputs','b','B',bank)
    for (const key of ['speed','rate','lag','amount']) field('inputs',key,sliders[key][0])
    field('inputs','driver','Nudge',bank)
    field('settings','mount','Ride',bank)
    for (const key of ['spin','copies','delay','variation']) field('settings',key,sliders[key][0])
    $('graft').disabled = $('cam').disabled = state.jobs.length >= 8
    $('remove').disabled = state.jobs.length === 1
    $('hold').disabled = Object.keys(state.extra).filter(key => key !== 'Sketch').length >= 12
    $('undo').disabled = !history.length
    $('name').textContent = 'Inside · ' + (state.index+1) + ' of ' + state.jobs.length
    $('kept').replaceChildren()
    for (const key of Object.keys(state.extra)) {
        const b = button('kept',key,() => {
            state.ghost = state.ghost === key ? null : key
            controls()
        })
        b.setAttribute('aria-pressed',state.ghost === key)
    }
    refresh()
}

function refresh() {
    const j = job()
    stages = compose({...base,...state.extra},state.jobs)
    for (const key of Object.keys(sliders)) {
        $(key).value = j[key]
        $(key).nextSibling.textContent = j[key]
    }
    $('amount').previousSibling.textContent = j.kind === 'mix' ? 'Mix %' : 'Gain %'
    $('delay').disabled = $('variation').disabled = j.copies === 1
    for (const b of $('presets').querySelectorAll('button:not(#chain)')) {
        const defaults = recipe(b.textContent)
        b.setAttribute('aria-pressed',Object.keys(defaults).every(k => defaults[k] === j[k]))
    }
    const { joints,profile } = selected()
    const lengths = joints.filter(p => p.left && p.right).map(({left:a,right:b}) => Math.hypot(a[0]-b[0],a[1]-b[1]))
    const rigid = Math.max(...lengths) - Math.min(...lengths) < 1e-6 && lengths.length === steps
    $('note').textContent = {
        mix: rigid ? 'The bar keeps its length. Drag the gold pen, even past either end.' :
            'The bar can stretch. Drag the gold pen along it or beyond it.',
        carry: 'A carries B. Reverse B’s rate or turn the whole frame with Spin.',
        weave: 'A gives the pen its sideways motion. B gives it height. Try rates 2 and 3.',
        cam: 'A turns. The follower reads height from mid-stroke. B moves the pen sideways. Try Draw A.',
    }[j.kind]
    const ghost = state.extra[state.ghost]
    size = radius(ghost ? [...last(),ghost] : last())
    if (!gesture) inside = radius([joints.map(p=>p.left),joints.map(p=>p.right),joints.map(p=>p.pen),profile ?? []])
    fit('joint',inside)
    fit('picture',size)
    $('lines').innerHTML = last().map((track,i)=>ink(track,palette[i%palette.length],1.7)).join('')
    $('ghost').innerHTML = ghost ? ink(ghost,'#b1a7a2',3) : ''
    const missing = last().reduce((n,track) => n + track.filter(p=>!p).length,0)
    $('status').textContent = last().length + (last().length === 1 ? ' pen' : ' pens') + ' · 72 intervals per turn' +
        (missing ? ' · ' + missing + ' missing samples — pen lifted' : '') +
        (state.ghost ? ' · Grey: ' + state.ghost : '') + ' · Tap the drawing to revisit a mark.'
    if ($('export').open) $('code').value = paperInk(last())
    paint()
}

function paint() {
    const i = time(), j = job()
    const { joints,profile } = selected()
    const { left:a, right:b, pen } = joints[i]
    const guide = '#b7b4aa', gold = '#b27216'
    const zero = [0,0]
    let html = path([[-inside,0],[inside,0]],'#e0dbce',1) + path([[0,-inside],[0,inside]],'#e0dbce',1)
    if (profile) {
        html += ink(camView(profile,j.speed*i),palette[0],2)
        html += path([[0,inside],a],gold,2.5)
    } else {
        html += ink(joints.map(p=>p.left),guide,1.1)
    }
    html += ink(joints.map(p=>p.right),guide,1.1)
    if (j.kind === 'carry') {
        html += path([zero,a,pen],guide,2)
        if (a && pen && j.b === 'wheel') html += circle(a,Math.hypot(pen[0]-a[0],pen[1]-a[1]),guide)
    }
    if (j.kind === 'mix') html += path([a,b],guide,3) + path([a,pen],gold,2)
    if (pen && (profile || j.kind === 'weave')) html += path([a,[pen[0],a[1]],pen,b],guide)
    html += mark(a,palette[0],inside*.032) + mark(b,palette[2],inside*.032) + mark(pen,gold,inside*.044)
    if (gesture?.points) html += path(gesture.points,palette[0],2)
    $('parts').innerHTML = html
    $('reading').textContent = !pen ? 'No contact here' : j.kind === 'mix' ?
        'Bar length ' + Math.hypot(a[0]-b[0],a[1]-b[1]).toFixed(2) :
        'Local pen (' + pen.slice(0,2).map(n=>n.toFixed(1)).join(', ') + ')'
    const hub = stages.at(-1).mount[i]
    $('heads').innerHTML = last().map((p,k) =>
        path([hub,p[i]],'#ccc6b9',1) + mark(p[i],palette[k%palette.length],size*.021)).join('') + mark(hub,'#233534',size*.015)
    $('angle').textContent = +$('phase').value*360/steps + '°'
}

function stop() {
    cancelAnimationFrame(frame)
    frame = null
    $('play').textContent = 'Turn'
}
$('play').onclick = () => {
    if (frame) return stop()
    $('play').textContent = 'Pause'
    let prev = 0
    function tick(now) {
        if (now-prev >= 65) {
            $('phase').value = (time()+1)%steps
            prev = now
            paint()
        }
        frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
}
$('phase').oninput = () => { stop(); paint() }
$('picture').onclick = e => {
    const [x,y] = local(e,'picture')
    const distances = Array.from({length:steps},(_,i) => Math.min(...last().map(p =>
        p[i] ? Math.hypot(x-p[i][0],y-p[i][1]) : Infinity)))
    const d = Math.min(...distances)
    if (d > size*.12) return
    stop()
    const visits = distances.flatMap((n,i) => n-d < 1e-7 ? [i] : [])
    $('phase').value = visits[(visits.indexOf(time())+1)%visits.length]
    paint()
}

$('draw').onclick = () => {
    stop()
    drawing = !drawing
    $('draw').setAttribute('aria-pressed',drawing)
    if (drawing) $('note').textContent = 'Draw a loop here. Lift to close it. This replaces every Sketch input.'
    else refresh()
}
const joint = $('joint')
joint.onpointerdown = e => {
    if (gesture || (!drawing && job().kind !== 'mix')) return
    stop()
    joint.setPointerCapture(e.pointerId)
    gesture = { id:e.pointerId, points:drawing ? [] : null }
    if (!drawing) remember()
    joint.onpointermove(e)
}
joint.onpointermove = e => {
    if (gesture?.id !== e.pointerId) return
    const p = local(e,'joint')
    if (gesture.points) {
        if (gesture.points.length < 2048) gesture.points.push(p)
        paint()
        return
    }
    const { left:a, right:b, offset } = selected().joints[time()]
    if (!a || !b || offset == null) return
    const x = b[0]-a[0], y = b[1]-a[1]
    if (Math.hypot(x,y) < .001) return
    const t = ((p[0]-a[0])*x + (p[1]-a[1])*y)/(x*x+y*y)
    job().amount = Math.min(250,Math.max(-100,Math.round(100*(t-offset))))
    refresh()
}
joint.onpointerup = joint.onpointercancel = e => {
    if (gesture?.id !== e.pointerId) return
    const track = gesture.points && e.type === 'pointerup' && sketch(gesture.points)
    gesture = null
    if (track) change(() => { state.extra.Sketch = track; job().a = 'Sketch' })
    else controls()
}

for (const name of Object.keys(recipes)) button('presets',name,() => change(() => {
    const next = recipe(name)
    if (job().mount.startsWith('pen')) next.mount = job().mount
    state.jobs[state.index] = next
}))
$('chain').onclick = () => change(() => {
    state.jobs = chain()
    state.index = 0
    state.ghost = null
})
function append(cam) {
    const feed = 'pen' + state.index
    const next = cam ? { ...recipe('Cam'), a:feed } : { ...recipe('Wheel on wheel'), mount:feed }
    state.index = state.jobs.push(next)-1
}
$('graft').onclick = () => change(() => append(false))
$('cam').onclick = () => change(() => append(true))
$('remove').onclick = () => change(() => { state.jobs.pop(); state.index = state.jobs.length-1 })
$('swap').onclick = () => change(() => {
    const j = job()
    const temp = j.a
    j.a = j.b
    j.b = temp
})
$('hold').onclick = () => change(() => {
    const n = Object.keys(state.extra).filter(key => key !== 'Sketch').length + 1
    state.ghost = 'Keep ' + n
    state.extra[state.ghost] = structuredClone(last()[0])
})
$('undo').onclick = () => { state = history.pop(); controls() }
$('export').ontoggle = () => { if ($('export').open && stages) $('code').value = paperInk(last()) }
try {
    const response = await fetch('../rungs/footprints-wheel.plang')
    if (!response.ok) throw Error('Wheel source unavailable')
    const samples = []
    for (const sample of wheel(await response.text())) {
        samples.push(sample)
        if (samples.length%5 === 0) await new Promise(requestAnimationFrame)
    }
    base = readings(samples)
    controls()
    $('bench').disabled = false
} catch (error) {
    $('status').textContent = error.message
}
