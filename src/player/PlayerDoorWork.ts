import * as THREE from 'three';
import type { SwatModeEntities } from '../modes/swat_mode/SwatModeEntities';
import {
  SWAT_C2_BLAST_HALF_ANGLE_DEG,
  SWAT_C2_BLAST_RADIUS,
  SWAT_C2_FUSE_SEC,
  SWAT_C2_MAX_DAMAGE,
  SWAT_C2_PLANT_SEC,
} from '../modes/swat_mode/SwatSquadProfile';
import { t } from '../core/i18n';
import type { GameEventBus } from '../core/events';
import type { DoorTrapConfig, Vec3 } from '../core/types';
import type { InputManager } from '../core/InputManager';
import type { Subtitle } from '../ui/Subtitle';
import type { Door, DoorSystem } from '../world/Door';
import { SAFE_DISARM_PEEK_DEG, isOnTrapSide, trapSlackDeg, type DoorTrapSystem } from '../world/DoorTraps';
import type { Interaction } from './Interaction';
import type { PlayerController } from './PlayerController';

/** ドア操作（F）の優先度。ドア開閉(200)の上、逮捕などの人対象(300〜)の下 */
const DOOR_WORK_PRIORITY = 210;
/** F をこの秒数より短く離したら通常の開閉（タップ） */
const TAP_SEC = 0.25;
/** 罠解除・キーピック・C2 設置の対象にできる距離(m) */
const WORK_RANGE = 2.4;
const C2_RANGE = 2.6;
const URGENT_AT_SEC = 1.1;
const BEEP_INTERVAL = 0.45;
const URGENT_BEEP_INTERVAL = 0.2;
const FIREBALL_GEO = new THREE.SphereGeometry(1, 10, 8);

export interface PlayerDoorWorkDeps {
  player: PlayerController;
  input: InputManager;
  interaction: Interaction;
  doors: DoorSystem;
  traps: DoorTrapSystem;
  entities: SwatModeEntities;
  bus: GameEventBus;
  subtitle: Subtitle;
  root: THREE.Object3D;
  trap: DoorTrapConfig;
  rand?: () => number;
  /** C2 爆破ブリーチが解放済みか（未指定は true） */
  allowC2?: boolean;
  /** キーピック解錠の所要秒数（未指定は 3.0 秒） */
  lockpickSec?: number;
}

interface PlantedC2 {
  door: Door;
  /** 設置時にプレイヤーがいた側（1 / -1）。爆風は反対側へ向かう */
  side: number;
  fuse: number;
  beepT: number;
}

/**
 * プレイヤー自身によるドア作業（SWAT モード）。
 *  - 罠の確認: ホイールで少し開けて隙間を覗く（目視。少し開けるだけなら起爆しない）か、オプティワンド。
 *    プレイヤーの F 長押しによるドアチェックは無い（隊員のドアチェックはオプティワンドで行う想定）
 *  - F 長押し: 発見済みの罠があれば解除 / 施錠されていればキーピックで解錠
 *  - F タップ: 通常の開閉（従来どおり）
 *  - B: C2 爆薬の設置（無制限）。設置から数秒で起爆し、ドアを吹き飛ばして罠も無力化する
 * 罠はドアが「少し開ける」角度を超えて開いたときに近くの SWAT 側全員（プレイヤー含む）を巻き込む。
 */
export class PlayerDoorWork {
  private readonly unreg: () => void;
  private readonly gaugeEl = document.createElement('div');
  private readonly gaugeBar = document.createElement('div');
  private readonly gaugeTxt = document.createElement('div');
  private gaugeValue = -1;
  private gaugeText = '';
  private workKind: 'disarm' | 'lockpick' | 'c2' | null = null;
  private lastWorkKind: 'disarm' | 'lockpick' | 'c2' | null = null;
  private done = false;
  /** 現在ワイヤー切断解除中のドア（安全ピーク角度まで開いている間も解決を維持する） */
  private disarmingDoor: Door | null = null;
  private disarmOpenedDoor = false;
  private planting: { door: Door; side: number; sec: number } | null = null;
  private readonly planted: PlantedC2[] = [];
  private readonly blasts: { mesh: THREE.Mesh; t: number }[] = [];
  private disposed = false;

