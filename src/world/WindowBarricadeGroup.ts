import * as THREE from 'three';
import type { GameEventBus } from '../core/events';
import { t } from '../core/i18n';
import type { Vec3, WindowDef } from '../core/types';
import type { Subtitle } from '../ui/Subtitle';
import { invalidateColliderIndex } from './ColliderIndex';
import type { TextureLibrary } from './Materials';
import type { AABB, Collider } from './WorldBuilder';

const DEG = Math.PI / 180;
const DISABLED_Y = -1000;
const DEFAULT_BARRICADE_HP = 170;

export interface WindowBarricadeGroupDeps {
  windows: readonly WindowDef[];
  colliders: Collider[];
  scene: THREE.Object3D;
  bus: GameEventBus;
  textures?: TextureLibrary;
  subtitle?: Subtitle;
  player?: { readonly position: Vec3 };
  /** 1 枚あたりの最大耐久（既定 170） */
  hp?: number;
}

export interface WindowBarricadeSnapshot {
  id: string;
  center: Vec3;
  floorY: number;
  hp: number;
  boarded: boolean;
  interior: boolean;
}

interface WindowBarricade {
  id: string;
  idx: number;
  def: WindowDef;
  collider: Collider;
  colliderAdded: boolean;
  on: AABB;
  mesh: THREE.Group;
  built: boolean;
  boarded: boolean;
  hp: number;
  planks: THREE.Mesh[];
  floorY: number;
  cx: number;
  cy: number;
  cz: number;
}

/**
 * SWAT モード用の軽量窓バリケード管理。
 * Fortify から独立し、指定窓の板張り描画・コライダ追加・被弾破壊（HP 170 / 板剥がれ / 破壊時 noise 発火）のみを担う。
 */
export class WindowBarricadeGroup {
  readonly root = new THREE.Group();
  private readonly barricades: WindowBarricade[] = [];
  private readonly maxHp: number;
  private readonly unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly woodMat: THREE.MeshStandardMaterial;
  private readonly backMat: THREE.MeshStandardMaterial;
  private readonly unsubs: (() => void)[] = [];
  private boardedCountNum = 0;
  private disposed = false;

  constructor(private readonly d: WindowBarricadeGroupDeps) {
    this.root.name = 'swat-window-barricades';
    d.scene.add(this.root);
    this.maxHp = Math.max(1, d.hp ?? DEFAULT_BARRICADE_HP);
    const woodTex = d.textures?.get('wood');
    this.woodMat = new THREE.MeshStandardMaterial({
      ...(woodTex ? { map: woodTex } : {}),
      color: 0x9a7a52,
      roughness: 0.85,
    });
    this.backMat = new THREE.MeshStandardMaterial({
      ...(woodTex ? { map: woodTex } : {}),
      color: 0x6e5236,
      roughness: 0.9,
    });

    for (let i = 0; i < d.windows.length; i++) {
      this.barricades.push(this.makeBarricade(d.windows[i]!, i));
    }

    this.unsubs.push(
      d.bus.on('bulletImpact', (e) => this.onBulletImpact(e.pos, e.damage)),
    );
  }

  get boardedCount(): number {
    return this.boardedCountNum;
  }

  get windowCount(): number {
    return this.barricades.length;
  }

  listBoarded(): WindowBarricadeSnapshot[] {
    const out: WindowBarricadeSnapshot[] = [];
    for (const b of this.barricades) {
      if (!b.boarded) continue;
      out.push({
        id: b.id,
        center: { x: b.cx, y: b.cy, z: b.cz },
        floorY: b.floorY,
        hp: b.hp,
        boarded: true,
        interior: b.def.interior === true,
      });
    }
    return out;
  }

