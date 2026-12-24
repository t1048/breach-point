/**
 * 描画エンジンに依存しない小さな数学型。
 *
 * ルール・AI・当たり判定はブラウザの無い環境（テスト）でも動くため、Babylon.js の型ではなくここの型を使う。
 * 規約: 右手系・Y が上・カメラと物体の前は -Z・行列は列優先（elements[12..14] が平行移動）。
 * 演算メソッドは自分自身を書き換えて返す（Babylon.js の add 等は新しい値を返すので、混ぜないこと）。
 */

export const MathUtils = {
  DEG2RAD: Math.PI / 180,
  RAD2DEG: 180 / Math.PI,
  clamp(v: number, lo: number, hi: number): number {
    return Math.max(lo, Math.min(hi, v));
  },
  lerp(a: number, b: number, t: number): number {
    return (1 - t) * a + t * b;
  },
  smoothstep(x: number, lo: number, hi: number): number {
    if (x <= lo) return 0;
    if (x >= hi) return 1;
    const k = (x - lo) / (hi - lo);
    return k * k * (3 - 2 * k);
  },
  degToRad(d: number): number {
    return d * (Math.PI / 180);
  },
  radToDeg(r: number): number {
    return r * (180 / Math.PI);
  },
};

let idCounter = 0;
/** 実行内で一意な ID。乱数列を消費しない（固定シードのテストに影響しない） */
export function nextUuid(): string {
  return `g${(++idCounter).toString(36)}`;
}

export class Vector2 {
  constructor(
    public x = 0,
    public y = 0,
  ) {}

  set(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  copy(v: Vector2): this {
    return this.set(v.x, v.y);
  }
  clone(): Vector2 {
    return new Vector2(this.x, this.y);
  }
  add(v: Vector2): this {
    return this.set(this.x + v.x, this.y + v.y);
  }
  sub(v: Vector2): this {
    return this.set(this.x - v.x, this.y - v.y);
  }
  multiplyScalar(s: number): this {
    return this.set(this.x * s, this.y * s);
  }
  dot(v: Vector2): number {
    return this.x * v.x + this.y * v.y;
  }
  length(): number {
    return Math.sqrt(this.x * this.x + this.y * this.y);
  }
  normalize(): this {
    return this.multiplyScalar(1 / (this.length() || 1));
  }
  equals(v: Vector2): boolean {
    return this.x === v.x && this.y === v.y;
  }
}

/** 行列を持つカメラ（project / unproject 用） */
interface ProjectionSource {
  matrixWorld: Matrix4;
  matrixWorldInverse: Matrix4;
  projectionMatrix: Matrix4;
  projectionMatrixInverse: Matrix4;
}

export class Vector3 {
  constructor(
    public x = 0,
    public y = 0,
    public z = 0,
  ) {}

