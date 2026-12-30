import {
    BufferGeometry,
    DoubleSide,
    Float32BufferAttribute,
    FrontSide,
    Mesh,
    MeshBasicMaterial,
    Vector3,
} from '../../utils/three-entry.js'
import earcut from '../../utils/earcut.js';

class GeometryUtils {
    static MIN_AREA_THRESHOLD = 1e-10;

    static isPlanar(vertices, epsilon = 1e-6) {
        if (vertices.length < 4) return true;

        let planeSet = false;
        let normal = new Vector3();
        let planePoint = vertices[0];

        for (let i = 2; i < vertices.length && !planeSet; i++) {
            const v1 = new Vector3().subVectors(vertices[1], vertices[0]);
            const v2 = new Vector3().subVectors(vertices[i], vertices[0]);
            normal.crossVectors(v1, v2);

            if (normal.lengthSq() > this.MIN_AREA_THRESHOLD) {
                normal.normalize();
                planeSet = true;
            }
        }

        if (!planeSet) return true;

        for (const vertex of vertices) {
            const distance = Math.abs(normal.dot(new Vector3().subVectors(vertex, planePoint)));
            if (distance > epsilon) return false;
        }

        return true;
    }

    static projectTo2D(vertices) {
        if (vertices.length < 3) return { coords: [], indices: [] };

        const normal = this.calculatePolygonNormal(vertices);

        const absNormal = new Vector3(Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z));
        let coords = [];

        if (absNormal.z >= absNormal.x && absNormal.z >= absNormal.y) {

            coords = vertices.flatMap(v => [v.x, v.y]);
        } else if (absNormal.x >= absNormal.y) {

            coords = vertices.flatMap(v => [v.y, v.z]);
        } else {

            coords = vertices.flatMap(v => [v.x, v.z]);
        }

        return { coords, normal };
    }

    static triangulatePolygon(vertices) {
        if (vertices.length < 3) return [];
        if (vertices.length === 3) return [0, 1, 2];

        try {

            const { coords } = this.projectTo2D(vertices);

            return earcut(coords);

        } catch (error) {
            console.warn('Triangulation failed:', error);
            return [];
        }
    }

    static triangleArea(a, b, c) {
        return 0.5 * ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
    }

    static calculatePolygonNormal(vertices) {
        const normal = new Vector3();
        const n = vertices.length;

        for (let i = 0; i < n; i++) {
            const current = vertices[i];
            const next = vertices[(i + 1) % n];

            normal.x += (current.y - next.y) * (current.z + next.z);
            normal.y += (current.z - next.z) * (current.x + next.x);
            normal.z += (current.x - next.x) * (current.y + next.y);
        }

        return normal.normalize();
    }
}

class RenderLayerManager {
    constructor(options = {}) {
        this.currentRenderOrder = 0;
        this.renderOrderStep = options.renderOrderStep || 1;
        this.usePolygonOffset = options.usePolygonOffset !== false;
        this.polygonOffsetFactor = options.polygonOffsetFactor || -1;
        this.polygonOffsetUnits = options.polygonOffsetUnits || -1;
    }

    getNextRenderOrder() {
        const order = this.currentRenderOrder;
        this.currentRenderOrder += this.renderOrderStep;
        return order;
    }

    getPolygonOffset(layer) {
        if (!this.usePolygonOffset) return { factor: 0, units: 0 };

        return {
            factor: this.polygonOffsetFactor * layer,
            units: this.polygonOffsetUnits * layer
        };
    }

    resetLayers() {
        this.currentRenderOrder = 0;
    }
}

class GeometryBuilder {
    constructor() {
        this.vertexBuffer = [];
        this.indexBuffer = [];
        this.normalBuffer = [];
    }

    reset() {
        this.vertexBuffer.length = 0;
        this.indexBuffer.length = 0;
        this.normalBuffer.length = 0;
    }

    addPolygon(vertices) {
        if (vertices.length < 3) return;
        const startIndex = this.vertexBuffer.length / 3;
        const indices = GeometryUtils.triangulatePolygon(vertices);

        if (indices.length === 0) {
            console.warn('Triangulation produced no indices');
            return;
        }

        for (const vertex of vertices) {
            this.vertexBuffer.push(vertex.x, vertex.y, vertex.z);
        }

        const normal = GeometryUtils.calculatePolygonNormal(vertices);
        for (let i = 0; i < vertices.length; i++) {
            this.normalBuffer.push(normal.x, normal.y, normal.z);
        }

        for (const index of indices) {
            if (startIndex + index < this.vertexBuffer.length / 3) {
                this.indexBuffer.push(startIndex + index);
            }
        }
    }

    createGeometry() {
        const geometry = new BufferGeometry();

        geometry.setAttribute('position',
            new Float32BufferAttribute(this.vertexBuffer, 3));
        geometry.setAttribute('normal',
            new Float32BufferAttribute(this.normalBuffer, 3));
        geometry.setIndex(this.indexBuffer);

        return geometry;
    }

    buildGeometry() {
        if (this.vertexBuffer.length === 0) return null;

        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new Float32BufferAttribute(this.vertexBuffer, 3));
        geometry.setAttribute('normal', new Float32BufferAttribute(this.normalBuffer, 3));
        geometry.setIndex(this.indexBuffer);
        geometry.computeBoundingSphere();

        return geometry;
    }
}

