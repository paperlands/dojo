import { at, buildWorld, drive, fork, worldOf } from '../../../test/js/laws/harness.mjs'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'

export const kite = `def kite do
  fw 42
  lt 115
  fw 26
  rt 68
  fw 12
  jmp 8
  rt 90
  fw 13
end

`

export const second = `
jmpto 36 54
let C
jmpto 166 54
let D
beColour teal
let other = path C D
beColour forestgreen
let echo = mirror image.path C.position D.position 2
`
export const secondBar = second.replace('D.position 2','D.position')

export function withRule(source, rule) {
    const allowed = new Set(['p','p.x','p.y','p.z','reach','toGlass','turn','dot','sin','cos','sqrt','abs','a','b','normal'])
    if (rule.length > 120 || /[^A-Za-z0-9., +*/^()[\]-]/.test(rule) ||
        (rule.match(/[A-Za-z_][\w.]*/g) ?? []).some(name=>!allowed.has(name))) {
        throw Error('Use p, its coordinates, reach, toGlass(p), turn(v) and arithmetic.')
    }
    new Parser().parse(rule,{ skipValidation:true })
    return source.replace(/^  fn fold\(p\) .*$/m, '  fn fold(p) ('+rule+')')
}
export function instrument(source) {
    const s = buildWorld({ trace:true, clock:()=>0 })
    const host = s.hotSwapChild('host',fork('host',source))
    drive(s,{ maxTicks:200 })
    const actors = Object.fromEntries(host.children)
    const place = name => worldOf(actors[name])
    const read = name => s.readScalar(name, 'host')
    const runs = name => {
        const ink = read(name).value
        if (ink?.runs) return ink.runs
        const path = s.readPlace(['host', name], 'path')
        if (path.kind !== 'value') throw Error(path.message ?? 'No walk for ' + name)
        return path.value.runs
    }
    function check() {
        for (const frame of s.registry.values()) {
            if (frame.unresolved) throw Error(frame.unresolved.reason)
        }
        if (!s.done || !s.isSettledThrough(Infinity) || s.errors.length || host.error) throw Error(s.errors[0]?.message ?? 'Drawing did not settle')
    }
    check()
    let time = 50000
    function move(positions) {
        for (const [name,[x,y]] of Object.entries(positions)) {
            const motion = s.requestMotion(actors[name],at(x,y),s.motionRevision,'world')
            if (motion.kind !== 'accept') throw Error('Could not move ' + name)
        }
        for (let i=0; i<100; i++) {
            s.tick(time+=100)
            for (const f of s.registry.values()) f.channel.drain()
            if (s.done && s.isSettledThrough(Infinity)) break
        }
        check()
    }
    const bar = name => ['P','M','Q'].map(key=>worldOf(actors[name].children.get(key)))
    return { place, runs, move, bar, read }
}
