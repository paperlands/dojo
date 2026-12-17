import {
    BufferAttribute,
    BufferGeometry,
    DoubleSide,
    Group,
    LineBasicMaterial,
    LineSegments,
    Mesh,
    MeshBasicMaterial,
} from '../../utils/three-entry.js'
import {ColorConverter} from '../../utils/color.js'
import { INK } from '../ink.js'

const HEAD_SCALE_STEP = 1.05
const HEAD_SCALE_LOG = Math.log(HEAD_SCALE_STEP)

const HEAD_DRAW_SCALE = 0.9

export default class Head {
    constructor(scene) {
        const defaultColors = {
            head: INK,
            wireframe: "black"
        };

        this.defaultPosition = [0, 0, 0];
        this.defaultRotation = {w:1, x:0, y:0, z:0};

        this.colors = {
            head: ColorConverter.toRGBArray(defaultColors.head),
            headkey: defaultColors.head,
            alpha: 1,
            wireframe: ColorConverter.toHex(defaultColors.wireframe)
        };

        this.current = {scale: 1, size: 10};
        this.scene = scene;
        this.turtleGroup = new Group();

        this.createTurtleMesh();

        this.turtleGroup.renderOrder = 10000;

        this.reset();
        scene.add(this.turtleGroup);
    }

    createTurtleMesh() {

        const headGeometry = new HeadGeometry(this.colors);
        const alpha = this.colors.alpha ?? 1;
        const translucent = alpha < 0.995;

        const headMaterial = new MeshBasicMaterial({
            vertexColors: true,
            wireframe: false,
            side: DoubleSide,
            transparent: translucent,
            opacity: translucent ? Math.max(alpha, 0.22) : 1,
            depthTest: true,
            depthWrite: !translucent
        });

        this.turtleMesh = new Mesh(headGeometry, headMaterial);
        this.turtleMesh.renderOrder = 10001;
        this.turtleMesh.scale.setScalar(HEAD_DRAW_SCALE);
        this.turtleGroup.add(this.turtleMesh);

        const edgeGeometry = new EdgeGeometry(this.colors);
        const edgeMaterial = new LineBasicMaterial({
            color: this.colors.wireframe,
            linewidth: 1,
            depthTest: true,
            depthWrite: false
        });

        this.wireframeMesh = new LineSegments(edgeGeometry, edgeMaterial);
        this.wireframeMesh.renderOrder = 10002;
        this.wireframeMesh.scale.setScalar(HEAD_DRAW_SCALE);
        this.turtleGroup.add(this.wireframeMesh);
    }

    hide() {
        this.turtleGroup.visible = false;
    }

    show() {
        this.turtleGroup.visible = true;
    }

    position() {
        return this.turtleGroup.position;
    }

    setHeadColor(color) {
        this.colors.head = ColorConverter.toRGBArray(color);
        this.colors.headkey = color;
        this.colors.alpha = ColorConverter.toAlpha(color);

        this.turtleGroup.remove(this.turtleMesh);
        this.turtleGroup.remove(this.wireframeMesh);

        this.turtleMesh.geometry.dispose();
        this.turtleMesh.material.dispose();
        this.wireframeMesh.geometry.dispose();
        this.wireframeMesh.material.dispose();

        this.createTurtleMesh();
    }

    update(position, rotation, color, size=10) {
        this.turtleGroup.position.set(...position);
        if (rotation) this.turtleGroup.quaternion.copy(rotation);

        if(this.colors.headkey !== color) {
            this.setHeadColor(color);
        }

        if(this.current.size != size) {
            this.current.size = size;
        }
    }

    scale(scaleFactor = 2) {
        const value = scaleFactor * this.current.size / 10
        if (!(value > 0)) return
        const snapped = Math.pow(HEAD_SCALE_STEP, Math.round(Math.log(value) / HEAD_SCALE_LOG))
        if (this.current.scale !== snapped) {
            this.current.scale = snapped
            this.turtleGroup.scale.setScalar(snapped)
        }
    }

