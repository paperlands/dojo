import { recipes, orbit, classify, apply, linear, inverse, plus, minus, times, pairs, reversed, axisLines } from './wallpaper.mjs'

const norm = p => Math.hypot(...p)
const paint = ['#176360','#c64d36','#1b3a48','#d7953b']
const cream = '#ffefcf'
const line = points => 'M'+points.map(p=>p.slice(0,2).map(n=>+n.toFixed(5)).join(',')).join('L')
const matrix = (a,b,t) => `matrix(${[...a,...b,...t].join(' ')})`

function perch(basis, images) {
    const shifts = pairs(1)
    const period = Math.min(...shifts.filter(([x,y])=>x||y).map(k=>norm(linear(basis,k))))
    let centre, space = 0
    for (let i=1;i<=12;i++) for (let j=1;j<=12;j++) {
        const p = [i/24,j/24]
        let gap = period
        for (const g of images) {
            const delta = minus(apply(g,p),p).map(x=>x-Math.round(x))
            for (const k of shifts) {
                gap = Math.min(gap,norm(linear(basis,plus(delta,k))))
            }
        }
        if (gap>space+1e-8) { centre=p; space=gap }
    }
    return { centre, space }
}

const copies = new Map(Object.values(recipes).map(recipe=>[recipe,orbit(recipe)]))
const perches = new Map()
for (const [basis] of copies.keys()) {
    if (perches.has(basis)) continue
    const family = [...copies].filter(([[b]])=>b===basis).flatMap(([,group])=>group.slice(1))
    perches.set(basis,perch(basis,family))
}
export function flight(name, ink, join = true) {
    const [basis] = recipes[name], images = copies.get(recipes[name])
    const {centre,space} = perches.get(basis)
    const tile = join && name==='p4g'
    const toCell = tile ? p=>times(p,1/200) : p=>plus(centre,inverse(basis,times(minus(p,[45,45]),space/170)))
    const pins = [ink[2][0],ink[3][1],ink[4][0]].map(toCell)
    const marks = images.flatMap(g=>pins.map(p=>apply(g,p)))
    const signature = classify(basis,marks)
    const birds = images.map(g=>{
        const f = p=>linear(basis,apply(g,toCell(p)))
        const t = f([0,0]), a = minus(f([1,0]),t), b = minus(f([0,1]),t)
        return {matrix:matrix(a,b,t),back:reversed(g), colour: (Math.round(Math.atan2(a[1],a[0])*2/Math.PI)+4)%4}
    })
    return { basis, birds, signature, ink, marks, tile }
}

function engraving([rim,cut,eye,beak,wing,tail]) {
    const outline = line([...rim,...cut.slice().reverse()])+'Z'
    return `<path d="${outline}" stroke="${cream}" stroke-width="1.35"/>
    <path d="${line(wing)}Q28 46 23 19Z ${line(eye)}Z" fill="${cream}"/>
    <path d="${line(tail)}" fill="none" stroke="currentColor" stroke-width="1.8"/>
    <path d="${line(beak)}L100 0Z" fill="${cream}"/>
    <circle cx="80" cy="-2" r="1.45" fill="#132c39"/>
    ${[eye[0],beak[1],wing[0]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="1.25" fill="#ffc35e"/>`).join('')}`
}

export function picture(flock, {id='w', width=900, height=610, zoom=1, colour=false, guides=false, cell=false, dots=false}={}) {
    const {basis,birds,signature,ink,marks} = flock
    const scale = 130*Math.sqrt(birds.length)*zoom
    const r = Math.hypot(width,height)/scale/2
    const offsets = pairs(Math.ceil(2*r)+3).map(k=>linear(basis,k)).filter(p=>norm(p)<r+2.8)
    const field = offsets.map(p=>`<use href="#${id}cell" x="${p[0]}" y="${p[1]}"/>`).join('')
    const stamps = dots ? marks.map(p=>{
        const [x,y] = linear(basis,p)
        return `<circle cx="${x}" cy="${y}" r="${3/scale}" fill="#083e45"/>`
    }) : birds.map(b=>{
        const tint = colour ? paint[(b.colour+(b.back?1:0))%4] : paint[0]
        return `<use href="#${id}bird" transform="${b.matrix}" fill="${tint}" color="${tint}"/>`
    })
    const span = Math.max(4,r+1)
    const axes = guides ? signature.axes.flatMap(g=>axisLines(basis,g,Math.ceil(4*r)+4)).filter(l=>norm(l.point)<r).map(({tangent,point,glide})=>{
        const v = times(tangent,span)
        return `<path d="${line([minus(point,v),plus(point,v)])}" stroke="${glide?'#3046ab':'#cb3118'}" ${glide?'stroke-dasharray="8 6"':''} stroke-width="2.4" vector-effect="non-scaling-stroke"/>`
    }).join('') : ''
    const hubs = guides ? signature.hubs.map(({p,order})=>{
        const [x,y] = linear(basis,p)
        const sides = order===2 ? 16 : order
        const shape = Array.from({length:sides},(_,i)=>{
            const angle = 2*Math.PI*i/sides
            return [Math.sin(angle)*(order===2?6:10),Math.cos(angle)*10]
        })
        return `<path transform="translate(${x} ${y}) scale(${1/scale})" d="${line(shape)}Z" fill="#ffd571" stroke="#122e3d" stroke-width="1.8"/>`
    }).join('') : ''
    const [u,v] = basis
    const grid = cell ? `<path d="${line([[0,0],u,plus(u,v),v])}Z" fill="none" stroke="#121b27" stroke-width="3" vector-effect="non-scaling-stroke"/>` : ''
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" stroke-linejoin="round">
    <defs><g id="${id}bird">${engraving(ink)}</g><g id="${id}cell">${stamps.join('')}</g><g id="${id}hub">${hubs}</g></defs>
    <rect width="100%" height="100%" fill="${cream}"/>
    <g transform="translate(${width/2} ${height/2}) scale(${scale} ${-scale})">
    <g opacity="${guides && !dots ? .32 : 1}">${field}</g>${axes}${grid}${hubs ? field.replaceAll('#'+id+'cell','#'+id+'hub') : ''}</g></svg>`
}
