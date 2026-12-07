import * as THREE from 'three';
import type { GameEventBus, NoiseSource } from '../core/events';
import { disposeObject } from '../core/dispose';
import type { DoorTrapConfig, RoomDef, Vec3 } from '../core/types';
import { hasLineOfSight } from '../weapons/Flashbang';
import type { Collider } from './WorldBuilder';
import type { Door, DoorSystem } from './Door';
import { TRAP_CHARGE_OFFSET, TRAP_CHARGE_Y, TrapModelKit, doorSideOf, setTrapLeafAngle } from './TrapModel';

/**
 * ドア・ブービートラップ（SWAT モード / 容疑者モード共通）。
 * - 仕掛けは守る側（容疑者側）の片面だけ（見た目は TrapModel.ts の共通モデル）。攻める側からは見えない
 * - SWAT モード: 容疑者が突入前に一部のドアへ仕掛けておく。設置数は 0〜maxCount で、交渉の警戒度
 *   ベースラインが高い（決裂・威圧）と増える（rigCount）。仕掛ける面は SWAT の開始位置から遠い側（建物の奥）
 * - 容疑者モード: プレイヤー（容疑者）が Fortify から自分のいる面に仕掛ける（place）
 * - SWAT 側の誰かがドアの近くで、未解除のまま「少し開ける」角度（peekAngle）を超えて開く（開く・蹴破る）と起爆。
 *   爆風・騒音・ドアが吹き開く。少し開けるだけならワイヤーに遊びがあり起爆しない
 * - 発見（discover）→ 解除（disarm）できる。C2 の爆風は安全に破壊する（destroy）。発見の手段:
 *   - 少し開けた扉の隙間を近くから覗く（目視。プレイヤーはホイールで少し開けて確認する）
 *   - 仕掛けのある面に回り込んで近づく（目視）
 *   - 隊員のドアチェック（ダイナミック = 扉を少し開けて目視 / ステルス = オプティワンド。解放前は静かに少し開ける）
 *   - プレイヤーのオプティワンド（解放後）
 */

export interface BlastVictim {
  chest(): Vec3;
  hurt(damage: number, from: Vec3): void;
}

/** 罠解除時にワイヤーを露出させるため扉をそっと開ける安全角度（度） */
export const SAFE_DISARM_PEEK_DEG = 12;
/** 起爆しない最大角度の下限（度）。実際はドアの「少し開ける」角度（peekAngle）まではワイヤーに遊びがあり起爆しない */
export const SAFE_DISARM_MAX_DEG = 18;
/** 少し開けた扉の隙間からワイヤーが見え始める角度（度） */
export const TRAP_CRACK_SEE_DEG = 6;
/** 少し開けた扉の隙間を覗いてワイヤーに気付ける距離（ドア中心から, m） */
export const TRAP_CRACK_SEE_DIST = 2.4;

/**
 * このドアで起爆しない最大角度（度）。ホイールで「少し開ける」（peekAngle）まではワイヤーに遊びがあり、
 * それを超えて開くと起爆する。
 */
export function trapSlackDeg(door: Pick<Door, 'peekAngle'>): number {
  return Math.max(door.peekAngle ?? 0, SAFE_DISARM_MAX_DEG) + 0.5;
}

/** 指定位置が、このドアに仕掛けられたトラップと同じ面にあるか（同じ面なら扉を開けずに直接解除できる）。 */
export function isOnTrapSide(
  traps: Pick<DoorTrapSystem, 'sideOf'> | null | undefined,
  door: Pick<Door, 'id' | 'centerX' | 'centerZ' | 'normalX' | 'normalZ'>,
  x: number,
  z: number,
): boolean {
  const side = traps?.sideOf?.(door.id) ?? 0;
  return side !== 0 && doorSideOf(door, x, z) === side;
}

/** 爆風: LOS が通る犠牲者に距離減衰ダメージ。返り値は被害を受けた数。 */
export function applyTrapBlast(
  colliders: readonly Collider[],
  center: Vec3,
  radius: number,
  maxDamage: number,
  victims: Iterable<BlastVictim>,
): number {
  let hurt = 0;
  for (const v of victims) {
    const c = v.chest();
    const dist = Math.hypot(c.x - center.x, c.y - center.y, c.z - center.z);
    if (dist >= radius) continue;
    if (!hasLineOfSight(colliders, center, c)) continue;
    const dmg = Math.round(maxDamage * (1 - 0.6 * (dist / radius)));
    if (dmg <= 0) continue;
    v.hurt(dmg, center);
    hurt++;
  }
  return hurt;
}

