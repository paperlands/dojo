import { unstartedWalk } from './paper.mjs'
import { Parser } from '../../../assets/js/turtling/mafs/parse.js'
import { Evaluator } from '../../../assets/js/turtling/mafs/evaluate.js'
import { demand } from '../../../assets/js/turtling/numerics.js'
import { headingOf } from '../../../assets/js/turtling/laws/relations.js'

const move='fw n', turn='rt (90 - 180*(mod(n,4) == 0))'
const repeat=body=>`loop n in steps(1..8,7) do
  ${body.join('\n  ')}
end`
export const source=repeat([move,turn])

export function strideSource(delay) {
    if (![null,0,0.25].includes(delay)) throw Error('Unknown stride timing.')
    const body=delay===null?[move,turn]:[move,'wait '+delay,turn]
    return `def stride n do
  ${body.join('\n  ')}
end
${repeat(['stride n'])}`
}

function condition(text) {
    if (!text.trim() || text.length>96) throw Error('Use a short condition.')
    const tree=new Parser().parse(text)
    const evaluator=new Evaluator()
    function check(node) {
        const {type,value}=node
        if (!(type==='literal' ||
            type==='operand' && ['x','y','heading','n','atMs'].includes(value) ||
            type==='function' && ['abs','sqrt','mod'].includes(value) ||
            type==='operator' && ['+','-','*','/','<','>','<=','>=','==','!='].includes(value) ||
            type==='unary_operator' && ['-','!'].includes(value)))
            throw Error('Use n, x, y or heading with arithmetic and comparisons.')
        node.children.forEach(check)
    }
    check(tree)
    return row=>{
        const value=evaluator.run(tree,row)
        const asked=demand(value,{as:'condition',expr:text})
        if (asked.verdict!=='take') throw Error('No answer for '+text+' on step '+row.n)
        return asked.value!==0
    }
}

export function question(when,expect) {
    const occasion=condition(when), claim=condition(expect)
    return row=>occasion(row) ? claim(row) : null
}

export function turnFact(row) {
    if (row.line!==3 || row.nodeValue!=='rt' || row.displaced || !row.endPosition || !row.endRotation)
        throw Error('Expected the exit of the turn.')
    return reading((row.vars??row.scope)?.n,row.endPosition,row.endRotation)
}

export function reading(n,position,rotation) {
    const [x,y]=position
    const heading=headingOf(rotation)
    if (![x,y,heading,n].every(Number.isFinite)) throw Error('Incomplete turn evidence.')
    return Object.freeze({n,x,y,heading})
}

export function walkUntil(ask=null) {
    const {s,walker:frame}=unstartedWalk(source)
    const rows=[]
    let stopped=false, closed=false, requested=false
    const batch=frame.batch
    batch.witnessObserver=row=>{
        if (row.line!==3) return
        const fact=turnFact(row)
        rows.push(fact)
        if (ask && ask(fact)===false && fact.n<8) {
            requested=true
            batch.breakLine=2
        }
    }
    function close() {
        if (closed) return
        closed=true
        s.removeChild('walker')
    }
    function advance() {
        try {
            s.tick(0)
            const events=frame.channel.drain()
            stopped=events.some(e=>e.type==='breakpoint' && e.line===2)
            if (s.errors.length || requested!==stopped || stopped===s.done ||
                rows.some((r,i)=>r.n!==i+1) || (s.done && rows.length!==8))
                throw Error(s.errors[0]?.message ?? 'Incomplete walk.')
            const reading=Object.freeze({rows:Object.freeze([...rows]),stopped})
            if (!stopped) close()
            return reading
        } catch(e) {
            close()
            throw e
        }
    }
    const first=advance()
    return { first, close, finish() {
        if (!stopped || closed) throw Error('This pause has ended.')
        ask=null
        requested=false
        return advance()
    }}
}