  set(x: number, y: number, z: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }
  setX(x: number): this {
    this.x = x;
    return this;
  }
  setY(y: number): this {
    this.y = y;
    return this;
  }
  setZ(z: number): this {
    this.z = z;
    return this;
  }
  setScalar(s: number): this {
    return this.set(s, s, s);
  }
  copy(v: { x: number; y: number; z: number }): this {
    return this.set(v.x, v.y, v.z);
  }
  clone(): Vector3 {
    return new Vector3(this.x, this.y, this.z);
  }
  add(v: Vector3): this {
    return this.set(this.x + v.x, this.y + v.y, this.z + v.z);
  }
  addScalar(s: number): this {
    return this.set(this.x + s, this.y + s, this.z + s);
  }
  addVectors(a: Vector3, b: Vector3): this {
    return this.set(a.x + b.x, a.y + b.y, a.z + b.z);
  }
  addScaledVector(v: Vector3, s: number): this {
    return this.set(this.x + v.x * s, this.y + v.y * s, this.z + v.z * s);
  }
  sub(v: Vector3): this {
    return this.set(this.x - v.x, this.y - v.y, this.z - v.z);
  }
  subVectors(a: Vector3, b: Vector3): this {
    return this.set(a.x - b.x, a.y - b.y, a.z - b.z);
  }
  multiply(v: Vector3): this {
    return this.set(this.x * v.x, this.y * v.y, this.z * v.z);
  }
  multiplyScalar(s: number): this {
    return this.set(this.x * s, this.y * s, this.z * s);
  }
  divideScalar(s: number): this {
    return this.multiplyScalar(1 / s);
  }
  negate(): this {
    return this.set(-this.x, -this.y, -this.z);
  }
  min(v: Vector3): this {
    return this.set(Math.min(this.x, v.x), Math.min(this.y, v.y), Math.min(this.z, v.z));
  }
  max(v: Vector3): this {
    return this.set(Math.max(this.x, v.x), Math.max(this.y, v.y), Math.max(this.z, v.z));
  }
  dot(v: Vector3): number {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }
  cross(v: Vector3): this {
    return this.crossVectors(this, v);
  }
  crossVectors(a: Vector3, b: Vector3): this {
    const { x: ax, y: ay, z: az } = a;
    const { x: bx, y: by, z: bz } = b;
    return this.set(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
  }
  lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z;
  }
  length(): number {
    return Math.sqrt(this.lengthSq());
  }
  setLength(l: number): this {
    return this.normalize().multiplyScalar(l);
  }
  normalize(): this {
    return this.divideScalar(this.length() || 1);
  }
  distanceToSquared(v: Vector3): number {
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    const dz = this.z - v.z;
    return dx * dx + dy * dy + dz * dz;
  }
  distanceTo(v: Vector3): number {
    return Math.sqrt(this.distanceToSquared(v));
  }
  angleTo(v: Vector3): number {
    const d = Math.sqrt(this.lengthSq() * v.lengthSq());
    if (d === 0) return Math.PI / 2;
    return Math.acos(MathUtils.clamp(this.dot(v) / d, -1, 1));
  }
  lerp(v: Vector3, t: number): this {
    return this.lerpVectors(this, v, t);
  }
  lerpVectors(a: Vector3, b: Vector3, t: number): this {
    return this.set(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
  }
  equals(v: Vector3): boolean {
    return this.x === v.x && this.y === v.y && this.z === v.z;
  }
  applyQuaternion(q: Quaternion): this {
    // v' = v + 2w(q×v) + 2 q×(q×v)
    const { x, y, z } = this;
    const { x: qx, y: qy, z: qz, w: qw } = q;
    const tx = 2 * (qy * z - qz * y);
    const ty = 2 * (qz * x - qx * z);
    const tz = 2 * (qx * y - qy * x);
    return this.set(
      x + qw * tx + qy * tz - qz * ty,
      y + qw * ty + qz * tx - qx * tz,
      z + qw * tz + qx * ty - qy * tx,
    );
  }
  applyEuler(e: Euler): this {
    return this.applyQuaternion(scratchQuat.setFromEuler(e));
  }
  applyAxisAngle(axis: Vector3, angle: number): this {
    return this.applyQuaternion(scratchQuat.setFromAxisAngle(axis, angle));
  }
  /** 透視除算つきの行列変換 */
  applyMatrix4(m: Matrix4): this {
    const e = m.elements;
    const { x, y, z } = this;
    const w = 1 / (e[3]! * x + e[7]! * y + e[11]! * z + e[15]!);
    return this.set(
      (e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) * w,
      (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) * w,
      (e[2]! * x + e[6]! * y + e[10]! * z + e[14]!) * w,
    );
  }
  /** 回転・拡縮だけを掛けて正規化する */
  transformDirection(m: Matrix4): this {
    const e = m.elements;
    const { x, y, z } = this;
    return this.set(
      e[0]! * x + e[4]! * y + e[8]! * z,
      e[1]! * x + e[5]! * y + e[9]! * z,
      e[2]! * x + e[6]! * y + e[10]! * z,
    ).normalize();
  }
  setFromMatrixPosition(m: Matrix4): this {
    const e = m.elements;
    return this.set(e[12]!, e[13]!, e[14]!);
  }
  setFromMatrixScale(m: Matrix4): this {
    const e = m.elements;
    return this.set(
      Math.hypot(e[0]!, e[1]!, e[2]!),
      Math.hypot(e[4]!, e[5]!, e[6]!),
      Math.hypot(e[8]!, e[9]!, e[10]!),
    );
  }
  /** ワールド座標 → 正規化デバイス座標（-1..1） */
  project(camera: ProjectionSource): this {
    return this.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  }
  unproject(camera: ProjectionSource): this {
    return this.applyMatrix4(camera.projectionMatrixInverse).applyMatrix4(camera.matrixWorld);
  }
  toArray(): [number, number, number] {
    return [this.x, this.y, this.z];
  }
  fromArray(a: ArrayLike<number>, o = 0): this {
    return this.set(a[o]!, a[o + 1]!, a[o + 2]!);
  }
}

export type EulerOrder = 'XYZ' | 'YXZ' | 'ZXY' | 'ZYX' | 'YZX' | 'XZY';

/** 回転順つきのオイラー角（ラジアン）。Object3D に付いたものは変更を quaternion へ伝える */
export class Euler {
  private _x: number;
  private _y: number;
  private _z: number;
  private _order: EulerOrder;
  /** @internal */
  _onChange: (() => void) | null = null;

  constructor(x = 0, y = 0, z = 0, order: EulerOrder = 'XYZ') {
    this._x = x;
    this._y = y;
    this._z = z;
    this._order = order;
  }

  get x(): number {
    return this._x;
  }
  set x(v: number) {
    this._x = v;
    this._onChange?.();
  }
  get y(): number {
    return this._y;
  }
  set y(v: number) {
    this._y = v;
    this._onChange?.();
  }
  get z(): number {
    return this._z;
  }
  set z(v: number) {
    this._z = v;
    this._onChange?.();
  }
  get order(): EulerOrder {
    return this._order;
  }
  set order(v: EulerOrder) {
    this._order = v;
    this._onChange?.();
  }

