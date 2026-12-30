import { cloneQuat, SE3 } from './se3.js'
import { servicedAt } from './play_time.js'
import { relationCues, selectRelations } from './relation_cue.js'
import { flowPassage, turnSweepAt, axialCue } from './flow.js'
import { frameAt, liveIn, ownedFrames } from './frame.js'
import { allDone, frameAddress, hasFlyingAncestor, inkBasisOf, inkWorldTransform, placementInputs, worldHeadAt, worldTransform } from './frame_tree.js'
import { readTerminalPose } from './walk_diff.js'
import { cross3, distSq3 as distSq, normalize3, rotateVec3ByQuatRaw as rotateByQuat } from './vec3.js'
import { facingLinkOf } from './facing.js'
import { projectionAt } from './sheet.js'
export { MAX_PROVENANCE_TAGS, createProvenanceTable } from './provenance.js'

const MAX_TURNS_PER_TAG = 24
const MAX_TURN_DETAIL = 1024
const MAX_TURN_CANDIDATES = 2048
const MAX_GLIDES = 4096
const MAX_GLIDES_TOTAL = 4096

const MAX_DIFF_SEGMENTS = 2048
const MAX_TAPE_EVENTS = 8192
const INITIAL_DIFF_CAP = 64
const INITIAL_TAPE_CAP = 128
const INITIAL_GLIDE_CAP = 64

const KIND_STROKE = 1
const KIND_GLIDE = 2
const KIND_TURN = 3
const KIND_BREAK = 4

const TAG_MASK = 0xffff
const KIND_SHIFT = 16
const CONT_BIT = 0x100000
const REBASE_BIT = 0x200000

const GLIDE_EPS_SQ = 1e-8
const SAME_POS_EPS_SQ = 1e-6
const QUAT_SCALE = 32767

const isIdentitySE3 = (t) => {
    if (!t) return true
    const p = t.position, r = t.rotation
    return r.w === 1 && r.x === 0 && r.y === 0 && r.z === 0 && p[0] === 0 && p[1] === 0 && p[2] === 0
}

const applyPos = (wt, id, p) => id ? [p[0], p[1], p[2]] : SE3.apply(wt, p)
const applyDir = (wt, id, v) => id ? [v[0], v[1], v[2]] : wt.rotation.rotateVec(v[0], v[1], v[2])

function poseFromRawQuat(pos, qx, qy, qz, qw, wt, id) {
    const len = Math.hypot(qx, qy, qz, qw)
    if (!(len > 1e-6)) return null
    const nx = qx / len, ny = qy / len, nz = qz / len, nw = qw / len
    const fwd = rotateByQuat(nx, ny, nz, nw, 1, 0, 0)
    const up = rotateByQuat(nx, ny, nz, nw, 0, 0, 1)
    return Object.freeze({
        position: Object.freeze(applyPos(wt, id, pos)),
        forward: Object.freeze(applyDir(wt, id, fwd)),
        up: Object.freeze(applyDir(wt, id, up)),
    })
}

