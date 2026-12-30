import { paper } from './paper.mjs'
import { at, worldOf } from '../../../test/js/laws/harness.mjs'
import { little } from './wild-little.mjs'
import { neighbours } from './wild-neighbours.mjs'

export const seeds = { ...little, ...neighbours }

export function nextDraft(before,after,draft) {
    if (draft===before) return after
    const old = before.split('\n'), next = after.split('\n')
    let i = 0
    while (i<old.length && old[i]===next[i]) i++
    if (i===old.length) return draft.trimEnd()+'\n'+next.slice(i).join('\n')
    let j = 0
    while (old.length-j>i && next.length-j>i && old.at(-1-j)===next.at(-1-j)) j++
    const lines = draft.split('\n')
    const remove = old.slice(i,old.length-j)
    if (!remove.length && lines[i]!==old[i]) return null
    if (!remove.every((line,k)=>lines[i+k]===line)) return null
    lines.splice(i,remove.length,...next.slice(i,next.length-j))
    return lines.join('\n')
}

export function grow(steps,i,draftAt) {
    for (let start=i;start>=0;start--) {
        let draft = draftAt(start)
        if (draft === undefined) continue
        for (let j=start+1;j<=i;j++) {
            draft = nextDraft(steps[j-1][1],steps[j][1],draft)
            if (draft===null) return [steps[i][1],'Your earlier words are saved. This move needs a line you changed, so here is the example.']
        }
        return [draft,start===i?'':'Carried your changes forward.']
    }
    return [steps[i][1],'']
}
const clamp = (n,lo,hi) => Math.max(lo, Math.min(hi,n))

export function sketch(code) {
    if (code.length > 2400) throw Error('Use the main Dojo editor for a longer drawing.')
    const w = paper(code,{pointer:true})
    const {host,s} = w
    const handles = new Set(w.ast.filter(n=>n.type==='Existence').map(n=>n.value))
    let message = ''

    function move([name,x,y]) {
        message = ''
        if (!name) {
            w.hand.update(x == null ? false : at(x,y))
        } else {
            const f = w.point(name)
            if (!f || !handles.has(name)) return
            const pose = at(clamp(x,-140,140),clamp(y,-90,90))
            const result = s.requestMotion(f,pose,s.motionRevision,'world',{drag:false})
            if (result.kind!=='accept') message = 'That move was refused. Which promises are holding '+name+' still?'
        }
        w.settle()
    }

    function picture() {
        const marks = [], points = []
        let count = 0
        function ink(runs,color,thickness) {
            for (const run of runs ?? []) {
                count += run.length
                if (count>4000) throw Error('Too much ink for this little page. Try a shorter walk.')
                if (run.length) marks.push({run,color,thickness})
            }
        }
        const show = (f,path) => {
            const trail = s.readPlace(path,'path').value
            if (trail) ink(trail.runs.filter(r=>r.length>1),'#254d61',4)
            for (const mark of f.sheet?.marks.values() ?? []) ink(mark.runs,mark.color,mark.thickness)
        }
        show(host,['host'])
        for (const [name,f] of host.children) {
            if (points.length>=40) throw Error('Try fewer characters on this page.')
            const path = ['host',name]
            show(f,path)
            points.push({name, position:worldOf(f), heading:s.readPlace(path,'heading').value,
                handle:handles.has(name)})
        }
        return {marks,points,message}
    }

    return { move, picture }
}