  set(x: number, y: number, z: number, order: EulerOrder = this._order): this {
    this._x = x;
    this._y = y;
    this._z = z;
    this._order = order;
    this._onChange?.();
    return this;
  }
  copy(e: Euler): this {
    return this.set(e._x, e._y, e._z, e._order);
  }
  clone(): Euler {
    return new Euler(this._x, this._y, this._z, this._order);
  }
  setFromQuaternion(q: Quaternion, order: EulerOrder = this._order, notify = true): this {
    return this.setFromRotationMatrix(scratchMat.makeRotationFromQuaternion(q), order, notify);
  }
  setFromRotationMatrix(m: Matrix4, order: EulerOrder = this._order, notify = true): this {
    const e = m.elements;
    const m11 = e[0]!, m12 = e[4]!, m13 = e[8]!;
    const m21 = e[1]!, m22 = e[5]!, m23 = e[9]!;
    const m31 = e[2]!, m32 = e[6]!, m33 = e[10]!;
    const asin = (v: number): number => Math.asin(MathUtils.clamp(v, -1, 1));
    // ジンバルロックの近くでは 3 つ目の角を 0 に固定する
    const LOCK = 0.9999999;
    let x: number;
    let y: number;
    let z: number;
    switch (order) {
      case 'XYZ':
        y = asin(m13);
        if (Math.abs(m13) < LOCK) {
          x = Math.atan2(-m23, m33);
          z = Math.atan2(-m12, m11);
        } else {
          x = Math.atan2(m32, m22);
          z = 0;
        }
        break;
      case 'YXZ':
        x = asin(-m23);
        if (Math.abs(m23) < LOCK) {
          y = Math.atan2(m13, m33);
          z = Math.atan2(m21, m22);
        } else {
          y = Math.atan2(-m31, m11);
          z = 0;
        }
        break;
      case 'ZXY':
        x = asin(m32);
        if (Math.abs(m32) < LOCK) {
          y = Math.atan2(-m31, m33);
          z = Math.atan2(-m12, m22);
        } else {
          y = 0;
          z = Math.atan2(m21, m11);
        }
        break;
      case 'ZYX':
        y = asin(-m31);
        if (Math.abs(m31) < LOCK) {
          x = Math.atan2(m32, m33);
          z = Math.atan2(m21, m11);
        } else {
          x = 0;
          z = Math.atan2(-m12, m22);
        }
        break;
      case 'YZX':
        z = asin(m21);
        if (Math.abs(m21) < LOCK) {
          x = Math.atan2(-m23, m22);
          y = Math.atan2(-m31, m11);
        } else {
          x = 0;
          y = Math.atan2(m13, m33);
        }
        break;
      default:
        z = asin(-m12);
        if (Math.abs(m12) < LOCK) {
          x = Math.atan2(m32, m22);
          y = Math.atan2(m13, m11);
        } else {
          x = Math.atan2(-m23, m33);
          y = 0;
        }
    }
    this._x = x;
    this._y = y;
    this._z = z;
    this._order = order;
    if (notify) this._onChange?.();
    return this;
  }
}

/** 単位クォータニオン。Object3D に付いたものは変更を rotation へ伝える */
export class Quaternion {
  private _x: number;
  private _y: number;
  private _z: number;
  private _w: number;
  /** @internal */
  _onChange: (() => void) | null = null;

  constructor(x = 0, y = 0, z = 0, w = 1) {
    this._x = x;
    this._y = y;
    this._z = z;
    this._w = w;
  }

  get x(): number {
    return this._x;
  }
  set x(v: number) {
    this._x = v;
    this._onChange?.();
  }
  get y(): number {
    return this._y;
  }
  set y(v: number) {
    this._y = v;
    this._onChange?.();
  }
  get z(): number {
    return this._z;
  }
  set z(v: number) {
    this._z = v;
    this._onChange?.();
  }
  get w(): number {
    return this._w;
  }
  set w(v: number) {
    this._w = v;
    this._onChange?.();
  }