class MaterialSystem {
    static createMaterial(options = {}, layerSettings = {}) {
        const materialProps = {
            color: options.color || 0x4a90e2,
            wireframe: options.wireframe || false,
            side: true ? DoubleSide : FrontSide,
            transparent: options.transparent || false,
            opacity: options.opacity || 1.0,
            depthTest: true,
            depthWrite: !options.transparent
        };

        if (layerSettings.polygonOffset) {
            materialProps.polygonOffset = true;
            materialProps.polygonOffsetFactor = layerSettings.polygonOffset.factor;
            materialProps.polygonOffsetUnits = layerSettings.polygonOffset.units;
        }

        return new MeshBasicMaterial(materialProps);
    }
}

export default class Shape {
    constructor(scene, options = {}) {
        this.scene = scene;

        this.layerMethod = options.layerMethod || 'renderOrder';

        switch (this.layerMethod) {
            case 'polygonOffset':
                this.layerManager = new RenderLayerManager({
                    usePolygonOffset: true,
                    ...options.polygonOffset
                });
                break;

            default:
                this.layerManager = new RenderLayerManager({
                    usePolygonOffset: false,
                    ...options.renderOrder
                });
        }

        this.meshes = [];

        this.autoLayering = options.autoLayering !== false;

        this.stats = {
            totalPolygons: 0,
            totalVertices: 0,
            totalMeshes: 0
        };
    }

    addPolygon(vertices, options = {}) {
        if (!vertices || vertices.length < 3) {
            console.warn('Invalid polygon: need at least 3 vertices');
            return null;
        }

        if (vertices.some(v => !v || ![v.x, v.y, v.z].every(c => Number.isFinite(c) && Number.isFinite(Math.fround(c))))) {
            return null;
        }

        const processedVertices = vertices.map(v =>
            v instanceof Vector3 ? v : new Vector3(v.x, v.y, v.z)
        );

        if (!GeometryUtils.isPlanar(processedVertices, options.planarityTolerance || 0.01)) {
            console.warn('Non-planar polygon detected - results may vary');
        }

        const builder = new GeometryBuilder();
        builder.addPolygon(processedVertices);
        const geometry = builder.buildGeometry();

        if (!geometry) {
            console.warn('Failed to create geometry');
            return null;
        }

        const layerSettings = this._getLayerSettings(options.layer);

        const material = MaterialSystem.createMaterial(options, layerSettings);
        const mesh = new Mesh(geometry, material);

        if (this.layerMethod === 'renderOrder' || this.layerMethod === 'polygonOffset') {
            mesh.renderOrder = layerSettings.renderOrder;
        }

        mesh.userData.shapeFiller = {
            layer: this._getCurrentLayer(),
            layerMethod: this.layerMethod,
            renderOrder: mesh.renderOrder
        };

        this.scene.add(mesh);
        this.meshes.push(mesh);

        if (this.autoLayering) {
            this._advanceLayer();
        }

        this.stats.totalPolygons++;
        this.stats.totalVertices += processedVertices.length;
        this.stats.totalMeshes++;

        return mesh;
    }

    _getLayerSettings(explicitLayer) {
        const layer = explicitLayer !== undefined ? explicitLayer : this._getCurrentLayer();

        switch (this.layerMethod) {
            case 'polygonOffset':
                return {
                    renderOrder: this.layerManager.getNextRenderOrder(),
                    polygonOffset: this.layerManager.getPolygonOffset(layer)
                };

            default:
                return {
                    renderOrder: this.layerManager.getNextRenderOrder()
                };
        }
    }

    _getCurrentLayer() {
        switch (this.layerMethod) {
            default:
                return this.layerManager.currentRenderOrder;
        }
    }

    _advanceLayer() {
        switch (this.layerMethod) {
            default:
                this.layerManager.getNextRenderOrder();
        }
    }

    addPolygons(polygonList, options = {}) {
        const meshes = [];
        for (const vertices of polygonList) {
            const mesh = this.addPolygon(vertices, options);
            if (mesh) meshes.push(mesh);
        }
        return meshes;
    }

    clear() {

        for (const mesh of this.meshes) {
            this.scene.remove(mesh);
            mesh.geometry.dispose();
            mesh.material.dispose();
        }

        this.meshes.length = 0;
        this.layerManager.resetLayers();

        this.stats.totalPolygons = 0;
        this.stats.totalVertices = 0;
        this.stats.totalMeshes = 0;
    }

    setLayerMethod(method, options = {}) {
        this.layerMethod = method;

        switch (method) {
            case 'polygonOffset':
                this.layerManager = new RenderLayerManager({
                    usePolygonOffset: true,
                    ...options
                });
                break;
            default:
                this.layerManager = new RenderLayerManager({
                    usePolygonOffset: false,
                    ...options
                });
        }
    }

    getStats() {
        return {
            ...this.stats,
            layerMethod: this.layerMethod,
            currentLayer: this._getCurrentLayer()
        };
    }

    getMeshes() {
        return [...this.meshes];
    }

    removeMesh(mesh) {
        const index = this.meshes.indexOf(mesh);
        if (index !== -1) {
            this.scene.remove(mesh);
            mesh.geometry.dispose();
            mesh.material.dispose();
            this.meshes.splice(index, 1);
            this.stats.totalMeshes--;
            return true;
        }
        return false;
    }

    dispose() {
        this.clear();
    }
}
