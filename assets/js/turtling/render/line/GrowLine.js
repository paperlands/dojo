import {
	InstancedBufferAttribute,
	InstancedInterleavedBuffer,
	InterleavedBufferAttribute,
	DynamicDrawUsage
} from '../../../utils/three-entry.js';
import { LineSegmentsGeometry } from '../../../utils/three-addons/lines/LineSegmentsGeometry.js';
import { Line2 } from '../../../utils/three-addons/lines/Line2.js';

const INITIAL_SEGMENTS = 512;
const DEFAULT_RGB = [1, 1, 1];

export class GrowLine {
	constructor(material) {
		this._cap = INITIAL_SEGMENTS;
		this._segs = 0;
		this._synced = 0;
		this._rgb = DEFAULT_RGB;

		this._array = new Float32Array(this._cap * 6);
		this._colors = new Float32Array(this._cap * 6);
		this._tags = new Float32Array(this._cap);
		this.geometry = new LineSegmentsGeometry();
		this._bind();
		this.geometry.instanceCount = 0;

		this.mesh = new Line2(this.geometry, material);

		this.mesh.frustumCulled = false;
	}

	_bind() {
		this._ibuf = new InstancedInterleavedBuffer(this._array, 6, 1);
		this._ibuf.setUsage(DynamicDrawUsage);
		this.geometry.setAttribute('instanceStart', new InterleavedBufferAttribute(this._ibuf, 3, 0));
		this.geometry.setAttribute('instanceEnd', new InterleavedBufferAttribute(this._ibuf, 3, 3));

		this._cbuf = new InstancedInterleavedBuffer(this._colors, 6, 1);
		this._cbuf.setUsage(DynamicDrawUsage);
		this.geometry.setAttribute('instanceColorStart', new InterleavedBufferAttribute(this._cbuf, 3, 0));
		this.geometry.setAttribute('instanceColorEnd', new InterleavedBufferAttribute(this._cbuf, 3, 3));

		this._tbuf = new InstancedBufferAttribute(this._tags, 1);
		this._tbuf.setUsage(DynamicDrawUsage);
		this.geometry.setAttribute('instanceTag', this._tbuf);
	}

	_grow(segs) {
		while (this._cap < segs) this._cap *= 2;
		const grown = new Float32Array(this._cap * 6);
		grown.set(this._array.subarray(0, this._segs * 6));
		this._array = grown;
		const grownC = new Float32Array(this._cap * 6);
		grownC.set(this._colors.subarray(0, this._segs * 6));
		this._colors = grownC;
		const grownT = new Float32Array(this._cap);
		grownT.set(this._tags.subarray(0, this._segs));
		this._tags = grownT;

		// Fresh geometry avoids stale WebGL VAO bindings on buffer resize.
		const old = this.geometry;
		this.geometry = new LineSegmentsGeometry();
		this._bind();
		this.geometry.instanceCount = this._segs;
		this.mesh.geometry = this.geometry;
		old.dispose();
		this._synced = 0;
	}

	append(points, rgb, tags = null) {
		if (!points || points.length === 0) return;
		if (rgb) this._rgb = rgb;
		const need = this._segs + (points.length - 1);
		if (need > this._cap) this._grow(need);

		const a = this._array;
		const c = this._colors;
		const t = this._tags;
		const [r, g, b] = this._rgb;
		let from = points[0];
		for (let i = 1; i < points.length; i++) {
			const p = points[i];
			const o = this._segs * 6;
			a[o] = from[0]; a[o + 1] = from[1]; a[o + 2] = from[2];
			a[o + 3] = p[0]; a[o + 4] = p[1]; a[o + 5] = p[2];
			c[o] = r; c[o + 1] = g; c[o + 2] = b;
			c[o + 3] = r; c[o + 4] = g; c[o + 5] = b;
			t[this._segs] = tags ? (tags[i - 1] ?? tags[0] ?? 0) : 0;
			this._segs++;
			from = p;
		}
	}

	sync() {
		if (this._segs === this._synced) return;
		this.geometry.instanceCount = this._segs;
		const rangeStart = this._synced * 6;
		const rangeCount = (this._segs - this._synced) * 6;
		this._ibuf.clearUpdateRanges();
		this._cbuf.clearUpdateRanges();
		this._tbuf.clearUpdateRanges();
		if (this._synced > 0) {
			this._ibuf.addUpdateRange(rangeStart, rangeCount);
			this._cbuf.addUpdateRange(rangeStart, rangeCount);
			this._tbuf.addUpdateRange(this._synced, this._segs - this._synced);
		}
		this._ibuf.needsUpdate = true;
		this._cbuf.needsUpdate = true;
		this._tbuf.needsUpdate = true;
		this._synced = this._segs;
	}

	get segmentCount() { return this._segs; }

	dispose() {
		this.geometry.dispose();
	}
}
