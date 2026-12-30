import test from 'node:test'
import assert from 'node:assert/strict'
import { near, walk } from './walk.mjs'
import { buildWorld, fork, worldOf } from './harness.mjs'
import { facingOf } from '../../../assets/js/turtling/facing.js'
import { frameWorldTransform, headPoseAt } from '../../../assets/js/turtling/frame_tree.js'
import { forwardOf } from '../../../assets/js/turtling/laws/relations.js'

const nose = head => forwardOf(frameWorldTransform(head).rotation)
const negate = p => p.map(x => -x)
const direction = (from, to) => {
    const d = to.map((x,i) => x-from[i])
    return d.map(x => x/Math.hypot(...d))
}

const displaced = `jmpto (6,9,4)
let friend
jmpto (3,5,-8)
let moon`

test('away reverses the line of sight in 3D, not the coordinates of the friend', () => {
    const w = walk(`${displaced}
let page
let mirror
let moon.facing = -friend
let page.facing = -friend.position
let mirror.facing = flip(mirror,friend)`)
    const moon = w.point('moon'), page = w.point('page'), mirror = w.point('mirror')
    near(nose(moon),[-3/13,-4/13,-12/13],'away from the friend')
    near(nose(page),direction([3,5,-8],[-6,-9,-4]),'towards negated coordinates')
    for (const [x,y] of [[-5,3],[8,-2]]) {
        w.move('friend',x,y)
        w.advance(0)
        const friend = worldOf(w.point('friend'))
        near(nose(moon),direction(friend,worldOf(moon)),'live signed bearing')
        near(nose(moon),nose(mirror),'the observer is the centre of the point flip')
        near(nose(page),direction(worldOf(page),negate(friend)),'explicit position stays a coordinate reading')
    }
})

test('one away is shared by two moving observers; coincidence belongs to just one', () => {
    const w = walk(`let friend
let away = -friend
let left
let right
let left.facing = away
let right.facing = away`)
    const left = w.point('left'), right = w.point('right'), friend = w.point('friend')
    assert.deepEqual([...w.host.children.keys()].sort(),['friend','left','right'])
    for (const [who,x,y] of [['left',-8,1],['right',6,4],['friend',2,-3],['left',2,-3],['friend',-5,2],['right',1,-4]]) {
        w.move(who,x,y)
        w.advance(0)
        for (const observer of [left,right]) {
            const p = worldOf(observer), q = worldOf(friend)
            if (p.every((v,i)=>v===q[i])) assert.equal(headPoseAt(observer),null)
            else near(nose(observer),direction(q,p),`${observer.name} after moving ${who}`)
        }
    }
})

test('two reversals return the being, including its live facets and its use as a recipe argument', () => {
    const w = walk(`def look who target do
  let who.facing = target
end
let friend
let away = -friend
let near = -away
let fox
let owl
look fox away
look owl near
let where = near.position`)
    assert.equal(w.point('near'),undefined)
    assert.ok(w.s.readScalar('near').value === w.point('friend'),'same being, not merely the same place')
    for (const [x,y] of [[3,4],[-7,1]]) {
        w.move('friend',x,y)
        w.advance(0)
        near(w.s.readScalar('where').value,[x,y,0],'near.position')
        near(nose(w.point('owl')),direction([0,0,0],[x,y,0]),'toward the original being')
        near(nose(w.point('fox')),negate(nose(w.point('owl'))),'away through the recipe')
    }
})

test('faceto borrows the reversed bearing for one turn; facing keeps asking', () => {
    const w = walk(`${displaced}
let away = -friend
let once
let named
as once do
  faceto -friend
  fw 13
end
as named do
  faceto away
end
let moon.facing = away`)
    const once = w.point('once'), named = w.point('named'), moon = w.point('moon')
    const initial = [-3/13,-4/13,-12/13]
    near(worldOf(once),[0,1,-20],'real step from the displaced observer')
    near(nose(moon),initial,'same departure')
    w.move('friend',-9,7)
    w.advance(0)
    near(nose(once),initial,'one-shot direct')
    near(nose(named),initial,'one-shot alias')
    near(nose(moon),direction(worldOf(w.point('friend')),worldOf(moon)),'standing reading')
})

for (const [kind,bindings] of [
    ['ordinary','let B = Q'],
    ['twice reversed','let away = -Q\nlet B = -away'],
]) test(`${kind} aliases compose as points in A+B, B-A, reconstruction and flip`, () => {
    const w = walk(`let P
let Q
let A = P
${bindings}
let mid = A+B
let shift = B-A
let again = A+(B-A)
let reflection = flip(A,B)
let opposite = flip(mid,A)`)
    for (const [a,b] of [[[3,4],[11,-2]],[[-7,6],[11,-2]],[[-7,6],[5,10]]]) {
        w.move('P',...a)
        w.move('Q',...b)
        w.advance(0)
        const [x,y] = a, [u,v] = b
        near(worldOf(w.point('mid')),[(x+u)/2,(y+v)/2,0],'point sum is the midpoint')
        near(w.s.readScalar('shift').value,[u-x,v-y,0],'point difference is a displacement')
        near(worldOf(w.point('again')),[u,v,0],'add the displacement back')
        near(worldOf(w.point('reflection')),[2*x-u,2*y-v,0],'flip about A')
        near(worldOf(w.point('opposite')),[u,v,0],'flip about the midpoint')
    }
})

