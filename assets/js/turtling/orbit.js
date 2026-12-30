import { Vector3 } from '../utils/three-entry.js'
import { OrbitControls } from '../utils/threeorbital.js'
import { createArbiter, frameOf, wrapAngle, SPAN, DRIFT, TWIST } from '../utils/gesture.js'

const _fwd = new Vector3()
const TWO_PI = Math.PI * 2

export const WHEEL_POLICIES = Object.freeze(['always', 'modifier', 'none'])
const INPUT_KEYS = ['wheel']

export function normalizeInput(input = null) {
    if (input == null) return Object.freeze({ wheel: 'always' })
    if (typeof input !== 'object' || Array.isArray(input))
        throw new TypeError('input must be an options object')
    for (const key of Object.keys(input))
        if (!INPUT_KEYS.includes(key))
            throw new TypeError(`input.${key} is not supported; this build takes only input.wheel`)
    const wheel = input.wheel ?? 'always'
    if (!WHEEL_POLICIES.includes(wheel))
        throw new TypeError(`input.wheel must be one of ${WHEEL_POLICIES.join(', ')}`)
    return Object.freeze({ wheel })
}

export function wheelAdmits(wheel, event) {
    if (wheel === 'none') return false
    if (wheel === 'always') return true
    return event?.ctrlKey === true || event?.metaKey === true
}

export class DojoOrbitControls extends OrbitControls {
    constructor(object, domElement = null, input = null) {

        const wheel = normalizeInput(input).wheel
        super(object, domElement)

        this.dollyStandoff = 30

        this.minDistance = 0

        this.gestureSlop = 10

        if (wheel !== 'always') {
            const vendor = this._onMouseWheel
            if (typeof vendor !== 'function')
                throw new Error('orbit: the vendored wheel binding vanished; input.wheel cannot be honoured')
            this._onMouseWheel = event => { if (wheelAdmits(wheel, event)) vendor(event) }

            if (this.domElement) {
                this.domElement.removeEventListener('wheel', vendor)
                this.domElement.addEventListener('wheel', this._onMouseWheel, { passive: false })
            }
        }

        this._arbiter = createArbiter()
        this._twistStart = 0

        this._span0 = 1
        this._mid0x = 0
        this._mid0y = 0
    }

    update(deltaTime = null) {
        const changed = super.update(deltaTime)
        if (!changed && this.enableDamping && !this.autoRotate) {
            this._panOffset.set(0, 0, 0)
            this._sphericalDelta.set(0, 0, 0)
        }
        const standoff = this.dollyStandoff
        if (!(standoff > 0) || !this.object.isPerspectiveCamera) return changed
        const gap = this.object.position.distanceTo(this.target)
        if (gap >= standoff) return changed

        this.object.getWorldDirection(_fwd)
        this.target.copy(this.object.position).addScaledVector(_fwd, standoff)

        this._lastTargetPosition.copy(this.target)

        return changed
    }

    _handleMouseDownDolly(event) {
        this._updateZoomParameters(event.clientX, event.clientY)
        this._dollyStart.set(event.clientX, event.clientY)
    }

    _gestureFrame() {
        const a = this._pointerPositions[this._pointers[0]]
        const b = this._pointerPositions[this._pointers[1]]
        if (a === undefined || b === undefined) return null
        return frameOf(a, b)
    }

    _routeGesture(onDrift) {
        const frame = this._gestureFrame()
        const channel = this._arbiter.decide(frame, this.gestureSlop)

        if (channel === SPAN || channel === DRIFT) {
            const damped = this.enableDamping
            this.enableDamping = false
            try {
                if (channel === SPAN && this.enableZoom && frame && this._span0) {

                    this._updateZoomParameters(frame.cx, frame.cy)
                    this.dollyOut(Math.pow(frame.span / this._span0, this.zoomSpeed))
                    this._span0 = frame.span
                } else if (channel === DRIFT) {
                    onDrift(frame)
                }
            } finally {
                this.enableDamping = damped
            }
        } else if (channel === TWIST) {
            this._emitTwist(frame)
        }

        if (frame === null) return
        if (channel !== SPAN) this._span0 = frame.span
        if (channel !== DRIFT) { this._mid0x = frame.cx; this._mid0y = frame.cy }
        if (channel !== TWIST) this._twistStart = frame.angle
    }

    _emitTwist(frame) {
        if (frame === null) return
        const delta = wrapAngle(frame.angle - this._twistStart)
        this._twistStart = frame.angle
        if (delta !== 0) this.dispatchEvent({ type: 'twist', angle: delta })
    }

    _armTwoFinger() {
        const frame = this._gestureFrame()
        this._arbiter.begin(frame)
        if (frame === null) return
        this._span0 = frame.span
        this._mid0x = frame.cx
        this._mid0y = frame.cy
        this._twistStart = frame.angle
    }

    _handleTouchStartDollyRotate(_event) { this._armTwoFinger() }
    _handleTouchStartDollyPan(_event) { this._armTwoFinger() }

    _handleTouchMoveDollyRotate(_event) {
        this._routeGesture((frame) => {
            if (!this.enableRotate || !frame) return
            const h = this.domElement.clientHeight
            const dx = (frame.cx - this._mid0x) * this.rotateSpeed
            const dy = (frame.cy - this._mid0y) * this.rotateSpeed
            this.rotateLeft(TWO_PI * dx / h)
            this.rotateUp(TWO_PI * dy / h)
            this._mid0x = frame.cx
            this._mid0y = frame.cy
        })
    }

    _handleTouchMoveDollyPan(_event) {
        this._routeGesture((frame) => {
            if (!this.enablePan || !frame) return
            this.pan(
                (frame.cx - this._mid0x) * this.panSpeed,
                (frame.cy - this._mid0y) * this.panSpeed
            )
            this._mid0x = frame.cx
            this._mid0y = frame.cy
        })
    }
}