  constructor(private readonly d: PlayerDoorWorkDeps) {
    this.gaugeEl.style.cssText =
      'position:fixed;left:50%;top:58%;transform:translateX(-50%);width:220px;text-align:center;color:#fff;font:bold 14px sans-serif;pointer-events:none;display:none;z-index:5';
    const track = document.createElement('div');
    track.style.cssText = 'height:8px;margin-top:4px;background:rgba(0,0,0,.6);border:1px solid #fff';
    this.gaugeBar.style.cssText = 'height:100%;width:0;background:#fb4';
    track.appendChild(this.gaugeBar);
    this.gaugeEl.append(this.gaugeTxt, track);
    document.body.appendChild(this.gaugeEl);

    this.unreg = d.interaction.register<Door>({
      id: 'doorWork',
      priority: DOOR_WORK_PRIORITY,
      resolve: () => this.resolveClosedDoor(WORK_RANGE),
      label: (door) => this.label(door),
      onPress: () => {
        this.done = false;
      },
      onHold: (door, _dt, sec) => this.hold(door, sec),
      onRelease: (door, sec) => {
        if (this.disarmingDoor === door) {
          this.cancelDisarm(door);
        }
        if (!this.done && sec < TAP_SEC) {
          if (this.d.traps.isDiscovered(door.id)) {
            if (door.locked && !this.onTrapSide(door)) {
              this.d.subtitle.show(
                t('施錠中＋罠あり！ 先に F 長押しでキーピック解錠してください', 'Locked & trapped! Hold F to lockpick first'),
                1.8,
              );
            } else {
              this.d.subtitle.show(t('罠あり！ F 長押しで解除してください', 'Trap! Hold F to disarm'), 1.8);
            }
          } else if (!door.locked) {
            door.toggle(true, this.d.player.position.x, this.d.player.position.z);
          }
        }
        this.done = false;
      },
      onWheel: (door, steps) => {
        // 発見済みの罠: 少し開ける（ワイヤーの遊びの範囲）までは許すが、それ以上は開けない
        if (steps < 0 && this.d.traps.isDiscovered(door.id) && door.targetAngle >= door.peekAngle - 0.5) {
          this.d.subtitle.show(t('罠あり！ これ以上開けると起爆する — F 長押しで解除', 'Trap! Opening further will set it off — Hold F to disarm'), 1.8);
          return;
        }
        const n = Math.min(Math.abs(steps), 2);
        for (let i = 0; i < n; i++) door.stepStage(steps < 0 ? 1 : -1, true, this.d.player.position.x, this.d.player.position.z);
      },
    });
  }

  private rand(): number {
    return (this.d.rand ?? Math.random)();
  }

  private get c2Allowed(): boolean {
    return this.d.allowC2 !== false;
  }

  private onTrapSide(door: Door): boolean {
    return isOnTrapSide(this.d.traps, door, this.d.player.position.x, this.d.player.position.z);
  }

  private cancelDisarm(door: Door): void {
    const opened = this.disarmOpenedDoor;
    this.disarmingDoor = null;
    this.disarmOpenedDoor = false;
    if (this.d.traps.isDisarming?.(door.id)) {
      this.d.traps.endDisarm?.(door.id);
      if (opened && (door.angle > 0.5 || door.targetAngle > 0.5)) {
        door.command?.(0, false, this.d.player.position.x, this.d.player.position.z);
      }
    }
  }

