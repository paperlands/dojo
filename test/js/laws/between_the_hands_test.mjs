import test from 'node:test'
import { readFileSync } from 'node:fs'
import { near, walk } from './walk.mjs'

const score = readFileSync(new URL('../../../scripts/play/rungs/between-the-hands.plang',import.meta.url),'utf8')
const dial = turns => [Math.sin(2*Math.PI*turns),Math.cos(2*Math.PI*turns),0]
const names = ['one','two','three','before','after','answer']

function clock(source = score, options) {
    const {s,advance} = walk(source,options)
    return ms => {
        advance(ms)
        return names.map(name => {
            const [root,tip] = s.readScalar(name).value.runs[0]
            const delta = tip.map((v,i) => v-root[i])
            return delta.map(v => v/Math.hypot(...delta))
        })
    }
}

test('six actual needles: no individual heading or pairwise gap has the full period of their second difference', () => {
    const at = clock()
    for (const ms of [0,137,1700,3000,4000,5999,6000,8000,11481,12000]) {
        at(ms).forEach((hand,i) => near(hand,dial([2,4,7,2,3,1][i]*ms/12000),names[i]))
    }
    near(clock(score,{capacity:1})(11481)[5],dial(11481/12000),'one late reveal')
})

test('the last dancer alone can stop or reverse the hour with all five other hands moving forward', () => {
    for (const last of [5,6,7]) {
        const at = clock(score.replace('last = 7','last = '+last))
        for (const ms of [317,3000,7813,12000]) {
            at(ms).forEach((hand,i) => near(hand,dial([2,4,last,2,last-4,last-6][i]*ms/12000),names[i]))
        }
    }
})

test('a shared turn costs two seconds but advances neither gap nor their comparison', () => {
    const together = clock(score.replace('together = 0','together = 2'))
    const plain = clock()
    for (const ms of [6000,6250,7000,8000,9750,14000]) {
        const elapsed = Math.min(ms-6000,2000)
        const a = together(ms)
        const b = plain(ms-elapsed)
        for (const i of [0,1,2]) near(a[i],dial([2,4,7][i]*(ms-elapsed)/12000+elapsed/4000),names[i])
        for (const i of [3,4,5]) near(a[i],b[i],names[i])
    }
})

test('changing the pace changes the seconds, not what the six hands say at the same stage', () => {
    const plain = clock()
    const slow = clock(score.replace('span = 12','span = 24'))
    for (const ms of [0,1234,6000,8110,12000]) {
        const pair = slow(2*ms)
        plain(ms).forEach((hand,i) => near(hand,pair[i],names[i]))
    }
})
