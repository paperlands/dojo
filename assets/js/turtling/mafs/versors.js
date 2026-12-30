import { angular, coefficient, sum3 } from "../rigid_precision.js";

const RAW = Symbol();

function rotateQuat(w, x, y, z, vx, vy, vz, add, ox, oy, oz) {
    if (w === 1 && x === 0 && y === 0 && z === 0) {
        return add ? [ox + vx, oy + vy, oz + vz] : [vx, vy, vz];
    }
    if (add && vx === 0 && vy === 0 && vz === 0) {
        return [ox + 0, oy + 0, oz + 0];
    }
    const xx = x * x, yy = y * y, zz = z * z;
    const s = 2 / (w * w + xx + yy + zz);
    const a = coefficient(1 - s * (yy + zz));
    const b = coefficient(s * (x * y + w * z));
    const c = coefficient(s * (x * z - w * y));
    if (vy === 0 && vz === 0) {
        return add ? [ox + a * vx, oy + b * vx, oz + c * vx] : [a * vx, b * vx, c * vx];
    }
    const rx = sum3(a * vx, coefficient(s * (x * y - w * z)) * vy, coefficient(s * (x * z + w * y)) * vz);
    const ry = sum3(b * vx, coefficient(1 - s * (xx + zz)) * vy, coefficient(s * (y * z - w * x)) * vz);
    const rz = sum3(c * vx, coefficient(s * (y * z + w * x)) * vy, coefficient(1 - s * (xx + yy)) * vz);
    return add ? [ox + rx, oy + ry, oz + rz] : [rx, ry, rz];
}

export class Versor {
    static EPSILON = Number.EPSILON;

    constructor(w, x, y, z, raw) {
        this.w = w;
        this.x = x;
        this.y = y;
        this.z = z;

        if (raw !== RAW) this.normalize();
    }

    add(other) {
        return new Versor(
            this.w + other.w,
            this.x + other.x,
            this.y + other.y,
            this.z + other.z
        );
    }

    canonical() {
        const { w, x, y, z } = this;
        if (w > 0) return this;
        if (w < 0) return new Versor(-w, -x, -y, -z, RAW);
        if (x > 0) return this;
        if (x < 0) return new Versor(0, -x, -y, -z, RAW);
        if (y > 0) return this;
        if (y < 0) return new Versor(0, 0, -y, -z, RAW);
        return z >= 0 ? this : new Versor(0, 0, 0, -z, RAW);
    }

    normalize() {
        const lengthSq = this.w * this.w + this.x * this.x + this.y * this.y + this.z * this.z;
        if (Math.abs(lengthSq) > Versor.EPSILON) {
            const scale = 1 / Math.sqrt(lengthSq);
            this.w *= scale;
            this.x *= scale;
            this.y *= scale;
            this.z *= scale;
        }

        if (Math.abs(this.w) < Versor.EPSILON) this.w = 0;
        if (Math.abs(this.x) < Versor.EPSILON) this.x = 0;
        if (Math.abs(this.y) < Versor.EPSILON) this.y = 0;
        if (Math.abs(this.z) < Versor.EPSILON) this.z = 0;
        return this;
    }

    static raw(w, x, y, z) {
        return new Versor(w, x, y, z, RAW);
    }

    static fromAxisAngle(axis, angle) {
        const halfAngle = (angle * Math.PI) / 360;

        if (angle === 0) {
            return new Versor(1, 0, 0, 0, RAW);
        }

        const sinHalfAngle = Math.sin(halfAngle);
        const cosHalfAngle = Math.cos(halfAngle);

        const lengthSq = axis.x * axis.x + axis.y * axis.y + axis.z * axis.z;
        if (lengthSq === 1) {
            return new Versor(
                cosHalfAngle,
                axis.x * sinHalfAngle,
                axis.y * sinHalfAngle,
                axis.z * sinHalfAngle,
                RAW
            );
        }

        const m = Math.max(Math.abs(axis.x), Math.abs(axis.y), Math.abs(axis.z));
        if (m === 0) {
            return new Versor(1, 0, 0, 0, RAW);
        }
        const ux = axis.x / m, uy = axis.y / m, uz = axis.z / m;
        const length = Math.hypot(ux, uy, uz);

        return new Versor(
            cosHalfAngle,
            (ux / length) * sinHalfAngle,
            (uy / length) * sinHalfAngle,
            (uz / length) * sinHalfAngle,
            RAW
        );
    }

    multiply(q) {
        let w, x, y, z;
        const selfId = this.w === 1 && this.x === 0 && this.y === 0 && this.z === 0;
        const qId = q.w === 1 && q.x === 0 && q.y === 0 && q.z === 0;
        if (selfId && qId) return new Versor(1, 0, 0, 0, RAW);
        if (selfId) {
            w = angular(q.w);
            x = angular(q.x);
            y = angular(q.y);
            z = angular(q.z);
        } else if (qId) {
            w = angular(this.w);
            x = angular(this.x);
            y = angular(this.y);
            z = angular(this.z);
        } else {
            w = angular(this.w * q.w - this.x * q.x - this.y * q.y - this.z * q.z);
            x = angular(this.w * q.x + this.x * q.w + this.y * q.z - this.z * q.y);
            y = angular(this.w * q.y - this.x * q.z + this.y * q.w + this.z * q.x);
            z = angular(this.w * q.z + this.x * q.y - this.y * q.x + this.z * q.w);
        }

        const normSq = w * w + x * x + y * y + z * z;
        if (Math.abs(normSq - 1) > 8 * Number.EPSILON) {
            const norm = Math.sqrt(normSq);
            return new Versor(w / norm, x / norm, y / norm, z / norm, RAW);
        }
        return new Versor(w, x, y, z, RAW);
    }

    rotate(v) {
        const [x, y, z] = this.rotateVec(Number(v.x), Number(v.y), Number(v.z));
        return { x, y, z };
    }

    rotateVec(vx, vy, vz) {
        return rotateQuat(this.w, this.x, this.y, this.z, vx, vy, vz, false, 0, 0, 0);
    }

    rotateAdd(vx, vy, vz, ox, oy, oz) {
        return rotateQuat(this.w, this.x, this.y, this.z, vx, vy, vz, true, ox, oy, oz);
    }

    unrotateVec(vx, vy, vz) {
        return rotateQuat(this.w, -this.x, -this.y, -this.z, vx, vy, vz, false, 0, 0, 0);
    }

    getTransformValues() {
        const w2 = this.w * this.w, x2 = this.x * this.x;
        const y2 = this.y * this.y, z2 = this.z * this.z;
        const s = 2 / (w2 + x2 + y2 + z2);
        const xy = this.x * this.y, wz = this.w * this.z;
        return {
            a: coefficient(1 - s * (y2 + z2)),
            b: coefficient(s * (xy + wz)),
            c: coefficient(s * (xy - wz)),
            d: coefficient(1 - s * (x2 + z2)),
            e: 0,
            f: 0
        };
    }
}
