import { Disposable } from './disposable';
import { Box3, Matrix4, Sphere, Vector3, nextUuid } from './math';

type IndexArray = Uint16Array | Uint32Array;

/** 頂点ごとの値の並び。中身を書き換えたら needsUpdate = true */
export class BufferAttribute<A extends Float32Array | IndexArray = Float32Array> {
  version = 0;

  constructor(
    public array: A,
    readonly itemSize: number,
  ) {}
  get count(): number {
    return this.array.length / this.itemSize;
  }
  set needsUpdate(v: boolean) {
    if (v) this.version++;
  }
  getX(i: number): number {
    return this.array[i * this.itemSize]!;
  }
  getY(i: number): number {
    return this.array[i * this.itemSize + 1]!;
  }
  getZ(i: number): number {
    return this.array[i * this.itemSize + 2]!;
  }
  setX(i: number, x: number): this {
    this.array[i * this.itemSize] = x;
    return this;
  }
  setY(i: number, y: number): this {
    this.array[i * this.itemSize + 1] = y;
    return this;
  }
  setZ(i: number, z: number): this {
    this.array[i * this.itemSize + 2] = z;
    return this;
  }
  setXY(i: number, x: number, y: number): this {
    return this.setX(i, x).setY(i, y);
  }
  setXYZ(i: number, x: number, y: number, z: number): this {
    return this.setX(i, x).setY(i, y).setZ(i, z);
  }
  clone(): BufferAttribute<A> {
    return new BufferAttribute(this.array.slice() as A, this.itemSize);
  }
}

export class Float32BufferAttribute extends BufferAttribute {
  constructor(array: ArrayLike<number>, itemSize: number) {
    super(new Float32Array(array), itemSize);
  }
}

export interface GeometryGroup {
  start: number;
  count: number;
  materialIndex?: number;
}

/** 使う頂点属性。position は形状を作った後なら必ずある */
export interface GeometryAttributes {
  position: BufferAttribute;
  normal: BufferAttribute;
  uv: BufferAttribute;
  color?: BufferAttribute;
}

const v = new Vector3();

/** 三角形の集まり。表は反時計回り */
export class BufferGeometry extends Disposable {
  readonly isBufferGeometry = true;
  readonly uuid = nextUuid();
  // 組み立て途中は欠けるが、利用側では常にそろっているものとして扱う（StaticBatcher だけが欠けを調べる）
  readonly attributes = {} as GeometryAttributes;
  index: BufferAttribute<IndexArray> | null = null;
  groups: GeometryGroup[] = [];
  boundingBox: Box3 | null = null;
  boundingSphere: Sphere | null = null;
  userData: Record<string, unknown> = {};
  /** 属性・インデックスの差し替え回数（描画側の差分検出用） */
  version = 0;

  setAttribute(name: keyof GeometryAttributes, attr: BufferAttribute): this {
    this.attributes[name] = attr;
    this.version++;
    return this;
  }
  getAttribute(name: keyof GeometryAttributes): BufferAttribute | undefined {
    return this.attributes[name];
  }
  setIndex(index: ArrayLike<number> | BufferAttribute<IndexArray> | null): this {
    if (index === null || index instanceof BufferAttribute) this.index = index;
    else {
      let max = 0;
      for (let i = 0; i < index.length; i++) if (index[i]! > max) max = index[i]!;
      this.index = new BufferAttribute<IndexArray>(max > 65534 ? new Uint32Array(index) : new Uint16Array(index), 1);
    }
    this.version++;
    return this;
  }
  addGroup(start: number, count: number, materialIndex = 0): void {
    this.groups.push({ start, count, materialIndex });
  }
  clearGroups(): void {
    this.groups = [];
  }