  /**
   * 指定枚数まで（priorityPoints に近い室内窓・外窓を優先して）板張り封鎖し、コライダ一覧に追加する。
   * 実際に新規封鎖した枚数を返す。
   */
  boardUp(count: number, priorityPoints: readonly Vec3[] = []): number {
    if (this.disposed) return 0;
    const targetCount = Math.floor(count);
    if (targetCount <= 0) return 0;

    const candidates = this.barricades.filter((b) => !b.boarded);
    if (candidates.length === 0) return 0;

    if (priorityPoints.length > 0) {
      const score = (b: WindowBarricade): number => {
        let best = Infinity;
        for (const p of priorityPoints) {
          const floorDiff = Math.abs(b.floorY - p.y);
          const d = Math.hypot(b.cx - p.x, b.cz - p.z) + (floorDiff > 0.75 ? floorDiff * 8 : 0);
          if (d < best) best = d;
        }
        return best;
      };
      candidates.sort((a, b) => score(a) - score(b) || a.idx - b.idx);
    }

    let added = 0;
    const limit = Math.min(targetCount, candidates.length);
    for (let i = 0; i < limit; i++) {
      this.setBoarded(candidates[i]!, true);
      added++;
    }
    if (added > 0) {
      invalidateColliderIndex(this.d.colliders);
    }
    return added;
  }

  update(_dt: number): void {
    // 状態更新はイベント駆動（bulletImpact）で完結。将来の演出フック用に提供。
  }

  private makeBarricade(def: WindowDef, idx: number): WindowBarricade {
    const floorY = def.y ?? 0;
    const cy = floorY + def.sill + def.height / 2;
    const alongX = Math.abs(Math.cos(def.yaw * DEG)) > 0.5;
    const hw = def.width / 2 + 0.06;
    const hd = 0.13;
    const hh = def.height / 2 + 0.06;
    const on: AABB = {
      min: { x: def.x - (alongX ? hw : hd), y: cy - hh, z: def.z - (alongX ? hd : hw) },
      max: { x: def.x + (alongX ? hw : hd), y: cy + hh, z: def.z + (alongX ? hd : hw) },
    };
    const collider: Collider = {
      kind: 'wall',
      aabb: { min: { ...on.min, y: DISABLED_Y }, max: { ...on.max, y: DISABLED_Y + 0.01 } },
    };
    const mesh = new THREE.Group();
    mesh.position.set(def.x, cy, def.z);
    mesh.rotation.y = def.yaw * DEG;
    mesh.visible = false;
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    this.root.add(mesh);
    return {
      id: `swat_barricade_${idx}`,
      idx,
      def,
      collider,
      colliderAdded: false,
      on,
      mesh,
      built: false,
      boarded: false,
      hp: 0,
      planks: [],
      floorY,
      cx: def.x,
      cy,
      cz: def.z,
    };
  }

  private buildMeshes(b: WindowBarricade): void {
    b.built = true;
    const def = b.def;
    const coverW = def.width + 0.2;
    const coverH = def.height + 0.16;
    const planks = Math.max(3, Math.ceil(coverH / 0.16));
    const pitch = coverH / planks;
    for (const side of [-1, 1]) {
      const back = new THREE.Mesh(this.unitBoxGeo, this.backMat);
      back.position.set(0, 0, side * 0.095);
      back.scale.set(coverW, coverH, 0.02);
      back.userData.noShadow = true;
      back.castShadow = false;
      back.receiveShadow = true;
      back.updateMatrix();
      back.matrixAutoUpdate = false;
      b.mesh.add(back);

      for (let i = 0; i < planks; i++) {
        const m = new THREE.Mesh(this.unitBoxGeo, this.woodMat);
        const y = -coverH / 2 + pitch * (i + 0.5);
        m.position.set((Math.random() - 0.5) * 0.04, y, side * 0.115);
        m.rotation.z = (Math.random() - 0.5) * 0.025;
        m.scale.set(coverW + 0.04 + Math.random() * 0.06, pitch + 0.025, 0.03);
        m.userData.noShadow = true;
        m.castShadow = false;
        m.receiveShadow = true;
        m.updateMatrix();
        m.matrixAutoUpdate = false;
        b.mesh.add(m);
        b.planks.push(m);
      }

      const brace = new THREE.Mesh(this.unitBoxGeo, this.woodMat);
      brace.position.set(0, 0, side * 0.14);
      brace.rotation.z = Math.atan2(def.height, def.width) * (side > 0 ? 1 : -1);
      brace.scale.set(Math.hypot(def.width, def.height) * 0.95, 0.12, 0.03);
      brace.userData.noShadow = true;
      brace.castShadow = false;
      brace.receiveShadow = true;
      brace.updateMatrix();
      brace.matrixAutoUpdate = false;
      b.mesh.add(brace);
    }
  }

