import { Disposable } from './disposable';
import { Color, nextUuid, type ColorRepresentation } from './math';
import type { Texture } from './texture';

export const FrontSide = 0;
export const BackSide = 1;
export const DoubleSide = 2;
export type Side = typeof FrontSide | typeof BackSide | typeof DoubleSide;

export const NormalBlending = 'normal';
export const AdditiveBlending = 'additive';
export type Blending = typeof NormalBlending | typeof AdditiveBlending;

export interface MaterialParameters {
  name?: string;
  side?: Side;
  transparent?: boolean;
  opacity?: number;
  blending?: Blending;
  depthWrite?: boolean;
  depthTest?: boolean;
  vertexColors?: boolean;
  fog?: boolean;
  /** 深度をずらして、壁に貼った絵のちらつきを防ぐ */
  polygonOffset?: boolean;
  polygonOffsetFactor?: number;
  polygonOffsetUnits?: number;
}

/** 見た目の指定。どう描くかは描画側（babylon/surfaceShader）が決める */
export class Material extends Disposable {
  readonly isMaterial = true;
  readonly uuid = nextUuid();
  readonly type: string = 'Material';
  name = '';
  side: Side = FrontSide;
  transparent = false;
  opacity = 1;
  blending: Blending = NormalBlending;
  depthWrite = true;
  depthTest = true;
  vertexColors = false;
  fog = true;
  polygonOffset = false;
  polygonOffsetFactor = 0;
  polygonOffsetUnits = 0;
  userData: Record<string, unknown> = {};
  /** テクスチャの有無や両面指定などを後から変えたときに進める */
  version = 0;

  set needsUpdate(v: boolean) {
    if (v) this.version++;
  }

  /** 派生クラスのフィールド初期化の後に呼ぶ（初期値で上書きされないように） */
  protected assign(params: object | undefined): void {
    if (!params) return;
    const self = this as unknown as Record<string, unknown>;
    for (const [k, value] of Object.entries(params)) {
      if (value === undefined) continue;
      if (self[k] instanceof Color) (self[k] as Color).set(value as ColorRepresentation);
      else self[k] = value;
    }
  }
  clone(): this {
    const m = new (this.constructor as new () => this)();
    const from = this as unknown as Record<string, unknown>;
    const to = m as unknown as Record<string, unknown>;
    for (const k of Object.keys(this)) {
      if (k === 'uuid' || k === 'version' || k === 'listeners') continue;
      const value = from[k];
      if (value instanceof Color) to[k] = value.clone();
      else if (k === 'userData') to[k] = { ...(value as object) };
      else to[k] = value;
    }
    return m;
  }
}

export interface MeshBasicMaterialParameters extends MaterialParameters {
  color?: ColorRepresentation;
  map?: Texture | null;
}

/** 光の影響を受けない単色・絵 */
export class MeshBasicMaterial extends Material {
  readonly isMeshBasicMaterial = true;
  override readonly type: string = 'MeshBasicMaterial';
  color = new Color(0xffffff);
  map: Texture | null = null;

  constructor(params?: MeshBasicMaterialParameters) {
    super();
    this.assign(params);
  }
}

export interface MeshStandardMaterialParameters extends MaterialParameters {
  color?: ColorRepresentation;
  map?: Texture | null;
  roughness?: number;
  metalness?: number;
  emissive?: ColorRepresentation;
  emissiveIntensity?: number;
  emissiveMap?: Texture | null;
  bumpMap?: Texture | null;
  bumpScale?: number;
  roughnessMap?: Texture | null;
}

/** 粗さ・金属度で表す物理ベースの材質 */
export class MeshStandardMaterial extends Material {
  readonly isMeshStandardMaterial = true;
  override readonly type: string = 'MeshStandardMaterial';
  color = new Color(0xffffff);
  map: Texture | null = null;
  roughness = 1;
  metalness = 0;
  emissive = new Color(0x000000);
  emissiveIntensity = 1;
  emissiveMap: Texture | null = null;
  bumpMap: Texture | null = null;
  bumpScale = 1;
  roughnessMap: Texture | null = null;

  constructor(params?: MeshStandardMaterialParameters) {
    super();
    this.assign(params);
  }
}

/** 艶の無い材質 */
export class MeshLambertMaterial extends Material {
  readonly isMeshLambertMaterial = true;
  override readonly type: string = 'MeshLambertMaterial';
  color = new Color(0xffffff);
  map: Texture | null = null;

  constructor(params?: MeshBasicMaterialParameters) {
    super();
    this.assign(params);
  }
}

export interface SpriteMaterialParameters extends MeshBasicMaterialParameters {}

/** 常にカメラを向く板の材質 */
export class SpriteMaterial extends Material {
  readonly isSpriteMaterial = true;
  override readonly type: string = 'SpriteMaterial';
  color = new Color(0xffffff);
  map: Texture | null = null;
  /** 画面内での回転（ラジアン） */
  rotation = 0;

  constructor(params?: SpriteMaterialParameters) {
    super();
    this.transparent = true;
    this.assign(params);
  }
}

export interface PointsMaterialParameters extends MeshBasicMaterialParameters {
  size?: number;
}

/** 点群の材質。size はワールドの大きさ（m） */
export class PointsMaterial extends Material {
  readonly isPointsMaterial = true;
  override readonly type: string = 'PointsMaterial';
  color = new Color(0xffffff);
  map: Texture | null = null;
  size = 1;

  constructor(params?: PointsMaterialParameters) {
    super();
    this.assign(params);
  }
}
