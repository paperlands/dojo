import { instrument } from './mirror.mjs'

const number = x => String(+x.toFixed(9))
export const gap = world => Math.hypot(...world.place('A').map((x,i) => x-world.place('B')[i]))

export function stage(paper, { from, linked = false, reverse = false, steps } = {}) {
    let source = paper
    if (steps != null) {
        const lines = steps.trim().split('\n').map(line => line.trim()).filter(Boolean)
        if (lines.length > 60 || !lines.some(line => line.startsWith('fw ')) ||
            lines.some(line => !/^(fw|jmp|rt|lt) -?\d{1,3}(\.\d{1,2})?$/.test(line)))
            throw Error('Use up to 60 steps, one per line: fw 20, jmp 5, lt 90 or rt 30. Include a forward step.')
        source = source.replace(/def dancer do[\s\S]*?\nend/, `def dancer do\n  ${lines.join('\n  ')}\nend`)
    }
    if (from) source = source.replace(/jmpto [^\n]+\nlet ([ABS])\n/g, (_,name) =>
        `jmpto ${from.place(name).slice(0,2).map(number).join(' ')}\nlet ${name}\n`)
    const law = linked ? `let distance(A,B) = ${from ? number(gap(from)) : 90}` : ''
    if (linked) source = source.replace('let distance(B,O) = 150', `$&\n${law}`)
    if (reverse) source = source.replace(/\[-([AB])\.y,\1\.x\]/g, (_,name) =>
        name === 'A' ? '[-B.y,B.x]' : '[-A.y,A.x]')
    return { ...instrument(source), source, law }
}
