import { BufferGeometry, Float32BufferAttribute } from './geometry';
import { Vector3 } from './math';

/** 頂点とインデックスをためて形状にする */
class ShapeWriter {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];

  get count(): number {
    return this.positions.length / 3;
  }
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    return this.count - 1;
  }
  writeTo(g: BufferGeometry): void {
    g.setIndex(this.indices);
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uvs, 2));
  }
}

/**
 * 格子状の面を足す。cols×rows の区画で、頂点は上段から左→右の順。
 * at(u, t) は u=左から 0..1、t=上から 0..1 の頂点を返す
 */
function addGrid(
  w: ShapeWriter,
  cols: number,
  rows: number,
  at: (u: number, t: number) => [number, number, number, number, number, number],
  uvAt: (u: number, t: number) => [number, number] = (u, t) => [u, 1 - t],
  /** 上端・下端が 1 点につぶれている（球の極・円錐の頂点）なら、面積 0 の三角形を省く */
  pinchTop = false,
  pinchBottom = false,
): void {
  const base = w.count;
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const [x, y, z, nx, ny, nz] = at(c / cols, r / rows);
      const [u, v] = uvAt(c / cols, r / rows);
      w.vertex(x, y, z, nx, ny, nz, u, v);
    }
  }
  const row = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = base + r * row + c;
      const b = a + row;
      if (!(pinchTop && r === 0)) w.indices.push(a, b, a + 1);
      if (!(pinchBottom && r === rows - 1)) w.indices.push(b, b + 1, a + 1);
    }
  }
}