  private resolveClosedDoor(range: number): Door | null {
    if (this.disposed || !this.d.player.alive) return null;
    const p = this.d.player.position;
    if (this.disarmingDoor) {
      const dd = this.disarmingDoor;
      const nearDisarm =
        Math.abs(p.y - dd.sillY) < 1.2 &&
        Math.hypot(p.x - dd.centerX, p.z - dd.centerZ) <= range + 0.6;
      if (nearDisarm && dd.angle <= trapSlackDeg(dd) && dd.targetAngle <= trapSlackDeg(dd)) {
        return dd;
      }
    }
    const door = this.d.doors.aimed(range);
    if (!door) return null;
    // 少し開けて罠を見つけたドアは、そのまま解除の対象にする
    if (this.d.traps.isDiscovered(door.id) && door.angle <= trapSlackDeg(door) && door.targetAngle <= trapSlackDeg(door)) {
      return door;
    }
    if (door.angle > 1 || door.targetAngle > 1) return null;
    return door;
  }

  private label(door: Door): string {
    const c2Hint = this.c2Allowed ? t(' / B C2', ' / B C2') : '';
    const reinforcedTag = door.reinforced ? t(' [補強済]', ' [Reinforced]') : '';
    if (this.d.traps.isDiscovered(door.id)) {
      const sameSide = this.onTrapSide(door);
      if (door.locked && !sameSide) {
        return this.c2Allowed
          ? t(
              `罠あり・施錠！${reinforcedTag} F 長押し: 先にキーピック解錠（その後ワイヤー切断） / B: C2 で吹き飛ばす`,
              `Trap & Locked!${reinforcedTag} Hold F: Lockpick first (then cut wire) / B: Blow with C2`,
            )
          : t(
              `罠あり・施錠！${reinforcedTag} F 長押し: 先にキーピック解錠（その後ワイヤー切断）`,
              `Trap & Locked!${reinforcedTag} Hold F: Lockpick first (then cut wire)`,
            );
      }
      if (sameSide) {
        return this.c2Allowed
          ? t(
              `罠あり！${reinforcedTag} F 長押し: ワイヤーを切断 / B: C2 で吹き飛ばす`,
              `Trap!${reinforcedTag} Hold F: Cut tripwire / B: Blow with C2`,
            )
          : t(
              `罠あり！${reinforcedTag} F 長押し: ワイヤーを切断`,
              `Trap!${reinforcedTag} Hold F: Cut tripwire`,
            );
      }
      return this.c2Allowed
        ? t(
            `罠あり！${reinforcedTag} F 長押し: 扉を少し開いてワイヤー切断 / B: C2 で吹き飛ばす`,
            `Trap!${reinforcedTag} Hold F: Crack door & cut wire / B: Blow with C2`,
          )
        : t(
            `罠あり！${reinforcedTag} F 長押し: 扉を少し開いてワイヤー切断`,
            `Trap!${reinforcedTag} Hold F: Crack door & cut wire`,
          );
    }
    if (door.locked) {
      return t(
        `ドア: 施錠${reinforcedTag} (F 長押し キーピック解錠 / G 蹴破り${c2Hint})`,
        `Door: Locked${reinforcedTag} (Hold F Lockpick / G Kick${c2Hint})`,
      );
    }
    return t(
      `ドア:${reinforcedTag} F 開閉 / ホイール 少し開けて罠を確認${c2Hint}`,
      `Door:${reinforcedTag} F Open / Wheel Crack open to check for traps${c2Hint}`,
    );
  }

