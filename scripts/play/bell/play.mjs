import { ratioEqual } from '../../../assets/js/turtling/mafs/rational.js'
import { clockPosition, createBellWorld, strikesBetween, timeAtPosition } from './model.mjs'

const $ = id => document.getElementById(id)
const canvas = $('stage')
const pen = canvas.getContext('2d')
const playBtn = $('play')
const stopInput = $('stop')
const stopOut = $('stopOut')
const clearBtn = $('clear')
const truth = $('truth')

const BAR_LEFT = { x: 130, y: 120 }
const BAR_RIGHT = { x: 710, y: 245 }
const CLOCK_Y = 395
const CLOCK_X0 = 110
const CLOCK_X1 = 730
const WALK_SECONDS = 4.2
const STAGGER_MS = 85

let world = null
let state = null
let k = 4
let cuts = []
let clockU = 0
let playing = false
let firstStep = false
let lastFrame = 0
let rafId = null
let drag = null
let audio = null
let ripples = []
let beadFlash = new Map()

function ringTone(label, delaySec = 0) {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext
        if (!AudioCtx) return
        if (!audio) audio = new AudioCtx()
        if (audio.state === 'suspended') audio.resume()
        const start = audio.currentTime + delaySec
        const base = label === '1' ? 587.33 : 523.25
        for (const [ratio, gainPeak, decay] of [[1, 0.16, 0.9], [2.01, 0.05, 0.45]]) {
            const osc = audio.createOscillator()
            const gain = audio.createGain()
            osc.type = 'sine'
            osc.frequency.setValueAtTime(base * ratio, start)
            gain.gain.setValueAtTime(0.0001, start)
            gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.012)
            gain.gain.exponentialRampToValueAtTime(0.0001, start + decay)
            osc.connect(gain).connect(audio.destination)
            osc.start(start)
            osc.stop(start + decay + 0.02)
        }
    } catch {}
}

function barXY(point) {
    const p0 = world.stops[0].point
    const p1 = world.stops[world.stops.length - 1].point
    const dx = p1[0] - p0[0]
    const dy = p1[1] - p0[1]
    const sx = dx ? (point[0] - p0[0]) / dx : 0
    const sy = dy ? (point[1] - p0[1]) / dy : sx
    return {
        x: BAR_LEFT.x + sx * (BAR_RIGHT.x - BAR_LEFT.x),
        y: BAR_LEFT.y + sy * (BAR_RIGHT.y - BAR_LEFT.y),
    }
}

function clockX(u) {
    return CLOCK_X0 + u * (CLOCK_X1 - CLOCK_X0)
}

function scheduleFrame() {
    if (rafId !== null) return
    rafId = requestAnimationFrame(tick)
}

function triggerStrikes(hits) {
    const now = performance.now()
    hits.forEach((hit, index) => {
        const delayMs = index * STAGGER_MS
        ringTone(hit.label, delayMs / 1000)
        ripples.push({ start: now + delayMs, point: [Number(hit.place[0]), Number(hit.place[1])] })
        beadFlash.set(hit.label, now + delayMs)
    })
    scheduleFrame()
}

function refresh() {
    state = world.observe({ k, cuts })
    stopInput.value = String(k)
    stopOut.textContent = k === 8 ? '1' : `${k}/8`
    clearBtn.disabled = !state.cuts.length
    const visitsText = state.visits.length ? state.visits.map(v => `t=${v.label}`).join(', ') : 'none'
    const cutsText = state.excluded.length ? state.excluded.map(e => `t≠${e.label}`).join(', ') : 'none'
    truth.textContent = `bell (${state.bellPlace[0]}, ${state.bellPlace[1]}) · strikes: ${visitsText} · cuts: ${cutsText}`
    draw(performance.now())
}

function toggleCut(input) {
    const present = cuts.some(c => ratioEqual(c, input))
    cuts = present ? cuts.filter(c => !ratioEqual(c, input)) : [...cuts, input]
    refresh()
}

function setPlay(next) {
    playing = next
    playBtn.textContent = playing ? 'Pause' : 'Play'
    if (playing) {
        if (clockU >= 1) clockU = 0
        firstStep = clockU === 0
        lastFrame = null
        scheduleFrame()
    }
}

function tick(now) {
    rafId = null
    if (playing) {
        const dt = lastFrame === null ? 0 : Math.min(0.05, Math.max(0, (now - lastFrame) / 1000))
        lastFrame = now
        if (dt > 0) {
            const prevU = clockU
            const nextU = Math.min(1, prevU + dt / WALK_SECONDS)
            if (nextU > prevU) {
                const hits = strikesBetween(prevU, nextU, state.visits, { includeStart: firstStep })
                firstStep = false
                clockU = nextU
                if (hits.length) triggerStrikes(hits)
            }
            if (clockU >= 1) {
                playing = false
                playBtn.textContent = 'Play'
            }
        }
    }
    draw(now)
    if (playing || ripples.length || beadFlash.size) scheduleFrame()
}