function nextReservoirUnit(r) {
    r.seed = (r.seed + 0x6d2b79f5) >>> 0
    let t = r.seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

function createReservoir(tag) {
    return { items: [], total: 0, seed: (Math.imul(tag, 2654435761) ^ 0x9e3779b9) >>> 0, last: null }
}

function pushSample(r, item, maxItems) {
    r.last = item
    const seen = r.total++
    if (seen === 0) {
        r.items.push(item)
        return
    }
    const slots = maxItems - 1
    const position = seen - 1
    if (position < slots) {
        r.items.push(item)
        return
    }
    const j = Math.floor(nextReservoirUnit(r) * (position + 1))
    if (j < slots) r.items[1 + j] = item
}

function pushReservoir(map, tag, item, maxItems) {
    let r = map.get(tag)
    if (!r) {
        r = createReservoir(tag)
        map.set(tag, r)
    }
    pushSample(r, item, maxItems)
}

function sampleOrdered(list, max) {
    if (list.length <= max) return list
    const out = [list[0]]
    const step = (list.length - 1) / (max - 1)
    for (let i = 1; i < max - 1; i++) out.push(list[Math.round(i * step)])
    out.push(list[list.length - 1])
    return out
}

function collectReservoirs(map, mask, out) {
    for (const [tag, r] of map) {
        if (!mask[tag]) continue
        for (let i = 0; i < r.items.length; i++) out.push(r.items[i])
        if (r.last && !r.items.includes(r.last)) out.push(r.last)
    }
}

export function createCueLedger(provenance, opts = {}) {
    const maxDiffSegments = opts.maxDiffSegments ?? MAX_DIFF_SEGMENTS
    const maxTapeEvents = opts.maxTapeEvents ?? MAX_TAPE_EVENTS

    const strokeTags = new Set()
    const turnsByTag = new Map()

    const lastStrokeByTag = new Map()
    const lastTurnByTag = new Map()
    const lastGlideByTag = new Map()

    let turnDetail = createReservoir(0)
    let diffSegs = null
    let diffTags = null
    let diffCap = 0
    let diffCount = 0
    const pigments = []
    let diffOverflow = false

    let glideFrom = null
    let glideTo = null
    let glideTags = null
    let glideSeq = null
    let glideCap = 0
    let glideStart = 0
    let glideCount = 0
    let tapeMeta = null
    let tapePos = null
    let tapeRot = null
    let tapeStep = null
    let tapeCap = 0
    let tapeLen = 0
    let tapeOverflow = false
    let tapeWalkStep = 0
    let tapeWalkOrder = true

    let strokeActive = false
    let seq = 0
    let version = 0

    function ensureDiff(need) {
        if (need <= diffCap) return
        let next = diffCap || INITIAL_DIFF_CAP
        while (next < need && next < maxDiffSegments) next = Math.min(maxDiffSegments, next * 2)
        const nextSegs = new Float32Array(next * 6)
        const nextTags = new Uint32Array(next)
        if (diffSegs) {
            nextSegs.set(diffSegs.subarray(0, diffCount * 6))
            nextTags.set(diffTags.subarray(0, diffCount))
        }
        diffSegs = nextSegs
        diffTags = nextTags
        diffCap = next
    }

    function ensureTape(need) {
        if (need <= tapeCap) return
        let next = tapeCap || INITIAL_TAPE_CAP
        while (next < need && next < maxTapeEvents) next = Math.min(maxTapeEvents, next * 2)
        const nextMeta = new Uint32Array(next)
        const nextPos = new Float32Array(next * 3)
        const nextRot = new Int16Array(next * 4)
        const nextStep = new Int32Array(next)
        if (tapeMeta) {
            nextMeta.set(tapeMeta.subarray(0, tapeLen))
            nextPos.set(tapePos.subarray(0, tapeLen * 3))
            nextRot.set(tapeRot.subarray(0, tapeLen * 4))
            nextStep.set(tapeStep.subarray(0, tapeLen))
        }
        tapeMeta = nextMeta
        tapePos = nextPos
        tapeRot = nextRot
        tapeStep = nextStep
        tapeCap = next
    }

    function growGlides(next) {
        const from = new Float32Array(next * 3)
        const to = new Float32Array(next * 3)
        const tags = new Uint32Array(next)
        const seqs = new Uint32Array(next)
        for (let i = 0; i < glideCount; i++) {
            const k = (glideStart + i) % glideCap
            from[i * 3] = glideFrom[k * 3]
            from[i * 3 + 1] = glideFrom[k * 3 + 1]
            from[i * 3 + 2] = glideFrom[k * 3 + 2]
            to[i * 3] = glideTo[k * 3]
            to[i * 3 + 1] = glideTo[k * 3 + 1]
            to[i * 3 + 2] = glideTo[k * 3 + 2]
            tags[i] = glideTags[k]
            seqs[i] = glideSeq[k]
        }
        glideFrom = from
        glideTo = to
        glideTags = tags
        glideSeq = seqs
        glideCap = next
        glideStart = 0
    }

    function pushGlide(from, to, tag, s) {
        if (glideCap === 0) growGlides(INITIAL_GLIDE_CAP)
        if (glideCount === glideCap) {
            if (glideCap < MAX_GLIDES) growGlides(Math.min(MAX_GLIDES, glideCap * 2))
            else {
                glideStart = (glideStart + 1) % glideCap
                glideCount--
            }
        }
        const k = (glideStart + glideCount) % glideCap
        glideFrom[k * 3] = from[0]
        glideFrom[k * 3 + 1] = from[1]
        glideFrom[k * 3 + 2] = from[2]
        glideTo[k * 3] = to[0]
        glideTo[k * 3 + 1] = to[1]
        glideTo[k * 3 + 2] = to[2]
        glideTags[k] = tag
        glideSeq[k] = s
        glideCount++
    }

    function pushTape(kind, tag, cont, pos, rot, rebase = false, step = 0) {
        if (tapeOverflow) return
        const inWalkOrder = step >= tapeWalkStep
        if (inWalkOrder) tapeWalkStep = step
        else tapeWalkOrder = false
        if (kind === KIND_STROKE && cont && tapeLen > 0 && (inWalkOrder || step === tapeStep[tapeLen - 1])) {
            const prevMeta = tapeMeta[tapeLen - 1]
            if (((prevMeta >>> KIND_SHIFT) & 0xf) === KIND_STROKE && (prevMeta & TAG_MASK) === tag) {
                const i = tapeLen - 1
                const p3 = i * 3, r4 = i * 4
                tapePos[p3] = pos[0]; tapePos[p3 + 1] = pos[1]; tapePos[p3 + 2] = pos[2]
                if (rot) {
                    tapeRot[r4] = Math.round(rot.x * QUAT_SCALE)
                    tapeRot[r4 + 1] = Math.round(rot.y * QUAT_SCALE)
                    tapeRot[r4 + 2] = Math.round(rot.z * QUAT_SCALE)
                    tapeRot[r4 + 3] = Math.round(rot.w * QUAT_SCALE)
                }
                return
            }
        }
        if (tapeLen >= maxTapeEvents) {
            tapeOverflow = true
            return
        }
        ensureTape(tapeLen + 1)
        const i = tapeLen++
        tapeMeta[i] = (tag & TAG_MASK) | (kind << KIND_SHIFT) | (rebase ? REBASE_BIT : 0)
        tapeStep[i] = step
        const p3 = i * 3, r4 = i * 4
        if (pos) {
            tapePos[p3] = pos[0]; tapePos[p3 + 1] = pos[1]; tapePos[p3 + 2] = pos[2]
        }
        if (rot) {
            tapeRot[r4] = Math.round(rot.x * QUAT_SCALE)
            tapeRot[r4 + 1] = Math.round(rot.y * QUAT_SCALE)
            tapeRot[r4 + 2] = Math.round(rot.z * QUAT_SCALE)
            tapeRot[r4 + 3] = Math.round(rot.w * QUAT_SCALE)
        } else {
            tapeRot[r4] = 0; tapeRot[r4 + 1] = 0; tapeRot[r4 + 2] = 0; tapeRot[r4 + 3] = 0
        }
    }

    function tapeWalkSteps() {
        const order = new Array(tapeLen)
        for (let i = 0; i < tapeLen; i++) order[i] = i
        order.sort((a, b) => tapeStep[a] - tapeStep[b] || a - b)
        return order
    }

    return {
        provenance,
        get version() { return version },
        get segmentCount() { return diffCount },
        get diffOverflow() { return diffOverflow },
        get tapeOverflow() { return tapeOverflow },
        recordStroke(from, to, tag, rot, breakBefore = strokeActive ? null : 'lift', step = 0, color, thickness) {
            const cont = !breakBefore
            const t = tag & TAG_MASK
            strokeTags.add(t)
            if (!diffOverflow) {
                if (diffCount < maxDiffSegments) {
                    ensureDiff(diffCount + 1)
                    const o = diffCount * 6
                    diffSegs[o] = from[0]; diffSegs[o + 1] = from[1]; diffSegs[o + 2] = from[2]
                    diffSegs[o + 3] = to[0]; diffSegs[o + 4] = to[1]; diffSegs[o + 5] = to[2]
                    diffTags[diffCount] = cont ? t | CONT_BIT : t
                    const prior = pigments.at(-1)
                    if (color !== prior?.color || thickness !== prior?.thickness)
                        pigments.push({ start: diffCount, color, thickness })
                    diffCount++
                } else {
                    diffOverflow = true
                }
            }
            pushTape(KIND_STROKE, t, cont, to, rot, breakBefore === true || breakBefore === 'rebase', step)
            const s = ++seq
            if (rot) {
                lastStrokeByTag.set(t, { seq: s, pos: [to[0], to[1], to[2]], qx: rot.x, qy: rot.y, qz: rot.z, qw: rot.w })
            }
            strokeActive = true
            version++
        },

        recordPolyline(points, tag, rot, draw = true, breakBefore, step = 0, pen) {
            const before = seq
            for (let i = 1; i < points.length; i++) {
                if (draw) this.recordStroke(points[i - 1], points[i], tag, rot, i === 1 ? breakBefore : null, step, pen?.color, pen?.thickness)
                else this.recordGlide(points[i - 1], points[i], tag, i === points.length - 1 ? rot : null, step, seq !== before)
            }
        },

        recordGlide(from, to, tag, rot, step = 0, cont = false) {
            const t = tag & TAG_MASK
            strokeActive = false
            if (distSq(from, to) > GLIDE_EPS_SQ) {
                const s = ++seq
                pushGlide(from, to, cont ? t | CONT_BIT : t, s)
                if (rot) lastGlideByTag.set(t, { seq: s, pos: [to[0], to[1], to[2]], qx: rot.x, qy: rot.y, qz: rot.z, qw: rot.w })
                pushTape(KIND_GLIDE, t, false, to, rot, false, step)
            } else {
                pushTape(KIND_BREAK, t, false, to, rot, false, step)
            }
            version++
        },

        recordTurn(pos, omegaRad, fromRot, nextRot, tag, step = 0, axial = null) {
            const t = tag & TAG_MASK
            const s = ++seq
            const entry = { seq: s, tag: t, position: [...pos], omegaRad: [...omegaRad],
                fromRot: cloneQuat(fromRot), nextRot: cloneQuat(nextRot), ...(axial ? { axial } : {}) }
            pushSample(turnDetail, entry, MAX_TURN_DETAIL)
            pushReservoir(turnsByTag, t, entry, MAX_TURNS_PER_TAG)
            lastTurnByTag.set(t, { seq: s, pos: entry.position, qx: nextRot.x, qy: nextRot.y, qz: nextRot.z, qw: nextRot.w })
            pushTape(KIND_TURN, t, false, pos, nextRot, false, step)
            version++
        },

        clear() {
            strokeTags.clear()
            turnsByTag.clear()
            turnDetail = createReservoir(0)
            glideStart = 0
            glideCount = 0
            lastStrokeByTag.clear()
            lastTurnByTag.clear()
            lastGlideByTag.clear()
            diffCount = 0
            pigments.length = 0
            diffOverflow = false
            tapeLen = 0
            tapeOverflow = false
            tapeWalkStep = 0
            tapeWalkOrder = true
            strokeActive = false
            version++
        },

        hasMatchingStroke(mask) {
            for (const tag of strokeTags) if (mask[tag]) return true
            return false
        },

        lastStrokeSelected(mask) {
            return diffCount > 0 && mask[diffTags[diffCount - 1] & TAG_MASK]
        },

        collectAllSegments(wt, out, limit) {
            return this.collectSelectedSegments(null, wt, out, limit)
        },

        collectSelectedSegments(mask, wt, out, limit = Infinity, topology = false, pigment = false) {
            if (diffOverflow || (!mask && out.length + diffCount > limit)) return false
            const id = isIdentitySE3(wt)
            let next = -1
            let ink = 0
            for (let i = 0; i < diffCount; i++) {
                const meta = diffTags[i]
                if (mask && !mask[meta & TAG_MASK]) continue
                if (out.length >= limit) return false
                const o = i * 6
                const a = [diffSegs[o], diffSegs[o + 1], diffSegs[o + 2]]
                const b = [diffSegs[o + 3], diffSegs[o + 4], diffSegs[o + 5]]
                const piece = { from: applyPos(wt, id, a), to: applyPos(wt, id, b) }
                if (pigment && pigments.length) {
                    while (pigments[ink + 1]?.start <= i) ink++
                    piece.color = pigments[ink].color
                    piece.thickness = pigments[ink].thickness
                }
                if (topology) piece.breakBefore = next !== i || !(meta & CONT_BIT)
                out.push(piece)
                next = i + 1
            }
            return true
        },

        collectTurnCandidates(turnMask, wt, out) {
            const raw = turnDetail.items.filter(t => turnMask[t.tag])
            if (turnDetail.total > turnDetail.items.length) {
                const seen = new Set(raw)
                const byTag = []
                collectReservoirs(turnsByTag, turnMask, byTag)
                for (const t of byTag) if (!seen.has(t)) raw.push(t)
            }
            if (!raw.length) return
            const identity = isIdentitySE3(wt)
            for (const turn of raw) out.push({ turn, wt, identity })
        },

        collectGlides(glideMask, wt, out, limit = Infinity, topology = false) {
            const id = isIdentitySE3(wt)
            let next = -1
            for (let i = 0; i < glideCount; i++) {
                const k = (glideStart + i) % glideCap
                const meta = glideTags[k]
                if (!glideMask[meta & TAG_MASK]) continue
                if (out.length >= limit) return false
                out.push(Object.freeze({
                    seq: glideSeq[k],
                    ...(topology ? { breakBefore: next !== i || !(meta & CONT_BIT) } : null),
                    from: Object.freeze(applyPos(wt, id, [glideFrom[k * 3], glideFrom[k * 3 + 1], glideFrom[k * 3 + 2]])),
                    to: Object.freeze(applyPos(wt, id, [glideTo[k * 3], glideTo[k * 3 + 1], glideTo[k * 3 + 2]])),
                }))
                next = i + 1
            }
            return true
        },

        collectHeads(matchMask, glideMask, wt, out, runOf = null, live = null) {
            const id = isIdentitySE3(wt)
            if (tapeOverflow) {
                let latest = null
                for (const [tag, entry] of lastStrokeByTag) {
                    if (matchMask[tag] && (!latest || entry.seq > latest.seq)) latest = entry
                }
                if (latest) {
                    for (const [tag, entry] of lastTurnByTag) {
                        if (matchMask[tag] && entry.seq > latest.seq && distSq(entry.pos, latest.pos) <= SAME_POS_EPS_SQ) {
                            latest = entry
                        }
                    }
                    const pose = poseFromRawQuat(latest.pos, latest.qx, latest.qy, latest.qz, latest.qw, wt, id)
                    if (pose) out.push(pose)
                }
                for (const [tag, entry] of lastGlideByTag) {
                    if (!glideMask[tag]) continue
                    const pose = poseFromRawQuat(entry.pos, entry.qx, entry.qy, entry.qz, entry.qw, wt, id)
                    if (pose) out.push(pose)
                }
                return
            }

            let place = -1, facing = -1, chain = -1
            const runIndex = tag => runOf ? (runOf[tag] ?? -1) : 0
            const finish = () => {
                if (place < 0) return
                const p = place * 3, r = facing * 4
                const pose = poseFromRawQuat([tapePos[p], tapePos[p + 1], tapePos[p + 2]],
                    tapeRot[r], tapeRot[r + 1], tapeRot[r + 2], tapeRot[r + 3], wt, id)
                if (pose) out.push(pose)
                place = -1
            }

            const walk = tapeWalkOrder ? null : tapeWalkSteps()
            for (let n = 0; n < tapeLen; n++) {
                const i = walk ? walk[n] : n
                const meta = tapeMeta[i]
                const tag = meta & TAG_MASK
                const kind = (meta >>> KIND_SHIFT) & 0xf
                const run = runIndex(tag)
                if (kind === KIND_TURN) {
                    if (place >= 0 && matchMask[tag] && run === chain) facing = i
                    continue
                }
                const selected = kind === KIND_STROKE ? matchMask[tag] : kind === KIND_GLIDE && glideMask[tag]
                if (!selected || run !== chain || (meta & REBASE_BIT)) finish()
                if (selected) {
                    place = facing = i
                    chain = run
                }
            }
            if (!live?.head || chain !== runIndex(live.tag) || live.rebase) finish()
            else if (live.turn && place >= 0) out.push(live.head)
        },
    }
}

function cueLedgerIn(state, basis) {
    const ledger = state.cueLedger
    if (!ledger) return null
    if (state.cueBasis === undefined) state.cueBasis = basis
    if (basis === state.cueBasis) return ledger
    const hosted = state.hostedCueLedgers ??= new Map()
    if (!hosted.has(basis)) hosted.set(basis, createCueLedger(ledger.provenance))
    return hosted.get(basis)
}

// ink lands at sink admission while turns land where they happen: the step is the walk clock both share
const cueWalkStep = (state) => (state.cueStep = (state.cueStep ?? 0) + 1)

export function inkCue(state, rot) {
    if (!state?.cueLedger) return null
    const breakBefore = state.cueBreak
    state.cueBreak = null
    return { edge: 0, rot, breakBefore, step: cueWalkStep(state) }
}

export function recordCueTravel(state, points, draw, rot, tag = state.stmtTag,
    basis = state.cueSink, projection = state.cueTransform) {
    const ledger = cueLedgerIn(state, basis)
    if (!ledger) return
    if (projection) {
        rot = projection.rotation.multiply(rot)
        points = points.map(p => SE3.apply(projection, p))
    }
    ledger.recordPolyline(points, tag, rot, draw, state.cueBreak, cueWalkStep(state), state.pen)
    state.cueBreak = draw ? null : 'lift'
}

export function recordCueTurn(state, position, omegaRad, from, to, tag = state.stmtTag,
    basis = state.cueSink, projection = state.cueTransform, axial = null) {
    const ledger = cueLedgerIn(state, basis)
    if (!ledger) return
    if (projection) {
        position = SE3.apply(projection, position)
        from = projection.rotation.multiply(from)
        to = projection.rotation.multiply(to)
    }
    ledger.recordTurn(position, omegaRad, from, to, tag, cueWalkStep(state), axial)
}
export function recordFlightCue(state, passage, sink = state.cueSink) {
    const { flow, pose, tEnd } = passage
    const turn = turnSweepAt(flow, tEnd)
    if (turn) recordCueTurn(state, flow.q0, turn, flow.r0, pose.rotation, flow.tag, sink, flow.frameTransform, axialCue(flow, tEnd))
    else recordCueTravel(state, passage.points, flow.draw, pose.rotation, flow.tag, sink, flow.frameTransform)
}

const liveFlowOf = (entry) => entry.flow === undefined ? entry.frame?.inFlight : entry.flow

const maskHit = (mask, tag, whole) => whole || Boolean(mask?.[tag ?? 0])

function liveCueAt(entry, mask, t, worldTransformOf, includeSegments, whole, topology) {
    const flow = liveFlowOf(entry)
    if (!flow || !Number.isFinite(t) || t <= flow.t0 || !maskHit(mask, flow.tag, whole)) return null
    const state = entry.frame?.batch ?? entry.frame?.actorState
    const target = flow.frameTarget ?? flow.target ?? entry.frame
    const basis = worldTransformOf?.(target)
    const wt = basis && flow.frameTransform ? SE3.compose(basis, flow.frameTransform) : basis ?? flow.frameTransform
    const identity = !wt
    const passage = flowPassage(flow, Math.min(t, flow.t1))
    const { pose } = passage
    const rotation = pose.rotation
    const head = poseFromRawQuat(pose.position, rotation.x, rotation.y, rotation.z, rotation.w, wt, identity)
    const segments = []
    const omegaRad = turnSweepAt(flow, t)
    if (omegaRad) {
        const axial = axialCue(flow, t)
        const turn = { seq: Infinity, position: flow.q0, omegaRad, fromRot: flow.r0, nextRot: rotation, ...(axial ? { axial } : {}) }
        return { head, segments, tag: flow.tag, draw: false, turn: { turn, wt, identity } }
    }
    if (!flow.draw || includeSegments) {
        const join = topology && flow.draw && !state?.cueBreak && entry.ledger?.lastStrokeSelected(mask)
        const { points } = passage
        let from
        if (join) {
            const sheet = flow.frameTransform ? SE3.apply(flow.frameTransform, points[0]) : points[0]
            from = applyPos(basis, isIdentitySE3(basis), sheet.map(Math.fround))
        } else from = applyPos(wt, identity, points[0])
        for (let i = 1; i < points.length; i++) {
            const to = applyPos(wt, identity, points[i])
            if (flow.draw || distSq(from, to) > GLIDE_EPS_SQ) {
                const piece = { from, to, seq: Infinity }
                if (topology) piece.breakBefore = !join && !segments.length
                segments.push(piece)
            }
            from = to
        }
    }
    return { head, segments, draw: flow.draw, tag: flow.tag, rebase: flow.draw && state?.cueBreak === 'rebase' }
}

function* markedRuns(entry, mask, whole = false) {
    for (const mark of entry.marks?.values() ?? []) {
        if (!maskHit(mask, mark.tag, whole)) continue
        if (mark.type === 'vector') yield { run: [mark.from, mark.to], mark }
        else for (const run of mark.runs) if (run.length) yield { run: run.length === 1 ? [run[0], run[0]] : run, mark }
    }
}
function hasLiveStroke(entry, mask, whole = false) {
    if (entry.ledger?.hasMatchingStroke(mask)) return true
    if (entry.marks?.size && !markedRuns(entry, mask, whole).next().done) return true
    const flow = liveFlowOf(entry)
    return Boolean(flow?.draw === true && maskHit(mask, flow.tag, whole))
}

function runIndexByTag(provenance, runs, sharedMask = null) {
    if (!runs?.length) return null
    const out = new Int16Array(provenance.size).fill(-1)
    for (let r = 0; r < runs.length; r++) {
        const own = new Set()
        for (let line = runs[r].from; line <= runs[r].to; line++) own.add(line)
        for (let id = 1; id < provenance.size; id++) {
            if (out[id] === -1 && own.has(provenance.ownLineOf(id))) out[id] = r
        }
    }
    for (let r = 0; r < runs.length; r++) {
        const own = new Set()
        for (let line = runs[r].from; line <= runs[r].to; line++) own.add(line)
        const mask = runs.length === 1 && sharedMask ? sharedMask : provenance.resolveMask(own)
        for (let id = 1; id < provenance.size; id++) {
            if (out[id] === -1 && mask[id]) out[id] = r
        }
    }
    return out
}
export function materializeTurn({ turn, wt, identity = !wt }) {
    const { fromRot, nextRot, omegaRad, axial } = turn
    const [x, y, z] = omegaRad
    const direction = (rot, a, b, c) => {
        const vector = rot.rotateVec(a, b, c)
        return Object.freeze(identity ? vector : applyDir(wt, false, vector))
    }
    const rollOnly = axial ? axial.axis === 0 : x !== 0 && y === 0 && z === 0
    const angleRad = axial
        ? Number(axial.degrees) * (axial.ratio ?? 1) * (axial.fraction ?? 1) * (Math.PI / 180)
        : Math.hypot(x, y, z) * Math.sign(z || y || x || 1)
    const axis = axial ? direction(fromRot, +(axial.axis === 0), +(axial.axis === 1), +(axial.axis === 2))
        : angleRad ? direction(fromRot, x / angleRad, y / angleRad, z / angleRad) : direction(fromRot, 0, 0, 1)
    const start = rollOnly ? direction(fromRot, 0, 0, 1) : direction(fromRot, 1, 0, 0)
    const forward = direction(nextRot, 1, 0, 0)
    const up = direction(nextRot, 0, 0, 1)
    return Object.freeze({
        seq: turn.seq,
        position: Object.freeze(applyPos(wt, identity, turn.position)),
        axis, angleRad, rollOnly, start, forward, up,
        ...(axial ? { axial: Object.freeze({ ...axial }) } : {}),
        tangent: Object.freeze(normalize3(cross3(axis, start), 0) ?? direction(fromRot, 0, 1, 0)),
        end: rollOnly ? up : forward,
    })
}

export function querySubtreeCues(frames, selection, worldTransformOf, opts = {}) {
    const whole = selection?.whole === true
    if (!frames?.length || (!whole && !selection?.coveredLines?.size)) {
        return { segments: [], segmentsOverflow: false, hasStrokes: false, turns: [], glides: [], heads: [] }
    }
    let provenance = null
    for (let i = 0; i < frames.length; i++) {
        const p = frames[i]?.ledger?.provenance
        if (p) { provenance = p; break }
    }
    if (!whole && !provenance) {
        return { segments: [], segmentsOverflow: false, hasStrokes: false, turns: [], glides: [], heads: [] }
    }

    const matchMask = whole
        ? new Uint8Array(Math.max(1, provenance?.size ?? 1)).fill(1)
        : (opts.matchMask ?? provenance.resolveMask(selection.coveredLines))
    const runOf = whole ? null : runIndexByTag(provenance, selection.runs, opts.matchMask ?? null)

    const hasStrokes = frames.some(entry => hasLiveStroke(entry, matchMask, whole))

    const segments = []
    let segmentsOverflow = false
    const includeSegments = opts.includeSegments !== false
    const topology = selection.topology === true
    const pigment = selection.pigment === true
    const maxSegments = Number.isSafeInteger(opts.maxSegments) && opts.maxSegments >= 0 ? opts.maxSegments : MAX_DIFF_SEGMENTS
    const rawTurns = []
    const glides = []
    const heads = []

    for (const entry of frames) {
        const { frame, ledger } = entry
        const wt = worldTransformOf?.(entry.basis ?? frame)
        const live = liveCueAt(entry, matchMask, opts.time, worldTransformOf, includeSegments, whole, topology)
        ledger?.collectTurnCandidates(matchMask, wt, rawTurns)
        ledger?.collectGlides(matchMask, wt, glides, MAX_GLIDES_TOTAL, topology)
        ledger?.collectHeads(matchMask, matchMask, wt, heads, runOf, live)
        if (live?.turn) rawTurns.push(live.turn)
        else if (live) {
            if (live.head) heads.push(live.head)
            if (!live.draw) glides.push(...live.segments)
        }
        if (!includeSegments || segmentsOverflow) continue
        const tip = live?.draw ? live.segments : null
        const limit = maxSegments - (tip?.length ?? 0)
        if (segments.length > limit || (ledger && !ledger.collectSelectedSegments(matchMask, wt, segments, limit, topology, pigment))) {
            segmentsOverflow = true
            segments.length = 0
            continue
        }
        if (tip) {
            if (pigment) for (const piece of tip) {
                piece.color = entry.flow?.color
                piece.thickness = entry.flow?.thickness
            }
            segments.push(...tip)
        }
        if (entry.marks?.size) {
            const markWorld = (opts.markWorldOf ?? worldTransformOf)?.(frame)
            for (const { run, mark } of markedRuns(entry, matchMask, whole)) {
                if (segments.length + run.length - 1 > maxSegments) {
                    segmentsOverflow = true
                    segments.length = 0
                    break
                }
                const id = isIdentitySE3(markWorld)
                let from = applyPos(markWorld, id, run[0])
                for (let j = 1; j < run.length; j++) {
                    const to = applyPos(markWorld, id, run[j])
                    const piece = topology ? { from, to, breakBefore: j === 1 } : { from, to }
                    if (pigment) {
                        piece.color = mark.color
                        piece.thickness = mark.thickness
                    }
                    segments.push(piece)
                    from = to
                }
            }
        }
    }

    rawTurns.sort((a, b) => a.turn.seq - b.turn.seq)
    const turns = sampleOrdered(rawTurns, MAX_TURN_CANDIDATES)
        .map(materializeTurn)

    return {
        matchMask,
        segments: segmentsOverflow ? null : segments,
        segmentsOverflow,
        hasStrokes,
        turns,
        glides,
        heads,
    }
}

export function collectSubtreeSegments(frames, worldTransformOf, maxSegments = MAX_DIFF_SEGMENTS) {
    const out = []
    for (let i = 0; i < frames.length; i++) {
        const { frame, ledger } = frames[i]
        const wt = worldTransformOf ? worldTransformOf(frames[i].basis ?? frame) : null
        if (ledger && !ledger.collectAllSegments(wt, out, maxSegments)) return null
    }
    return out
}

export function seatSource(scheduler, slot, expectedSource) {
    if (!expectedSource || slot == null) return null
    const frame = frameAt(scheduler?.root, [slot])
    const sourceAdmission = (frame?.batch ?? frame?.actorState)?.sourceAdmission
    const source = sourceAdmission?.source
    return sourceAdmission?.provenance && source?.docId === expectedSource.docId &&
        source?.sourceRev === expectedSource.sourceRev ? { frame, sourceAdmission } : null
}

function seatCueEntries(scheduler, rootFrame, sourceAdmission, pins = null, projection = null) {
    const frames = []
    const seen = new Set()
    const marksOf = frame => {
        const overlay = projection?.get(frame)
        if (seen.has(frame) || (!frame.sheet?.marks.size && !overlay?.size)) return
        seen.add(frame)
        const marks = new Map()
        for (const [key, mark] of frame.sheet.at(overlay)) {
            if (tagged(mark)) marks.set(key, mark)
        }
        return marks
    }
    const tagged = cue => cue?.tag > 0 && cue.tagSpace === sourceAdmission.provenance
    const visit = (frame) => {
        if (frame.isLens) return
        if (pins) {
            if (tagged(frame.pinCue)) pins.push([frame.id, frame.pinCue.tag])
            const link = facingLinkOf(frame)
            if (tagged(link?.cue)) {
                pins.push([frame.id, link.cue.tag])
                for (const input of link.reading?.frames ?? []) if (input?.id != null) pins.push([input.id, link.cue.tag])
            }
        }
        const state = frame.batch ?? frame.actorState
        if (state?.sourceAdmission === sourceAdmission && state.cueLedger) {
            const flight = frame.awaitingFlow ?? frame.inFlight
            const owned = flight && (flight.owner ?? frame) === frame ? flight : null
            const sheet = owned?.draw ? owned.frameTarget ?? owned.target ?? frame : frame
            const flow = sheet === frame ? owned : null
            const basis = state.cueBasis ?? frame
            const marks = marksOf(frame)
            if (sheet !== frame && !sheet.sinkCueLedgers?.has(frame)) frames.push({ frame, basis: sheet, ledger: null, flow: owned })
            if (liveIn(scheduler.registry, basis)) frames.push({ frame, basis, ledger: state.cueLedger, flow, marks })
            else if (flow || marks?.size) frames.push({ frame, basis: frame, ledger: null, flow, marks })
            for (const [basis, ledger] of state.hostedCueLedgers ?? []) {
                if (liveIn(scheduler.registry, basis)) frames.push({ frame, basis, ledger, flow: null })
            }
            for (const sink of state.cueSinks?.keys() ?? []) {
                if (!liveIn(scheduler.registry, sink)) continue
                const hosted = marksOf(sink)
                if (hosted?.size) frames.push({ frame: sink, basis: sink, ledger: null, flow: null, marks: hosted, marksOnly: true })
                const ledger = sink.sinkCueLedgers?.get(frame)
                if (ledger) frames.push({ frame, basis: sink, ledger, flow: sink === sheet ? owned : null })
            }
        }
        for (const child of ownedFrames(frame)) visit(child)
    }
    visit(rootFrame)
    return frames
}

export function figureInk(scheduler, frame) {
    const admission = (frame.batch ?? frame.actorState)?.sourceAdmission
    if (!admission?.provenance) return null
    const entries = seatCueEntries(scheduler, frame, admission)
    const read = querySubtreeCues(entries, { whole: true, pigment: true }, f => inkWorldTransform(f),
        { markWorldOf: f => worldTransform(f) })
    return read.segmentsOverflow ? null : read.segments
}

function seatTerminals(root, seat, pose, entries) {
    const walkers = new Map([[seat, true]])
    for (const { frame, marksOnly } of entries) {
        if (marksOnly) continue
        const actor = frame.installation ? frame.receiver : frame
        const state = frame.batch ?? frame.actorState
        walkers.set(actor, walkers.get(actor) || state.cueStep > 0)
    }
    const terminals = new Map()
    for (const [actor, active] of walkers) {
        terminals.set(frameAddress(root, actor), {
            active, pose: actor === seat ? pose : worldHeadAt(actor),
        })
    }
    return terminals
}

export function createSeatCueObserver(scheduler, slot, expectedSource, intent) {
    const cache = [null, null]
    const identities = new WeakMap()
    let sequence = 0
    let selection = null

    function resolveSeat(provenance, frames) {
        const sameTags = selection?.provenance === provenance && selection.size === provenance.size
        const callerMask = sameTags ? selection.callerMask
            : intent?.coveredLines?.size ? provenance.resolveMask(intent.coveredLines) : null
        const laws = scheduler.laws
        const scopes = frames.filter(entry => !entry.marksOnly).map(entry => entry.frame.id)
        if (sameTags && selection.version === laws.version && selection.scopes.length === scopes.length &&
            scopes.every((id, i) => selection.scopes[i] === id)) return selection
        selection = {
            provenance, size: provenance.size, scopes, version: laws.version, callerMask,
            ...selectRelations(laws, scopes, provenance, callerMask, intent),
        }
        return selection
    }

    function identity(value) {
        if (!identities.has(value)) identities.set(value, ++sequence)
        return identities.get(value)
    }

    function placement(frame) {
        return Array.from(placementInputs(frame), identity).join('.')
    }

    function entryKey({ frame, basis, ledger, flow, marks }, mask) {
        const stroke = flow ? `${identity(flow)}:${flow.tag ?? 0}:${Number(flow.draw)}` : ''
        const selected = []
        if (marks) for (const mark of marks.values()) {
            if (maskHit(mask, mark.tag, intent?.whole)) selected.push(identity(mark))
        }
        const drawing = selected.length ? `${placement(frame)}:${selected.join('.')}` : ''
        return `${frame.id}:${frame.runIncarnation}:${basis.id}:${ledger?.version ?? '-'}:${placement(inkBasisOf(basis))}:${stroke}:${drawing}`
    }

    return {
        read({ includeSegments = true, at = servicedAt(scheduler) } = {}) {
            const seat = seatSource(scheduler, slot, expectedSource)
            if (!seat) {
                selection = null
                return null
            }
            const { frame, sourceAdmission } = seat
            const pinTags = []
            const { marks: projection } = projectionAt(scheduler, at)
            const frames = seatCueEntries(scheduler, frame, sourceAdmission, pinTags, projection)
            const provenance = sourceAdmission.provenance
            const { callerMask, pins: selectedPins, relations } = resolveSeat(provenance, frames)
            const moving = relations.some(({ law }) => law.sourceIds.some(id => {
                const point = scheduler.registry.get(id)
                return point && (point.inFlight || hasFlyingAncestor(point))
            })) || frames.some(entry => entry.flow || hasFlyingAncestor(inkBasisOf(entry.basis)) ||
                entry.marks?.size && hasFlyingAncestor(entry.frame))
            const time = moving ? at : undefined
            const contentStamp = frames.map(entry => entryKey(entry, callerMask)).join(',')
            const lawStamp = relations.length ? `${scheduler.laws.version}:${scheduler.spatialRevision}:${Number(provenance.overflowed)}` : ''
            const key = `${Number(includeSegments)}:${provenance.size}:${contentStamp}:${pinTags.join(';')}:${[...selectedPins].join(',')}:${lawStamp}|${time ?? ''}`
            const bucket = includeSegments ? 1 : 0
            if (sourceAdmission === cache[bucket]?.sourceAdmission && key === cache[bucket].version) return cache[bucket]
            const pins = new Set(selectedPins)
            const result = querySubtreeCues(frames, intent, f => inkWorldTransform(f, time), { includeSegments, time, matchMask: callerMask, markWorldOf: f => worldTransform(f, time) })
            for (const [id, tag] of pinTags) if (result.matchMask?.[tag]) pins.add(id)
            return cache[bucket] = {
                ...result,
                pins,
                ...relationCues(relations, scheduler, time, intent?.statements),
                frameId: frame.id,
                sourceAdmission,
                provenance: sourceAdmission.provenance,
                version: key,
            }
        },
        settled() {
            const seat = seatSource(scheduler, slot, expectedSource)
            return seat ? allDone(seat.frame) : null
        },
        snapshot() {
            const seat = seatSource(scheduler, slot, expectedSource)
            if (!seat) return null
            const { frame, sourceAdmission } = seat
            const pose = readTerminalPose(scheduler, [slot], { frameId: frame.id, runIncarnation: frame.runIncarnation })
            if (!pose) return null
            const entries = seatCueEntries(scheduler, frame, sourceAdmission)
            return {
                frameId: frame.id,
                segments: collectSubtreeSegments(entries, inkWorldTransform),
                terminals: seatTerminals(scheduler.root, frame, pose, entries),
            }
        },
    }
}
