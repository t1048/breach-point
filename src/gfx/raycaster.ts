import { Box3, Matrix4, Ray, Vector3 } from './math';
import { BackSide, FrontSide } from './material';
import type { Mesh } from './mesh';
import type { Object3D } from './object3d';

export interface Intersection {
  distance: number;
  point: Vector3;
  object: Object3D;
  faceIndex: number;
  /** 当たった三角形の表向きの法線（物体のローカル座標） */
  face: { normal: Vector3 };
}

/** 外接球・外接箱で落とすときの余裕。面すれすれの当たりを丸め誤差で落とさない */
const BOUNDS_MARGIN = 1e-4;

const center = new Vector3();
const axisScale = new Vector3();
const inverse = new Matrix4();
const local = new Ray();
const box = new Box3();
const boxHit = new Vector3();

/** 見た目の三角形に対するレイ判定（配置の検査用。ゲーム中の当たりは ColliderIndex を使う） */
export class Raycaster {
  readonly ray: Ray;

  constructor(
    origin: Vector3,
    direction: Vector3,
    public near = 0,
    public far = Infinity,
  ) {
    this.ray = new Ray(origin.clone(), direction.clone());
  }

  /** 近い順。recursive なら子孫も調べる */
  intersectObjects(objects: readonly Object3D[], recursive = true): Intersection[] {
    const hits: Intersection[] = [];
    for (const o of objects) {
      if (recursive) o.traverse((c) => this.intersectMesh(c, hits));
      else this.intersectMesh(o, hits);
    }
    return hits.sort((a, b) => a.distance - b.distance);
  }

  private intersectMesh(o: Object3D, hits: Intersection[]): void {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const p = mesh.geometry.attributes.position;
    if (!p) return;
    if (!this.reachesSphere(mesh)) return;
    local.copy(this.ray).applyMatrix4(inverse.copy(mesh.matrixWorld).invert());
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    box.copy(mesh.geometry.boundingBox!);
    box.min.addScalar(-BOUNDS_MARGIN);
    box.max.addScalar(BOUNDS_MARGIN);
    if (!local.intersectBox(box, boxHit)) return;
    const index = mesh.geometry.index;
    const tri = [new Vector3(), new Vector3(), new Vector3()] as const;
    const point = new Vector3();
    const side = mesh.material.side;
    const n = index ? index.count : p.count;
    for (let i = 0; i + 2 < n; i += 3) {
      for (let k = 0; k < 3; k++) {
        const j = index ? index.getX(i + k) : i + k;
        tri[k]!.set(p.getX(j), p.getY(j), p.getZ(j));
      }
      const hit =
        side === BackSide
          ? local.intersectTriangle(tri[2], tri[1], tri[0], true, point)
          : local.intersectTriangle(tri[0], tri[1], tri[2], side === FrontSide, point);
      if (!hit) continue;
      const world = point.clone().applyMatrix4(mesh.matrixWorld);
      const distance = world.distanceTo(this.ray.origin);
      if (distance < this.near || distance > this.far) continue;
      const normal = new Vector3()
        .subVectors(tri[1], tri[0])
        .cross(new Vector3().subVectors(tri[2], tri[0]))
        .normalize();
      hits.push({ distance, point: world, object: o, faceIndex: i / 3, face: { normal } });
    }
  }

  /** レイの near〜far が物体の外接球に届くか。届かなければ三角形を調べなくてよい */
  private reachesSphere(mesh: Mesh): boolean {
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    const sphere = mesh.geometry.boundingSphere!;
    if (sphere.radius < 0) return false;
    const m = mesh.matrixWorld;
    axisScale.setFromMatrixScale(m);
    const scale = Math.max(axisScale.x, axisScale.y, axisScale.z);
    const { origin, direction } = this.ray;
    center.copy(sphere.center).applyMatrix4(m).sub(origin);
    const t = Math.min(Math.max(center.dot(direction), this.near), this.far);
    const reach = sphere.radius * scale + BOUNDS_MARGIN;
    return center.addScaledVector(direction, -t).lengthSq() <= reach * reach;
  }
}
