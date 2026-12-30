import { journey, remember, readers, allThree, buildReader, startingOrder } from './thread.mjs'

const $=id=>document.getElementById(id)
const step=$('step')
const pairs={4:['ABba','ABab'],6:['AABbaa','AABaab'],8:['AABBbbaa','AABBaabb']}
const notation=key=>key.toUpperCase()+(key===key.toUpperCase()?'→':'←')
const point=(x,y)=>[180+30*x,105-30*y]
let walks, words, changing=false, selected=null
const levels=document.querySelectorAll('[data-n]')

function draw(run,n,index,reading){
    const panel=document.createElement('article')
    const add=(tag,txt,cls)=>{
        const el=document.createElement(tag)
        el.textContent=txt
        el.className=cls||''
        panel.append(el)
        return el
    }
    add('h2',index?'Walk II':'Walk I')
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('viewBox','0 0 360 190')
    svg.setAttribute('aria-label','Path from home, with the last lap highlighted')
    panel.append(svg)
    const ink=(tag,attrs,label)=>{
        const node=document.createElementNS(svg.namespaceURI,tag)
        for(const [key,value] of Object.entries(attrs)) node.setAttribute(key,value)
        if(label)node.textContent=label
        svg.append(node)
    }
    const end=run.returns[n-1]?.seq??-1, prior=run.returns[n-2]?.seq??-1
    for(const {x,y,u,v,seq} of run.edges){
        if(seq>end)break
        ink('path',{d:'M'+point(x,y)+'L'+point(u,v),class:seq>prior?'active':'route'})
    }
    for(const [x,name] of [[90,'A'],[270,'B']]){
        ink('path',{d:'M'+x+' 105V6',class:'cut'})
        ink('circle',{cx:x,cy:105,r:8,class:'peg'})
        ink('text',{x,y:132,'text-anchor':'middle'},name)
    }
    ink('circle',{cx:180,cy:105,r:7})
    ink('text',{x:180,y:132,'text-anchor':'middle'},'home')
    if(n){
        const {gate,y,x,u}=run.crossings[n-1]
        ink('path',{d:'M-10 -9L10 0 -10 9Z',transform:'translate('+point(gate,y)+') scale('+Math.sign(u-x)+' 1)',fill:'var(--plum)',stroke:'var(--paper)'})
    }
    const word=add('div','','word')
    run.crossings.forEach(({key},i)=>{
        const b=document.createElement('button')
        b.className=key.toLowerCase()+(i===n-1?' now':i>=n?' future':'')
        b.textContent=notation(key)
        const edit=index===1 && changing
        b.setAttribute('aria-label',(edit?'Exchange lap ':'After lap ')+(i+1)+' through '+key.toUpperCase()+(key===key.toUpperCase()?' right':' left'))
        if(edit && selected===i)b.classList.add('chosen')
        b.onclick=()=>{
            if(edit)exchange(i)
            else seek(i+1)
            $('boards').children[index].querySelectorAll('button')[i].focus()
        }
        word.append(b)
    })
    add('p','Net laps: A '+reading.winding[0]+' · B '+reading.winding[1],'summary')
    const beads=add('div','','beads')
    for(const k of reading.beads){
        const bead=document.createElement('span')
        bead.textContent=k
        bead.className='b'+k
        beads.append(bead)
    }
    add('p',reading.thread?'Thread: '+Array.from(reading.thread,k=>k.toUpperCase()+(k===k.toUpperCase()?'⁺':'⁻')).join(' '):'Thread comes free','thread')
    return panel
}

function prefixes(){
    return walks.map(run=>run.crossings.slice(0,Number(step.value)))
}

function render(){
    const n=Number(step.value),count=Number(step.max)
    $('trade').setAttribute('aria-pressed',changing)
    $('tradeHint').hidden=!changing
    $('tradeHint').textContent=selected===null?'Choose two arrows in Walk II to swap their laps. Click a lap count to reset.':
        'Exchange lap '+(selected+1)+' with which other lap?'
    const custom=$('reader').value==='build'
    const reader=custom?buildReader(walks[1].crossings):readers[$('reader').value]
    $('boards').classList.toggle('many',reader[0].length>4)
    $('buildHint').hidden=!custom
    $('buildHint').textContent=reader[0].length===1?'Walk II reduces to nothing. No reversible rule can tell the finished walks apart.':
        'Follow bead 1. Walk II sends it from the first position to the last. Step through the laps to test the wiring.'
    const [a,b]=prefixes().map(xs=>remember(xs,reader))
    $('boards').replaceChildren(draw(walks[0],n,0,a),draw(walks[1],n,1,b))
    $('lap').textContent=n+' of '+count+' laps'
    $('prev').disabled=n===0
    $('next').disabled=n===count
    const pose=walks[0].returns[n-1]
    $('clock').textContent='Both at home · facing east · '+(pose?.distance??0)+' units travelled · '+(pose?.atMs??0)+' ms'
    $('rule').textContent='Start '+startingOrder(reader)+'. A→ takes positions '+reader[0]+', B→ takes '+reader[1]+'. ← undoes the change.'
    $('verdict').textContent=a.beads!==b.beads?'The beads tell the walks apart.':
        a.thread===b.thread?'So far, the same thread remains.':'The beads agree. Does the thread?'
}

function seek(n){
    step.value=n
    render()
}

function exchange(i){
    if(selected===null){
        selected=i
        render()
        return
    }
    const laps=Array.from(words[1])
    const temp=laps[i]
    laps[i]=laps[selected]
    laps[selected]=temp
    load(laps.length,laps.length,[words[0],laps.join('')])
}

function load(size,at,choice=pairs[size]){
    selected=null
    words=choice
    walks=words.map(word=>journey(word,$('split').checked))
    for(const b of levels)b.setAttribute('aria-pressed',Number(b.dataset.n)===size)
    step.max=size
    const [a,b]=walks
    if(a.returns.some((r,i)=>r.distance!==b.returns[i].distance || r.atMs!==b.returns[i].atMs))
        throw Error('The two walks lost their common pace.')
    $('left').textContent=a.source
    $('right').textContent=b.source
    $('sample').textContent='Per complete walk: '+a.exits.length+' of '+a.edges.length+' forward commands end on a gate. The thread crosses '+a.crossings.length+' times.'
    seek(at)
}

$('scan').onclick=()=>{
    const [a,b]=prefixes()
    const count=allThree.filter(r=>remember(a,r).beads!==remember(b,r).beads).length
    $('verdict').textContent=count+' of 36 three-bead rules tell these walks apart.'
}
for(const b of levels)b.onclick=()=>{
    changing=false
    load(Number(b.dataset.n),Number(b.dataset.n))
}
$('trade').onclick=()=>{
    changing=!changing
    selected=null
    seek(Number(step.max))
}
$('reader').onchange=step.oninput=render
$('next').onclick=()=>seek(Number(step.value)+1)
$('prev').onclick=()=>seek(Number(step.value)-1)
$('split').onchange=()=>load(Number(step.max),Number(step.value),words)
load(4,4)
