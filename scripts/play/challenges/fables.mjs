import { at, worldOf } from '../../../test/js/laws/harness.mjs'
import { paper } from './paper.mjs'

export const tales = [
    {
        key:'borrow-a-wing', place:'Meadow', title:'May I borrow a wing?',
        story:'A moth has only drawn her right wing. Her friend on the other side of the fold offers to help.',
        play:'Pull the wingtip. Try folding across the other way.',
        grips:{tip:[30,115,-5,85]}, edit:['flip([1,0],wing)','flip([0,1],wing)'],
        choices:['Side by side','Top and bottom'],
    },
    {
        key:'river-stories', place:'River', title:'Then the rain came',
        story:'“I remember where you flew,” said the fish. “So do I,” said the river. Then the water rose.',
        play:'Fly the bird in a loop. Raise the blue river. Teal remembers the fish’s swim. Coral reflects the flight now.',
        grips:{bird:[-104,104,36,82],river:[0,0,-10,24]},
        lines:'let then = trace fish\nlet now = across(flight)',
    },
    {
        key:'pond-words', place:'Pond', title:'The pond talks back',
        story:'MOM leaned over the pond. The pond read her name aloud: WOW!',
        play:'Write above the water. Lift between letters. Try a letter that looks the same both ways.',
        pen:true, edit:['fn pond [0,1]','fn pond [1,0]'], choices:['Water','Mirror'],
        sample:[ [[-96,18],[-96,74],[-69,39],[-42,74],[-42,18]], [[-24,29],[-24,63],[-13,74],[13,74],[24,63],[24,29],[13,18],[-13,18],[-24,29]], [[42,18],[42,74],[69,39],[96,74],[96,18]] ],
    },
    {
        key:'sun-tree', place:'Forest', title:'The tree that loved the sun',
        story:'The trunk leaned toward the morning light. A little twig at the very top had a different idea.',
        play:'Slide the sun. Each fork chooses its way from where it grows. What if the whole tree likes shade?',
        grips:{sun:[-140,140,100,100]}, edit:['toward(v,unit(light-p))','away(v,unit(light-p))'], choices:['Toward','Away'],
        figures:{branches:'teal',rays:'gold'}, size:180,
    },
    {
        key:'look-again', place:'Clearing', title:'A glance and a gaze',
        story:'Fox looked at a firefly. Owl kept looking. “Watch this,” said the firefly.',
        play:'Move the light between the trees. Follow the two noses. Can you get the friends to agree again?',
        grips:{fly:[-118,118,-12,85]}, edit:['as fox do\n  faceto fly\nend','let fox\nlet fox.facing = fly'], choices:['Fox looks once','Fox keeps looking'],
    },
    {
        key:'pass-it-on', place:'Village', title:'A smile went up the hill',
        story:'Each house passed a secret to the next. Nobody spoke a word.',
        play:'Move the first mouth up or down. Give the neighbours a new custom. Can you make both customs agree?',
        grips:{mouth:[-128,-128,-40,-16]}, edit:['pass echo','pass twist'], choices:['Echo','Twist'],
        figures:{homes:'steelblue',eyes:'teal',whispers:'coral'}, size:174,
    },
    {
        key:'loose-ends', place:'The pact', title:'Can we tie the knot?',
        story:'“Why should the first house always go first?” asked the middle house. Now any neighbour can start a smile.',
        play:'Tug any mouth. The two strings show what the first house says and what comes back. Can you make the ends meet without losing the smile?',
        grips:{one:[-128,-128,-40,-16],two:[-64,-64,8,32],three:[0,0,24,48],four:[64,64,8,32],five:[128,128,-40,-16]},
        edit:['pact four D five E twist','pact four D five E echo'], choices:['All twist','One echoes'],
        cottages:['first','second','middle','fourth','fifth'], size:174,
    },
    {
        key:'tag-you', place:'Playground', title:'Tag, you’re it!',
        story:'Cat wore the crown until Mouse came close. “You can have it back,” said Mouse. “But first, let go!”',
        play:'Bring the players together slowly. Separate them before the next tag. Swap hands with a friend.',
        grips:{cat:[-120,120,-78,64],mouse:[-110,120,-78,64]}, edit:['20^2','42^2'], choices:['Paws','Long whiskers'],
    },
    {
        key:'kings-gifts', place:'Kingdom', title:'Two gifts before supper',
        story:'Before every gift, the king doubles the coins already in your purse. Your friend gets the same gifts in reverse.',
        play:'Slide the bead to share five coins between two gifts. Change the king’s law and count the stacks.',
        grips:{hand:[-60,60,-69,-69]}, edit:['2*purse+gift','purse+gift'], choices:['Double first','Just give'],
        figures:{yours:'teal',mine:'goldenrod'}, size:125,
    },
    {
        key:'second-hand', place:'Desk', title:'Give your name a second hand',
        story:'One pen invited a friend. They invited two more. The four of them signed a single letter.',
        play:'Draw a first initial in one corner. Try a loop, a zigzag or a secret sign. Change the fold.',
        pen:true, edit:['fn fold [0,1]','fn fold [1,1]'], choices:['Straight fold','Slant fold'], size:152,
        sample:[ [[5,5],[25,45],[52,66],[74,70],[88,59],[75,37],[44,28],[28,37],[51,53],[80,40],[96,18],[65,11],[5,5]] ],
    },
    {
        key:'moon-face', place:'Night sky', title:'Good night, little star',
        story:'The star circled the moon to find out what a moon looks like from behind.',
        play:'Take the star all the way round. Let the moon say hello, or make it shy.',
        grips:{friend:[-120,120,-120,120]}, edit:['moon.facing = friend','moon.facing = -friend'], choices:['Hello','Shy'], size:211,
    },
]

export function rule(tale, source, alternate) {
    if (!tale.edit) return source
    const [from, to] = tale.edit
    if (source.split(from).length !== 2) throw Error('The rule has moved: '+from)
    return alternate ? source.replace(from,to) : source
}

export function story(tale, source, alternate = false) {
    const code = rule(tale,source,alternate)
    const w = paper(code,{pointer:tale.pen})
    const position = name => worldOf(w.point(name))
    const reading = name => w.s.readScalar(name,'host')?.value
    const lines = name => reading(name)?.runs ?? w.s.readPlace(['host',name],'path').value.runs
    function move(name,x,y) {
        const [l,r,b,t] = tale.grips[name]
        if (name === 'friend') {
            const d = Math.hypot(x,y)
            if (!d) return
            x *= 120/d
            y *= 120/d
        }
        w.pull(name,Math.max(l,Math.min(r,x)),Math.max(b,Math.min(t,y)),{drag:false})
    }
    function pen(point) {
        w.hand.update(point ? at(...point) : false)
        w.settle()
    }
    function ink() {
        const marks = [...w.host.sheet.marks.values()].filter(m=>m.color!=='transparent')
        for (const [name,color] of Object.entries(tale.figures ?? {})) {
            marks.push({ name, color, runs:lines(name) })
        }
        for (const house of tale.cottages ?? []) {
            const [roof,a,b,mouth,grip] = lines(house)
            marks.push({name:'homes',color:'steelblue',runs:[roof]},
                {name:'eyes',color:'teal',runs:[a,b]}, {name:'whispers',color:'coral',runs:[mouth]},
                {name:'grip',color:'gold',runs:[grip]})
        }
        return marks
    }
    return { code, position, reading, lines, move, pen, ink }
}
