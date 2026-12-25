import { type Box3, Color, Euler, Matrix4, Quaternion, Vector3, nextUuid } from './math';
import type { Environment } from './environment';

let nextId = 1;
const scratchMat = new Matrix4();
const scratchQuat = new Quaternion();
const scratchPos = new Vector3();
const scratchTarget = new Vector3();
const scratchScale = new Vector3();

/** 描画する層のビット集合。カメラと物体で 1 つでも重なれば描く */
export class Layers {
  mask = 1;
  set(layer: number): void {
    this.mask = (1 << layer) >>> 0;
  }
  enable(layer: number): void {
    this.mask |= 1 << layer;
  }
  disable(layer: number): void {
    this.mask &= ~(1 << layer);
  }
  test(l: Layers): boolean {
    return (this.mask & l.mask) !== 0;
  }
  isEnabled(layer: number): boolean {
    return (this.mask & (1 << layer)) !== 0;
  }
}

/**
 * シーンの木の節点。位置・向き・拡縮と親子関係だけを持ち、描画エンジンを知らない。
 * 描画側（babylon/SceneView）が毎フレームこの木を読んで Babylon.js のメッシュへ写す。
 */
export class Object3D {
  readonly isObject3D = true;
  readonly id = nextId++;
  readonly uuid = nextUuid();
  name = '';
  parent: Object3D | null = null;
  readonly children: Object3D[] = [];
  readonly position = new Vector3();
  readonly rotation = new Euler();
  readonly quaternion = new Quaternion();
  readonly scale = new Vector3(1, 1, 1);
  readonly up = new Vector3(0, 1, 0);
  readonly matrix = new Matrix4();
  readonly matrixWorld = new Matrix4();
  /** false にするとローカル行列を自動で作り直さない（動かない部品用） */
  matrixAutoUpdate = true;
  matrixWorldNeedsUpdate = true;
  /** ワールド行列が変わるたびに増える（描画側の差分検出用） */
  matrixWorldVersion = 0;
  readonly layers = new Layers();
  visible = true;
  castShadow = false;
  receiveShadow = false;
  frustumCulled = true;
  // 利用側が自由に付ける目印（shared・noShadow など）
  userData: Record<string, unknown> = {};

  constructor() {
    this.rotation._onChange = () => this.quaternion.setFromEuler(this.rotation, false);
    this.quaternion._onChange = () => this.rotation.setFromQuaternion(this.quaternion, undefined, false);
  }

  add(...objects: Object3D[]): this {
    for (const o of objects) {
      if (o === this) continue;
      o.removeFromParent();
      o.parent = this;
      o.matrixWorldNeedsUpdate = true;
      this.children.push(o);
    }
    return this;
  }
  remove(...objects: Object3D[]): this {
    for (const o of objects) {
      const i = this.children.indexOf(o);
      if (i < 0) continue;
      this.children.splice(i, 1);
      o.parent = null;
      o.matrixWorldNeedsUpdate = true;
    }
    return this;
  }
  removeFromParent(): this {
    this.parent?.remove(this);
    return this;
  }
  clear(): this {
    return this.remove(...this.children);
  }
  /** ワールドでの見た目を保ったまま親を付け替える */
  attach(o: Object3D): this {
    this.updateWorldMatrix(true, false);
    o.updateWorldMatrix(true, false);
    const local = new Matrix4().copy(this.matrixWorld).invert().multiply(o.matrixWorld);
    this.add(o);
    local.decompose(o.position, o.quaternion, o.scale);
    o.updateWorldMatrix(false, true);
    return this;
  }

  traverse(fn: (o: Object3D) => void): void {
    fn(this);
    // 途中で子が外れても残りを飛ばさないよう写しを回す
    for (const c of this.children.slice()) c.traverse(fn);
  }
  traverseVisible(fn: (o: Object3D) => void): void {
    if (!this.visible) return;
    fn(this);
    for (const c of this.children) c.traverseVisible(fn);
  }
  traverseAncestors(fn: (o: Object3D) => void): void {
    for (let p = this.parent; p; p = p.parent) fn(p);
  }
  getObjectByName(name: string): Object3D | undefined {
    if (this.name === name) return this;
    for (const c of this.children) {
      const hit = c.getObjectByName(name);
      if (hit) return hit;
    }
    return undefined;
  }

  updateMatrix(): void {
    scratchMat.compose(this.position, this.quaternion, this.scale);
    if (scratchMat.equals(this.matrix)) return;
    this.matrix.copy(scratchMat);
    this.matrixWorldNeedsUpdate = true;
  }
  applyMatrix4(m: Matrix4): this {
    if (this.matrixAutoUpdate) this.updateMatrix();
    this.matrix.premultiply(m);
    this.matrix.decompose(this.position, this.quaternion, this.scale);
    this.matrixWorldNeedsUpdate = true;
    return this;
  }
  /** 自分だけのワールド行列を計算し直す（値が同じなら版は進めない） */
  private computeWorld(): void {
    if (this.parent) scratchMat.multiplyMatrices(this.parent.matrixWorld, this.matrix);
    else scratchMat.copy(this.matrix);
    if (scratchMat.equals(this.matrixWorld)) return;
    this.matrixWorld.copy(scratchMat);
    this.matrixWorldVersion++;
    this.onWorldMatrixChanged();
  }
  /** カメラが逆行列を作り直すための差し込み口 */
  protected onWorldMatrixChanged(): void {}

