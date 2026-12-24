import { BufferAttribute, BufferGeometry } from './geometry';
import { Matrix4, Sphere, Vector3 } from './math';
import { MeshBasicMaterial, PointsMaterial, SpriteMaterial, type Material } from './material';
import { Object3D } from './object3d';

export class Mesh<G extends BufferGeometry = BufferGeometry, M extends Material = Material> extends Object3D {
  readonly isMesh = true;

  constructor(
    public geometry: G = new BufferGeometry() as G,
    public material: M = new MeshBasicMaterial() as Material as M,
  ) {
    super();
  }
}

/** 同じ形を行列違いで並べたもの。geometry はほかの物体と共有しない（描画側が行列を形状に結び付けるため） */
export class InstancedMesh extends Mesh<BufferGeometry, Material> {
  readonly isInstancedMesh = true;
  readonly instanceMatrix: BufferAttribute;
  boundingSphere: Sphere | null = null;

  constructor(geometry: BufferGeometry, material: Material, readonly count: number) {
    super(geometry, material);
    this.instanceMatrix = new BufferAttribute(new Float32Array(count * 16), 16);
    const identity = new Matrix4();
    for (let i = 0; i < count; i++) this.setMatrixAt(i, identity);
  }
  setMatrixAt(i: number, m: Matrix4): void {
    this.instanceMatrix.array.set(m.elements, i * 16);
  }
  getMatrixAt(i: number, out: Matrix4): void {
    for (let k = 0; k < 16; k++) out.elements[k] = this.instanceMatrix.array[i * 16 + k]!;
  }
  computeBoundingSphere(): void {
    if (!this.geometry.boundingSphere) this.geometry.computeBoundingSphere();
    const base = this.geometry.boundingSphere!;
    const m = new Matrix4();
    const p = new Vector3();
    const centers: Vector3[] = [];
    const mid = new Vector3();
    for (let i = 0; i < this.count; i++) {
      this.getMatrixAt(i, m);
      p.copy(base.center).applyMatrix4(m);
      centers.push(p.clone());
      mid.addScaledVector(p, 1 / this.count);
    }
    let r = 0;
    for (const c of centers) r = Math.max(r, c.distanceTo(mid));
    this.boundingSphere = new Sphere(mid, r + base.radius);
  }
}

/** 常にカメラを向く 1×1 の板 */
export class Sprite extends Object3D {
  readonly isSprite = true;
  constructor(public material: SpriteMaterial = new SpriteMaterial()) {
    super();
  }
}

/** 頂点を点として描く */
export class Points extends Object3D {
  readonly isPoints = true;
  constructor(
    public geometry: BufferGeometry = new BufferGeometry(),
    public material: Material = new PointsMaterial(),
  ) {
    super();
  }
}

