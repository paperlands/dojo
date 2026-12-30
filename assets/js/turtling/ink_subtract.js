const DIR_CELL = 0.02
const RAD_CELL = 0.1
const BASE_EPS = 1e-4
const AXIS_REL_EPS = 2e-7
const SIGN_BOUNDARY = 1e-3

function tolAxis(val) {
    return Math.max(BASE_EPS, AXIS_REL_EPS * Math.abs(val))
}

function f32Key(a, b) {
    const ax = Math.fround(a[0])
    const ay = Math.fround(a[1])
    const az = Math.fround(a[2])
    const bx = Math.fround(b[0])
    const by = Math.fround(b[1])
    const bz = Math.fround(b[2])
    const swap = ax > bx || (ax === bx && (ay > by || (ay === by && az > bz)))
    return swap
        ? `${bx},${by},${bz}|${ax},${ay},${az}`
        : `${ax},${ay},${az}|${bx},${by},${bz}`
}

function canonicalDir(dx, dy, dz, len) {
    let x = dx / len
    let y = dy / len
    let z = dz / len
    if (Math.abs(x) > 1e-6) {
        if (x < 0) { x = -x; y = -y; z = -z }
    } else if (Math.abs(y) > 1e-6) {
        if (y < 0) { x = -x; y = -y; z = -z }
    } else if (z < 0) {
        x = -x; y = -y; z = -z
    }
    return [x, y, z]
}

function transverseBasis(d) {
    let rx = 1, ry = 0, rz = 0
    if (Math.abs(d[0]) >= 0.9) { rx = 0; ry = 1; rz = 0 }
    let e1x = d[1] * rz - d[2] * ry
    let e1y = d[2] * rx - d[0] * rz
    let e1z = d[0] * ry - d[1] * rx
    const n1 = Math.hypot(e1x, e1y, e1z)
    e1x /= n1; e1y /= n1; e1z /= n1
    let e2x = d[1] * e1z - d[2] * e1y
    let e2y = d[2] * e1x - d[0] * e1z
    let e2z = d[0] * e1y - d[1] * e1x
    const n2 = Math.hypot(e2x, e2y, e2z)
    return [[e1x, e1y, e1z], [e2x / n2, e2y / n2, e2z / n2]]
}

function lineOrigin(a, d) {
    const proj = a[0] * d[0] + a[1] * d[1] + a[2] * d[2]
    return [
        a[0] - proj * d[0],
        a[1] - proj * d[1],
        a[2] - proj * d[2],
    ]
}

function perpDistSq(p, o, d) {
    const vx = p[0] - o[0]
    const vy = p[1] - o[1]
    const vz = p[2] - o[2]
    const along = vx * d[0] + vy * d[1] + vz * d[2]
    const rx = vx - along * d[0]
    const ry = vy - along * d[1]
    const rz = vz - along * d[2]
    return rx * rx + ry * ry + rz * rz
}

function pointOnLineAxisTol(p, o, d) {
    let sLo = -Infinity
    let sHi = Infinity
    for (let k = 0; k < 3; k++) {
        const dk = d[k]
        const diff = p[k] - o[k]
        const tol = tolAxis(p[k])
        if (Math.abs(dk) <= 1e-12) {
            if (Math.abs(diff) > tol) return false
        } else {
            const t0 = (diff - tol) / dk
            const t1 = (diff + tol) / dk
            const lo = t0 <= t1 ? t0 : t1
            const hi = t0 <= t1 ? t1 : t0
            if (lo > sLo) sLo = lo
            if (hi < sHi) sHi = hi
            if (sLo > sHi) return false
        }
    }
    return true
}

function perpError(p, d) {
    const tx = tolAxis(p[0])
    const ty = tolAxis(p[1])
    const tz = tolAxis(p[2])
    const dx = Math.abs(d[0])
    const dy = Math.abs(d[1])
    const dz = Math.abs(d[2])
    return Math.hypot(
        ty * dz + tz * dy,
        tz * dx + tx * dz,
        tx * dy + ty * dx,
    )
}

function segUncertainty(a, b, d, len) {
    const ea = perpError(a, d)
    const eb = perpError(b, d)
    const dTheta = Math.min(0.05, (ea + eb) / len)
    const distOrig = Math.max(Math.hypot(a[0], a[1], a[2]), Math.hypot(b[0], b[1], b[2]))
    const rErr = Math.max(ea, eb) + distOrig * dTheta
    return { dTheta, rErr }
}

function nearCells(val, cell, span = 0) {
    if (span > 0) {
        const base = Math.floor(val / cell)
        const out = []
        for (let i = -span; i <= span; i++) out.push(base + i)
        return out
    }
    const scaled = val / cell
    const lo = Math.floor(scaled - 0.5)
    const hi = Math.floor(scaled + 0.5)
    return lo === hi ? [lo] : [lo, hi]
}

