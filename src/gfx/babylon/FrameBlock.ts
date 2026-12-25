import { Constants } from '@babylonjs/core/Engines/constants';
import type { Engine } from '@babylonjs/core/Engines/engine';
import { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import type { Camera } from '../camera';
import type { DirectionalLight, HemisphereLight, Light, PointLight, SpotLight } from '../light';
import { GRID_TEX_H, GRID_TEX_W, GRID_X, GRID_Y, LightGrid, supportsLightGrid } from '../lightGrid';
import { Vector3, linearToSrgb } from '../math';
import { Fog, type Scene } from '../object3d';
import { LIGHT_DIRECTIONAL, LIGHT_POINT, LIGHT_SPOT, MAX_LIGHTS, MAX_SPOT_SHADOWS } from './surfaceShader';
import type { ShadowSet } from './ShadowMaps';

const SLOT_NONE = -1;
const SLOT_SUN = 0;
const SLOT_ROOM = 1;
const SLOT_SPOT = 2;

/** 届く範囲が限られた光源がこれより多いときだけ仕分ける（少なければ全部回すほうが速い） */
const GRID_MIN_LIGHTS = 6;

const pos = new Vector3();
const dir = new Vector3();

/** updateArray の型は number[] だが、実体は長さと添字だけを使う */
const asNumbers = (a: Float32Array): number[] => a as unknown as number[];

/** 1 回の描画で全物体が共有する値（カメラ・霧・全ライト・影の行列）を 1 つの uniform block で送る */
export class FrameBlock {
  readonly buffer: UniformBuffer;
  /** 光源の仕分け表。物体のシェーダが gridSampler で引く */
  readonly gridTexture: RawTexture;
  /** false なら仕分けずに全光源を回す（見比べ用） */
  gridEnabled = true;
  /** 直近の描画で点いていた光源の数・仕分けた数 */
  lightCount = 0;
  griddedCount = 0;
  private readonly grid = new LightGrid();
  private readonly near: Light[] = [];
  private readonly ambient = new Float32Array(6 * 4);
  private readonly lightPos = new Float32Array(MAX_LIGHTS * 4);
  private readonly lightColor = new Float32Array(MAX_LIGHTS * 4);
  private readonly lightCone = new Float32Array(MAX_LIGHTS * 4);
  private readonly lightParam = new Float32Array(MAX_LIGHTS * 4);
  private readonly sunMatrix = new Float32Array(16);
  private readonly spotMatrix = new Float32Array(MAX_SPOT_SHADOWS * 16);
  private readonly spotShadow = new Float32Array(MAX_SPOT_SHADOWS * 4);

  constructor(engine: Engine) {
    // 並びは surfaceShader の Frame と同じにする
    const b = new UniformBuffer(engine, undefined, true, 'Frame');
    b.addUniform('ambient', 4, 6);
    for (const n of ['hemiSky', 'hemiGround', 'cameraPos', 'cameraDir', 'fogColor', 'fogRange', 'counts', 'gridScale', 'shelterMin', 'shelterMax']) b.addUniform(n, 4);
    for (const n of ['lightPos', 'lightColor', 'lightCone', 'lightParam']) b.addUniform(n, 4, MAX_LIGHTS);
    b.addUniform('sunMatrix', 16);
    b.addUniform('spotMatrix', 16, MAX_SPOT_SHADOWS);
    b.addUniform('sunShadow', 4);
    b.addUniform('spotShadow', 4, MAX_SPOT_SHADOWS);
    for (const n of ['cubeShadow', 'cubePos', 'cubeRange']) b.addUniform(n, 4);
    b.create();
    this.buffer = b;
    this.gridTexture = new RawTexture(
      this.grid.data,
      GRID_TEX_W,
      GRID_TEX_H,
      Constants.TEXTUREFORMAT_RGBA,
      engine,
      false,
      false,
      Constants.TEXTURE_NEAREST_SAMPLINGMODE,
    );
  }

  /** direct = 画面へ直接描く（トーンマップをシェーダ側で掛ける） */
  update(
    scene: Scene,
    camera: Camera,
    lights: readonly Light[],
    shadows: ShadowSet,
    view: { direct: boolean; exposure: number; targetWidth: number; targetHeight: number },
  ): void {
    const b = this.buffer;
    this.ambient.fill(0);
    if (scene.environment) {
      scene.environment.ambient.forEach((v, i) => this.ambient.fill(v * scene.environmentIntensity, i * 4, i * 4 + 3));
    }
    b.updateArray('ambient', asNumbers(this.ambient));

    let n = 0;
    const sky = [0, 0, 0];
    const ground = [0, 0, 0];
    for (const l of lights) {
      if ((l as HemisphereLight).isHemisphereLight) {
        const g = (l as HemisphereLight).groundColor;
        sky[0]! += l.color.r * l.intensity;
        sky[1]! += l.color.g * l.intensity;
        sky[2]! += l.color.b * l.intensity;
        ground[0]! += g.r * l.intensity;
        ground[1]! += g.g * l.intensity;
        ground[2]! += g.b * l.intensity;
        continue;
      }
      // 消えている光源は数に入れない
      if (l.intensity <= 0) continue;
      // 平行光と「無限に届く」光源は仕分けられないので先に並べる
      if ((l as PointLight).distance > 0) this.near.push(l);
      else if (n < MAX_LIGHTS) this.writeLight(n++, l, shadows);
    }
    const wide = n;
    const useGrid = this.gridEnabled && this.near.length > GRID_MIN_LIGHTS && supportsLightGrid(camera);
    if (useGrid) this.grid.begin(camera);
    for (const l of this.near) {
      if (n >= MAX_LIGHTS) break;
      if (useGrid) this.placeInGrid(n, l);
      this.writeLight(n++, l, shadows);
    }
    this.near.length = 0;
    this.lightCount = n;
    this.griddedCount = useGrid ? n - wide : 0;
    if (useGrid) this.gridTexture.update(this.grid.data);
    b.updateFloat4('hemiSky', sky[0]!, sky[1]!, sky[2]!, 0);
    b.updateFloat4('hemiGround', ground[0]!, ground[1]!, ground[2]!, 0);

    pos.setFromMatrixPosition(camera.matrixWorld);
    camera.getWorldDirection(dir);
    b.updateFloat4('cameraPos', pos.x, pos.y, pos.z, view.exposure);
    b.updateFloat4('cameraDir', dir.x, dir.y, dir.z, view.direct ? 1 : 0);
    const fog = scene.fog;
    if (!fog) b.updateFloat4('fogColor', 0, 0, 0, 0);
    else {
      const linear = fog instanceof Fog;
      // 画面へ直接描くときは sRGB にした後で霧を混ぜるので、霧の色も sRGB で渡す
      const enc = view.direct ? linearToSrgb : (c: number): number => c;
      b.updateFloat4('fogColor', enc(fog.color.r), enc(fog.color.g), enc(fog.color.b), linear ? 1 : 2);
      if (linear) b.updateFloat4('fogRange', fog.near, fog.far, 0, 0);
      else b.updateFloat4('fogRange', 0, 0, fog.density, 0);
    }
    b.updateFloat4('counts', n, view.targetHeight / 2, wide, useGrid ? 1 : 0);
    b.updateFloat4('gridScale', GRID_X / view.targetWidth, GRID_Y / view.targetHeight, 0, 0);
    const sh = scene.shelter;
    if (sh) {
      b.updateFloat4('shelterMin', sh.min.x, sh.min.y, sh.min.z, 1);
      b.updateFloat4('shelterMax', sh.max.x, sh.max.y, sh.max.z, 0);
    } else b.updateFloat4('shelterMin', 0, 0, 0, 0);
    b.updateArray('lightPos', asNumbers(this.lightPos));
    b.updateArray('lightColor', asNumbers(this.lightColor));
    b.updateArray('lightCone', asNumbers(this.lightCone));
    b.updateArray('lightParam', asNumbers(this.lightParam));

    this.writeShadows(shadows);
    b.update();
  }

  /** 光源が届く範囲を球で囲んで表へ登録する。円錐は球を先へずらして小さく囲む */
  private placeInGrid(i: number, l: Light): void {
    pos.setFromMatrixPosition(l.matrixWorld);
    let r = (l as PointLight).distance;
    const s = l as SpotLight;
    if (s.isSpotLight && s.angle < Math.PI / 4) {
      dir.setFromMatrixPosition(s.target.matrixWorld).sub(pos).normalize();
      r /= 2 * Math.cos(s.angle);
      pos.addScaledVector(dir, r);
    }
    this.grid.add(i, pos, r);
  }

  private writeLight(i: number, l: Light, shadows: ShadowSet): void {
    const o = i * 4;
    pos.setFromMatrixPosition(l.matrixWorld);
    let kind = LIGHT_POINT;
    let distance = 0;
    let decay = 0;
    let slot = SLOT_NONE;
    this.lightCone.fill(0, o, o + 4);
    this.lightParam.fill(0, o, o + 4);
    if ((l as DirectionalLight).isDirectionalLight) {
      kind = LIGHT_DIRECTIONAL;
      pos.sub(dir.setFromMatrixPosition((l as DirectionalLight).target.matrixWorld)).normalize();
      if (shadows.sun?.light === l) slot = SLOT_SUN;
    } else if ((l as SpotLight).isSpotLight) {
      const s = l as SpotLight;
      kind = LIGHT_SPOT;
      distance = s.distance;
      decay = s.decay;
      dir.setFromMatrixPosition(s.target.matrixWorld).sub(pos).normalize().negate();
      this.lightCone.set([dir.x, dir.y, dir.z], o);
      this.lightParam[o] = Math.cos(s.angle);
      this.lightParam[o + 1] = Math.cos(s.angle * (1 - s.penumbra));
      const k = shadows.spots.findIndex((x) => x.light === l);
      if (k >= 0) slot = SLOT_SPOT + k;
    } else {
      const p = l as PointLight;
      distance = p.distance;
      decay = p.decay;
      if (shadows.room?.light === l) slot = SLOT_ROOM;
    }
    this.lightPos.set([pos.x, pos.y, pos.z, kind], o);
    this.lightColor.set([l.color.r * l.intensity, l.color.g * l.intensity, l.color.b * l.intensity, distance], o);
    this.lightCone[o + 3] = decay;
    this.lightParam[o + 2] = slot;
    this.lightParam[o + 3] = l.outdoor ? 1 : 0;
  }

  private writeShadows(shadows: ShadowSet): void {
    const b = this.buffer;
    const { sun, room, spots } = shadows;
    if (sun) this.sunMatrix.set(sun.matrix.elements);
    b.updateMatrices('sunMatrix', this.sunMatrix);
    if (sun) {
      const s = sun.light.shadow;
      b.updateFloat4('sunShadow', s.bias, s.normalBias, s.radius / s.mapSize.x, 1);
    } else b.updateFloat4('sunShadow', 0, 0, 0, 0);
    this.spotShadow.fill(0);
    spots.forEach((x, k) => {
      const s = x.light.shadow;
      this.spotMatrix.set(x.matrix.elements, k * 16);
      this.spotShadow.set([s.bias, s.normalBias, s.radius / s.mapSize.x, 1], k * 4);
    });
    b.updateMatrices('spotMatrix', this.spotMatrix);
    b.updateArray('spotShadow', asNumbers(this.spotShadow));
    if (room) {
      const s = room.light.shadow;
      b.updateFloat4('cubeShadow', s.bias, s.normalBias, s.radius / s.mapSize.x, 1);
      b.updateFloat4('cubePos', room.position.x, room.position.y, room.position.z, 0);
      b.updateFloat4('cubeRange', room.near, room.far, 0, 0);
    } else b.updateFloat4('cubeShadow', 0, 0, 0, 0);
  }

  dispose(): void {
    this.buffer.dispose();
    this.gridTexture.dispose();
  }
}
