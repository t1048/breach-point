import { Constants } from '@babylonjs/core/Engines/constants';
import type { InternalTexture } from '@babylonjs/core/Materials/Textures/internalTexture';
import { Material as BMaterial } from '@babylonjs/core/Materials/material';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { Vector4 } from '@babylonjs/core/Maths/math.vector';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Scene as BScene } from '@babylonjs/core/scene';
import {
  AdditiveBlending,
  BackSide,
  DoubleSide,
  FrontSide,
  type Material,
  type MeshStandardMaterial,
  type PointsMaterial,
} from '../material';
import type { Texture } from '../texture';
import type { FrameBlock } from './FrameBlock';
import { DEPTH_SHADER, SURFACE_SHADER } from './shaders';
import type { TextureStore } from './TextureStore';

const TEXTURE_SLOTS = [
  ['map', 'MAP', 'mapSampler'],
  ['emissiveMap', 'EMISSIVEMAP', 'emissiveSampler'],
  ['bumpMap', 'BUMPMAP', 'bumpSampler'],
  ['roughnessMap', 'ROUGHNESSMAP', 'roughnessSampler'],
] as const;
const SHADOW_SAMPLERS = ['sunSampler', 'spotSampler0', 'spotSampler1', 'cubeSampler'] as const;

type AnyMaterial = Material & Partial<MeshStandardMaterial & PointsMaterial>;

function isLit(m: Material): boolean {
  return m.type === 'MeshStandardMaterial' || m.type === 'MeshLambertMaterial';
}

/** 表が反時計回りの形状をそのまま描く（Babylon.js の右手系の既定は逆） */
function applySide(m: BMaterial, side: Material['side'], cullFront: boolean): void {
  m.sideOrientation = BMaterial.CounterClockWiseSideOrientation;
  m.backFaceCulling = side !== DoubleSide;
  m.cullBackFaces = !cullFront;
}

/** シェーダの作り分けに効く性質。変わったら材質を作り直す */
export function surfaceKey(src: Material): string {
  const m = src as AnyMaterial;
  let key = `${src.type}|${src.side}|${src.version}`;
  for (const [prop] of TEXTURE_SLOTS) key += m[prop]?.image ? `|${m[prop].uuid}` : '|';
  return key;
}

/** シーン側の Material 1 つに対応する Babylon.js の材質。値は毎フレーム pull で写す */
export class SurfaceMaterial extends ShaderMaterial {
  readonly receivesShadow: boolean;
  private readonly baseColor = new Vector4(1, 1, 1, 1);
  private readonly surface = new Vector4(1, 0, 1, 1);
  private readonly emissiveColor = new Vector4(0, 0, 0, 1);
  private readonly uvTransform = new Vector4(1, 1, 0, 0);
  private readonly slots: { sampler: string; tex: Texture }[] = [];

  constructor(
    scene: BScene,
    private readonly src: Material,
    frame: FrameBlock,
    receiveShadow: boolean,
    private readonly textures: TextureStore,
  ) {
    const defines: string[] = [];
    const samplers: string[] = [];
    const slots: { sampler: string; tex: Texture }[] = [];
    const lit = isLit(src);
    const receives = lit && receiveShadow;
    if (lit) {
      defines.push('LIT');
      samplers.push('gridSampler');
    }
    if (src.type === 'MeshLambertMaterial') defines.push('NOSPECULAR');
    if (src.type === 'PointsMaterial') defines.push('POINTS');
    if (src.side === DoubleSide) defines.push('DOUBLESIDE');
    if (receives) {
      defines.push('RECEIVESHADOW');
      samplers.push(...SHADOW_SAMPLERS);
    }
    for (const [prop, define, sampler] of TEXTURE_SLOTS) {
      const tex = (src as AnyMaterial)[prop];
      if (!tex?.image) continue;
      defines.push(define);
      samplers.push(sampler);
      slots.push({ sampler, tex });
    }
    super(src.name || src.type, scene, SURFACE_SHADER, {
      attributes: ['position', 'normal', 'uv'],
      uniforms: ['world', 'viewProjection', 'uvTransform', 'baseColor', 'surface', 'emissive'],
      uniformBuffers: ['Frame'],
      samplers,
      defines,
      useClipPlane: false,
    });
    this.receivesShadow = receives;
    this.slots = slots;
    this.setUniformBuffer('Frame', frame.buffer);
    if (lit) this.setTexture('gridSampler', frame.gridTexture);
    this.setVector4('uvTransform', this.uvTransform);
    this.setVector4('baseColor', this.baseColor);
    this.setVector4('surface', this.surface);
    this.setVector4('emissive', this.emissiveColor);
    applySide(this, src.side, src.side === BackSide);
    if (src.type === 'PointsMaterial') this.pointsCloud = true;
    if (!src.depthTest) this.depthFunction = Constants.ALWAYS;
    this.pull();
    // 毎描画の define の組み立て直しを省く（作り分けは surfaceKey で管理している）
    this.freeze();
  }

  override needAlphaBlending(): boolean {
    return this.src.transparent;
  }
  override needAlphaBlendingForMesh(_mesh: AbstractMesh): boolean {
    return this.src.transparent;
  }

  /** シーン側の値を写す */
  pull(): void {
    const m = this.src as AnyMaterial;
    const c = m.color;
    if (c) this.baseColor.set(c.r, c.g, c.b, m.transparent ? m.opacity : 1);
    this.surface.set(m.roughness ?? 1, m.metalness ?? 0, m.bumpScale ?? 1, m.size ?? 1);
    const e = m.emissive;
    const k = m.emissiveIntensity ?? 0;
    this.emissiveColor.set(e ? e.r * k : 0, e ? e.g * k : 0, e ? e.b * k : 0, m.fog ? 1 : 0);
    if (m.map) this.uvTransform.set(m.map.repeat.x, m.map.repeat.y, m.map.offset.x, m.map.offset.y);
    this.alphaMode = m.blending === AdditiveBlending ? Constants.ALPHA_ADD : Constants.ALPHA_COMBINE;
    this.disableDepthWrite = !m.depthWrite;
    this.forceDepthWrite = m.transparent && m.depthWrite;
    this.zOffset = m.polygonOffset ? m.polygonOffsetFactor : 0;
    this.zOffsetUnits = m.polygonOffset ? m.polygonOffsetUnits : 0;
    for (const s of this.slots) {
      const gpu = this.textures.get(s.tex);
      if (gpu) this.setTexture(s.sampler, gpu);
    }
  }

  bindShadows(maps: Record<(typeof SHADOW_SAMPLERS)[number], InternalTexture>): void {
    if (!this.receivesShadow) return;
    for (const name of SHADOW_SAMPLERS) this.setInternalTexture(name, maps[name]);
  }
}

/** 影の深度用の材質。片面の物体は裏面だけを描き、表面のちらつき（自己影）を防ぐ */
export function createDepthMaterial(scene: BScene, doubleSided: boolean): ShaderMaterial {
  const m = new ShaderMaterial(doubleSided ? 'depth2' : 'depth', scene, DEPTH_SHADER, {
    attributes: ['position'],
    uniforms: ['world', 'viewProjection'],
    useClipPlane: false,
  });
  applySide(m, doubleSided ? DoubleSide : FrontSide, true);
  m.freeze();
  return m;
}