test('an authored reversal can be applied twice or spent in a point expression', () => {
    const w = walk(`${displaced}
fn shy(x) -x
let away = shy(friend)
let mirror = flip(moon,-away)
let same
let twice
let moon.facing = shy(friend)
let same.facing = -(-friend)
let twice.facing = shy(away)`)
    for (const [x,y] of [[1,-7],[5,2]]) {
        w.move('friend',x,y)
        w.advance(0)
        const moon = worldOf(w.point('moon')), friend = worldOf(w.point('friend'))
        near(nose(w.point('moon')),direction(friend,moon),'shy')
        near(nose(w.point('same')),direction(moon,friend),'inline double reversal')
        near(nose(w.point('twice')),direction(moon,friend),'named double reversal')
        near(worldOf(w.point('mirror')),moon.map((v,i)=>2*v-friend[i]),'flip about the actual observer')
    }
})

test('a reversed addend composes as a difference, directly, by name or through a function', () => {
    const w = walk(`let A
let B
let away = -B
fn reverse(x) -x
fn join(a,b) a+b
let ordinary = A-B
let inline = A+(-B)
let named = A+away
let swapped = away+A
let passed = join(A,away)
let returned = A+reverse(B)
let backwards = (-A)+B
let both = (-A)-away
let zero = B+away
let restored = B+(A+away)
let midpoint = A-away
let same = (-A)+away
let image = flip(A,B)
let constructed = A+(A+away)`)
    for (const [a,b] of [[[3,4],[11,-2]],[[9,-2],[17,-8]],[[9,-2],[9,-2]],[[-4,7],[8,0]]]) {
        w.move('A',...a)
        w.move('B',...b)
        w.advance(0)
        const delta = [a[0]-b[0],a[1]-b[1],0]
        for (const name of ['ordinary','inline','named','swapped','passed','returned']) {
            near(w.s.readScalar(name).value,delta,name)
        }
        for (const name of ['backwards','both']) near(w.s.readScalar(name).value,negate(delta),name)
        near(w.s.readScalar('zero').value,[0,0,0],'a being cancels itself')
        near(worldOf(w.point('restored')),[...a,0],'the displacement takes B to A')
        const middle = [(a[0]+b[0])/2,(a[1]+b[1])/2,0]
        for (const name of ['midpoint','same']) near(worldOf(w.point(name)),middle,name)
        near(worldOf(w.point('constructed')),worldOf(w.point('image')),'the opposite point is constructed, not assumed')
    }
})

test('standing bearings replay the same signed sum as a point flip, even while the friend is moving', () => {
    const w = walk(`let A
let B
let away = -B
let mirror
let direct
fn join(p,q) p+q
let A.facing = A+join(A,away)
let mirror.facing = flip(mirror,B)
let direct.facing = -B
as B do
  speed 10
  fw 10
end`)
    for (const name of ['A','mirror','direct']) w.move(name,3,4)
    for (const t of [0,250,500,750,1000]) {
        w.advance(t)
        const expected = direction([t/100,0,0],[3,4,0])
        for (const name of ['A','mirror','direct'])
            near(forwardOf(frameWorldTransform(w.point(name),t).rotation),expected,name)
    }
})
test('a reversed reference alone is not a destination or a mirror image', () => {
    for (const line of ['goto away','let twin = flip(moon,away)']) {
        const w = walk(`${displaced}
let away = -friend
${line}`, {onSetupFail:()=>{}})
        assert.equal(w.s.errors.length,1,line)
        assert.match(w.s.errors[0].message,/bearing/,line)
        near(worldOf(w.host),[3,5,-8],'no movement on refusal')
    }
})
test('retiring the friend releases the signed reading instead of pursuing a namesake', () => {
    const s = buildWorld({clock:()=>0})
    s.hotSwapChild('friend',fork('friend','jmpto (3,4)'))
    const host = s.hotSwapChild('host',fork('host',`let away = -friend
let moon
let moon.facing = away`))
    s.tick(0)
    assert.deepEqual(s.errors,[])
    const moon = host.children.get('moon')
    near(nose(moon),[-0.6,-0.8,0],'original target')
    s.removeChild('friend')
    s.hotSwapChild('friend',fork('friend','jmpto (0,-4)'))
    s.tick(0)
    assert.equal(facingOf(moon),undefined)
    assert.deepEqual(s.errors,[])
})