function dirEncodings(d, margin = 0) {
    const primary = [d[1], d[2]]
    if (Math.abs(d[0]) <= SIGN_BOUNDARY + margin) {
        return [primary, [-d[1], -d[2]]]
    }
    return [primary]
}

function mergeIntervals(raw, gapEps) {
    if (raw.length <= 1) return raw
    raw.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    const out = [[raw[0][0], raw[0][1]]]
    for (let i = 1; i < raw.length; i++) {
        const cur = out[out.length - 1]
        const next = raw[i]
        if (next[0] <= cur[1] + gapEps) {
            if (next[1] > cur[1]) cur[1] = next[1]
        } else {
            out.push([next[0], next[1]])
        }
    }
    return out
}

function firstOverlapIndex(intervals, targetLo) {
    let lo = 0
    let hi = intervals.length
    while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (intervals[mid][1] < targetLo) lo = mid + 1
        else hi = mid
    }
    return lo
}

function firstAxisIndex(list, key, minVal) {
    let lo = 0
    let hi = list.length
    while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (list[mid][key] < minVal) lo = mid + 1
        else hi = mid
    }
    return lo
}

export function uncoveredInk(segments, existing) {
    if (!segments?.length || !existing?.length) return segments ?? []
    const style = ({ color, thickness }) => `${thickness ?? 2}:${color ?? 'silver'}`
    const groups = new Map()
    for (const line of existing) {
        const key = style(line)
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push([line.from, line.to])
    }
    const coverage = new Map()
    const visible = []
    for (const segment of segments) {
        const key = style(segment)
        if (!coverage.has(key)) coverage.set(key, createInkCoverage(groups.get(key)))
        const ink = coverage.get(key)
        if (!ink) {
            visible.push(segment)
            continue
        }
        const { from, to } = segment
        const at = t => t === 0 ? from : t === 1 ? to : from.map((v, i) => v + (to[i] - v) * t)
        for (const [a, b] of ink.subtractSegment(from, to)) {
            visible.push(a === 0 && b === 1 ? segment : { ...segment, from: at(a), to: at(b) })
        }
    }
    return visible
}

