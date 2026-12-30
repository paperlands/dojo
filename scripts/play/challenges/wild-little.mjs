const wing = `jmpto 80 55
let tip
let wing = path((0,15),tip.position,(0,-28))`
const fold = `${wing}
color coral
let friend = flip([1,0],wing)`

const river = `let river
jmpto -70 52
let bird
let flight = trace bird`
const reflection = `${river}
color coral
let now = flip([0,1],flight,river)`

const pond = `let water = path((-132,0),(132,0))
color goldenrod
let word = trace pointer`
const read = normal => `${pond}
color teal
let reply = flip(${normal},word)`

const fox = `let fly
jmpto -52 -52
as fox do
  faceto fly
end`

const pair = `let cat
jmpto 75 0
let mouse`
const crown = who => `${pair}
let it = ${who}
let hat = (it.x,it.y+18)`

const page = `color teal
let mine = trace pointer
color coral`
const hands = `${page}
let twin = flip([1,0],mine)`
const folds = `${hands}
color goldenrod
let slant = flip([1,1],mine)`

export const little = {
    'borrow-a-wing': {
        steps:[
            ['Pull the corner of a paper wing. What stays sewn to the body?',wing],
            ['Give it a friend. Can you hide one wing exactly behind the other?',fold],
            ['What if the friend borrows a friend? Look for the first wing.',`${fold}
color teal
let again = flip([1,0],friend)`],
            ['Keep the second fold, but tilt it. Which wing moved?',`${fold}
color teal
let again = flip([1,1],friend)`],
        ],
        cut:'The second flip brings the shape home. It does not erase the first action. The last colour can hide a whole drawing.',
    },
    'river-stories': {
        steps:[
            ['Lead the bird in a loop above the river point.',river],
            ['Move the river up. Which part of the old flight moves with the reflection?',reflection],
            ['Give the bird a fish. Where is the fish when the water rises?',`${reflection}
let fish = flip([0,1],bird,river)`],
            ['Now let the fish remember. Fly again, then raise the river.',`${reflection}
let fish = flip([0,1],bird,river)
color teal
let then = trace fish`],
        ],
        cut:'Reflect the memory, or remember the reflection? They agree at a still river. Moving the river can separate them even when the two tips still touch.',
    },
    'pond-words': {
        pen:true,
        steps:[
            ['Write MOM above the water. Lift your hand between letters.',pond],
            ['Give the water a voice. What does it say?',read('[0,1]')],
            ['Turn the arrow upside down. Did the reflection change?',read('[0,-1]')],
            ['Turn the arrow sideways. Try an uneven word or just an L.',read('[1,0]')],
        ],
        cut:'“Across the water” sounds like flip(water,word). Here water is ink, not a mirror. The pair of numbers points across the fold, not along it. Either end of that arrow gives the same mirror.',
    },
    'look-again': {
        steps:[
            ['Fox looked. Move the firefly. Where was it when Fox looked?',fox],
            ['Give Owl a perch beside Fox.',`${fox}
jmpto 52 -52
let owl`],
            ['Owl keeps watching. Make both noses point to the firefly again.',`${fox}
jmpto 52 -52
let owl
let owl.facing = fly`],
            ['Let Fox keep looking too. Did you change the animal or the promise?',`let fly
jmpto -52 -52
let fox
let fox.facing = fly
jmpto 52 -52
let owl
let owl.facing = fly`],
        ],
        cut:'“Look” happens once. “Keep looking” has to survive the next move. A photograph of two correct noses cannot tell you which promise was made.',
    },
    'tag-you': {
        steps:[
            ['Give Cat the hat. Lead both players around.',crown('cat')],
            ['Let the hat leave a trail. Bring the friends together and pull them apart.',`${crown('cat')}
let trail = trace hat`],
            ['Give Mouse the hat instead. Did it change at the meeting or from the very beginning?',`${crown('mouse')}
let trail = trace hat`],
            ['Change just who leaves prints. Can you keep the hat on Mouse and follow Cat?',`${crown('mouse')}
let trail = trace cat`],
        ],
        cut:'Editing who is “it” rewrites the whole round. It cannot mean “pass it now”. The full game has to remember the first touch and wait for separation before another tag.',
    },
    'kings-gifts': {
        steps:[
            ['One step for each coin. Walk ten, then forty. Is forty then ten any better?',`fw 10
fw 40
jmpto 0 -25
fw 40
fw 10`],
            ['Take another stride as long as the first before the second gift.',`fw 10
fw x
fw 40
jmpto 0 -25
fw 40
fw 10`],
            ['Give the same privilege to your friend. Which order would you choose?',`fw 10
fw x
fw 40
jmpto 0 -25
fw 40
fw x
fw 10`],
            ['Start your friend ten steps to the left. Did the king double the gift or the address?',`fw 10
fw x
fw 40
jmpto -10 -25
fw 40
fw x
fw 10`],
            ['Remember where the friend started. Try moving that start again.',`fw 10
fw x
fw 40
jmpto -10 -25
fn start x
fw 40
fw x-start
fw 10`],
        ],
        cut:'x counts coins only while both purses start at x = 0 and point east. A rule about wealth should not depend on where a child stands.',
    },
    'second-hand': {
        pen:true,
        steps:[
            ['Draw half a heart on one side of the page.',`color teal
let mine = trace pointer`],
            ['Lend your pen to the hand across the fold.',hands],
            ['Try a slanting mirror as well. Find all three hands.',folds],
            ['Show the twin to the slanting mirror. Follow the blue hand.',`${folds}
color steelblue
let turn = flip([1,1],twin)`],
            ['Show the slanting image to the first mirror instead. Which way did blue go?',`${folds}
color steelblue
let turn = flip([1,0],slant)`],
        ],
        cut:'Each flip undoes itself. But these two mirrors meet at 45°. Swapping their order makes opposite quarter-turns. “Use both mirrors” has left something out.',
    },
}
