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

const inverse = new Matrix4();
const local = new Ray();
const box = new Box3();
const boxHit = new Vector3();
const end = new Vector3();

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
    // 大半の物体はここで落ちる。頂点データに触れるのは残ったものだけにする
    if (!this.reachesSphere(mesh)) return;
    const p = mesh.geometry.attributes.position;
    if (!p) return;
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
    this.localSegmentBounds();
    const { min, max } = box;
    const pos = p.array;
    const stride = p.itemSize;
    const ids = index?.array;
    for (let i = 0; i + 2 < n; i += 3) {
      const a = (ids ? ids[i]! : i) * stride;
      const b = (ids ? ids[i + 1]! : i + 1) * stride;
      const c = (ids ? ids[i + 2]! : i + 2) * stride;
      // まとめた壁などは 1 物体で数千枚あるので、レイの通る範囲の外の三角形を先に飛ばす
      const ax = pos[a]!, bx = pos[b]!, cx = pos[c]!;
      if ((ax < min.x && bx < min.x && cx < min.x) || (ax > max.x && bx > max.x && cx > max.x)) continue;
      const az = pos[a + 2]!, bz = pos[b + 2]!, cz = pos[c + 2]!;
      if ((az < min.z && bz < min.z && cz < min.z) || (az > max.z && bz > max.z && cz > max.z)) continue;
      const ay = pos[a + 1]!, by = pos[b + 1]!, cy = pos[c + 1]!;
      if ((ay < min.y && by < min.y && cy < min.y) || (ay > max.y && by > max.y && cy > max.y)) continue;
      tri[0].set(ax, ay, az);
      tri[1].set(bx, by, bz);
      tri[2].set(cx, cy, cz);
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

  /** レイの始点から far までが物体のローカル座標で占める範囲を box に入れる（local と inverse は設定済み） */
  private localSegmentBounds(): void {
    if (Number.isFinite(this.far)) this.ray.at(this.far, end).applyMatrix4(inverse);
    else for (const k of ['x', 'y', 'z'] as const) end[k] = local.origin[k] + (local.direction[k] && local.direction[k] * Infinity);
    box.makeEmpty().expandByPoint(local.origin).expandByPoint(end);
    box.min.addScalar(-BOUNDS_MARGIN);
    box.max.addScalar(BOUNDS_MARGIN);
  }

  /**
   * レイの near〜far が物体の外接球に届くか。届かなければ三角形を調べなくてよい。
   * 物体の数 × レイの数だけ呼ばれるので、ベクトル型を介さずに計算する。
   */
  private reachesSphere(mesh: Mesh): boolean {
    const geometry = mesh.geometry;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const { center, radius } = geometry.boundingSphere!;
    if (radius < 0) return false;
    const e = mesh.matrixWorld.elements;
    const o = this.ray.origin;
    const d = this.ray.direction;
    const cx = center.x, cy = center.y, cz = center.z;
    const x = e[0]! * cx + e[4]! * cy + e[8]! * cz + e[12]! - o.x;
    const y = e[1]! * cx + e[5]! * cy + e[9]! * cz + e[13]! - o.y;
    const z = e[2]! * cx + e[6]! * cy + e[10]! * cz + e[14]! - o.z;
    const t = Math.min(Math.max(x * d.x + y * d.y + z * d.z, this.near), this.far);
    const rx = x - d.x * t, ry = y - d.y * t, rz = z - d.z * t;
    const scaleSq = Math.max(
      e[0]! * e[0]! + e[1]! * e[1]! + e[2]! * e[2]!,
      e[4]! * e[4]! + e[5]! * e[5]! + e[6]! * e[6]!,
      e[8]! * e[8]! + e[9]! * e[9]! + e[10]! * e[10]!,
    );
    const reach = radius * Math.sqrt(scaleSq) + BOUNDS_MARGIN;
    return rx * rx + ry * ry + rz * rz <= reach * reach;
  }
}
