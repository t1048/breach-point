import { Constants } from '@babylonjs/core/Engines/constants';
import { Matrix as BMatrix } from '@babylonjs/core/Maths/math.vector';
import { Plane } from '@babylonjs/core/Maths/math.plane';
import { Frustum } from '@babylonjs/core/Maths/math.frustum';
import type { InternalTexture } from '@babylonjs/core/Materials/Textures/internalTexture';
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture';
import type { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import type { Mesh as BMesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene as BScene } from '@babylonjs/core/scene';
import { DirectionalLight, PointLight, SpotLight, type Light } from '../light';
import { Matrix4, Vector3 } from '../math';
import { MAX_SPOT_SHADOWS } from './surfaceShader';

export interface PlanarShadow<L extends DirectionalLight | SpotLight> {
  light: L;
  /** ワールド → 影の画面。地図を描いた時点の行列（描き直すまで固定） */
  matrix: Matrix4;
  map: InternalTexture;
}
export interface CubeShadow {
  light: PointLight;
  position: Vector3;
  near: number;
  far: number;
  map: InternalTexture;
}
export interface ShadowSet {
  sun: PlanarShadow<DirectionalLight> | null;
  room: CubeShadow | null;
  spots: PlanarShadow<SpotLight>[];
}

/** 影を落とすメッシュと、それを描く深度用の材質 */
export interface ShadowCaster {
  mesh: BMesh;
  material: ShaderMaterial;
}

interface MapEntry {
  rtt: RenderTargetTexture;
  size: number;
  drawn: boolean;
  matrix: Matrix4;
  position: Vector3;
  near: number;
  far: number;
  release: () => void;
}

// GL の立方体マップの面の順（+x, -x, +y, -y, +z, -z）と、各面の上方向
const CUBE_FACES: readonly [dir: Vector3, up: Vector3][] = [
  [new Vector3(1, 0, 0), new Vector3(0, -1, 0)],
  [new Vector3(-1, 0, 0), new Vector3(0, -1, 0)],
  [new Vector3(0, 1, 0), new Vector3(0, 0, 1)],
  [new Vector3(0, -1, 0), new Vector3(0, 0, -1)],
  [new Vector3(0, 0, 1), new Vector3(0, -1, 0)],
  [new Vector3(0, 0, -1), new Vector3(0, -1, 0)],
];

const eye = new Vector3();
const target = new Vector3();
const UP = new Vector3(0, 1, 0);

function viewMatrix(from: Vector3, to: Vector3, up: Vector3, out: Matrix4): Matrix4 {
  const rot = new Matrix4().lookAt(from, to, up);
  const e = rot.elements;
  e[12] = from.x;
  e[13] = from.y;
  e[14] = from.z;
  return out.copy(rot).invert();
}

/** 光源ごとの深度の地図。光源の shadow.needsUpdate（または autoUpdate）が立ったときだけ描き直す */
export class ShadowMaps {
  private readonly maps = new Map<Light, MapEntry>();
  private readonly dummy2d: RenderTargetTexture;
  private readonly dummyCube: RenderTargetTexture;
  private readonly planes = Array.from({ length: 6 }, () => new Plane(0, 0, 0, 0));
  private casters: readonly ShadowCaster[] = [];

  constructor(private readonly scene: BScene) {
    // 影の無い場面でも、シェーダの影の入力には型の合うものを挿しておく
    this.dummy2d = this.createMap(1, false);
    this.dummyCube = this.createMap(1, true);
  }

  private createMap(size: number, cube: boolean): RenderTargetTexture {
    const rtt = new RenderTargetTexture('shadow', size, this.scene, {
      generateMipMaps: false,
      generateDepthBuffer: true,
      isCube: cube,
      type: Constants.TEXTURETYPE_UNSIGNED_BYTE,
      format: Constants.TEXTUREFORMAT_R,
    });
    rtt.createDepthStencilTexture(Constants.LEQUAL, true, false, 1, Constants.TEXTUREFORMAT_DEPTH32_FLOAT);
    rtt.renderParticles = false;
    rtt.renderSprites = false;
    rtt.ignoreCameraViewport = true;
    rtt.renderList = [];
    return rtt;
  }

  private entryFor(light: DirectionalLight | SpotLight | PointLight): MapEntry {
    const size = light.shadow.mapSize.x;
    let e = this.maps.get(light);
    if (e && e.size === size) return e;
    e?.release();
    const cube = light instanceof PointLight;
    const rtt = this.createMap(size, cube);
    const entry: MapEntry = {
      rtt,
      size,
      drawn: false,
      matrix: new Matrix4(),
      position: new Vector3(),
      near: 0,
      far: 1,
      release: () => rtt.dispose(),
    };
    const view = new Matrix4();
    const proj = new Matrix4();
    const bView = new BMatrix();
    const bProj = new BMatrix();
    rtt.onBeforeRenderObservable.add((face) => {
      if (cube) {
        const [d, up] = CUBE_FACES[face]!;
        viewMatrix(entry.position, target.copy(entry.position).add(d), up, view);
        proj.makePerspective(-entry.near, entry.near, entry.near, -entry.near, entry.near, entry.far);
      } else {
        view.identity();
        proj.copy(entry.matrix);
      }
      BMatrix.FromArrayToRef(view.elements, 0, bView);
      BMatrix.FromArrayToRef(proj.elements, 0, bProj);
      this.scene.setTransformMatrix(bView, bProj);
      Frustum.GetPlanesToRef(this.scene.getTransformMatrix(), this.planes);
    });
    rtt.getCustomRenderList = (face) => {
      const pass = rtt.renderPassIds[face] ?? rtt.renderPassId;
      const list: BMesh[] = [];
      for (const c of this.casters) {
        if (!c.mesh.alwaysSelectAsActiveMesh && !c.mesh.isInFrustum(this.planes)) continue;
        if (c.mesh.getMaterialForRenderPass(pass) !== c.material) c.mesh.setMaterialForRenderPass(pass, c.material);
        list.push(c.mesh);
      }
      return list;
    };
    e = entry;
    this.maps.set(light, e);
    return e;
  }

  /** 光源の今の位置から影の行列を作る */
  private aim(light: DirectionalLight | SpotLight | PointLight, e: MapEntry): void {
    eye.setFromMatrixPosition(light.matrixWorld);
    const cam = light.shadow.camera;
    e.position.copy(eye);
    e.near = cam.near;
    e.far = !(light instanceof DirectionalLight) && light.distance > 0 ? light.distance : cam.far;
    if (light instanceof PointLight) return;
    target.setFromMatrixPosition(light.target.matrixWorld);
    const proj = new Matrix4();
    if (light instanceof SpotLight) {
      const h = e.near * Math.tan(light.angle);
      proj.makePerspective(-h, h, h, -h, e.near, e.far);
    } else {
      const c = light.shadow.camera;
      proj.makeOrthographic(c.left, c.right, c.top, c.bottom, c.near, c.far);
    }
    viewMatrix(eye, target, UP, e.matrix).premultiply(proj);
  }

  /** 必要な地図を描き直し、このフレームで使う影の一覧を返す */
  update(lights: readonly Light[], casters: readonly ShadowCaster[], enabled: boolean): ShadowSet {
    const set: ShadowSet = { sun: null, room: null, spots: [] };
    if (!enabled) return set;
    this.casters = casters;
    for (const l of lights) {
      if (!l.castShadow || l.intensity <= 0) continue;
      const planar = l instanceof DirectionalLight || l instanceof SpotLight;
      if (!planar && !(l instanceof PointLight)) continue;
      if (l instanceof DirectionalLight && set.sun) continue;
      if (l instanceof PointLight && set.room) continue;
      if (l instanceof SpotLight && set.spots.length >= MAX_SPOT_SHADOWS) continue;
      const e = this.entryFor(l);
      if (!e.drawn || l.shadow.autoUpdate || l.shadow.needsUpdate) {
        l.shadow.needsUpdate = false;
        e.drawn = true;
        this.aim(l, e);
        e.rtt.render();
      }
      const map = e.rtt.depthStencilTexture!;
      if (l instanceof DirectionalLight) set.sun = { light: l, matrix: e.matrix, map };
      else if (l instanceof SpotLight) set.spots.push({ light: l, matrix: e.matrix, map });
      else set.room = { light: l, position: e.position, near: e.near, far: e.far, map };
    }
    this.casters = [];
    return set;
  }

  /** シェーダの影の入力 4 つ（使わないものはダミー） */
  bindings(set: ShadowSet): Record<'sunSampler' | 'spotSampler0' | 'spotSampler1' | 'cubeSampler', InternalTexture> {
    const flat = this.dummy2d.depthStencilTexture!;
    return {
      sunSampler: set.sun?.map ?? flat,
      spotSampler0: set.spots[0]?.map ?? flat,
      spotSampler1: set.spots[1]?.map ?? flat,
      cubeSampler: set.room?.map ?? this.dummyCube.depthStencilTexture!,
    };
  }

  /** 描画コンテキストが作り直されたとき、全部描き直させる */
  invalidate(): void {
    for (const e of this.maps.values()) e.drawn = false;
  }
  dispose(): void {
    for (const e of this.maps.values()) e.release();
    this.maps.clear();
    this.dummy2d.dispose();
    this.dummyCube.dispose();
  }
}
