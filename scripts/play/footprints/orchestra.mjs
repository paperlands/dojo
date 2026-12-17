import { instrument, visits } from './score.mjs'

const $ = id => document.getElementById(id)
const pairs = document.querySelectorAll('[data-pair]')
const position = (node, [x,y]) => {
    node.setAttribute('cx',x)
    node.setAttribute('cy',y)
}
function draw(id, runs, up = 1) {
    $(id).setAttribute('d', runs.map(run => 'M' + run.map(([x,y]) => x+','+(up*y)).join('L')).join(''))
}


let template, world, pair, animation
function pause() {
    cancelAnimationFrame(animation)
    animation = null
    $('play').textContent = 'Play'
}
function score() {
    return template.replace('let blue = 1', 'let blue = '+$('across').value)
        .replace('let red = 2', 'let red = '+$('rise').value)
        .replace('jmpto 0 135', 'jmpto '+$('phase').value+' 135')
        .replace('jmpto 90 -150', 'jmpto '+($('beat').value-180)+' -150')
}
function render() {
    try {
        const x = +$('across').value, y = +$('rise').value, phase = +$('phase').value, beat = +$('beat').value
        const next = x+','+y
        if (pair !== next) {
            const replacement = instrument(score())
            world?.close()
            world = replacement
            pair = next
        }
        world.move('phase',phase)
        world.move('beat',beat-180)
        const a = world.point('A'), b = world.point('B'), p = world.point('P')
        draw('song',world.runs('song'))
        draw('blue',world.runs('sideways'))
        draw('red',world.runs('upwards'))
        draw('guides',[[a,p,b]])
        position($('A'),a)
        position($('B'),b)
        position($('pen'),p)
        const moments = world.runs('moments')
        for (const [id,axis,value] of [['xs',0,a[0]],['ys',1,b[1]]]) {
            draw(id,moments.map(run=>run.map(p=>[p[2],p[axis]])),-1)
            const graph = $(id).parentNode, line = graph.querySelector('line')
            line.setAttribute('x1',beat)
            line.setAttribute('x2',beat)
            position(graph.querySelector('circle'),[beat,-value])
        }
        $('time').value = beat+'°'
        $('lag').value = phase+'°'
        $('xrate').value = '× '+x
        $('yrate').value = '× '+y
        for (const button of pairs) button.setAttribute('aria-pressed',button.dataset.pair === pair+','+phase)
        $('question').textContent = x === y
            ? 'Can you flatten the loop without shortening either rail?'
            : x*2 === y && phase === 0 ? 'Tap the crossing twice. Which hand goes the other way on the second visit?'
                : 'Can you make both hands return home before the score ends?'
        $('source').textContent = score()
        $('status').textContent = ''
    } catch (error) {
        pause()
        $('status').textContent = error.message
    }
}

function conduct(t) {
    pause()
    $('beat').value = t
    render()
}
async function start() {
    const response = await fetch('../rungs/orchestra.plang')
    if (!response.ok) throw Error('Could not load orchestra.plang')
    template = await response.text()
    render()
    $('play').disabled = false
    $('play').onclick = () => {
        if (animation != null) return pause()
        const begin = performance.now()
        const offset = +$('beat').value % 360
        $('play').textContent = 'Pause'
        function tick(now) {
            $('beat').value = Math.min(360,offset + (now-begin)*0.045)
            render()
            if (+$('beat').value >= 360 || $('status').textContent) return pause()
            animation = requestAnimationFrame(tick)
        }
        animation = requestAnimationFrame(tick)
    }
    $('start').onclick = () => conduct(0)
    $('end').onclick = () => conduct(360)
    $('beat').oninput = () => conduct($('beat').value)
    for (const id of ['phase','across','rise']) $(id).oninput = render
    for (const button of pairs) button.onclick = () => {
        const [x,y,phase] = button.dataset.pair.split(',')
        $('across').value = x
        $('rise').value = y
        $('phase').value = phase
        render()
    }
    $('stage').onclick = e => {
        const p = new DOMPoint(e.clientX,e.clientY).matrixTransform($('stage').getScreenCTM().inverse())
        const hits = visits(world.runs('moments'),p.x,-p.y)
        if (!hits.length) return
        conduct(hits.find(t => t > +$('beat').value + 1) ?? hits[0])
    }
    for (const graph of document.querySelectorAll('.voice svg')) {
        const pull = e => {
            const box = graph.getBoundingClientRect()
            conduct(360*(e.clientX-box.left)/box.width)
        }
        graph.onpointerdown = e => { graph.setPointerCapture(e.pointerId); pull(e) }
        graph.onpointermove = e => { if (graph.hasPointerCapture(e.pointerId)) pull(e) }
    }
    $('keep').onclick = () => {
        $('prior').setAttribute('d',$('song').getAttribute('d'))
        $('kept').textContent = 'Print: '+pair.replace(',',' : ')+', red at '+$('phase').value+'°, through '+$('beat').value+'°.'
        $('clear').disabled = false
    }
    $('clear').onclick = () => {
        $('prior').removeAttribute('d')
        $('kept').textContent = 'A print stays put as the players change.'
        $('clear').disabled = true
    }
    $('download').href = '#'
    $('download').onclick = () => { $('download').href = 'data:text/plain;charset=utf-8,'+encodeURIComponent(score()) }
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause() })
}
start().catch(error => { $('status').textContent = error.message })
