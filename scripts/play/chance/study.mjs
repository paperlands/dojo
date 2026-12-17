const studies = [
    { name: 'Star cluster', file: 'globular', range: [-180, 180],
        question: 'Where did the stars go?',
        story: 'Slide Hand x all the way left. The cluster looks like a thread. Tilt it through 90° to find the hidden disc. Set Tilt back to zero and move right past the middle to wind two arms.',
        try: 'At Hand x = 0, change “fn normal” to “let normal =” and run. How many places do the thousand stars occupy now?' },
    { name: 'Four rains', file: 'four-rains', group: 4,
        question: 'Which rain will fall furthest left?',
        story: 'Start with one drop. From top to bottom: one draw, the product of three, their average, and an exponential made from the first draw. Each row borrows the same height. The gold tail can run off the page.',
        try: 'Change a*b*c to a*b. Predict which band will widen before you run it.' },
    { name: 'Grains', file: 'grains', range: [0, 180],
        question: 'How much of a number is dust?',
        story: 'At 3.7 the cell is 3 and the dust is 0.7. Slide right to take the dust away. How many places can a thousand grains occupy now?',
        try: 'Try 90. Then change n-t*dust[n] to n-t*cell[n]. Where does the whole field fit at 180?' },
    { name: 'Three corners', file: 'three-corners', range: [-150, 150],
        question: 'Who told the walker to leave a hole?',
        story: 'Choose a corner at random and go halfway there. Start with ten steps. Reveal the rest, then slide left to take shorter steps or right to take longer ones.',
        try: 'Make a square: change 3*random to 4*random and 90+120*corner to 45+90*corner. Does the hole survive?' },
]

const $ = id => document.getElementById(id)
const canvas = $('sky'), pen = canvas.getContext('2d')
const hand = $('hand'), count = $('count'), angle = $('angle'), source = $('source')
let current, worker, busy, timeout, marks = []

function draw() {
    for (const input of [hand, count, angle]) input.nextElementSibling.value = input.value + (input === angle ? '°' : '')
    pen.resetTransform()
    pen.clearRect(0, 0, canvas.width, canvas.height)
    pen.translate(canvas.width / 2, canvas.height / 2)
    pen.scale(3, -3)
    pen.lineCap = pen.lineJoin = 'round'
    const tilt = angle.valueAsNumber * Math.PI / 180
    const limit = Math.min(count.valueAsNumber * (current.group ?? 1), marks.length)
    for (let i = 0; i < limit; i++) {
        const { points, width, color } = marks[i]
        pen.strokeStyle = color
        pen.lineWidth = width
        pen.beginPath()
        for (const [x, y, z] of points) pen.lineTo(x, y * Math.cos(tilt) + z * Math.sin(tilt))
        pen.stroke()
    }
    canvas.setAttribute('aria-label', `${current.name}: ${limit} strokes, hand at ${hand.value}, tilted ${angle.value} degrees`)
}

function stop(message) {
    clearTimeout(timeout)
    worker?.terminate()
    worker = null
    $('status').textContent = message
}

function request(program) {
    busy = true
    $('status').textContent = 'Drawing…'
    timeout = setTimeout(() => stop('Try a smaller loop.'), 8000)
    worker.postMessage({ source: program, x: hand.valueAsNumber })
}

function run() {
    stop('')
    marks = []
    draw()
    worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' })
    worker.onerror = e => stop(e.message || 'Cannot start the drawing worker.')
    worker.onmessage = ({ data }) => {
        clearTimeout(timeout)
        if (data.error) return stop(data.error)
        busy = false
        if (!marks.length) count.value = count.max = Math.ceil(data.marks.length / (current.group ?? 1))
        marks = data.marks
        $('status').textContent = ''
        draw()
        if (data.x !== hand.valueAsNumber) request()
    }
    request(source.value)
}

function open(study) {
    current = study
    for (const s of studies) s.button.setAttribute('aria-pressed', s === study)
    for (const key of ['question', 'story', 'try']) $(key).textContent = study[key]
    source.value = study.edit ?? study.original
    source.scrollTop = source.scrollLeft = 0
    $('tilt').hidden = study !== studies[0]
    $('motion').hidden = !study.range
    ;[hand.min, hand.max] = study.range ?? [0, 0]
    hand.value = angle.value = 0
    run()
}

angle.oninput = count.oninput = draw
hand.oninput = () => {
    hand.nextElementSibling.value = hand.value
    if (!busy && worker) request()
}
source.oninput = () => { current.edit = source.value }
source.onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run() }
}
$('run').onclick = run
$('reset').onclick = () => { delete current.edit; open(current) }

try {
    await Promise.all(studies.map(async s => {
        const response = await fetch(`../rungs/${s.file}.plang`)
        if (!response.ok) throw new Error(`Cannot load ${s.file}`)
        s.original = await response.text()
    }))
    for (const s of studies) {
        s.button = document.createElement('button')
        s.button.textContent = s.name
        s.button.onclick = () => open(s)
        document.querySelector('nav').append(s.button)
    }
    open(studies[0])
} catch (error) { stop(error.message) }
