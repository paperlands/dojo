import { departure, scoreURL, setCourse } from './departure.mjs'

const id = key => document.getElementById(key)
const set = (key, name, value) => id(key).setAttribute(name, value)
const xy = ([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`
const show = n => n == null ? '—' : Math.abs(n) < 1e-10 ? '0' : Number(n.toPrecision(5)).toString()
const speed = body => body.rate && Math.hypot(...body.rate)
const cells = document.querySelectorAll('td')
let source, journey, end, time, trails, playing

function read(t) {
    const side = t === journey.cut || t === journey.launch ? 'right' : 'at'
    return journey.look(t, id('eye').value, side)
}

function arrow({ value: [x, y], rate }) {
    if (!rate || Math.hypot(...rate) < 1e-9) return ''
    const [dx, dy] = rate.map(v => v / 4)
    const k = Math.min(0.35, 2.5 / Math.hypot(dx, dy))
    const tip = xy([x + dx, y + dy])
    const wing = side => xy([x + dx - k*(dx + side*dy/2), y + dy - k*(dy - side*dx/2)])
    return `M${xy([x,y])}L${tip}M${wing(1)}L${tip}L${wing(-1)}`
}
function changeView() {
    const { launch } = journey
    const steps = 360
    trails = Array.from({ length: steps }, (_, i) => read(launch + (end - launch) * i / steps))
    const span = { deck: 120, wheel: 135, against: 155, twin: 152 }[id('eye').value]
    document.querySelector('svg').setAttribute('viewBox', `${-span} ${-span} ${2*span} ${2*span}`)
    seek(time)
}

function seek(t) {
    const { launch, cut } = journey
    time = Math.abs(t - cut) < 0.0005 ? cut : Math.max(launch, Math.min(t, end))
    id('time').value = time
    const dt = time - cut
    const sample = read(time)
    const { bead, twin, axle, gap, slip } = sample
    const past = trails.slice(0, Math.ceil(trails.length * (time - launch) / (end - launch)))
    past.push(sample)
    for (const name of ['bead','twin']) {
        set(name + 'Path', 'd', 'M' + past.map(r => xy(r[name].value)).join('L'))
        set(name, 'transform', `translate(${xy(sample[name].value)})`)
        set(name + 'Arrow', 'd', arrow(sample[name]))
    }
    for (const name of ['axle','rim']) set(name, 'transform', `translate(${xy(axle)})`)
    set('thread', 'd', `M${xy(bead.value)}L${xy(twin.value)}`)
    set('spoke', 'd', `M${xy(axle)}L${xy(bead.value)}`)
    id('clock').value = time.toFixed(3) + ' s'
    id('elapsed').value = `Δt ${dt > 0 ? '+' : ''}${dt.toFixed(3)} s`
    id('gap').textContent = show(gap)
    id('slip').textContent = show(slip)
    id('bend').value = dt > 0 ? show(gap < 1e-10 ? 0 : 2 * gap / dt ** 2) : '—'
    id('pull').value = dt > 0 && slip != null ? show(slip < 1e-10 ? 0 : slip / dt) : '—'
    id('half').disabled = dt < 0.002
    id('play').textContent = playing ? 'Pause' : time === end ? 'Replay' : 'Play'
    const values = [speed(bead), speed(twin), bead.energy, twin.energy, bead.momentum, twin.momentum]
    cells.forEach((cell, i) => { cell.textContent = show(values[i]) })
    const half = dt > 0 && gap > 1e-10 && slip > 1e-10 && read(cut + dt / 2)
    id('finding').textContent = half && half.slip != null
        ? `At half this interval: ${(100 * half.gap / gap).toFixed(1)}% of the gap, ${(100 * half.slip / slip).toFixed(1)}% of the slip speed.`
        : dt < 0 ? 'Both markers are following the same arc.'
        : dt === 0 ? 'At the split, even their velocities agree. Advance a little.'
        : 'The two markers still travel together.'
}

function stop() {
    cancelAnimationFrame(playing)
    playing = null
}

function rebuild() {
    stop()
    const offset = journey ? time - journey.cut : 1
    const code = setCourse(source, {
        release: id('angle').value, spin: id('spin').value, leave: id('course').value === 'leave',
    })
    journey = departure(code)
    end = journey.finish - 0.001
    time = journey.cut + offset
    id('degrees').value = id('angle').value + '°'
    id('program').textContent = code
    id('time').min = journey.launch
    id('time').max = end
    id('tick').style.left = 100 * (journey.cut - journey.launch) / (end - journey.launch) + '%'
    set('rim', 'r', journey.radius)
    changeView()
}

id('play').onclick = () => {
    if (playing) { stop(); seek(time); return }
    const start = time === end ? journey.launch : time
    const since = performance.now()
    function frame(now) {
        const t = start + (now - since) / 1000
        playing = t < end ? requestAnimationFrame(frame) : null
        seek(t)
    }
    playing = requestAnimationFrame(frame)
}
id('time').oninput = () => { stop(); seek(Number(id('time').value)) }
id('jump').onclick = () => { stop(); seek(journey.cut) }
id('half').onclick = () => { stop(); seek((time + journey.cut) / 2) }
id('eye').onchange = changeView
for (const key of ['course','angle','spin']) id(key).oninput = rebuild

try {
    const response = await fetch(scoreURL)
    if (!response.ok) throw Error(response.statusText)
    source = await response.text()
    rebuild()
    id('status').textContent = ''
    document.querySelector('main').hidden = false
} catch (error) {
    id('status').textContent = `Could not play the score: ${error.message}`
}
