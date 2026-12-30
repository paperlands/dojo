export function svg(parent, tag, attrs, text) {
    const e = document.createElementNS(parent.namespaceURI,tag)
    for (const [name,value] of Object.entries(attrs)) e.setAttribute(name,value)
    if (text !== undefined) e.textContent = text
    parent.append(e)
    return e
}

export function stroke(parent,points,color,width,dash='none') {
    return svg(parent,'polyline',{points:points.map(p=>p.join(',')).join(' '),stroke:color,
        'stroke-width':width,'stroke-dasharray':dash})
}

export function scene(world,points,degrees,above) {
    const angle = degrees*Math.PI/180
    const c = Math.cos(angle), s = Math.sin(angle)
    const pitch = above ? Math.PI/2 : 0.48
    const view = ([x,y,z])=>[c*x-s*y,-Math.sin(pitch)*(s*x+c*y)-Math.cos(pitch)*z]
    const bounds = points.map(view)
    const xs = bounds.map(p=>p[0]), ys = bounds.map(p=>p[1])
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
    const scale = Math.min(426/(x1-x0),368/(y1-y0))
    function project(point) {
        const [x,y] = view(point)
        return [250+(x-(x0+x1)/2)*scale,218+(y-(y0+y1)/2)*scale]
    }
    world.replaceChildren()
    function line(run,color,size,dash='none',opacity=1) {
        stroke(world,run.map(project),color,size,dash).setAttribute('opacity',opacity)
    }
    function dot(p,color,r) {
        const [cx,cy] = project(p)
        svg(world,'circle',{cx,cy,r,style:'fill:'+color})
    }
    function box(corners) {
        for (const [i,p] of corners.entries()) {
            for (const bit of [1,2,4]) if (!(bit&i)) line([p,corners[i+bit]],'#91aba3',1.2)
        }
    }
    return {line,dot,box,project}
}
export function turntable(view,angle,draw) {
    let drag
    angle.oninput = draw
    view.onpointerdown = e=>{
        if (drag || e.button!==0) return
        drag = {id:e.pointerId,x:e.clientX,angle:Number(angle.value)}
        view.setPointerCapture(e.pointerId)
    }
    view.onpointermove = e=>{
        if (drag?.id!==e.pointerId) return
        const next = drag.angle+(e.clientX-drag.x)*360/view.clientWidth
        angle.value = ((next+180)%360+360)%360-180
        draw()
    }
    view.onlostpointercapture = e=>{ if (e.pointerId===drag?.id) drag=null }
}