/**
 * 設置数: 基礎確率で 1 個、警戒度ベースラインが閾値以上なら追加（上限 maxCount）。
 * extraSlots: 建物の規模による追加枠（stages.json の threat.trapBonus）。枠ごとに基礎確率で抽選し、上限も同じだけ増える。
 */
export function rigCount(cfg: DoorTrapConfig, baselineAlert: number, rand: () => number = Math.random, extraSlots = 0): number {
  const slots = Math.max(0, Math.floor(extraSlots));
  let n = 0;
  for (let i = 0; i <= slots; i++) if (rand() < cfg.baseChance) n++;
  if (baselineAlert >= cfg.alertBonusAt) n += cfg.alertBonus;
  // 交渉が大きくこじれた場合は最低 1 個は仕掛けられている
  if (baselineAlert >= cfg.alertBonusAt + 15) n = Math.max(n, 1);
  return Math.max(0, Math.min(cfg.maxCount + slots, n));
}

interface RiggedTrap {
  doorId: string;
  mesh: THREE.Group;
  /** 仕掛けがある面（+1 = Door.normal 側） */
  side: 1 | -1;
  discovered: boolean;
  /** ワイヤーを合わせた扉の角度（変化したときだけ更新） */
  wireAngle: number;
}

/** 仕掛けのある面から、これ以内に近づけば目視で気付く（m） */
export const TRAP_SAME_SIDE_SPOT_DIST = 2.6;

/**
 * SWAT の開始位置から見て、ドアの「奥」（守る側）の面。
 * 片側が屋外区画なら屋内側。どちらも屋内なら開始位置から遠い側。
 */
export function defendedSide(door: Door, start: Vec3, rooms: readonly RoomDef[] = []): 1 | -1 {
  const probe = (side: 1 | -1) => ({ x: door.centerX + door.normalX * side * 0.75, z: door.centerZ + door.normalZ * side * 0.75 });
  const outdoorAt = (pt: { x: number; z: number }): boolean | null => {
    for (const r of rooms) {
      if (Math.abs((r.floorY ?? 0) - door.sillY) > 0.45) continue;
      if (Math.abs(pt.x - r.x) <= r.width / 2 && Math.abs(pt.z - r.z) <= r.depth / 2) return r.outdoor === true;
    }
    return null;
  };
  const a = probe(1);
  const b = probe(-1);
  const oa = outdoorAt(a);
  const ob = outdoorAt(b);
  if (oa === true && ob !== true) return -1;
  if (ob === true && oa !== true) return 1;
  const da = Math.hypot(a.x - start.x, a.z - start.z) + Math.abs(door.sillY - start.y);
  const db = Math.hypot(b.x - start.x, b.z - start.z) + Math.abs(door.sillY - start.y);
  return da >= db ? 1 : -1;
}

export interface DoorTrapDeps {
  doors: DoorSystem;
  bus: GameEventBus;
  colliders: readonly Collider[];
  cfg: DoorTrapConfig;
  /** SWAT 側（プレイヤー + 生存隊員）の位置 */
  swatPositions(): Iterable<{ x: number; z: number; footY: number }>;
  /** 容疑者の位置（自分たちで開けても起爆しない） */
  suspectPositions(): Iterable<{ x: number; z: number; footY: number }>;
  /** 爆風の被害者（プレイヤー・隊員・民間人・容疑者） */
  victims(): Iterable<BlastVictim>;
  /** 部屋（仕掛ける面の判定: 屋外区画の反対側を守る側とする） */
  rooms?: readonly RoomDef[];
  /** 起爆音の発生源（既定 'ally' = SWAT 側が開けた音として扱う） */
  noiseSource?: NoiseSource;
  /** victims 以外への爆風（容疑者モードの敵 SWAT 等、独自の被害処理を持つ側）。 */
  onBlast?(center: Vec3, radius: number, maxDamage: number): void;
  /** 目視で発見された（crack = 少し開けた隙間から / side = 仕掛けの面に回り込んで） */
  onSpotted?(doorId: string, how: 'crack' | 'side'): void;
}

export class DoorTrapSystem {
  readonly root = new THREE.Group();
  private readonly traps = new Map<string, RiggedTrap>();
  /** 安全ピークでワイヤー切断中のドア ID */
  private readonly disarming = new Set<string>();
  private readonly fx: { mesh: THREE.Mesh; t: number }[] = [];
  private readonly kit = new TrapModelKit();
  private readonly fxGeo = new THREE.SphereGeometry(1, 10, 8);
  private disposed = false;
  /** 起爆した回数・解除した回数（成績・テスト用） */
  detonated = 0;
  disarmed = 0;

  constructor(private readonly d: DoorTrapDeps) {
    this.root.name = 'doorTraps';
  }

  get count(): number {
    return this.traps.size;
  }