/** 原点中心の箱。面の順は +x, -x, +y, -y, +z, -z（groups の materialIndex も同じ） */
export class BoxGeometry extends BufferGeometry {
  constructor(width = 1, height = 1, depth = 1) {
    super();
    const w = new ShapeWriter();
    const hx = width / 2, hy = height / 2, hz = depth / 2;
    // 各面: 法線 n、面の右方向 r、上方向 u（外から見た向き）
    const faces: [n: number[], r: number[], u: number[]][] = [
      [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
      [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
      [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
      [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
      [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    ];
    faces.forEach(([n, r, u], i) => {
      const start = w.indices.length;
      addGrid(w, 1, 1, (s, t) => {
        const a = s * 2 - 1;
        const b = 1 - t * 2;
        return [
          (n[0]! + r[0]! * a + u[0]! * b) * hx,
          (n[1]! + r[1]! * a + u[1]! * b) * hy,
          (n[2]! + r[2]! * a + u[2]! * b) * hz,
          n[0]!, n[1]!, n[2]!,
        ];
      });
      this.addGroup(start, 6, i);
    });
    w.writeTo(this);
  }
}

/** XY 平面の長方形（+Z が表） */
export class PlaneGeometry extends BufferGeometry {
  constructor(width = 1, height = 1) {
    super();
    const w = new ShapeWriter();
    addGrid(w, 1, 1, (s, t) => [(s - 0.5) * width, (0.5 - t) * height, 0, 0, 0, 1]);
    w.writeTo(this);
  }
}

/** Y 軸の円柱・円錐台。頂点は +Z から始まり +X へ回る */
export class CylinderGeometry extends BufferGeometry {
  constructor(
    radiusTop = 1,
    radiusBottom = 1,
    height = 1,
    radialSegments = 32,
    heightSegments = 1,
    openEnded = false,
    thetaStart = 0,
    thetaLength = Math.PI * 2,
  ) {
    super();
    const w = new ShapeWriter();
    const slope = (radiusBottom - radiusTop) / height;
    const nl = Math.hypot(1, slope);
    addGrid(
      w,
      radialSegments,
      heightSegments,
      (s, t) => {
        const th = thetaStart + s * thetaLength;
        const r = radiusTop + (radiusBottom - radiusTop) * t;
        const sin = Math.sin(th), cos = Math.cos(th);
        return [r * sin, height / 2 - t * height, r * cos, sin / nl, slope / nl, cos / nl];
      },
      undefined,
      radiusTop === 0,
      radiusBottom === 0,
    );
    this.addGroup(0, w.indices.length, 0);
    const cap = (top: boolean): void => {
      const r = top ? radiusTop : radiusBottom;
      if (openEnded || r <= 0) return;
      const start = w.indices.length;
      const sign = top ? 1 : -1;
      const y = (height / 2) * sign;
      const center = w.vertex(0, y, 0, 0, sign, 0, 0.5, 0.5);
      const first = w.count;
      for (let i = 0; i <= radialSegments; i++) {
        const th = thetaStart + (i / radialSegments) * thetaLength;
        const sin = Math.sin(th), cos = Math.cos(th);
        w.vertex(r * sin, y, r * cos, 0, sign, 0, cos * 0.5 + 0.5, sin * 0.5 * sign + 0.5);
      }
      for (let i = 0; i < radialSegments; i++) {
        if (top) w.indices.push(first + i, first + i + 1, center);
        else w.indices.push(first + i + 1, first + i, center);
      }
      this.addGroup(start, w.indices.length - start, top ? 1 : 2);
    };
    cap(true);
    cap(false);
    w.writeTo(this);
  }
}

/** 頂点が +Y の円錐 */
export class ConeGeometry extends CylinderGeometry {
  constructor(radius = 1, height = 1, radialSegments = 32, heightSegments = 1, openEnded = false) {
    super(0, radius, height, radialSegments, heightSegments, openEnded);
  }
}

export class SphereGeometry extends BufferGeometry {
  constructor(
    radius = 1,
    widthSegments = 32,
    heightSegments = 16,
    phiStart = 0,
    phiLength = Math.PI * 2,
    thetaStart = 0,
    thetaLength = Math.PI,
  ) {
    super();
    const cols = Math.max(3, Math.floor(widthSegments));
    const rows = Math.max(2, Math.floor(heightSegments));
    const thetaEnd = Math.min(thetaStart + thetaLength, Math.PI);
    const w = new ShapeWriter();
    addGrid(
      w,
      cols,
      rows,
      (s, t) => {
        const phi = phiStart + s * phiLength;
        const th = thetaStart + t * (thetaEnd - thetaStart);
        const nx = -Math.cos(phi) * Math.sin(th);
        const ny = Math.cos(th);
        const nz = Math.sin(phi) * Math.sin(th);
        return [nx * radius, ny * radius, nz * radius, nx, ny, nz];
      },
      undefined,
      thetaStart <= 0,
      thetaEnd >= Math.PI,
    );
    w.writeTo(this);
  }
}

/** XY 平面の円（+Z が表） */
export class CircleGeometry extends BufferGeometry {
  constructor(radius = 1, segments = 32) {
    super();
    const w = new ShapeWriter();
    w.vertex(0, 0, 0, 0, 0, 1, 0.5, 0.5);
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      w.vertex(c * radius, s * radius, 0, 0, 0, 1, c / 2 + 0.5, s / 2 + 0.5);
    }
    for (let i = 1; i <= segments; i++) w.indices.push(i, i + 1, 0);
    w.writeTo(this);
  }
}

/** XY 平面の輪（+Z が表） */
export class RingGeometry extends BufferGeometry {
  constructor(inner = 0.5, outer = 1, segments = 32) {
    super();
    const w = new ShapeWriter();
    // 左→右 = 時計回りにすると、上段を外周にしたとき表が +Z になる
    addGrid(
      w,
      segments,
      1,
      (s, t) => {
        const a = -s * Math.PI * 2;
        const r = outer + (inner - outer) * t;
        return [Math.cos(a) * r, Math.sin(a) * r, 0, 0, 0, 1];
      },
      (s, t) => {
        const a = -s * Math.PI * 2;
        const r = (outer + (inner - outer) * t) / outer;
        return [(Math.cos(a) * r + 1) / 2, (Math.sin(a) * r + 1) / 2];
      },
    );
    w.writeTo(this);
  }
}

/** XY 平面に寝たドーナツ。arc で途中まで */
export class TorusGeometry extends BufferGeometry {
  constructor(radius = 1, tube = 0.4, radialSegments = 12, tubularSegments = 48, arc = Math.PI * 2) {
    super();
    const w = new ShapeWriter();
    addGrid(w, tubularSegments, radialSegments, (s, t) => {
      const u = s * arc;
      const v = -t * Math.PI * 2;
      const nx = Math.cos(v) * Math.cos(u);
      const ny = Math.cos(v) * Math.sin(u);
      const nz = Math.sin(v);
      return [radius * Math.cos(u) + tube * nx, radius * Math.sin(u) + tube * ny, tube * nz, nx, ny, nz];
    });
    w.writeTo(this);
  }
}

/** 通過点をなめらかにつなぐ曲線（求心 Catmull-Rom） */
export class CatmullRomCurve3 {
  constructor(readonly points: readonly Vector3[]) {}

  /** t = 0..1（通過点の番号で等分） */
  getPoint(t: number, out = new Vector3()): Vector3 {
    const p = this.points;
    const n = p.length - 1;
    const f = Math.min(Math.max(t, 0), 1) * n;
    const i = Math.min(Math.floor(f), n - 1);
    const p1 = p[i]!;
    const p2 = p[i + 1]!;
    // 端の外側は折り返した点で補う
    const p0 = p[i - 1] ?? new Vector3().copy(p1).multiplyScalar(2).sub(p2);
    const p3 = p[i + 2] ?? new Vector3().copy(p2).multiplyScalar(2).sub(p1);
    const knot = (a: Vector3, b: Vector3): number => Math.max(Math.pow(a.distanceToSquared(b), 0.25), 1e-4);
    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    const u = t1 + (f - i) * (t2 - t1);
    const mix = (a: Vector3, b: Vector3, ta: number, tb: number): Vector3 => new Vector3().lerpVectors(a, b, (u - ta) / (tb - ta));
    const a1 = mix(p0, p1, t0, t1);
    const a2 = mix(p1, p2, t1, t2);
    const a3 = mix(p2, p3, t2, t3);
    return out.copy(mix(mix(a1, a2, t0, t2), mix(a2, a3, t1, t3), t1, t2));
  }
}

/** 曲線に沿った管（ケーブル用） */
export class TubeGeometry extends BufferGeometry {
  constructor(path: CatmullRomCurve3, tubularSegments = 64, radius = 1, radialSegments = 8) {
    super();
    const w = new ShapeWriter();
    const pts = Array.from({ length: tubularSegments + 1 }, (_, i) => path.getPoint(i / tubularSegments));
    // 断面の向きは前の断面から引き継いで、ねじれを防ぐ
    const frames: [Vector3, Vector3][] = [];
    let normal = new Vector3();
    pts.forEach((p, i) => {
      const tan = new Vector3().subVectors(pts[i + 1] ?? p, pts[i - 1] ?? p).normalize();
      if (i === 0) normal = Math.abs(tan.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
      normal = normal.clone().addScaledVector(tan, -normal.dot(tan)).normalize();
      frames.push([normal, new Vector3().crossVectors(tan, normal)]);
    });
    addGrid(w, tubularSegments, radialSegments, (s, t) => {
      const i = Math.round(s * tubularSegments);
      const a = t * Math.PI * 2;
      const [n, b] = frames[i]!;
      const d = new Vector3().addScaledVector(n, Math.cos(a)).addScaledVector(b, Math.sin(a));
      const p = pts[i]!;
      return [p.x + d.x * radius, p.y + d.y * radius, p.z + d.z * radius, d.x, d.y, d.z];
    });
    w.writeTo(this);
  }
}
