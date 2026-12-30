import { sameViewProjection } from '../view_snapshot.js'
const frame = f => Number.isFinite(f?.id) ? 'f' + f.id : null
const draw = id => Number.isFinite(id) ? 'v' + id : null

export function createExperience(send, { within, scope, cursor }) {
    let pose, next = 0
    let grip = null, control = null, camera = null
    let batch = null, wakes = 0, selection = null
    const feeds = new WeakMap()
    let requests, lastDraw
    const sources = new Set(['stage', 'beforeDraw', 'view', 'controls', 'alarm', 'ambient', 'cue', 'hand', 'capture', 'snap', 'reflect'])
    const token = prefix => prefix + ++next
    return {
        cursor, within,
        waitClock(fromMs, toMs, dueMs, checked) {
            send({ stage:'wait-clock', fromMs, toMs, dueMs, checked }, { about: { render:lastDraw ?? null } })
        },
        requestDraw(source) {
            const key = sources.has(source) ? source : 'other'
            requests ??= {}
            requests[key] = (requests[key] ?? 0) + 1
        },
        arrivals() {
            const result = requests
            requests = undefined
            return result && Object.freeze(result)
        },
        cadence(id, arrivals, demands, pending) {
            lastDraw = draw(id)
            const reasons = Object.freeze(Object.keys(demands).filter(k => demands[k]))
            const status = reasons.length ? 'again' : pending.alarm != null ? 'park' :
                pending.capture ? 'capture' : 'rest'
            send({ stage: 'cadence', status, arrivals, reasons, ...pending }, { from: { render: draw(id) } })
        },
        capture(being) {
            grip = token('g')
            send({ stage: 'grip', status: 'capture' }, { from: { frame: frame(being) }, to: { grip } })
        },
        motion(act) {
            return within({ grip }, act)
        },
        landing(line) {
            const { before, requested, landed, followed = [], outcome } = line
            const point = value => value && Object.freeze([value[0], value[1], value[2]])
            const targets = followed.slice(0, 32).map(frame)
            if (targets.length < followed.length) targets.push('…')
            send({ stage: 'landing', status: outcome, before: point(before), requested: point(requested),
                landed: point(landed), followed: Object.freeze(targets) }, {
                from: { grip }, about: { frame: frame(line), followed: targets },
            })
        },
        release(cancelled, armed, docked) {
            send({ stage: 'grip', status: cancelled ? 'cancel' : 'release', armed, docked }, { from: { grip } })
            grip = null
        },
        move(plug, zone, source) {
            const pointer = feeds.get(plug) ?? token('p')
            feeds.set(plug, pointer)
            send({ stage: 'pointer-move', zone, source }, { to: { pointer } })
        },
        pointer(phase, zone, source, act) {
            const pointer = feeds.get(act) ?? token('p')
            feeds.delete(act)
            send({ stage: 'pointer', status: phase, zone, source }, { to: { pointer } })
            return within({ pointer }, act)
        },
        ambient(being, observed) {
            if (observed) {
                batch ??= token('b')
                wakes++
            }
            send({ stage: 'ambient', name: being.name, status: being.present ? 'present' : 'absent', observed }, {
                state: { frame: frame(being) }, to: { batch: observed ? batch : null }, about: { delegate: frame(being.delegate) },
            })
        },
        respond(act) {
            const active = batch, count = wakes
            batch = null
            wakes = 0
            send({ stage: 'react', count, status: active ? 'service' : 'unknown-origin' }, { from: { batch: active } })
            return within({ batch: active }, act)
        },
        controls(status, controls) {
            if (status === 'start') control = token('i')
            const q = controls.object?.quaternion, p = controls.object?.position, t = controls.target
            const radius = p && t ? Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z) : null
            const rotated = pose && q && 1 - Math.abs(pose.x * q.x + pose.y * q.y + pose.z * q.z + pose.w * q.w) > 1e-12
            const zoomed = pose && Math.abs(pose.radius - radius) > 1e-7
            const shifted = pose && t && Math.hypot(pose.tx - t.x, pose.ty - t.y, pose.tz - t.z) > 1e-7
            pose = q && t && { x: q.x, y: q.y, z: q.z, w: q.w, tx: t.x, ty: t.y, tz: t.z, radius }
            if (status === 'change') camera = token('c')
            send({ stage: 'camera', status, radius, rotated, zoomed, shifted }, {
                to: status === 'change' ? { camera } : null, scope: { control },
            })
            if (status === 'end') control = null
        },
        eye(status) {
            const choice = status === 'held' ? null : token('x')
            if (choice) selection = choice
            send({ stage: 'eye', status }, { to: { selection: choice }, scope: { grip } })
        },
        view(id, eye, fixed, previous, view, since, origin, held) {
            const kind = eye?.kind ?? (eye ? 'being' : 'desk')
            const changed = previous && view ? !sameViewProjection(previous, view) : null
            send({ stage: 'view', kind, origin, held, fixed, mirrored: !!eye?.mirror, changed, since,
                status: view?.status, reason: view?.reason }, {
                from: { eye: frame(eye?.being ?? eye), pinhole: frame(eye?.pinhole), paper: frame(eye?.paper),
                    mirror: frame(eye?.mirror?.being) },
                to: { render: draw(id) }, scope: { render: draw(id), camera: fixed ? null : camera, control, selection, grip: held ? grip : null },
            })
            camera = selection = null
        },
        feedback(id, act) {
            return within({ render: draw(id) }, act)
        },
        seek(to, quiet, act, state) {
            const seek = token('s')
            send({ stage: 'seek', status: 'request', to, quiet, ...state() }, { to: { seek } })
            let status = 'interrupted'
            try {
                const ok = within({ seek }, act)
                status = ok ? 'accepted' : 'refused'
                return ok
            } finally {
                send({ stage: 'seek', status, to, quiet, ...state() }, { from: { seek } })
            }
        },
        presented(at, mode, status) {
            if (scope('seek')) send({ stage: 'sample', at, mode, status })
        },
        transport(status, state) {
            send({ stage: 'transport', status, ...state })
        },
    }
}