  set(x: number, y: number, z: number, w: number): this {
    return this.assign(x, y, z, w, true);
  }
  private assign(x: number, y: number, z: number, w: number, notify: boolean): this {
    this._x = x;
    this._y = y;
    this._z = z;
    this._w = w;
    if (notify) this._onChange?.();
    return this;
  }
  copy(q: Quaternion): this {
    return this.set(q._x, q._y, q._z, q._w);
  }
  clone(): Quaternion {
    return new Quaternion(this._x, this._y, this._z, this._w);
  }
  identity(): this {
    return this.set(0, 0, 0, 1);
  }
  dot(q: Quaternion): number {
    return this._x * q._x + this._y * q._y + this._z * q._z + this._w * q._w;
  }
  lengthSq(): number {
    return this.dot(this);
  }
  length(): number {
    return Math.sqrt(this.lengthSq());
  }
  normalize(): this {
    const l = this.length();
    if (l === 0) return this.set(0, 0, 0, 1);
    return this.set(this._x / l, this._y / l, this._z / l, this._w / l);
  }
  conjugate(): this {
    return this.set(-this._x, -this._y, -this._z, this._w);
  }
  invert(): this {
    return this.conjugate();
  }
  multiply(q: Quaternion): this {
    return this.multiplyQuaternions(this, q);
  }
  premultiply(q: Quaternion): this {
    return this.multiplyQuaternions(q, this);
  }
  multiplyQuaternions(a: Quaternion, b: Quaternion): this {
    const { _x: ax, _y: ay, _z: az, _w: aw } = a;
    const { _x: bx, _y: by, _z: bz, _w: bw } = b;
    return this.set(
      aw * bx + ax * bw + ay * bz - az * by,
      aw * by + ay * bw + az * bx - ax * bz,
      aw * bz + az * bw + ax * by - ay * bx,
      aw * bw - ax * bx - ay * by - az * bz,
    );
  }
  setFromAxisAngle(axis: Vector3, angle: number): this {
    const s = Math.sin(angle / 2);
    return this.set(axis.x * s, axis.y * s, axis.z * s, Math.cos(angle / 2));
  }
  setFromEuler(e: Euler, notify = true): this {
    const c1 = Math.cos(e.x / 2), s1 = Math.sin(e.x / 2);
    const c2 = Math.cos(e.y / 2), s2 = Math.sin(e.y / 2);
    const c3 = Math.cos(e.z / 2), s3 = Math.sin(e.z / 2);
    // 順序ごとに qA·qB·qC を展開すると、各項の後半の符号だけが変わる
    let sx = 1, sy = 1, sz = 1, sw = 1;
    switch (e.order) {
      case 'XYZ': sy = -1; sw = -1; break;
      case 'YXZ': sy = -1; sz = -1; break;
      case 'ZXY': sx = -1; sw = -1; break;
      case 'ZYX': sx = -1; sz = -1; break;
      case 'YZX': sz = -1; sw = -1; break;
      case 'XZY': sx = -1; sy = -1; break;
    }
    return this.assign(
      s1 * c2 * c3 + sx * c1 * s2 * s3,
      c1 * s2 * c3 + sy * s1 * c2 * s3,
      c1 * c2 * s3 + sz * s1 * s2 * c3,
      c1 * c2 * c3 + sw * s1 * s2 * s3,
      notify,
    );
  }
  /** 拡縮を含まない回転行列から求める */
  setFromRotationMatrix(m: Matrix4): this {
    const e = m.elements;
    const m11 = e[0]!, m12 = e[4]!, m13 = e[8]!;
    const m21 = e[1]!, m22 = e[5]!, m23 = e[9]!;
    const m31 = e[2]!, m32 = e[6]!, m33 = e[10]!;
    const tr = m11 + m22 + m33;
    if (tr > 0) {
      const s = 2 * Math.sqrt(tr + 1);
      return this.set((m32 - m23) / s, (m13 - m31) / s, (m21 - m12) / s, s / 4);
    }
    if (m11 > m22 && m11 > m33) {
      const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
      return this.set(s / 4, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s);
    }
    if (m22 > m33) {
      const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
      return this.set((m12 + m21) / s, s / 4, (m23 + m32) / s, (m13 - m31) / s);
    }
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    return this.set((m13 + m31) / s, (m23 + m32) / s, s / 4, (m21 - m12) / s);
  }
  /** 単位ベクトル from を to へ向ける最短の回転 */
  setFromUnitVectors(from: Vector3, to: Vector3): this {
    const r = from.dot(to) + 1;
    if (r < 1e-8) {
      // 正反対: from に垂直な任意の軸で半回転
      if (Math.abs(from.x) > Math.abs(from.z)) this.set(-from.y, from.x, 0, 0);
      else this.set(0, -from.z, from.y, 0);
      return this.normalize();
    }
    this.set(
      from.y * to.z - from.z * to.y,
      from.z * to.x - from.x * to.z,
      from.x * to.y - from.y * to.x,
      r,
    );
    return this.normalize();
  }
  slerp(q: Quaternion, t: number): this {
    if (t <= 0) return this;
    if (t >= 1) return this.copy(q);
    let { _x: bx, _y: by, _z: bz, _w: bw } = q;
    let cos = this.dot(q);
    if (cos < 0) {
      cos = -cos;
      bx = -bx;
      by = -by;
      bz = -bz;
      bw = -bw;
    }
    let ka = 1 - t;
    let kb = t;
    if (cos < 0.9995) {
      const th = Math.acos(cos);
      const sin = Math.sin(th);
      ka = Math.sin((1 - t) * th) / sin;
      kb = Math.sin(t * th) / sin;
    }
    return this.set(
      this._x * ka + bx * kb,
      this._y * ka + by * kb,
      this._z * ka + bz * kb,
      this._w * ka + bw * kb,
    ).normalize();
  }
  equals(q: Quaternion): boolean {
    return this._x === q._x && this._y === q._y && this._z === q._z && this._w === q._w;
  }
}

/** 4x4 行列（列優先） */
export class Matrix4 {
  readonly elements: number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  /** 引数は行優先（見た目どおりの並び） */
  set(
    n11: number, n12: number, n13: number, n14: number,
    n21: number, n22: number, n23: number, n24: number,
    n31: number, n32: number, n33: number, n34: number,
    n41: number, n42: number, n43: number, n44: number,
  ): this {
    const e = this.elements;
    e[0] = n11; e[4] = n12; e[8] = n13; e[12] = n14;
    e[1] = n21; e[5] = n22; e[9] = n23; e[13] = n24;
    e[2] = n31; e[6] = n32; e[10] = n33; e[14] = n34;
    e[3] = n41; e[7] = n42; e[11] = n43; e[15] = n44;
    return this;
  }
  identity(): this {
    return this.set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  }
  copy(m: Matrix4): this {
    const a = this.elements;
    const b = m.elements;
    for (let i = 0; i < 16; i++) a[i] = b[i]!;
    return this;
  }
  clone(): Matrix4 {
    return new Matrix4().copy(this);
  }
  equals(m: Matrix4): boolean {
    const a = this.elements;
    const b = m.elements;
    for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  multiply(m: Matrix4): this {
    return this.multiplyMatrices(this, m);
  }
  premultiply(m: Matrix4): this {
    return this.multiplyMatrices(m, this);
  }
  multiplyMatrices(a: Matrix4, b: Matrix4): this {
    const p = a.elements;
    const q = b.elements;
    const a0 = p[0]!, a1 = p[1]!, a2 = p[2]!, a3 = p[3]!;
    const a4 = p[4]!, a5 = p[5]!, a6 = p[6]!, a7 = p[7]!;
    const a8 = p[8]!, a9 = p[9]!, a10 = p[10]!, a11 = p[11]!;
    const a12 = p[12]!, a13 = p[13]!, a14 = p[14]!, a15 = p[15]!;
    const b0 = q[0]!, b1 = q[1]!, b2 = q[2]!, b3 = q[3]!;
    const b4 = q[4]!, b5 = q[5]!, b6 = q[6]!, b7 = q[7]!;
    const b8 = q[8]!, b9 = q[9]!, b10 = q[10]!, b11 = q[11]!;
    const b12 = q[12]!, b13 = q[13]!, b14 = q[14]!, b15 = q[15]!;
    const e = this.elements;
    e[0] = a0 * b0 + a4 * b1 + a8 * b2 + a12 * b3;
    e[1] = a1 * b0 + a5 * b1 + a9 * b2 + a13 * b3;
    e[2] = a2 * b0 + a6 * b1 + a10 * b2 + a14 * b3;
    e[3] = a3 * b0 + a7 * b1 + a11 * b2 + a15 * b3;
    e[4] = a0 * b4 + a4 * b5 + a8 * b6 + a12 * b7;
    e[5] = a1 * b4 + a5 * b5 + a9 * b6 + a13 * b7;
    e[6] = a2 * b4 + a6 * b5 + a10 * b6 + a14 * b7;
    e[7] = a3 * b4 + a7 * b5 + a11 * b6 + a15 * b7;
    e[8] = a0 * b8 + a4 * b9 + a8 * b10 + a12 * b11;
    e[9] = a1 * b8 + a5 * b9 + a9 * b10 + a13 * b11;
    e[10] = a2 * b8 + a6 * b9 + a10 * b10 + a14 * b11;
    e[11] = a3 * b8 + a7 * b9 + a11 * b10 + a15 * b11;
    e[12] = a0 * b12 + a4 * b13 + a8 * b14 + a12 * b15;
    e[13] = a1 * b12 + a5 * b13 + a9 * b14 + a13 * b15;
    e[14] = a2 * b12 + a6 * b13 + a10 * b14 + a14 * b15;
    e[15] = a3 * b12 + a7 * b13 + a11 * b14 + a15 * b15;
    return this;
  }
  determinant(): number {
    const e = this.elements;
    const s0 = e[0]! * e[5]! - e[1]! * e[4]!;
    const s1 = e[0]! * e[6]! - e[2]! * e[4]!;
    const s2 = e[0]! * e[7]! - e[3]! * e[4]!;
    const s3 = e[1]! * e[6]! - e[2]! * e[5]!;
    const s4 = e[1]! * e[7]! - e[3]! * e[5]!;
    const s5 = e[2]! * e[7]! - e[3]! * e[6]!;
    const c5 = e[10]! * e[15]! - e[11]! * e[14]!;
    const c4 = e[9]! * e[15]! - e[11]! * e[13]!;
    const c3 = e[9]! * e[14]! - e[10]! * e[13]!;
    const c2 = e[8]! * e[15]! - e[11]! * e[12]!;
    const c1 = e[8]! * e[14]! - e[10]! * e[12]!;
    const c0 = e[8]! * e[13]! - e[9]! * e[12]!;
    return s0 * c5 - s1 * c4 + s2 * c3 + s3 * c2 - s4 * c1 + s5 * c0;
  }
  /** 逆行列（特異なら零行列） */
  invert(): this {
    const e = this.elements;
    const a0 = e[0]!, a1 = e[1]!, a2 = e[2]!, a3 = e[3]!;
    const a4 = e[4]!, a5 = e[5]!, a6 = e[6]!, a7 = e[7]!;
    const a8 = e[8]!, a9 = e[9]!, a10 = e[10]!, a11 = e[11]!;
    const a12 = e[12]!, a13 = e[13]!, a14 = e[14]!, a15 = e[15]!;
    const s0 = a0 * a5 - a1 * a4, s1 = a0 * a6 - a2 * a4, s2 = a0 * a7 - a3 * a4;
    const s3 = a1 * a6 - a2 * a5, s4 = a1 * a7 - a3 * a5, s5 = a2 * a7 - a3 * a6;
    const c5 = a10 * a15 - a11 * a14, c4 = a9 * a15 - a11 * a13, c3 = a9 * a14 - a10 * a13;
    const c2 = a8 * a15 - a11 * a12, c1 = a8 * a14 - a10 * a12, c0 = a8 * a13 - a9 * a12;
    const det = s0 * c5 - s1 * c4 + s2 * c3 + s3 * c2 - s4 * c1 + s5 * c0;
    if (det === 0) {
      e.fill(0);
      return this;
    }
    const k = 1 / det;
    e[0] = (a5 * c5 - a6 * c4 + a7 * c3) * k;
    e[1] = (-a1 * c5 + a2 * c4 - a3 * c3) * k;
    e[2] = (a13 * s5 - a14 * s4 + a15 * s3) * k;
    e[3] = (-a9 * s5 + a10 * s4 - a11 * s3) * k;
    e[4] = (-a4 * c5 + a6 * c2 - a7 * c1) * k;
    e[5] = (a0 * c5 - a2 * c2 + a3 * c1) * k;
    e[6] = (-a12 * s5 + a14 * s2 - a15 * s1) * k;
    e[7] = (a8 * s5 - a10 * s2 + a11 * s1) * k;
    e[8] = (a4 * c4 - a5 * c2 + a7 * c0) * k;
    e[9] = (-a0 * c4 + a1 * c2 - a3 * c0) * k;
    e[10] = (a12 * s4 - a13 * s2 + a15 * s0) * k;
    e[11] = (-a8 * s4 + a9 * s2 - a11 * s0) * k;
    e[12] = (-a4 * c3 + a5 * c1 - a6 * c0) * k;
    e[13] = (a0 * c3 - a1 * c1 + a2 * c0) * k;
    e[14] = (-a12 * s3 + a13 * s1 - a14 * s0) * k;
    e[15] = (a8 * s3 - a9 * s1 + a10 * s0) * k;
    return this;
  }
  transpose(): this {
    const e = this.elements.slice();
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) this.elements[r * 4 + c] = e[c * 4 + r]!;
    return this;
  }
  compose(p: Vector3, q: Quaternion, s: Vector3): this {
    const { x, y, z, w } = q;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    return this.set(
      (1 - (yy + zz)) * s.x, (xy - wz) * s.y, (xz + wy) * s.z, p.x,
      (xy + wz) * s.x, (1 - (xx + zz)) * s.y, (yz - wx) * s.z, p.y,
      (xz - wy) * s.x, (yz + wx) * s.y, (1 - (xx + yy)) * s.z, p.z,
      0, 0, 0, 1,
    );
  }
  decompose(p: Vector3, q: Quaternion, s: Vector3): this {
    p.setFromMatrixPosition(this);
    s.setFromMatrixScale(this);
    // 鏡像は X の符号に寄せる
    if (this.determinant() < 0) s.x = -s.x;
    q.setFromRotationMatrix(scratchMat.extractScaled(this, s));
    return this;
  }
  private extractScaled(m: Matrix4, s: Vector3): this {
    const e = m.elements;
    const ix = 1 / s.x, iy = 1 / s.y, iz = 1 / s.z;
    return this.set(
      e[0]! * ix, e[4]! * iy, e[8]! * iz, 0,
      e[1]! * ix, e[5]! * iy, e[9]! * iz, 0,
      e[2]! * ix, e[6]! * iy, e[10]! * iz, 0,
      0, 0, 0, 1,
    );
  }
  extractRotation(m: Matrix4): this {
    return this.extractScaled(m, scratchVec.setFromMatrixScale(m));
  }
  makeTranslation(x: number, y: number, z: number): this {
    return this.set(1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1);
  }
  makeScale(x: number, y: number, z: number): this {
    return this.set(x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1);
  }
  makeRotationX(t: number): this {
    const c = Math.cos(t), s = Math.sin(t);
    return this.set(1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1);
  }
  makeRotationY(t: number): this {
    const c = Math.cos(t), s = Math.sin(t);
    return this.set(c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1);
  }
  makeRotationZ(t: number): this {
    const c = Math.cos(t), s = Math.sin(t);
    return this.set(c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  }
  makeRotationFromQuaternion(q: Quaternion): this {
    return this.compose(ZERO, q, ONE);
  }
  makeRotationFromEuler(e: Euler): this {
    return this.makeRotationFromQuaternion(scratchQuat.setFromEuler(e));
  }
  makeBasis(x: Vector3, y: Vector3, z: Vector3): this {
    return this.set(x.x, y.x, z.x, 0, x.y, y.y, z.y, 0, x.z, y.z, z.z, 0, 0, 0, 0, 1);
  }
  /** +Z が target → eye を向く回転行列（カメラは -Z が前） */
  lookAt(eye: Vector3, target: Vector3, up: Vector3): this {
    const z = new Vector3().subVectors(eye, target);
    if (z.lengthSq() === 0) z.z = 1;
    z.normalize();
    const x = new Vector3().crossVectors(up, z);
    if (x.lengthSq() === 0) {
      // up と視線が平行: わずかにずらして軸を決める
      if (Math.abs(up.z) === 1) z.x += 0.0001;
      else z.z += 0.0001;
      z.normalize();
      x.crossVectors(up, z);
    }
    x.normalize();
    return this.makeBasis(x, new Vector3().crossVectors(z, x), z);
  }
  /** クリップ空間の z は -1..1 */
  makePerspective(left: number, right: number, top: number, bottom: number, near: number, far: number): this {
    return this.set(
      (2 * near) / (right - left), 0, (right + left) / (right - left), 0,
      0, (2 * near) / (top - bottom), (top + bottom) / (top - bottom), 0,
      0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near),
      0, 0, -1, 0,
    );
  }
  makeOrthographic(left: number, right: number, top: number, bottom: number, near: number, far: number): this {
    const w = 1 / (right - left), h = 1 / (top - bottom), p = 1 / (far - near);
    return this.set(
      2 * w, 0, 0, -(right + left) * w,
      0, 2 * h, 0, -(top + bottom) * h,
      0, 0, -2 * p, -(far + near) * p,
      0, 0, 0, 1,
    );
  }
}

const ZERO = new Vector3();
const ONE = new Vector3(1, 1, 1);
const scratchVec = new Vector3();
const scratchQuat = new Quaternion();
const scratchMat = new Matrix4();

const srgbToLinear = (c: number): number => (c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export const linearToSrgb = (c: number): number => (c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

export type ColorRepresentation = Color | string | number;

/** 色。内部は線形空間、16 進・CSS 表記は sRGB として読み書きする */
export class Color {
  readonly isColor = true;
  r = 1;
  g = 1;
  b = 1;

  constructor(r?: ColorRepresentation, g?: number, b?: number) {
    if (r === undefined) return;
    if (typeof r === 'number' && g !== undefined && b !== undefined) this.setRGB(r, g, b);
    else this.set(r);
  }
  set(c: ColorRepresentation): this {
    if (c instanceof Color) return this.copy(c);
    if (typeof c === 'number') return this.setHex(c);
    return this.setStyle(c);
  }
  /** #rgb / #rrggbb だけを受ける */
  setStyle(css: string): this {
    let h = css.replace('#', '');
    if (h.length === 3) h = [...h].map((c) => c + c).join('');
    const n = /^[0-9a-f]{6}$/i.test(h) ? parseInt(h, 16) : NaN;
    if (Number.isNaN(n)) throw new Error(`色の表記を解釈できません: ${css}`);
    return this.setHex(n);
  }
  setHex(hex: number): this {
    return this.setRGB(
      srgbToLinear(((hex >> 16) & 255) / 255),
      srgbToLinear(((hex >> 8) & 255) / 255),
      srgbToLinear((hex & 255) / 255),
    );
  }
  setRGB(r: number, g: number, b: number): this {
    this.r = r;
    this.g = g;
    this.b = b;
    return this;
  }
  setScalar(s: number): this {
    return this.setRGB(s, s, s);
  }
  copy(c: Color): this {
    return this.setRGB(c.r, c.g, c.b);
  }
  clone(): Color {
    return new Color().copy(this);
  }
  getHex(): number {
    const q = (c: number): number => Math.round(MathUtils.clamp(linearToSrgb(c) * 255, 0, 255));
    return q(this.r) * 65536 + q(this.g) * 256 + q(this.b);
  }
  getHexString(): string {
    return this.getHex().toString(16).padStart(6, '0');
  }
  multiply(c: Color): this {
    return this.setRGB(this.r * c.r, this.g * c.g, this.b * c.b);
  }
  multiplyScalar(s: number): this {
    return this.setRGB(this.r * s, this.g * s, this.b * s);
  }
  lerp(c: Color, t: number): this {
    return this.lerpColors(this, c, t);
  }
  lerpColors(a: Color, b: Color, t: number): this {
    return this.setRGB(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
  }
  equals(c: Color): boolean {
    return this.r === c.r && this.g === c.g && this.b === c.b;
  }
}

/** 点とワールド行列を配れる木（Object3D）。循環 import を避けるための最小の形 */
interface BoxSource {
  updateWorldMatrix(parents: boolean, children: boolean): void;
  readonly matrixWorld: Matrix4;
  readonly children: readonly BoxSource[];
  readonly geometry?: {
    boundingBox: Box3 | null;
    computeBoundingBox(): void;
    attributes: { position?: { count: number } };
  };
}

export class Box3 {
  constructor(
    public min = new Vector3(Infinity, Infinity, Infinity),
    public max = new Vector3(-Infinity, -Infinity, -Infinity),
  ) {}

  set(min: Vector3, max: Vector3): this {
    this.min.copy(min);
    this.max.copy(max);
    return this;
  }
  makeEmpty(): this {
    this.min.setScalar(Infinity);
    this.max.setScalar(-Infinity);
    return this;
  }
  isEmpty(): boolean {
    return this.max.x < this.min.x || this.max.y < this.min.y || this.max.z < this.min.z;
  }
  copy(b: Box3): this {
    return this.set(b.min, b.max);
  }
  clone(): Box3 {
    return new Box3().copy(this);
  }
  expandByPoint(p: Vector3): this {
    this.min.min(p);
    this.max.max(p);
    return this;
  }
  expandByScalar(s: number): this {
    this.min.addScalar(-s);
    this.max.addScalar(s);
    return this;
  }
  union(b: Box3): this {
    this.min.min(b.min);
    this.max.max(b.max);
    return this;
  }
  containsPoint(p: Vector3): boolean {
    return (
      p.x >= this.min.x && p.x <= this.max.x &&
      p.y >= this.min.y && p.y <= this.max.y &&
      p.z >= this.min.z && p.z <= this.max.z
    );
  }
  intersectsBox(b: Box3): boolean {
    return (
      b.max.x >= this.min.x && b.min.x <= this.max.x &&
      b.max.y >= this.min.y && b.min.y <= this.max.y &&
      b.max.z >= this.min.z && b.min.z <= this.max.z
    );
  }
  getCenter(out: Vector3): Vector3 {
    return this.isEmpty() ? out.set(0, 0, 0) : out.addVectors(this.min, this.max).multiplyScalar(0.5);
  }
  getSize(out: Vector3): Vector3 {
    return this.isEmpty() ? out.set(0, 0, 0) : out.subVectors(this.max, this.min);
  }
  setFromCenterAndSize(center: Vector3, size: Vector3): this {
    const hx = size.x / 2, hy = size.y / 2, hz = size.z / 2;
    this.min.set(center.x - hx, center.y - hy, center.z - hz);
    this.max.set(center.x + hx, center.y + hy, center.z + hz);
    return this;
  }
  applyMatrix4(m: Matrix4): this {
    if (this.isEmpty()) return this;
    const { min, max } = this;
    const xs = [min.x, max.x], ys = [min.y, max.y], zs = [min.z, max.z];
    this.makeEmpty();
    const p = new Vector3();
    for (const x of xs) for (const y of ys) for (const z of zs) this.expandByPoint(p.set(x, y, z).applyMatrix4(m));
    return this;
  }
  /** 子孫の形状の外接箱（ワールド軸）。回転した部品は箱ごと回した外接箱で見積もる */
  setFromObject(root: BoxSource): this {
    this.makeEmpty();
    root.updateWorldMatrix(false, true);
    const visit = (o: BoxSource): void => {
      const g = o.geometry;
      if (g?.attributes.position) {
        if (!g.boundingBox) g.computeBoundingBox();
        this.union(g.boundingBox!.clone().applyMatrix4(o.matrixWorld));
      }
      for (const c of o.children) visit(c);
    };
    visit(root);
    return this;
  }
}

export class Sphere {
  constructor(
    public center = new Vector3(),
    public radius = -1,
  ) {}
  copy(s: Sphere): this {
    this.center.copy(s.center);
    this.radius = s.radius;
    return this;
  }
  clone(): Sphere {
    return new Sphere().copy(this);
  }
}

export class Ray {
  constructor(
    public origin = new Vector3(),
    public direction = new Vector3(0, 0, -1),
  ) {}

  set(origin: Vector3, direction: Vector3): this {
    this.origin.copy(origin);
    this.direction.copy(direction);
    return this;
  }
  copy(r: Ray): this {
    return this.set(r.origin, r.direction);
  }
  clone(): Ray {
    return new Ray().copy(this);
  }
  at(t: number, out: Vector3): Vector3 {
    return out.copy(this.origin).addScaledVector(this.direction, t);
  }
  applyMatrix4(m: Matrix4): this {
    this.origin.applyMatrix4(m);
    this.direction.transformDirection(m);
    return this;
  }
  /** 箱との最初の交点。始点が箱の中なら出ていく点。背後なら null */
  intersectBox(box: Box3, out: Vector3): Vector3 | null {
    let near = -Infinity;
    let far = Infinity;
    const o = this.origin;
    const d = this.direction;
    for (const k of ['x', 'y', 'z'] as const) {
      if (d[k] === 0) {
        if (o[k] < box.min[k] || o[k] > box.max[k]) return null;
        continue;
      }
      const inv = 1 / d[k];
      let t0 = (box.min[k] - o[k]) * inv;
      let t1 = (box.max[k] - o[k]) * inv;
      if (t0 > t1) [t0, t1] = [t1, t0];
      if (t0 > near) near = t0;
      if (t1 < far) far = t1;
      if (near > far) return null;
    }
    if (far < 0) return null;
    return this.at(near >= 0 ? near : far, out);
  }
  /** 三角形との交点。cullBack なら裏から当たったものを無視する */
  intersectTriangle(a: Vector3, b: Vector3, c: Vector3, cullBack: boolean, out: Vector3): Vector3 | null {
    const e1 = new Vector3().subVectors(b, a);
    const e2 = new Vector3().subVectors(c, a);
    const p = new Vector3().crossVectors(this.direction, e2);
    const det = e1.dot(p);
    if (cullBack ? det <= 1e-12 : Math.abs(det) <= 1e-12) return null;
    const s = new Vector3().subVectors(this.origin, a);
    const u = s.dot(p) / det;
    if (u < 0 || u > 1) return null;
    const q = s.cross(e1);
    const v = this.direction.dot(q) / det;
    if (v < 0 || u + v > 1) return null;
    const t = e2.dot(q) / det;
    return t < 0 ? null : this.at(t, out);
  }
}