  riggedIds(): string[] {
    return [...this.traps.keys()];
  }

  isRigged(doorId: string): boolean {
    return this.traps.has(doorId);
  }

  /** 仕掛けがある面（+1 = Door.normal 側）。仕掛けが無ければ 0。 */
  sideOf(doorId: string): 1 | -1 | 0 {
    return this.traps.get(doorId)?.side ?? 0;
  }

  isDiscovered(doorId: string): boolean {
    return this.traps.get(doorId)?.discovered === true;
  }

  /** チェック/気付きで発見済みにする。仕掛けが無ければ false。 */
  discover(doorId: string): boolean {
    const t = this.traps.get(doorId);
    if (!t) return false;
    t.discovered = true;
    return true;
  }

  /** 安全ピークによるワイヤー切断作業を開始する（発見済みトラップのみ有効）。 */
  beginDisarm(doorId: string): boolean {
    const t = this.traps.get(doorId);
    if (!t || !t.discovered) return false;
    this.disarming.add(doorId);
    return true;
  }

  /** ワイヤー切断作業を終了（中断/完了）する。安全角度内なら閉じ切るまで起爆を猶予する。 */
  endDisarm(doorId: string): void {
    this.disarming.delete(doorId);
  }

  isDisarming(doorId: string): boolean {
    return this.disarming.has(doorId);
  }

  /** ミッション開始時: 条件を満たすドアに count 個を無作為に仕掛ける。返り値は仕掛けたドア ID。 */
  rig(count: number, start: Vec3, rand: () => number = Math.random): string[] {
    const cfg = this.d.cfg;
    const cand = this.d.doors.doors.filter((door) => {
      if (door.angle > 1 || door.targetAngle > 1) return false;
      if (door.reinforced) return false;
      if (this.traps.has(door.id)) return false;
      return Math.hypot(door.centerX - start.x, door.centerZ - start.z) >= cfg.minStartDist || Math.abs(door.sillY - start.y) > 1.2;
    });
    const out: string[] = [];
    for (let i = 0; i < count && cand.length > 0; i++) {
      const idx = Math.min(cand.length - 1, Math.floor(rand() * cand.length));
      const door = cand.splice(idx, 1)[0]!;
      this.place(door, defendedSide(door, start, this.d.rooms));
      out.push(door.id);
    }
    return out;
  }

  /** 特定のドアの片面（side: +1 = Door.normal 側）に仕掛ける。既に仕掛けがあれば false。 */
  place(door: Door, side: 1 | -1 = 1): boolean {
    if (this.traps.has(door.id)) return false;
    const g = this.kit.build({ width: door.width, double: door.double === true, side });
    g.position.set(door.centerX, door.sillY, door.centerZ);
    g.rotation.y = Math.atan2(door.normalX, door.normalZ);
    this.root.add(g);
    this.traps.set(door.id, { doorId: door.id, mesh: g, side, discovered: false, wireAngle: 0 });
    return true;
  }

  private remove(doorId: string): boolean {
    const t = this.traps.get(doorId);
    this.disarming.delete(doorId);
    if (!t) return false;
    this.traps.delete(doorId);
    this.root.remove(t.mesh);
    return true;
  }

  /** 解除成功（隊員の作業）。 */
  disarm(doorId: string): boolean {
    const ok = this.remove(doorId);
    if (ok) this.disarmed++;
    return ok;
  }

  /** C2 の爆風などで安全に無力化する。 */
  destroy(doorId: string): boolean {
    return this.remove(doorId);
  }