  applyMatrix4(m: Matrix4): this {
    const { position, normal } = this.attributes;
    if (position) {
      for (let i = 0; i < position.count; i++) {
        v.set(position.getX(i), position.getY(i), position.getZ(i)).applyMatrix4(m);
        position.setXYZ(i, v.x, v.y, v.z);
      }
      position.needsUpdate = true;
    }
    if (normal) {
      // 法線は逆転置で回す（不均一な拡縮でも面に垂直のまま）
      const n = new Matrix4().copy(m).invert().transpose();
      for (let i = 0; i < normal.count; i++) {
        v.set(normal.getX(i), normal.getY(i), normal.getZ(i)).transformDirection(n);
        normal.setXYZ(i, v.x, v.y, v.z);
      }
      normal.needsUpdate = true;
    }
    if (this.boundingBox) this.computeBoundingBox();
    if (this.boundingSphere) this.computeBoundingSphere();
    return this;
  }
  translate(x: number, y: number, z: number): this {
    return this.applyMatrix4(new Matrix4().makeTranslation(x, y, z));
  }
  scale(x: number, y: number, z: number): this {
    return this.applyMatrix4(new Matrix4().makeScale(x, y, z));
  }
  rotateX(a: number): this {
    return this.applyMatrix4(new Matrix4().makeRotationX(a));
  }
  rotateY(a: number): this {
    return this.applyMatrix4(new Matrix4().makeRotationY(a));
  }
  rotateZ(a: number): this {
    return this.applyMatrix4(new Matrix4().makeRotationZ(a));
  }

  computeBoundingBox(): void {
    const box = (this.boundingBox ??= new Box3()).makeEmpty();
    const p = this.attributes.position;
    if (!p) return;
    for (let i = 0; i < p.count; i++) box.expandByPoint(v.set(p.getX(i), p.getY(i), p.getZ(i)));
  }
  computeBoundingSphere(): void {
    const p = this.attributes.position;
    const s = (this.boundingSphere ??= new Sphere());
    if (!p || p.count === 0) {
      s.radius = -1;
      return;
    }
    const box = new Box3();
    for (let i = 0; i < p.count; i++) box.expandByPoint(v.set(p.getX(i), p.getY(i), p.getZ(i)));
    box.getCenter(s.center);
    let r2 = 0;
    for (let i = 0; i < p.count; i++) r2 = Math.max(r2, v.set(p.getX(i), p.getY(i), p.getZ(i)).distanceToSquared(s.center));
    s.radius = Math.sqrt(r2);
  }

  clone(): BufferGeometry {
    const g = new BufferGeometry();
    for (const k of Object.keys(this.attributes) as (keyof GeometryAttributes)[]) g.setAttribute(k, this.attributes[k]!.clone());
    if (this.index) g.setIndex(this.index.clone());
    g.groups = this.groups.map((x) => ({ ...x }));
    g.boundingBox = this.boundingBox?.clone() ?? null;
    g.boundingSphere = this.boundingSphere?.clone() ?? null;
    g.userData = { ...this.userData };
    return g;
  }
}

/** 同じ属性を持つ形状を 1 つにつなぐ。属性やインデックスの有無がそろわなければ null */
export function mergeGeometries(list: readonly BufferGeometry[]): BufferGeometry | null {
  const first = list[0];
  if (!first) return null;
  const names = (Object.keys(first.attributes) as (keyof GeometryAttributes)[]).sort();
  const indexed = first.index !== null;
  for (const g of list) {
    if ((g.index !== null) !== indexed) return null;
    if (Object.keys(g.attributes).sort().join() !== names.join()) return null;
  }
  const out = new BufferGeometry();
  for (const name of names) {
    const itemSize = first.attributes[name]!.itemSize;
    const merged = new Float32Array(list.reduce((n, g) => n + g.attributes[name]!.array.length, 0));
    let o = 0;
    for (const g of list) {
      const a = g.attributes[name]!;
      if (a.itemSize !== itemSize) return null;
      merged.set(a.array, o);
      o += a.array.length;
    }
    out.setAttribute(name, new BufferAttribute(merged, itemSize));
  }
  if (indexed) {
    const idx: number[] = [];
    let base = 0;
    for (const g of list) {
      const a = g.index!.array;
      for (let i = 0; i < a.length; i++) idx.push(a[i]! + base);
      base += g.attributes.position.count;
    }
    out.setIndex(idx);
  }
  return out;
}