  private hold(door: Door, sec: number): void {
    if (sec < TAP_SEC || this.done) return;
    const work = sec - TAP_SEC;
    const trapFound = this.d.traps.isDiscovered(door.id);
    const sameSide = trapFound && this.onTrapSide(door);
    // 発見済みの罠: 未施錠または罠と同じ面ならそのまま解除。施錠された反対側からは先にキーピック解錠が必要
    if (trapFound && (!door.locked || sameSide)) {
      if (this.disarmingDoor !== door) {
        this.disarmingDoor = door;
        this.disarmOpenedDoor = false;
        this.d.traps.beginDisarm?.(door.id);
        if (!sameSide && door.angle < SAFE_DISARM_PEEK_DEG - 1 && door.targetAngle < SAFE_DISARM_PEEK_DEG - 1) {
          this.disarmOpenedDoor = door.command?.(SAFE_DISARM_PEEK_DEG, false, this.d.player.position.x, this.d.player.position.z) !== false;
        }
      }
      const need = this.d.trap.disarmSec;
      this.workKind = 'disarm';
      this.showGauge(
        sameSide
          ? t('ワイヤーを切断中...', 'Cutting tripwire...')
          : t('扉を少し開いてワイヤーを切断中...', 'Cracking door & cutting tripwire...'),
        work / need,
      );
      if (work < need) return;
      this.done = true;
      this.disarmingDoor = null;
      this.disarmOpenedDoor = false;
      if (this.d.trap.failChance > 0 && this.rand() < this.d.trap.failChance) {
        this.d.traps.endDisarm?.(door.id);
        this.d.subtitle.show(t('しまった、起爆した！', 'Damn, it blew!'), 1.6);
        this.d.traps.detonate(door.id);
      } else {
        this.d.traps.disarm(door.id);
        this.d.subtitle.show(t('ワイヤーを切断し、罠を解除した', 'Tripwire cut — trap disarmed'), 2.0);
      }
      return;
    }
    // 施錠ドア（罠は未発見、または反対側から罠解除前の解錠）: キーピックで静かに解錠（補強ドアは ×1.8）
    if (door.locked) {
      const need = (this.d.lockpickSec ?? 3.0) * (door.reinforced ? 1.8 : 1);
      this.workKind = 'lockpick';
      this.showGauge(
        door.reinforced
          ? t('補強ドアをキーピックで解錠中...', 'Lockpicking reinforced door...')
          : t('キーピックで静かに解錠中...', 'Lockpicking door quietly...'),
        work / need,
      );
      if (work < need) return;
      this.done = true;
      door.locked = false;
      if (door.reinforced) {
        door.setReinforced?.(false);
        door.reinforced = false;
      }
      this.d.subtitle.show(
        trapFound
          ? t('キーピックで解錠した — 続けて F 長押しで罠を解除', 'Door lockpicked — Hold F to disarm trap')
          : t('キーピックで解錠した', 'Door lockpicked'),
        2.0,
      );
    }
  }

  private showGauge(text: string, value: number): void {
    this.gaugeValue = Math.max(0, Math.min(1, value));
    this.gaugeText = text;
  }

  /** 今フレーム実行中の作業種別（罠解除 / キーピック / C2 設置）。 */
  get activeWork(): 'disarm' | 'lockpick' | 'c2' | null {
    return this.lastWorkKind;
  }

  /** 毎フレーム: ゲージ表示 / C2 の設置・信管・爆発演出 */
  update(dt: number): void {
    if (this.disposed) return;
    if (this.disarmingDoor && this.workKind !== 'disarm') {
      this.cancelDisarm(this.disarmingDoor);
    }
    this.updateC2(dt);
    this.lastWorkKind = this.planting ? 'c2' : this.workKind;
    this.workKind = null;
    if (this.gaugeValue >= 0) {
      this.gaugeEl.style.display = 'block';
      this.gaugeTxt.textContent = this.gaugeText;
      this.gaugeBar.style.width = `${Math.round(this.gaugeValue * 100)}%`;
    } else {
      this.gaugeEl.style.display = 'none';
    }
    this.gaugeValue = -1; // 次フレームも保持されていなければ消える
  }

