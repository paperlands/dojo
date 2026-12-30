const stem = `jmpto 0 80
let sun
let sun.y = 80
let bud = (sun.x/2,0)
let stem = path((0,-80),bud.position)`
const twig = `${stem}
color teal
let twig = path(bud.position,(bud.x+30,48))`
const fork = `${twig}
color coral`

const sky = `let moon = (-32,0)
jmpto 28 45
let friend
let distance(friend,moon) = 75`
const shy = `${sky}
let moon.facing = -friend`

const smile = `jmpto -90 -24
let mouth
let mouth.x = -90
fn smile(x,h) path((x-30,0),(x,h),(x+30,0))
let mine = smile(-90,mouth.y)`
const tell = rule => `${smile}
fn tell(s) ${rule}
let next = smile(0,tell(mouth.y))`
const third = rule => `${tell(rule)}
let last = smile(90,tell(tell(mouth.y)))`

const pair = `let two
jmpto -90 0
let one`
const rope = 'let rope = path(one.position,two.position)'
const seesaw = `${pair}
let A = (-90,0)
let B = (0,0)
let one.position-A.position = B.position-two.position`
const trio = `${seesaw}
jmpto 90 0
let three
let C = (90,0)
let three.position-C.position = B.position-two.position`
const cord = 'let rope = path(one.position,two.position,three.position)'

export const neighbours = {
    'sun-tree': {
        steps:[
            ['Slide the sun. A little tree reaches halfway to it.',stem],
            ['Give the bud a twig. Take it for a ride.',twig],
            ['Give the twig a twin. Can you shake it off?',`${fork}
let twin = flip([1,0],twig)`],
            ['Pin the mirror to the bud. Now try to shake the twin off.',`${fork}
let twin = flip([1,0],twig,bud)`],
            ['Let the mirror lean with the trunk. Can the twigs hide behind each other?',`${fork}
fn across(v) [v.y,-v.x]
let twin = flip(across(bud.position-[0,-80,0]),twig,bud)`],
        ],
        cut:'“Fold along the stem” is easy to say. flip(stem,twig) cannot use a drawn path as a mirror. We have to give the fold a place and a direction across it.',
    },
    'moon-face': {
        steps:[
            ['Circle the moon. Can the little star sneak up behind it?',`${sky}
let moon.facing = friend`],
            ['The moon wants to turn away. Take the star overhead. Is the moon looking straight down?',`${sky}
let moon.facing = -friend.position`],
            ['Rub out .position. Whose middle does “away” use now?',shy],
            ['Let the star watch the shy moon. Make both noses point left.',`${shy}
let friend.facing = moon`],
            ['Moon and Owl share one word for away. Move Owl. Must the two noses agree?',`${sky}
let away = -friend
let moon.facing = away
jmpto 76 -32
let owl
let owl.facing = away`],
        ],
        cut:'−friend.position gives an address across the middle of the page. −friend means “away from my friend”. Moon and Owl can share that promise without pointing the same way.',
    },
    'pass-it-on': {
        steps:[
            ['Lift the middle of the mouth. Give it your grumpiest frown.',smile],
            ['Tell a neighbour. Can you make two smiles at once?',tell('s')],
            ['Turn the message upside down. Can you make the neighbours agree?',tell('-s')],
            ['Pass it on again. Which neighbour is on your side?',third('-s')],
            ['Whisper half as loudly each time. Does the last smile come all the way back?',third('-s/2')],
        ],
        cut:'Two twists undo each other. Two quieter twists bring back the direction, not the size. It is the bend that gets passed along, not a copy of the whole mouth.',
    },
    'loose-ends': {
        steps:[
            ['Two friends hold a string. Lift either end.',`${pair}
${rope}`],
            ['Make a seesaw. This time let the other friend start.',`${seesaw}
${rope}`],
            ['One more friend joins. Tickle the middle. Who moves together?',`${trio}
${cord}`],
            ['The two ends promise to move opposite ways too. Try to lift anyone.',`${trio}
let one.position-A.position = C.position-three.position
${cord}`],
            ['Swap the last two names. Now the ends agree to move together. Try again.',`${trio}
let one.position-A.position = three.position-C.position
${cord}`],
        ],
        cut:'A rope can show who moved, but it makes no promise. Three opposite promises leave only the still pose. Swapping the order of one difference gives everyone back a move.',
    },
}