  private setBoarded(b: WindowBarricade, v: boolean): void {
    if (v && !b.built) this.buildMeshes(b);
    if (b.boarded !== v) {
      this.boardedCountNum += v ? 1 : -1;
    }
    b.boarded = v;
    b.mesh.visible = v;
    b.hp = v ? this.maxHp : 0;
    for (const p of b.planks) p.visible = true;

    const a = b.collider.aabb;
    if (v) {
      a.min.x = b.on.min.x;
      a.min.y = b.on.min.y;
      a.min.z = b.on.min.z;
      a.max.x = b.on.max.x;
      a.max.y = b.on.max.y;
      a.max.z = b.on.max.z;
      if (!b.colliderAdded) {
        b.colliderAdded = true;
        this.d.colliders.push(b.collider);
      }
    } else {
      a.min.y = DISABLED_Y;
      a.max.y = DISABLED_Y + 0.01;
    }
  }

  private onBulletImpact(pos: Vec3, damage: number): void {
    if (this.disposed) return;
    const eps = 0.05;
    for (const b of this.barricades) {
      if (!b.boarded) continue;
      const a = b.collider.aabb;
      if (
        pos.x < a.min.x - eps ||
        pos.x > a.max.x + eps ||
        pos.y < a.min.y - eps ||
        pos.y > a.max.y + eps ||
        pos.z < a.min.z - eps ||
        pos.z > a.max.z + eps
      ) {
        continue;
      }
      this.applyDamage(b, damage);
      return;
    }
  }

  private applyDamage(b: WindowBarricade, damage: number): void {
    b.hp -= damage;
    if (b.hp <= 0) {
      this.setBoarded(b, false);
      invalidateColliderIndex(this.d.colliders);
      this.d.bus.emit('noise', {
        pos: { x: b.cx, y: b.floorY, z: b.cz },
        radius: 14,
        kind: 'door',
        source: 'player',
      });
      if (this.d.subtitle && this.d.player) {
        const p = this.d.player.position;
        if (Math.hypot(p.x - b.cx, p.z - b.cz) < 14) {
          this.d.subtitle.show(
            b.def.interior
              ? t('窓口のバリケードが撃ち破られた！', 'Interior window barricade shot through!')
              : t('窓のバリケードが撃ち破られた！', 'Window barricade shot through!'),
            1.6,
          );
        }
      }
      return;
    }

    const keep = Math.ceil((b.hp / this.maxHp) * b.planks.length);
    const visible = b.planks.filter((m) => m.visible);
    while (visible.length > keep) {
      const i = Math.floor(Math.random() * visible.length);
      visible[i]!.visible = false;
      visible.splice(i, 1);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;

    let removedCollider = false;
    for (const b of this.barricades) {
      if (b.colliderAdded) {
        const idx = this.d.colliders.indexOf(b.collider);
        if (idx >= 0) {
          this.d.colliders.splice(idx, 1);
          removedCollider = true;
        }
        b.colliderAdded = false;
      }
    }
    if (removedCollider) invalidateColliderIndex(this.d.colliders);

    this.root.removeFromParent();
    this.unitBoxGeo.dispose();
    this.woodMat.dispose();
    this.backMat.dispose();
  }
}