  private updateC2(dt: number): void {
    const p = this.d.player;
    const pl = this.planting;
    if (pl) {
      // 設置中: 対象のドアから離れる・ドアが開く・B を離す で中断
      const near = Math.hypot(p.position.x - pl.door.centerX, p.position.z - pl.door.centerZ) <= C2_RANGE + 0.6;
      if (!this.d.input.isDown('c2') || !near || pl.door.angle > 1 || !p.alive) {
        this.planting = null;
      } else {
        pl.sec += dt;
        this.showGauge(t('C2 爆薬を設置中...', 'Planting C2...'), pl.sec / SWAT_C2_PLANT_SEC);
        if (pl.sec >= SWAT_C2_PLANT_SEC) {
          this.planting = null;
          this.planted.push({ door: pl.door, side: pl.side, fuse: SWAT_C2_FUSE_SEC, beepT: 0 });
          this.d.subtitle.show(t('C2 設置！ 離れろ！', 'C2 set! Clear out!'), 1.8);
          this.emitBeep(pl.door, false);
        }
      }
    } else if (this.c2Allowed && this.d.input.isPointerLocked && this.d.input.wasPressed('c2')) {
      const door = this.resolveClosedDoor(C2_RANGE);
      if (door && !this.planted.some((c) => c.door === door)) {
        const side = (p.position.x - door.centerX) * door.normalX + (p.position.z - door.centerZ) * door.normalZ >= 0 ? 1 : -1;
        this.planting = { door, side, sec: 0 };
      }
    }

    for (let i = this.planted.length - 1; i >= 0; i--) {
      const c = this.planted[i]!;
      if (c.door.angle > 5 || c.door.targetAngle > 5) {
        this.planted.splice(i, 1); // 先に開けられた/蹴破られた
        continue;
      }
      c.fuse -= dt;
      c.beepT += dt;
      const urgent = c.fuse <= URGENT_AT_SEC;
      if (c.beepT >= (urgent ? URGENT_BEEP_INTERVAL : BEEP_INTERVAL)) {
        c.beepT = 0;
        this.emitBeep(c.door, urgent);
      }
      if (c.fuse <= 0) {
        this.planted.splice(i, 1);
        this.detonate(c);
      }
    }

    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i]!;
      b.t += dt;
      if (b.t < 0.45) {
        b.mesh.scale.setScalar(0.45 * (1 + b.t * 5.2));
        (b.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.85 * (1 - b.t / 0.45));
      } else {
        b.mesh.visible = false;
      }
      if (b.t > 0.55) {
        this.d.root.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
        this.blasts.splice(i, 1);
      }
    }
  }

  private emitBeep(door: Door, urgent: boolean): void {
    this.d.bus.emit('c2Beep', { pos: { x: door.centerX, y: door.sillY + 1.0, z: door.centerZ }, urgent });
  }

  private detonate(c: PlantedC2): void {
    const door = c.door;
    const p = this.d.player.position;
    // C2 の爆風はドアのブービートラップを安全に吹き飛ばす
    this.d.traps.destroy(door.id);
    door.breachExplosive(p.x, p.z);
    const dir: Vec3 = { x: -door.normalX * c.side, y: 0, z: -door.normalZ * c.side };
    const center: Vec3 = { x: door.centerX, y: door.sillY + 1.0, z: door.centerZ };
    this.d.bus.emit('c2Detonated', { doorId: door.id, pos: center, dir, radius: SWAT_C2_BLAST_RADIUS });
    this.d.bus.emit('noise', { pos: center, radius: 42, kind: 'breach', source: 'ally' });
    const mesh = new THREE.Mesh(
      FIREBALL_GEO,
      new THREE.MeshBasicMaterial({ color: 0xffaa44, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    mesh.scale.setScalar(0.45);
    mesh.position.set(center.x + dir.x * 0.45, center.y, center.z + dir.z * 0.45);
    this.d.root.add(mesh);
    this.blasts.push({ mesh, t: 0 });
    // 爆風コーン内の敵対容疑者へダメージ/スタン（民間人・投降者・味方は保護）
    this.d.entities.applyC2Blast(center, dir, SWAT_C2_BLAST_RADIUS, SWAT_C2_BLAST_HALF_ANGLE_DEG, SWAT_C2_MAX_DAMAGE, 'player');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unreg();
    for (const b of this.blasts) {
      this.d.root.remove(b.mesh);
      (b.mesh.material as THREE.Material).dispose();
    }
    this.blasts.length = 0;
    this.planted.length = 0;
    this.gaugeEl.remove();
  }
}