    reset() {
        this.turtleGroup.position.set(...this.defaultPosition);
        this.turtleGroup.quaternion.copy(this.defaultRotation);
    }

    dispose() {
        this.turtleGroup.remove(this.turtleMesh);
        this.turtleGroup.remove(this.wireframeMesh);
        this.turtleMesh.geometry.dispose();
        this.turtleMesh.material.dispose();
        this.wireframeMesh.geometry.dispose();
        this.wireframeMesh.material.dispose();
        this.scene.remove(this.turtleGroup);
    }
}

class HeadGeometry extends BufferGeometry {
    constructor(colors = {}) {
        super();

        const baseColor = colors.head || [1.0, 0.5, 0.1];

        const darkColor = ColorConverter.adjust(baseColor, 0.5)
        const brightColor = ColorConverter.adjust(baseColor, 1.5)
        const vertices = [];
        const vertexColors = [];

         this.addTriangle(vertices, vertexColors,
            [6, 0, 0.5],
            [2, -2, -0.2],
            [-1, -4, -0.1],
            baseColor
        );

        this.addTriangle(vertices, vertexColors,
            [6, 0, 0.5],
            [-1, 4, -0.1],
            [2, 2, -0.2],
            baseColor
        );

        this.addTriangle(vertices, vertexColors,
            [-1, -4, -0.1],
            [-2, -2, 0],
            [0, 0, 0],
            baseColor
        );

        this.addTriangle(vertices, vertexColors,
            [-1, 4, -0.1],
            [0, 0, 0],
            [-2, 2, 0],
            baseColor
        );

        this.addTriangle(vertices, vertexColors,
            [2, -2, -0.2],
            [2, 2, -0.2],
            [0, 0, -0.3],
            baseColor
        );

        this.addTriangle(vertices, vertexColors,
            [-1, -4, -0.1],
            [-1, 4, -0.1],
            [0, 0, -0.3],
            baseColor
        );

        this.addTriangle(vertices, vertexColors,
            [6, 0, 0.5],
            [2, -2, -0.2],
            [2, 2, -0.2],
            brightColor
        );

        this.addTriangle(vertices, vertexColors,
            [2, -2, -0.2],
            [0, 0, -0.3],
            [-1, -4, -0.1],
            darkColor
        );

        this.addTriangle(vertices, vertexColors,
            [2, 2, -0.2],
            [-1, 4, -0.1],
            [0, 0, -0.3],
            darkColor
        );

        this.addTriangle(vertices, vertexColors,
            [2, 0, -0.8],
            [1, -1, -0.3],
            [1, 1, -0.3],
            darkColor
        );

        this.addTriangle(vertices, vertexColors,
            [4, 0, 0.6],
            [3, -0.3, 0.4],
            [3, 0.3, 0.4],
            darkColor
        );

        this.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3));
        this.setAttribute('color', new BufferAttribute(new Float32Array(vertexColors), 3));
        this.computeVertexNormals();
    }

    addTriangle(vertices, colors, v1, v2, v3, color) {
        vertices.push(...v1, ...v2, ...v3);
        for (let i = 0; i < 3; i++) colors.push(...color);
    }

    addQuad(vertices, colors, v1, v2, v3, v4, color) {
        this.addTriangle(vertices, colors, v1, v2, v3, color);
        this.addTriangle(vertices, colors, v1, v3, v4, color);
    }
}

class EdgeGeometry extends BufferGeometry {
    constructor(colors = {}) {
        super();

        const vertices = [];

         const outline = [

    [5, 0, 0.2], [0, -2.5, 0.2],
    [0, -2.5, 0.2], [0, 2.5, 0.2],
    [0, 2.5, 0.2], [5, 0, 0.2],
];
        vertices.push(...outline.flat());

        this.setAttribute('position', new BufferAttribute(new Float32Array(vertices), 3));
    }
}