export function createInkCoverage(segments) {
    if (!Array.isArray(segments) || segments.length === 0) return null
    const dirBuckets = new Map()
    const exactPairs = new Set()
    let segmentCount = 0
    let maxLiveDTheta = 0

    const forEachMergeBucket = (d, o, visit) => {
        const encs = dirEncodings(d, 0)
        for (let e = 0; e < encs.length; e++) {
            const uCells = nearCells(encs[e][0], DIR_CELL, 0)
            const vCells = nearCells(encs[e][1], DIR_CELL, 0)
            for (let iu = 0; iu < uCells.length; iu++) {
                for (let iv = 0; iv < vCells.length; iv++) {
                    const db = dirBuckets.get(`${uCells[iu]}|${vCells[iv]}`)
                    if (!db) continue
                    const ou = o[0] * db.e1[0] + o[1] * db.e1[1] + o[2] * db.e1[2]
                    const ov = o[0] * db.e2[0] + o[1] * db.e2[1] + o[2] * db.e2[2]
                    const cuCells = nearCells(ou, RAD_CELL, 0)
                    const cvCells = nearCells(ov, RAD_CELL, 0)
                    for (let i = 0; i < cuCells.length; i++) {
                        for (let j = 0; j < cvCells.length; j++) {
                            const list = db.uvMap.get(`${cuCells[i]}|${cvCells[j]}`)
                            if (list && visit(list) === false) return
                        }
                    }
                }
            }
        }
    }

    for (let i = 0; i < segments.length; i++) {
        const pair = segments[i]
        if (!pair || !pair[0] || !pair[1]) continue
        const a = pair[0]
        const b = pair[1]
        const dx = b[0] - a[0]
        const dy = b[1] - a[1]
        const dz = b[2] - a[2]
        const len = Math.hypot(dx, dy, dz)
        if (!(len > 1e-9)) continue
        exactPairs.add(f32Key(a, b))
        const d = canonicalDir(dx, dy, dz, len)
        const o = lineOrigin(a, d)
        const mergeEpsSq = 1e-10
        let found = null
        forEachMergeBucket(d, o, (list) => {
            for (let j = 0; j < list.length; j++) {
                const lc = list[j]
                const cos = Math.abs(d[0] * lc.d[0] + d[1] * lc.d[1] + d[2] * lc.d[2])
                if (cos < 1 - 1e-8) continue
                if (perpDistSq(a, lc.o, lc.d) <= mergeEpsSq && perpDistSq(b, lc.o, lc.d) <= mergeEpsSq) {
                    found = lc
                    return false
                }
            }
            return true
        })
        if (found) {
            const sa = a[0] * found.d[0] + a[1] * found.d[1] + a[2] * found.d[2]
            const sb = b[0] * found.d[0] + b[1] * found.d[1] + b[2] * found.d[2]
            found.raw.push(sa <= sb ? [sa, sb] : [sb, sa])
            found.merged = null
        } else {
            const sa = a[0] * d[0] + a[1] * d[1] + a[2] * d[2]
            const sb = b[0] * d[0] + b[1] * d[1] + b[2] * d[2]
            const { dTheta, rErr } = segUncertainty(a, b, d, len)
            if (dTheta > maxLiveDTheta) maxLiveDTheta = dTheta
            const dirKey = `${Math.floor(d[1] / DIR_CELL)}|${Math.floor(d[2] / DIR_CELL)}`
            let db = dirBuckets.get(dirKey)
            if (!db) {
                const [e1, e2] = transverseBasis(d)
                db = {
                    e1, e2,
                    uvMap: new Map(),
                    list: [],
                    byAxis: null,
                    sortKey: null,
                    otherKey: null,
                    minU: Infinity, maxU: -Infinity,
                    minV: Infinity, maxV: -Infinity,
                    maxRErr: 0,
                }
                dirBuckets.set(dirKey, db)
            }
            if (rErr > db.maxRErr) db.maxRErr = rErr
            const ou = o[0] * db.e1[0] + o[1] * db.e1[1] + o[2] * db.e1[2]
            const ov = o[0] * db.e2[0] + o[1] * db.e2[1] + o[2] * db.e2[2]
            if (ou < db.minU) db.minU = ou
            if (ou > db.maxU) db.maxU = ou
            if (ov < db.minV) db.minV = ov
            if (ov > db.maxV) db.maxV = ov
            const lc = { d, o, ou, ov, dTheta, rErr, raw: [sa <= sb ? [sa, sb] : [sb, sa]], merged: null }
            db.list.push(lc)
            const uvKey = `${Math.floor(ou / RAD_CELL)}|${Math.floor(ov / RAD_CELL)}`
            let list = db.uvMap.get(uvKey)
            if (!list) {
                list = []
                db.uvMap.set(uvKey, list)
            }
            list.push(lc)
        }
        segmentCount += 1
    }

    if (segmentCount === 0) return null

    const subtractSegment = (a, b) => {
        const dx = b[0] - a[0]
        const dy = b[1] - a[1]
        const dz = b[2] - a[2]
        const len = Math.hypot(dx, dy, dz)
        if (!(len > 1e-9)) return []
        if (exactPairs.has(f32Key(a, b))) return []
        const lenSq = len * len
        const d = canonicalDir(dx, dy, dz, len)
        const o = lineOrigin(a, d)
        const { dTheta, rErr } = segUncertainty(a, b, d, len)
        const alongTol = Math.max(
            BASE_EPS,
            Math.abs(d[0]) * tolAxis(Math.max(Math.abs(a[0]), Math.abs(b[0]))) +
            Math.abs(d[1]) * tolAxis(Math.max(Math.abs(a[1]), Math.abs(b[1]))) +
            Math.abs(d[2]) * tolAxis(Math.max(Math.abs(a[2]), Math.abs(b[2]))),
        )
        const dirBound = Math.min(0.05, dTheta + maxLiveDTheta)
        const dirSpan = dirBound > DIR_CELL * 0.45 ? Math.min(4, Math.ceil(dirBound / DIR_CELL)) : 0
        const encs = dirEncodings(d, dirBound)
        const covered = []
        const seen = new Set()

        const checkLineClass = (lc) => {
            if (seen.has(lc)) return
            seen.add(lc)
            const thetaSum = dTheta + lc.dTheta
            const minCos = 1 - Math.max(1e-5, 2 * thetaSum * thetaSum)
            const cos = Math.abs(d[0] * lc.d[0] + d[1] * lc.d[1] + d[2] * lc.d[2])
            if (cos < minCos) return
            const bothOnLc = pointOnLineAxisTol(a, lc.o, lc.d) && pointOnLineAxisTol(b, lc.o, lc.d)
            if (!bothOnLc && lc.dTheta <= 1e-6) return
            const merged = lc.merged ?? (lc.merged = mergeIntervals(lc.raw, BASE_EPS))
            const sa = a[0] * lc.d[0] + a[1] * lc.d[1] + a[2] * lc.d[2]
            const sb = b[0] * lc.d[0] + b[1] * lc.d[1] + b[2] * lc.d[2]
            const span = sb - sa
            if (Math.abs(span) <= 1e-9) return
            const lo = span > 0 ? sa : sb
            const hi = span > 0 ? sb : sa
            if (hi + alongTol < merged[0][0] || lo - alongTol > merged[merged.length - 1][1]) return
            const start = firstOverlapIndex(merged, lo - alongTol)
            for (let k = start; k < merged.length; k++) {
                const iv = merged[k]
                if (iv[0] > hi + alongTol) break
                if (bothOnLc) {
                    const u0 = span > 0 ? (iv[0] - sa) / span : (sa - iv[1]) / (-span)
                    const u1 = span > 0 ? (iv[1] - sa) / span : (sa - iv[0]) / (-span)
                    const c0 = Math.max(0, u0)
                    const c1 = Math.min(1, u1)
                    if (c1 > c0) covered.push([c0, c1])
                } else {
                    const ovLo = Math.max(iv[0], lo)
                    const ovHi = Math.min(iv[1], hi)
                    if (ovHi < ovLo) continue
                    const q0 = [
                        lc.o[0] + ovLo * lc.d[0],
                        lc.o[1] + ovLo * lc.d[1],
                        lc.o[2] + ovLo * lc.d[2],
                    ]
                    const q1 = [
                        lc.o[0] + ovHi * lc.d[0],
                        lc.o[1] + ovHi * lc.d[1],
                        lc.o[2] + ovHi * lc.d[2],
                    ]
                    if (!pointOnLineAxisTol(q0, o, d) || !pointOnLineAxisTol(q1, o, d)) continue
                    const p0 = ((q0[0] - a[0]) * dx + (q0[1] - a[1]) * dy + (q0[2] - a[2]) * dz) / lenSq
                    const p1 = ((q1[0] - a[0]) * dx + (q1[1] - a[1]) * dy + (q1[2] - a[2]) * dz) / lenSq
                    const c0 = Math.max(0, Math.min(p0, p1))
                    const c1 = Math.min(1, Math.max(p0, p1))
                    if (c1 > c0) covered.push([c0, c1])
                }
            }
        }

        for (let e = 0; e < encs.length; e++) {
            const uCells = nearCells(encs[e][0], DIR_CELL, dirSpan)
            const vCells = nearCells(encs[e][1], DIR_CELL, dirSpan)
            for (let iu = 0; iu < uCells.length; iu++) {
                for (let iv = 0; iv < vCells.length; iv++) {
                    const db = dirBuckets.get(`${uCells[iu]}|${vCells[iv]}`)
                    if (!db) continue
                    const qu = o[0] * db.e1[0] + o[1] * db.e1[1] + o[2] * db.e1[2]
                    const qv = o[0] * db.e2[0] + o[1] * db.e2[1] + o[2] * db.e2[2]
                    const rPad = rErr + db.maxRErr
                    if (rPad <= RAD_CELL * 4) {
                        const cuLo = Math.floor((qu - rPad) / RAD_CELL)
                        const cuHi = Math.floor((qu + rPad) / RAD_CELL)
                        const cvLo = Math.floor((qv - rPad) / RAD_CELL)
                        const cvHi = Math.floor((qv + rPad) / RAD_CELL)
                        for (let cu = cuLo; cu <= cuHi; cu++) {
                            for (let cv = cvLo; cv <= cvHi; cv++) {
                                const list = db.uvMap.get(`${cu}|${cv}`)
                                if (!list) continue
                                for (let j = 0; j < list.length; j++) checkLineClass(list[j])
                            }
                        }
                    } else {
                        if (!db.byAxis) {
                            const useU = (db.maxU - db.minU) >= (db.maxV - db.minV)
                            db.sortKey = useU ? 'ou' : 'ov'
                            db.otherKey = useU ? 'ov' : 'ou'
                            db.byAxis = db.list.slice().sort((x, y) => x[db.sortKey] - y[db.sortKey])
                        }
                        const qPrimary = db.sortKey === 'ou' ? qu : qv
                        const qSecondary = db.sortKey === 'ou' ? qv : qu
                        const hiVal = qPrimary + rPad
                        const startIdx = firstAxisIndex(db.byAxis, db.sortKey, qPrimary - rPad)
                        for (let j = startIdx; j < db.byAxis.length; j++) {
                            const lc = db.byAxis[j]
                            if (lc[db.sortKey] > hiVal) break
                            if (Math.abs(lc[db.otherKey] - qSecondary) > rPad) continue
                            checkLineClass(lc)
                        }
                    }
                }
            }
        }

        if (covered.length === 0) return [[0, 1]]
        const uTol = Math.min(0.5, alongTol / len)
        const union = mergeIntervals(covered, uTol)
        const remainders = []
        let cursor = 0
        for (let i = 0; i < union.length; i++) {
            const [c0, c1] = union[i]
            if (c0 - cursor > uTol) remainders.push([cursor, c0])
            if (c1 > cursor) cursor = c1
        }
        if (1 - cursor > uTol) remainders.push([cursor, 1])
        return remainders
    }

    return Object.freeze({
        segmentCount,
        subtractSegment,
    })
}
