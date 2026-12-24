import * as GFX from '../../gfx';
import { disposeObject } from '../../core/dispose';
import type { NvgGeneration, Vec3 } from '../../core/types';
import { raycastColliders } from '../../world/ColliderIndex';
import type { Collider } from '../../world/WorldBuilder';

export const LASER_MAX_DIST = 18;
export const FLASHLIGHT_MAX_DIST = 10;
export const LASER_RADIUS = 0.0045;
export const LASER_DOT_RADIUS = 0.028;
export const CONE_UNIT_END_RADIUS = 0.2;
const UNIT_Z = new GFX.Vector3(0, 0, 1);

/**
 * 赤外線レーザー専用の描画レイヤー。肉眼（既定のカメラ）では見えず、
 * プレイヤーが Gen3 暗視装置を装着しているときだけカメラがこのレイヤーを描く。
 */
export const IR_LASER_LAYER = 1;
/** 暗視装置の装着度がこれ以上になったら IR レーザーを描く */
export const IR_LASER_MIN_NVG_LEVEL = 0.5;

/** プレイヤーの暗視装置の状態から IR レーザーが見えるか（Gen3 を装着中のみ） */
export function irLaserVisibleFor(nvg: { generation: NvgGeneration; level: number } | null | undefined): boolean {
  return !!nvg && nvg.generation === 'gen3' && nvg.level >= IR_LASER_MIN_NVG_LEVEL;
}

/**
 * 隊員 1 名分のタクティカルレーザー・着弾ドット（F11）。
 * フラッシュライトの光芒メッシュは残すが常に非表示。動的ライトは追加しない。
 * レーザーとドットは不可視の赤外線で、IR_LASER_LAYER にだけ載せる（Gen3 暗視装置越しにのみ見える）。
 */
export class TacticalOptics {
  readonly group = new GFX.Group();
  readonly laserMesh: GFX.Mesh;
  readonly dotMesh: GFX.Mesh;
  readonly coneMesh: GFX.Mesh;
  private readonly dirVec = new GFX.Vector3();
  private readonly quat = new GFX.Quaternion();

  constructor() {
    this.group.name = 'tacticalOptics';
    this.group.visible = false;

    const laserGeo = new GFX.CylinderGeometry(LASER_RADIUS, LASER_RADIUS, 1, 6, 1, true);
    laserGeo.translate(0, 0.5, 0);
    laserGeo.rotateX(Math.PI / 2);
    const laserMat = new GFX.MeshBasicMaterial({
      color: 0xff2222,
      transparent: true,
      opacity: 0.45,
      blending: GFX.AdditiveBlending,
      depthWrite: false,
    });
    this.laserMesh = new GFX.Mesh(laserGeo, laserMat);
    this.laserMesh.frustumCulled = false;

    const dotGeo = new GFX.SphereGeometry(LASER_DOT_RADIUS, 6, 6);
    const dotMat = new GFX.MeshBasicMaterial({
      color: 0xff4433,
      transparent: true,
      opacity: 0.92,
      blending: GFX.AdditiveBlending,
      depthWrite: false,
    });
    this.dotMesh = new GFX.Mesh(dotGeo, dotMat);
    this.dotMesh.frustumCulled = false;

    const coneGeo = new GFX.CylinderGeometry(CONE_UNIT_END_RADIUS, 0.008, 1, 12, 1, true);
    coneGeo.translate(0, 0.5, 0);
    coneGeo.rotateX(Math.PI / 2);
    const coneMat = new GFX.MeshBasicMaterial({
      color: 0xdceeff,
      transparent: true,
      opacity: 0.065,
      blending: GFX.AdditiveBlending,
      depthWrite: false,
      side: GFX.DoubleSide,
    });
    this.coneMesh = new GFX.Mesh(coneGeo, coneMat);
    this.coneMesh.frustumCulled = false;
    this.coneMesh.visible = false;

    for (const m of [this.laserMesh, this.dotMesh, this.coneMesh]) m.layers.set(IR_LASER_LAYER);
    this.group.add(this.laserMesh, this.dotMesh, this.coneMesh);
  }

  update(origin: Vec3, dir: Vec3, colliders: readonly Collider[]): void {
    const hitDist = raycastColliders(colliders, origin, dir, LASER_MAX_DIST);
    this.dirVec.set(dir.x, dir.y, dir.z);
    if (this.dirVec.lengthSq() < 1e-8) {
      this.hide();
      return;
    }
    this.dirVec.normalize();
    this.quat.setFromUnitVectors(UNIT_Z, this.dirVec);

    this.group.visible = true;
    this.laserMesh.visible = true;
    this.laserMesh.position.set(origin.x, origin.y, origin.z);
    this.laserMesh.quaternion.copy(this.quat);
    this.laserMesh.scale.set(1, 1, Math.max(0.02, hitDist));

    const hitWall = hitDist < LASER_MAX_DIST - 0.05;
    this.dotMesh.visible = hitWall;
    if (hitWall) {
      const d = Math.max(0, hitDist - 0.015);
      this.dotMesh.position.set(
        origin.x + this.dirVec.x * d,
        origin.y + this.dirVec.y * d,
        origin.z + this.dirVec.z * d,
      );
    }

    this.coneMesh.visible = false;
  }

  hide(): void {
    this.group.visible = false;
    this.laserMesh.visible = false;
    this.dotMesh.visible = false;
    this.coneMesh.visible = false;
  }

  dispose(): void {
    this.group.removeFromParent();
    disposeObject(this.group);
  }
}