function draw(now) {
    ripples = ripples.filter(rp => now - rp.start < 700)
    for (const [label, start] of beadFlash) {
        if (now - start > 550) beadFlash.delete(label)
    }

    pen.clearRect(0, 0, canvas.width, canvas.height)

    pen.save()
    pen.strokeStyle = '#31485e'
    pen.lineWidth = 8
    pen.lineCap = 'round'
    pen.beginPath()
    pen.moveTo(BAR_LEFT.x, BAR_LEFT.y)
    pen.lineTo(BAR_RIGHT.x, BAR_RIGHT.y)
    pen.stroke()

    pen.fillStyle = '#8aa1b6'
    pen.font = '12px ui-monospace, monospace'
    pen.textAlign = 'center'
    pen.fillText('ends (1/4, 4)', BAR_LEFT.x, BAR_LEFT.y - 24)
    pen.fillText('turnaround (t = 1)', BAR_RIGHT.x, BAR_RIGHT.y - 26)

    for (const stop of world.stops) {
        const pt = barXY(stop.point)
        pen.fillStyle = stop.k === k ? '#e67e55' : '#6f879d'
        pen.beginPath()
        pen.arc(pt.x, pt.y, stop.k === k ? 6 : 4, 0, Math.PI * 2)
        pen.fill()
    }

    for (const rp of ripples) {
        if (now < rp.start) continue
        const p = (now - rp.start) / 700
        const pt = barXY(rp.point)
        pen.strokeStyle = `rgba(244, 196, 108, ${1 - p})`
        pen.lineWidth = 3
        pen.beginPath()
        pen.arc(pt.x, pt.y, 14 + p * 44, 0, Math.PI * 2)
        pen.stroke()
    }

    const bellPt = barXY(state.bellPoint)
    pen.fillStyle = '#e67e55'
    pen.strokeStyle = '#fff3e2'
    pen.lineWidth = 2.5
    pen.beginPath()
    pen.arc(bellPt.x, bellPt.y, 13, 0, Math.PI * 2)
    pen.fill()
    pen.stroke()

    const currentT = timeAtPosition(clockU)
    const travPoint = world.placeAt(currentT)
    if (travPoint) {
        const travPt = barXY(travPoint)
        const dir = clockU <= 0.5 ? 1 : -1
        const angle = Math.atan2((BAR_RIGHT.y - BAR_LEFT.y) * dir, (BAR_RIGHT.x - BAR_LEFT.x) * dir)
        pen.save()
        pen.translate(travPt.x, travPt.y)
        pen.rotate(angle)
        pen.fillStyle = '#6ec3e8'
        pen.beginPath()
        pen.moveTo(12, 0)
        pen.lineTo(-8, -7)
        pen.lineTo(-4, 0)
        pen.lineTo(-8, 7)
        pen.closePath()
        pen.fill()
        pen.restore()
    }

    pen.strokeStyle = '#31485e'
    pen.lineWidth = 4
    pen.beginPath()
    pen.moveTo(CLOCK_X0, CLOCK_Y)
    pen.lineTo(CLOCK_X1, CLOCK_Y)
    pen.stroke()

    for (const [label, val] of [['1/4', 0.25], ['1/2', 0.5], ['1', 1], ['2', 2], ['4', 4]]) {
        const x = clockX(clockPosition(val))
        pen.strokeStyle = val === 1 ? '#8fa8be' : '#435b72'
        pen.lineWidth = val === 1 ? 2 : 1.5
        pen.beginPath()
        pen.moveTo(x, CLOCK_Y - 10)
        pen.lineTo(x, CLOCK_Y + 10)
        pen.stroke()
        pen.fillStyle = '#9bb1c4'
        pen.font = '12px ui-monospace, monospace'
        pen.textAlign = 'center'
        pen.fillText(label, x, CLOCK_Y + 28)
    }

    const headX = clockX(clockU)
    pen.strokeStyle = '#6ec3e8'
    pen.lineWidth = 2.5
    pen.beginPath()
    pen.moveTo(headX, CLOCK_Y - 24)
    pen.lineTo(headX, CLOCK_Y + 16)
    pen.stroke()
    pen.fillStyle = '#6ec3e8'
    pen.beginPath()
    pen.arc(headX, CLOCK_Y - 24, 5, 0, Math.PI * 2)
    pen.fill()

    for (const ex of state.excluded) {
        const x = clockX(ex.u)
        pen.fillStyle = '#0c1928'
        pen.strokeStyle = ex.silencesBell ? '#f4c46c' : '#8aa1b6'
        pen.lineWidth = 3
        pen.beginPath()
        pen.arc(x, CLOCK_Y, 10, 0, Math.PI * 2)
        pen.fill()
        pen.stroke()
        pen.fillStyle = ex.silencesBell ? '#f4c46c' : '#8aa1b6'
        pen.font = '12px ui-monospace, monospace'
        pen.textAlign = 'center'
        pen.fillText(`≠${ex.label}`, x, CLOCK_Y - 18)
    }

    for (const visit of state.visits) {
        const x = clockX(visit.u)
        const flashAt = beadFlash.get(visit.label)
        const glow = flashAt !== undefined && now >= flashAt ? 1 - (now - flashAt) / 550 : 0
        if (glow > 0) {
            pen.strokeStyle = `rgba(244, 196, 108, ${glow})`
            pen.lineWidth = 3
            pen.beginPath()
            pen.arc(x, CLOCK_Y, 11 + (1 - glow) * 14, 0, Math.PI * 2)
            pen.stroke()
        }
        pen.fillStyle = '#f4c46c'
        pen.strokeStyle = '#0c1928'
        pen.lineWidth = 2
        pen.beginPath()
        pen.arc(x, CLOCK_Y, 9, 0, Math.PI * 2)
        pen.fill()
        pen.stroke()
        pen.fillStyle = '#f8e6be'
        pen.font = '12px ui-monospace, monospace'
        pen.textAlign = 'center'
        pen.fillText(visit.label, x, CLOCK_Y - 18)
    }
    pen.restore()
}

