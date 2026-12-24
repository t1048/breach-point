import type { Engine } from '@babylonjs/core/Engines/engine';
import { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';
import type { Camera } from '../camera';
import type { DirectionalLight, HemisphereLight, Light, PointLight, SpotLight } from '../light';
import { Vector3, linearToSrgb } from '../math';
import { Fog, type Scene } from '../object3d';
import { LIGHT_DIRECTIONAL, LIGHT_POINT, LIGHT_SPOT, MAX_LIGHTS, MAX_SPOT_SHADOWS } from './surfaceShader';
import type { ShadowSet } from './ShadowMaps';

const SLOT_NONE = -1;
const SLOT_SUN = 0;
const SLOT_ROOM = 1;
const SLOT_SPOT = 2;

const pos = new Vector3();
const dir = new Vector3();

/** updateArray の型は number[] だが、実体は長さと添字だけを使う */
const asNumbers = (a: Float32Array): number[] => a as unknown as number[];

/** 1 回の描画で全物体が共有する値（カメラ・霧・全ライト・影の行列）を 1 つの uniform block で送る */
export class FrameBlock {
  readonly buffer: UniformBuffer;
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
    for (const n of ['hemiSky', 'hemiGround', 'cameraPos', 'cameraDir', 'fogColor', 'fogRange', 'counts']) b.addUniform(n, 4);
    for (const n of ['lightPos', 'lightColor', 'lightCone', 'lightParam']) b.addUniform(n, 4, MAX_LIGHTS);
    b.addUniform('sunMatrix', 16);
    b.addUniform('spotMatrix', 16, MAX_SPOT_SHADOWS);
    b.addUniform('sunShadow', 4);
    b.addUniform('spotShadow', 4, MAX_SPOT_SHADOWS);
    for (const n of ['cubeShadow', 'cubePos', 'cubeRange']) b.addUniform(n, 4);
    b.create();
    this.buffer = b;
  }

  /** direct = 画面へ直接描く（トーンマップをシェーダ側で掛ける） */
  update(
    scene: Scene,
    camera: Camera,
    lights: readonly Light[],
    shadows: ShadowSet,
    view: { direct: boolean; exposure: number; targetHeight: number },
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
      // 消えている光源は数に入れない（ピクセルごとの計算が灯数に比例するため）
      if (l.intensity <= 0 || n >= MAX_LIGHTS) continue;
      this.writeLight(n++, l, shadows);
    }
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
    b.updateFloat4('counts', n, view.targetHeight / 2, 0, 0);
    b.updateArray('lightPos', asNumbers(this.lightPos));
    b.updateArray('lightColor', asNumbers(this.lightColor));
    b.updateArray('lightCone', asNumbers(this.lightCone));
    b.updateArray('lightParam', asNumbers(this.lightParam));

    this.writeShadows(shadows);
    b.update();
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
  }
}