  /** 木を下りながらワールド行列を更新する。変わっていない枝は計算を省く */
  updateMatrixWorld(force = false): void {
    if (this.matrixAutoUpdate) this.updateMatrix();
    const dirty = force || this.matrixWorldNeedsUpdate;
    if (dirty) {
      this.computeWorld();
      this.matrixWorldNeedsUpdate = false;
    }
    for (const c of this.children) c.updateMatrixWorld(dirty);
  }
  /**
   * 今すぐ正しいワールド行列が要るときに使う（親をさかのぼって計算する）。
   * matrixWorldNeedsUpdate は下ろさない。下ろすと、まだ更新していない子へ次の updateMatrixWorld が伝わらない。
   */
  updateWorldMatrix(parents: boolean, children: boolean): void {
    if (parents) this.parent?.updateWorldMatrix(true, false);
    if (this.matrixAutoUpdate) this.updateMatrix();
    this.computeWorld();
    if (children) for (const c of this.children) c.updateWorldMatrix(false, true);
  }

  getWorldPosition(out: Vector3): Vector3 {
    this.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(this.matrixWorld);
  }
  getWorldQuaternion(out: Quaternion): Quaternion {
    this.updateWorldMatrix(true, false);
    this.matrixWorld.decompose(scratchPos, out, scratchScale);
    return out;
  }
  getWorldScale(out: Vector3): Vector3 {
    this.updateWorldMatrix(true, false);
    this.matrixWorld.decompose(scratchPos, scratchQuat, out);
    return out;
  }
  /** ローカル +Z のワールド方向（カメラは -Z。Camera 側で反転する） */
  getWorldDirection(out: Vector3): Vector3 {
    this.updateWorldMatrix(true, false);
    const e = this.matrixWorld.elements;
    return out.set(e[8]!, e[9]!, e[10]!).normalize();
  }
  localToWorld(v: Vector3): Vector3 {
    this.updateWorldMatrix(true, false);
    return v.applyMatrix4(this.matrixWorld);
  }
  worldToLocal(v: Vector3): Vector3 {
    this.updateWorldMatrix(true, false);
    return v.applyMatrix4(new Matrix4().copy(this.matrixWorld).invert());
  }

  /** カメラと光源は -Z を、それ以外は +Z を向けるか */
  protected get facesNegativeZ(): boolean {
    return false;
  }
  lookAt(x: Vector3 | number, y = 0, z = 0): void {
    if (typeof x === 'number') scratchTarget.set(x, y, z);
    else scratchTarget.copy(x);
    this.updateWorldMatrix(true, false);
    scratchPos.setFromMatrixPosition(this.matrixWorld);
    if (this.facesNegativeZ) scratchMat.lookAt(scratchPos, scratchTarget, this.up);
    else scratchMat.lookAt(scratchTarget, scratchPos, this.up);
    this.quaternion.setFromRotationMatrix(scratchMat);
    if (this.parent) {
      const parentRot = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(this.parent.matrixWorld));
      this.quaternion.premultiply(parentRot.invert());
    }
  }

  private rotateLocal(axis: Vector3, angle: number): this {
    this.quaternion.multiply(scratchQuat.setFromAxisAngle(axis, angle));
    return this;
  }
  rotateX(a: number): this {
    return this.rotateLocal(AXIS_X, a);
  }
  rotateY(a: number): this {
    return this.rotateLocal(AXIS_Y, a);
  }
  rotateZ(a: number): this {
    return this.rotateLocal(AXIS_Z, a);
  }
}

const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);
const AXIS_Z = new Vector3(0, 0, 1);

export class Group extends Object3D {
  readonly isGroup = true;
}

/** 距離に比例して濃くなる霧 */
export class Fog {
  color: Color;
  constructor(
    color: Color | number,
    public near = 1,
    public far = 1000,
  ) {
    this.color = new Color(color);
  }
}

/** 距離の 2 乗で指数的に濃くなる霧 */
export class FogExp2 {
  color: Color;
  constructor(
    color: Color | number,
    public density = 0.00025,
  ) {
    this.color = new Color(color);
  }
}

export class Scene extends Object3D {
  readonly isScene = true;
  background: Color | null = null;
  /** 屋内の範囲。outdoor の光源はこの中では弱くなる */
  shelter: Box3 | null = null;
  fog: Fog | FogExp2 | null = null;
  /** 環境光。environment.ts の createStudioEnvironment で作る */
  environment: Environment | null = null;
  environmentIntensity = 1;
}