function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect()
    return {
        x: (event.clientX - rect.left) * (canvas.width / rect.width),
        y: (event.clientY - rect.top) * (canvas.height / rect.height),
    }
}

function nearestStop(pt) {
    let best = world.stops[0], bestDist = Infinity
    for (const stop of world.stops) {
        const s = barXY(stop.point)
        const d = Math.hypot(pt.x - s.x, pt.y - s.y)
        if (d < bestDist) { best = stop; bestDist = d }
    }
    return best.k
}

function hitClockMark(pt) {
    if (Math.abs(pt.y - CLOCK_Y) > 22) return null
    for (const visit of state.visits) {
        if (Math.abs(pt.x - clockX(visit.u)) <= 16) return visit.input
    }
    for (const ex of state.excluded) {
        if (Math.abs(pt.x - clockX(ex.u)) <= 16) return ex.input
    }
    return null
}

function scrubClock(pt) {
    const prevU = clockU
    const nextU = Math.max(0, Math.min(1, (pt.x - CLOCK_X0) / (CLOCK_X1 - CLOCK_X0)))
    const hits = strikesBetween(prevU, nextU, state.visits)
    clockU = nextU
    if (hits.length) triggerStrikes(hits)
    else draw(performance.now())
}

canvas.addEventListener('pointerdown', event => {
    if (drag) return
    const pt = canvasPoint(event)
    const mark = hitClockMark(pt)
    if (mark) {
        toggleCut(mark)
        return
    }
    if (pt.y > CLOCK_Y - 45) {
        if (playing) setPlay(false)
        drag = { kind: 'clock', id: event.pointerId }
        canvas.setPointerCapture(event.pointerId)
        scrubClock(pt)
        return
    }
    drag = { kind: 'bell', id: event.pointerId }
    canvas.setPointerCapture(event.pointerId)
    const nextK = nearestStop(pt)
    if (nextK !== k) { k = nextK; refresh() }
})

canvas.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return
    const pt = canvasPoint(event)
    if (drag.kind === 'bell') {
        const nextK = nearestStop(pt)
        if (nextK !== k) { k = nextK; refresh() }
    } else if (drag.kind === 'clock') {
        scrubClock(pt)
    }
})

canvas.addEventListener('pointerup', event => {
    if (drag && event.pointerId === drag.id) drag = null
})
canvas.addEventListener('pointercancel', event => {
    if (drag && event.pointerId === drag.id) drag = null
})

playBtn.addEventListener('click', () => setPlay(!playing))
stopInput.addEventListener('input', () => {
    k = Number(stopInput.value)
    refresh()
})
clearBtn.addEventListener('click', () => {
    cuts = []
    refresh()
})
window.addEventListener('keydown', event => {
    if (event.code === 'Space' && event.target === document.body) {
        event.preventDefault()
        setPlay(!playing)
    }
})

const response = await fetch('../rungs/two-beats.plang')
if (!response.ok) throw new Error('Cannot load two-beats.plang')
world = createBellWorld(await response.text())
refresh()