  /** 起爆: 爆風・騒音・警戒度イベント。ドアが閉じていれば吹き飛ばして開ける。 */
  detonate(doorId: string): boolean {
    const door = this.d.doors.getDoor(doorId);
    if (!this.remove(doorId) || !door) return false;
    this.detonated++;
    const cfg = this.d.cfg;
    const pos: Vec3 = { x: door.centerX, y: door.sillY, z: door.centerZ };
    const center: Vec3 = { x: pos.x, y: pos.y + 1, z: pos.z };
    if (door.angle < 1) {
      door.locked = false;
      let px = door.centerX + door.normalX;
      let pz = door.centerZ + door.normalZ;
      for (const p of this.d.swatPositions()) {
        px = p.x;
        pz = p.z;
        break;
      }
      door.command(door.maxAngle, true, px, pz);
    }
    const mesh = new THREE.Mesh(
      this.fxGeo,
      new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    mesh.position.set(center.x, center.y, center.z);
    mesh.scale.setScalar(0.2);
    this.root.add(mesh);
    this.fx.push({ mesh, t: 0 });
    // 既定は SWAT 側（隊員）が起こした音: 容疑者は聞きつける（source 'ally' = SWAT 側の騒音）
    this.d.bus.emit('noise', { pos, radius: 45, kind: 'breach', source: this.d.noiseSource ?? 'ally' });
    this.d.bus.emit('doorTrapDetonated', { doorId, pos: center });
    applyTrapBlast(this.d.colliders, center, cfg.blastRadius, cfg.blastDamage, this.d.victims());
    this.d.onBlast?.(center, cfg.blastRadius, cfg.blastDamage);
    return true;
  }

  update(dt: number): void {
    if (this.disposed) return;
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i]!;
      f.t += dt;
      const k = Math.min(1, f.t / 0.35);
      f.mesh.scale.setScalar(0.2 + k * (this.d.cfg.blastRadius * 0.6));
      (f.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k);
      if (k >= 1) {
        this.root.remove(f.mesh);
        (f.mesh.material as THREE.Material).dispose();
        this.fx.splice(i, 1);
      }
    }
    if (this.traps.size === 0) return;
    const trig = this.d.cfg.triggerDist;
    const toBlow: string[] = [];
    for (const t of this.traps.values()) {
      const door = this.d.doors.getDoor(t.doorId);
      if (!door) continue;
      if (Math.abs(door.angle - t.wireAngle) > 0.05) {
        t.wireAngle = door.angle;
        setTrapLeafAngle(t.mesh, door.angle, door.swingSide ?? 1);
      }
      const slack = trapSlackDeg(door);
      if (door.angle <= slack) {
        // 少し開けた程度（ワイヤーの遊びの範囲）なら起爆しない。開け続けている途中（目標が全開）は見ている暇がない
        if (!t.discovered && door.targetAngle <= slack) {
          const how = this.seenFromTrapSide(door, t.side)
            ? 'side'
            : door.angle >= TRAP_CRACK_SEE_DEG && this.seenThroughCrack(door, t.side)
              ? 'crack'
              : null;
          if (how) {
            t.discovered = true;
            this.d.onSpotted?.(t.doorId, how);
          }
        }
        continue;
      }
      let near = false;
      for (const p of this.d.swatPositions()) {
        if (Math.abs(p.footY - door.sillY) < 0.9 && Math.hypot(p.x - door.centerX, p.z - door.centerZ) < trig) {
          near = true;
          break;
        }
      }
      if (!near) continue;
      // 容疑者が自分で開けた場合は起爆しない（仕掛けた本人たちは避ける）
      let suspectNear = false;
      for (const s of this.d.suspectPositions()) {
        if (Math.abs(s.footY - door.sillY) < 0.9 && Math.hypot(s.x - door.centerX, s.z - door.centerZ) < 1.6) {
          suspectNear = true;
          break;
        }
      }
      if (!suspectNear) toBlow.push(t.doorId);
    }
    for (const id of toBlow) this.detonate(id);
  }

  /** 仕掛けのある面に SWAT 側がいて、近くから爆弾が見えるか。 */
  private seenFromTrapSide(door: Door, side: 1 | -1): boolean {
    const charge: Vec3 = {
      x: door.centerX + door.normalX * side * TRAP_CHARGE_OFFSET + door.axisX * (door.width / 2 + 0.18),
      y: door.sillY + TRAP_CHARGE_Y + 0.05,
      z: door.centerZ + door.normalZ * side * TRAP_CHARGE_OFFSET + door.axisZ * (door.width / 2 + 0.18),
    };
    for (const p of this.d.swatPositions()) {
      if (Math.abs(p.footY - door.sillY) > 0.9) continue;
      if (doorSideOf(door, p.x, p.z) !== side) continue;
      if (Math.hypot(p.x - charge.x, p.z - charge.z) > TRAP_SAME_SIDE_SPOT_DIST) continue;
      if (hasLineOfSight(this.d.colliders, { x: p.x, y: p.footY + 1.5, z: p.z }, charge)) return true;
    }
    return false;
  }

  /** 少し開けた扉の隙間（仕掛けの反対側）から、近くの SWAT 側がワイヤーを見られるか。 */
  private seenThroughCrack(door: Door, side: 1 | -1): boolean {
    for (const p of this.d.swatPositions()) {
      if (Math.abs(p.footY - door.sillY) > 0.9) continue;
      if (doorSideOf(door, p.x, p.z) === side) continue;
      if (Math.hypot(p.x - door.centerX, p.z - door.centerZ) <= TRAP_CRACK_SEE_DIST) return true;
    }
    return false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const f of this.fx) (f.mesh.material as THREE.Material).dispose();
    this.fx.length = 0;
    this.traps.clear();
    this.disarming.clear();
    disposeObject(this.root);
    this.kit.dispose();
    this.fxGeo.dispose();
  }
}
