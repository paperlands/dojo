import { at, buildWorld, deps, drive, fork, worldOf } from '../../../test/js/laws/harness.mjs'
import { firstMeeting, makePath } from '../../../assets/js/turtling/geometry.js'

export const steps = 72
const names = ['span','lift','area','reach']
const digits = x => Number(x.toFixed(6))

function paper(source) {
    const s = buildWorld({ trace: true })
    s.sliceFor(100)
    const spec = fork('host', source)
    const host = s.hotSwapChild('host', spec)
    drive(s, { maxTicks: 200 })
    function check() {
        if (!s.done || s.errors.length || host.error) throw Error(s.errors[0]?.message ?? 'The drawing did not settle')
    }
    check()
    return { s, actors: Object.fromEntries(host.children), ast: spec.code.ast, check }
}

export function* wheel(source) {
    const { s, actors, ast, check } = paper(source)
    const { P, Q, R, K, gauge, tip } = actors
    const { mathParser, mathEvaluator } = deps()
    const readings = names.map(name => {
        const row = ast.find(n => n.type === 'Declaration' && n.value === name)
        return [name, mathParser.parse(row.meta.expr)]
    })
    let time = 50000
    for (let step = 0; step <= steps; step++) {
        const angle = step * 2 * Math.PI / steps
        const x = 3 + 15 * Math.cos(angle), y = 24 + 15 * Math.sin(angle)
        const motion = s.requestMotion(P, at(x,y), s.motionRevision, 'world')
        if (motion.kind !== 'accept') throw Error('The handle did not move')
        for (let i = 0; i < 16 && !s.done; i++) s.tick(time++)
        check()
        const p = worldOf(P), q = worldOf(Q), r = worldOf(R), k = worldOf(K)
        if (Math.hypot(p[0]-x, p[1]-y) > 1e-6) throw Error('The handle fell behind')
        const values = { 'Q.x': q[0], 'Q.y': q[1], 'K.x': k[0], 'R.x': r[0], 'R.y': r[1] }
        for (const [name, expr] of readings) values[name] = mathEvaluator.run(expr, values)
        yield { step, p, q, r, k, values, gauge: worldOf(gauge), tip: worldOf(tip) }
    }
}

export function drawing(source, samples, rise) {
    if (samples.length !== steps + 1 || Array.from(samples).some((s,i) => s?.step !== i)) throw Error('Expected a full turn in order')
    if (!rise || rise.length > 96 || /[^a-z0-9. +*/()^-]/.test(rise) ||
        (rise.match(/[a-z]+/g) ?? []).some(word => !names.includes(word))) {
        throw Error('Use numbers, arithmetic and the four readings.')
    }
    const { mathParser, mathEvaluator } = deps()
    const expr = mathParser.parse(rise)
    const points = samples.map(({ values }) => {
        const y = mathEvaluator.run(expr, values)
        if (!Number.isFinite(y) || Math.abs(y) > 20) throw Error('Keep every pen height between −20 and 20.')
        return [digits(values.span), digits(y), 0]
    })
    function visits(x,y) {
        let nearest = 2
        let matches = []
        points.forEach(([u,v],i) => {
            const d = Math.hypot(u-x,v-y)
            if (d < nearest - 1e-9) {
                nearest = d
                matches = [i]
            } else if (Math.abs(d-nearest) < 1e-9) matches.push(i)
        })
        return matches
    }
    const screen = makePath([points])
    const path = 'let ink = path(' + points.map(p => '(' + p.join(',') + ')').join(', ') + ')'
    function drop(x, fromAbove) {
        if (!Number.isInteger(x) || Math.abs(x) > 18) throw RangeError('Outside the drawing')
        const y = fromAbove ? 22 : -22
        const start = [x,y,0]
        const hit = firstMeeting(screen, start, [x,-y,0])
        if (hit.kind !== 'point') throw Error('No checked stop for the walker')
        const source = `${path}
as walker do
  jmpto ${x} ${y} 0
  loop until touch(ink.path) do
    goto ${x} ${-y} 0
  end
end`
        const { actors } = paper(source)
        const stop = worldOf(actors.walker)
        if (Math.hypot(...stop.map((c,i) => c - hit.at[i])) > 1e-6) throw Error('The walker missed its first stop')
        return { source, start, stop }
    }
    return { program: source.replace(/^let rise = .*$/m, 'let rise = ' + rise), points, visits, drop }
}
