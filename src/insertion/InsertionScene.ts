import * as GFX from '../gfx';
import type { AudioEngine, LoopHandle } from '../core/Audio';
import { disposeObject } from '../core/dispose';
import { t as tr } from '../core/i18n';
import type { MapData } from '../core/types';
import { HumanoidBody } from '../ai/shared/HumanoidBody';
import type { TextureLibrary } from '../world/Materials';
import type { InsertionRigs, TruckRig } from '../world/SiegePerimeter';
import {
  INSERTION,
  cameraAt,
  clamp01,
  dropHeight,
  ease,
  fadeAt,
  heliPoint,
  heliPoseAt,
  pathAt,
  pathLength,
  slideEase,
  truckEdge,
  truckPoint,
  truckWalkAt,
  type ActorPlan,
  type CameraPose,
  type EndPose,
  type HeliPose,
  type InsertionPlan,
  type Pt,
  type RopePlan,
} from './InsertionPlan';

/**
 * 突入の演出の実行。計画（InsertionPlan）どおりにカメラ・ヘリ・ロープ・隊員・字幕・音を動かす。
 * ゲームの状態（敵・隊員・武器・時間・イベント）には触らない。Math.random も使わない。
 */

export type InsertionAudio = Pick<AudioEngine, 'startRotorLoop' | 'playRopeSlide' | 'playBootLanding' | 'playTruckDoor'>;

export interface InsertionDeps {
  scene: GFX.Scene;
  camera: GFX.PerspectiveCamera;
  textures: TextureLibrary;
  audio: InsertionAudio;
  host: HTMLElement;
  rigs: InsertionRigs;
  end: EndPose;
  startHour: number;
  lowQuality: boolean;
  night: boolean;
  /** 隊員ごとの盾の有無（map.allies の順） */
  shields: readonly boolean[];
  uniform: number;
}

interface Actor {
  plan: ActorPlan;
  body: HumanoidBody;
  walked: number;
  landed: boolean;
  started: boolean;
}
interface Rope {
  plan: RopePlan;
  root: GFX.Group;
  line: GFX.Mesh;
  coil: GFX.Mesh;
}
interface Puff {
  sprite: GFX.Sprite;
  material: GFX.SpriteMaterial;
  angle: number;
  phase: number;
}

const CSS = `
.cqb-insertion .cqb-hud{display:none}
.ins-root{position:fixed;inset:0;z-index:6;pointer-events:none;overflow:hidden;color:#eef3f8;font-family:sans-serif;user-select:none}
.ins-bar{position:absolute;left:0;right:0;height:9vh;background:#000}
.ins-bar.top{top:0;transform:translateY(-100%)}
.ins-bar.bottom{bottom:0;transform:translateY(100%)}
.ins-head{position:absolute;left:4vw;bottom:calc(9vh + 26px);font:700 clamp(17px,2vw,26px)/1.35 sans-serif;letter-spacing:.04em;
padding-left:14px;border-left:4px solid #ffd24d;text-shadow:0 2px 8px rgba(0,0,0,.9);opacity:0}
.ins-skip{position:absolute;right:4vw;bottom:3vh;font:14px/1.4 sans-serif;color:#c6d0da;opacity:0}
.ins-fade{position:absolute;inset:0;background:#000;opacity:0}
`;

/** 最後まで見たか、飛ばした場面。ページを開いている間だけ覚える */
const seenKeys = new Set<string>();

export function insertionKey(mode: string, map: Pick<MapData, 'id' | 'seed' | 'motif' | 'activeEntryId'>): string {
  return [mode, map.id, map.seed ?? '', map.motif ?? '', map.activeEntryId ?? ''].join('|');
}
export function insertionSeen(key: string): boolean {
  return seenKeys.has(key);
}
/** 最後まで流したか、飛ばしたときだけ呼ぶ */
export function markInsertionSeen(key: string): void {
  seenKeys.add(key);
}

const T = INSERTION.truck;
const DOWN = new GFX.Vector3(0, -1, 0);
const UP = new GFX.Vector3(0, 1, 0);
/** 目から見た、右手・左手の高さ */
const HAND_Y = [-0.2, -0.37] as const;

export class InsertionScene {
  private time = 0;
  private finished = false;
  private disposed = false;
  private readonly root = new GFX.Group();
  private readonly dom = document.createElement('div');
  private readonly style = document.createElement('style');
  private readonly bars: HTMLElement[] = [];
  private head!: HTMLElement;
  private skip!: HTMLElement;
  private fade!: HTMLElement;
  private readonly actors: Actor[] = [];
  private readonly ropes: Rope[] = [];
  private hands: GFX.Group | null = null;
  private beam: GFX.Group | null = null;
  private readonly puffs: Puff[] = [];
  private truckRig: TruckRig | null = null;
  private cabinLight: GFX.PointLight | null = null;
  private doorsShown = -1;
  private rotor: LoopHandle | null = null;
  private rotorStopped = false;
  private readonly cues = new Set<string>();
  private readonly pose: CameraPose = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, roll: 0, fov: 60 };
  private readonly heli: HeliPose = { pos: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, roll: 0 };
  private readonly ropeTop: Pt = { x: 0, y: 0, z: 0 };
  private readonly v = new GFX.Vector3();

  constructor(
    private readonly plan: InsertionPlan,
    private readonly deps: InsertionDeps,
  ) {
    try {
      this.root.name = 'insertion';
      deps.scene.add(this.root);
      this.buildDom();
      this.buildActors();
      if (plan.heli) this.buildHeliProps();
      if (plan.truck) this.buildTruckProps();
      this.root.traverse((o) => {
        const m = o as GFX.Mesh;
        if (m.isMesh && !(m.material instanceof GFX.MeshBasicMaterial)) m.receiveShadow = true;
      });
      this.apply(0);
    } catch (e) {
      // 途中まで作った人物・DOM・音を残さない
      this.dispose();
      throw e;
    }
  }

  /** 影と部屋の明かりの中心 */
  get anchor(): Pt {
    return this.plan.anchor;
  }

  get elapsed(): number {
    return this.time;
  }

  /** dt 秒進める。終わったら true。終わった後に呼んでも何も変えず true */
  update(dt: number): boolean {
    if (this.finished || this.disposed) return true;
    if (!Number.isFinite(dt) || dt <= 0) return false;
    this.time = Math.min(this.plan.totalSec, this.time + dt);
    this.apply(dt);
    this.finished = this.time >= this.plan.totalSec;
    return this.finished;
  }

  /** 冪等。人物・ロープ・DOM・音を片付け、ヘリをいつもの位置へ返す */
  dispose(fadeSec = 1.5): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rotor?.stop(fadeSec);
    this.rotor = null;
    const rig = this.deps.rigs.heli;
    rig?.aimLamp(null);
    rig?.release(3);
    // 装甲車の扉: 最後まで見たら、操作に移ってから閉じる。途中で終えたら、いつもの「閉じた形」にする
    const truck = this.plan.truck;
    if (this.finished && truck) {
      const at = truckPoint(truck, T.edgeX, 1.4, 0);
      this.truckRig?.close(truck.side, () => this.deps.audio.playTruckDoor(at, true));
    } else this.truckRig?.setDoors(0);
    for (const a of this.actors) a.body.dispose();
    this.actors.length = 0;
    disposeObject(this.root);
    this.dom.remove();
    this.style.remove();
    document.body.classList.remove('cqb-insertion');
  }

  // ---------- 組み立て ----------

  private buildDom(): void {
    this.style.textContent = CSS;
    document.head.appendChild(this.style);
    document.body.classList.add('cqb-insertion');
    this.dom.className = 'ins-root';
    const add = (cls: string, text = ''): HTMLElement => {
      const e = document.createElement('div');
      e.className = cls;
      e.textContent = text;
      this.dom.appendChild(e);
      return e;
    };
    this.fade = add('ins-fade');
    this.bars.push(add('ins-bar top'), add('ins-bar bottom'));
    this.head = add('ins-head');
    this.skip = add('ins-skip', tr('何かキーを押すとスキップ', 'Press any key to skip'));
    this.deps.host.appendChild(this.dom);
  }

  private buildActors(): void {
    for (const plan of this.plan.actors) {
      const at = plan.path[plan.path.length - 1]!;
      const body = new HumanoidBody(at.x, at.z, (plan.finalYaw * 180) / Math.PI, this.deps.uniform, true, {
        role: 'ally',
        footY: at.y,
        textures: this.deps.textures,
        shield: this.deps.shields[plan.allyIndex] === true,
      });
      // disposeObject が共有の材質を消さないよう、先に登録しておく
      this.actors.push({ plan, body, walked: 0, landed: plan.startSec === null, started: plan.startSec === null });
      body.setReadyPose('low');
      body.group.visible = plan.startSec === null;
      this.root.add(body.group);
    }
  }

  private buildHeliProps(): void {
    const h = this.plan.heli!;
    const ropeMat = new GFX.MeshStandardMaterial({ color: 0x4a4636, roughness: 0.95 });
    const plans = this.plan.actors.some((a) => a.rope === 'B') ? [h.ropeA, h.ropeB] : [h.ropeA];
    for (const plan of plans) {
      const root = new GFX.Group();
      const line = new GFX.Mesh(new GFX.CylinderGeometry(0.026, 0.026, 1, 8), ropeMat);
      line.geometry.translate(0, -0.5, 0);
      const coil = new GFX.Mesh(new GFX.TorusGeometry(0.2, 0.026, 6, 24), ropeMat);
      coil.rotation.x = Math.PI / 2;
      coil.position.set(plan.foot.x, plan.foot.y + 0.03, plan.foot.z);
      root.add(line);
      this.root.add(root, coil);
      this.ropes.push({ plan, root, line, coil });
    }
    if (this.plan.povMode === 'move') this.hands = this.buildHands();
    if (this.deps.night) this.beam = this.buildBeam();
    if (!this.deps.lowQuality) this.buildDust();
  }

  private buildTruckProps(): void {
    const truck = this.plan.truck!;
    this.truckRig = this.deps.rigs.trucks.find((r) => r.vehicleIndex === truck.vehicleIndex) ?? null;
    if (this.deps.lowQuality) return;
    const at = truckPoint(truck, -2.6, 2.2, 0);
    const light = new GFX.PointLight(0xffcf94, 0, 5.5, 1.5);
    light.outdoor = true;
    light.position.set(at.x, at.y, at.z);
    this.root.add(light);
    this.cabinLight = light;
  }

  /** 自分の手袋の手（ロープを握った形）。カメラに付けて動かす */
  private buildHands(): GFX.Group {
    const g = new GFX.Group();
    const glove = new GFX.MeshStandardMaterial({ color: 0x23272b, roughness: 0.9 });
    const knuckle = new GFX.MeshStandardMaterial({ color: 0x3b4147, roughness: 0.7 });
    const sleeve = new GFX.MeshStandardMaterial({ color: 0x39424c, roughness: 0.95 });
    const part = (parent: GFX.Object3D, m: GFX.Material, w: number, hh: number, d: number, x: number, y: number, z: number): GFX.Mesh => {
      const mesh = new GFX.Mesh(new GFX.BoxGeometry(w, hh, d), m);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };
    for (const side of [1, -1]) {
      const hand = new GFX.Group();
      hand.name = side > 0 ? 'right' : 'left';
      // 原点がロープの中心。手のひら・巻き付いた 4 本の指・親指
      part(hand, glove, 0.05, 0.1, 0.09, side * 0.045, 0, 0.012);
      for (let i = 0; i < 4; i++) {
        const y = 0.036 - i * 0.025;
        part(hand, glove, 0.075, 0.021, 0.026, side * 0.008, y, -0.046);
        part(hand, glove, 0.024, 0.021, 0.06, -side * 0.036, y, -0.014);
        part(hand, knuckle, 0.024, 0.017, 0.014, side * 0.05, y, -0.052);
      }
      part(hand, glove, 0.06, 0.025, 0.026, side * 0.01, 0.052, 0.036).rotation.z = side * 0.3;
      // 手首から先の袖は、体の外側の下へ伸びる
      const tube = (m: GFX.Material, r0: number, r1: number, from: GFX.Vector3, to: GFX.Vector3): void => {
        const d = to.clone().sub(from);
        const len = d.length();
        const mesh = new GFX.Mesh(new GFX.CylinderGeometry(r1, r0, len, 10), m);
        mesh.position.copy(from).addScaledVector(d, 0.5);
        mesh.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / len));
        hand.add(mesh);
      };
      // 手首 → 肘 → 肩。肩は目の下の後ろなので、上腕は画面の外へ抜ける
      const wrist = new GFX.Vector3(side * 0.04, -0.015, 0.03);
      const elbow = new GFX.Vector3(side * 0.27, -0.27, 0.23);
      const shoulder = new GFX.Vector3(side * 0.21, -0.27 - HAND_Y[side > 0 ? 0 : 1], INSERTION.eyeToRope + 0.14);
      const cuff = wrist.clone().lerp(elbow, 0.24);
      tube(glove, 0.03, 0.037, wrist, cuff);
      tube(sleeve, 0.039, 0.053, cuff, elbow);
      tube(sleeve, 0.053, 0.062, elbow, shoulder);
      const joint = new GFX.Mesh(new GFX.SphereGeometry(0.054, 12, 8), sleeve);
      joint.position.copy(elbow);
      hand.add(joint);
      g.add(hand);
    }
    g.visible = false;
    this.root.add(g);
    return g;
  }

  /** 夜だけ: 照明の光の筋 */
  private buildBeam(): GFX.Group {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, 128);
      grad.addColorStop(0, 'rgba(255,244,214,0.55)');
      grad.addColorStop(0.35, 'rgba(255,244,214,0.2)');
      grad.addColorStop(1, 'rgba(255,244,214,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 4, 128);
    }
    const map = new GFX.CanvasTexture(c);
    map.colorSpace = GFX.SRGBColorSpace;
    const mat = new GFX.MeshBasicMaterial({ color: 0xfff0cc, map, transparent: true, opacity: 0.055, blending: GFX.AdditiveBlending, depthWrite: false, side: GFX.DoubleSide, fog: false });
    // 太さの違う円錐を重ねて、縁を柔らかく見せる
    const g = new GFX.Group();
    for (const k of [1, 0.84, 0.68, 0.52, 0.36]) {
      const mesh = new GFX.Mesh(new GFX.CylinderGeometry(0.14 * k, 2.8 * k, 1, 28, 1, true), mat);
      mesh.geometry.translate(0, -0.5, 0);
      g.add(mesh);
    }
    this.root.add(g);
    return g;
  }

  /** ローターの風で広がる土ぼこり */
  private buildDust(): void {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
      grad.addColorStop(0, 'rgba(255,255,255,0.8)');
      grad.addColorStop(0.5, 'rgba(255,255,255,0.28)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);
    }
    const map = new GFX.CanvasTexture(c);
    const n = 18;
    for (let i = 0; i < n; i++) {
      const material = new GFX.SpriteMaterial({ color: this.deps.night ? 0x59616c : 0xb8b2a4, map, opacity: 0, depthWrite: false });
      const sprite = new GFX.Sprite(material);
      this.root.add(sprite);
      this.puffs.push({ sprite, material, angle: i * 2.399963, phase: (i * 0.618034) % 1 });
    }
  }

  // ---------- 毎フレーム ----------

  /** 1 回だけ起こすこと */
  private once(key: string, at: number, run: () => void): void {
    if (this.time < at || this.cues.has(key)) return;
    this.cues.add(key);
    run();
  }

  private apply(dt: number): void {
    const { plan, deps } = this;
    const t = this.time;
    if (plan.heli) this.applyHeli(t, dt);
    if (plan.truck) this.applyTruck(t);
    for (const a of this.actors) this.applyActor(a, t, dt);
    cameraAt(plan, deps.end, t, this.pose);
    const cam = deps.camera;
    cam.position.set(this.pose.pos.x, this.pose.pos.y, this.pose.pos.z);
    cam.rotation.set(this.pose.pitch, this.pose.yaw, this.pose.roll);
    if (Math.abs(cam.fov - this.pose.fov) > 1e-3) {
      cam.fov = this.pose.fov;
      cam.updateProjectionMatrix();
    }
    if (this.hands) this.applyHands(t);
    this.applyDom(t);
  }

  private applyHeli(t: number, dt: number): void {
    const { plan, deps } = this;
    const h = plan.heli!;
    const AT = h.at;
    const rig = deps.rigs.heli;
    const pose = heliPoseAt(plan, t, this.heli);
    const drop = { x: h.hover.x, y: h.ropeA.foot.y, z: h.hover.z };
    if (plan.place === 'deck') {
      // 船: 海面をなでてから、甲板へ光を移す
      const onDeck = ease(t, AT.arrive * 0.5, AT.arrive + 0.05);
      const bx = drop.x - pose.pos.x;
      const bz = drop.z - pose.pos.z;
      const bl = Math.hypot(bx, bz) || 1;
      const ahead = Math.min(bl, 6);
      drop.x = GFX.MathUtils.lerp(pose.pos.x + (bx / bl) * ahead, drop.x, onDeck);
      drop.z = GFX.MathUtils.lerp(pose.pos.z + (bz / bl) * ahead, drop.z, onDeck);
      drop.y = GFX.MathUtils.lerp(0, drop.y, onDeck);
    }
    rig?.setPose(pose.pos, pose.yaw, pose.pitch, pose.roll);
    rig?.aimLamp(drop);

    if (!this.rotor && !this.rotorStopped) this.rotor = deps.audio.startRotorLoop(pose.pos);
    this.rotor?.setPos(pose.pos);
    this.once('rotorOut', AT.settle, () => {
      this.rotorStopped = true;
      this.rotor?.stop(1.5);
      this.rotor = null;
    });

    // ロープ: 上端は機体に付き、下端が落ちて届く。自分が降りた後は引き上げる
    const fall = ((t - AT.arrive) / (AT.rope - AT.arrive)) ** 2;
    const dropped = t <= AT.arrive ? 0 : clamp01(fall);
    const lift = ease(t, AT.touch + 0.05, AT.total);
    for (const r of this.ropes) {
      const top = heliPoint(pose, r.plan.local, this.ropeTop);
      this.v.set(r.plan.foot.x - top.x, r.plan.foot.y - top.y, r.plan.foot.z - top.z);
      const len = this.v.length();
      r.root.position.set(top.x, top.y, top.z);
      r.root.quaternion.setFromUnitVectors(DOWN, this.v.multiplyScalar(1 / len));
      const shown = len * dropped * (1 - lift);
      r.root.visible = shown > 0.05;
      r.line.scale.set(1, Math.max(0.05, shown), 1);
      r.coil.visible = dropped >= 1 && lift <= 0;
    }
    this.once('ropeDrop', AT.arrive, () => deps.audio.playRopeSlide(h.ropeA.foot, AT.rope - AT.arrive));

    if (this.beam) {
      const from = heliPoint(pose, { x: 1.8, y: -1.05, z: 0 }, this.ropeTop);
      this.v.set(drop.x - from.x, drop.y - from.y, drop.z - from.z);
      const len = this.v.length();
      this.beam.position.set(from.x, from.y, from.z);
      this.beam.quaternion.setFromUnitVectors(DOWN, this.v.multiplyScalar(1 / len));
      this.beam.scale.set(1, len, 1);
      // 目線では光の筋の中に入って画面が白むので、外からの絵だけに使う
      // 船の引きの画では、機体がカメラの頭上を過ぎるまで光の筋が目の前に出るので、過ぎてから見せる
      this.beam.visible = (t < plan.povSec || plan.povMode === 'fade') && (!plan.wide || t > AT.arrive * 0.3);
    }

    const wind = ease(t, AT.arrive * 0.6, AT.rope + 0.4) * (1 - ease(t, AT.touch, AT.total));
    for (const p of this.puffs) {
      p.phase = (p.phase + dt * 0.85) % 1;
      const r = 1 + p.phase * 6.5;
      const size = 0.9 + p.phase * 2.4;
      p.sprite.position.set(drop.x + Math.cos(p.angle) * r, drop.y + 0.18 + p.phase * 0.35, drop.z + Math.sin(p.angle) * r);
      p.sprite.scale.set(size, size * 0.5, 1);
      p.material.opacity = 0.32 * wind * Math.sin(Math.PI * p.phase);
    }
  }

  private applyTruck(t: number): void {
    const truck = this.plan.truck!;
    // 押し開けて勢いがつき、車体に当たって少し跳ね返る
    const k = clamp01((t - T.doorFromSec) / (T.doorToSec - T.doorFromSec));
    const open = k >= 1 ? 1 - 0.035 * Math.sin(Math.PI * clamp01((t - T.doorToSec) / 0.22)) : k * k * (2.2 - 1.2 * k);
    if (open !== this.doorsShown) {
      this.doorsShown = open;
      this.truckRig?.setDoors(open);
    }
    if (this.cabinLight) this.cabinLight.intensity = 7 * ease(t, T.doorFromSec, T.doorToSec);
    this.once('doors', T.doorFromSec, () => this.deps.audio.playTruckDoor(truckPoint(truck, T.edgeX, 1.4, 0)));
    if (this.plan.povMode !== 'move' || t < T.walkFromSec) return;
    // 自分の靴音: 0.8m ごとと、地面に降りた所
    const s = truckWalkAt(this.plan, t);
    const { x, y, z } = this.pose.pos;
    const land = truckEdge() + 0.45;
    const step = Math.floor(s / 0.8);
    if (s >= land) this.once('ownLand', 0, () => this.deps.audio.playBootLanding({ x, y: y - 1.5, z }));
    if (step > 0 && Math.abs(step * 0.8 - land) > 0.4) this.once(`step${step}`, 0, () => this.deps.audio.playBootLanding({ x, y: y - 1.6, z }, 0.4));
  }

  /** 荷室の列から降り、車の角を回って待機位置へ */
  private applyDismount(a: Actor, t: number, dt: number): void {
    const { plan, body } = a;
    const first = plan.path[0]!;
    const last = plan.path[plan.path.length - 1]!;
    const total = pathLength(plan.path);
    if (!a.started) {
      // 扉が開くまでは見えないので、その間に荷室へ立たせておく
      a.started = true;
      const out = plan.path[1]!;
      body.setPosition(first.x, first.z, first.y, false);
      body.group.rotation.y = Math.atan2(-(out.x - first.x), -(out.z - first.z));
    }
    body.group.visible = t >= T.doorFromSec;
    if (t >= plan.startSec! && a.walked < total) {
      a.walked = Math.min(total, a.walked + plan.walkSpeed * dt);
      const p = pathAt(plan.path, a.walked);
      const edge = pathLength(plan.path.slice(0, 2));
      const y = last.y + dropHeight(a.walked - edge);
      body.setPosition(p.x, p.z, y);
      if (!a.landed && a.walked >= edge + 0.45) {
        a.landed = true;
        this.deps.audio.playBootLanding({ x: p.x, y: last.y, z: p.z });
      }
      const next = pathAt(plan.path, Math.min(total, a.walked + 0.5));
      if (total - a.walked > 0.3) body.faceToward(next.x, next.z);
    }
    if (total - a.walked <= 0.3) body.faceToward(body.px - Math.sin(plan.finalYaw), body.pz - Math.cos(plan.finalYaw));
    body.tick(dt);
  }

  private applyActor(a: Actor, t: number, dt: number): void {
    const { plan, body } = a;
    const last = plan.path[plan.path.length - 1]!;
    const start = plan.startSec;
    if (start === null) {
      body.tick(dt);
      return;
    }
    if (!this.plan.heli) {
      this.applyDismount(a, t, dt);
      return;
    }
    if (t < start) return;
    const h = this.plan.heli;
    const rope = plan.rope === 'A' ? h.ropeA : h.ropeB;
    const top = heliPoint(this.heli, rope.local, this.ropeTop);
    // 機体を向いてつかまる（体はロープの外側）
    const ix = h.hover.x - top.x;
    const iz = h.hover.z - top.z;
    const il = Math.hypot(ix, iz) || 1;
    const nx = ix / il;
    const nz = iz / il;
    if (!a.started) {
      a.started = true;
      body.group.visible = true;
      body.group.rotation.y = Math.atan2(-nx, -nz);
      body.setRopeSlide(true);
      this.deps.audio.playRopeSlide({ x: top.x, y: top.y - 2, z: top.z }, h.slideSec);
    }
    if (!a.landed) {
      const k = slideEase((t - start) / h.slideSec);
      const foot = GFX.MathUtils.lerp(top.y - 2.1, rope.foot.y, k);
      const down = clamp01((top.y - foot - 1.4) / Math.max(0.1, top.y - rope.foot.y));
      const x = GFX.MathUtils.lerp(top.x, rope.foot.x, down) - nx * INSERTION.bodyToRope;
      const z = GFX.MathUtils.lerp(top.z, rope.foot.z, down) - nz * INSERTION.bodyToRope;
      body.setPosition(x, z, foot, false);
      if (t >= start + h.slideSec) {
        a.landed = true;
        body.setPosition(x, z, rope.foot.y, false);
        body.setRopeSlide(false);
        this.deps.audio.playBootLanding({ x, y: rope.foot.y, z }, 1, this.plan.place === 'deck');
      }
      body.tick(dt);
      return;
    }
    const dx = last.x - body.px;
    const dz = last.z - body.pz;
    const d = Math.hypot(dx, dz);
    if (d > 0.02) {
      const step = Math.min(d, plan.walkSpeed * dt);
      body.setPosition(body.px + (dx / d) * step, body.pz + (dz / d) * step, last.y);
      a.walked += step;
    }
    // 着いたら、開始の向きへ体を回す
    if (d > 0.35) body.faceToward(last.x, last.z);
    else body.faceToward(body.px - Math.sin(plan.finalYaw), body.pz - Math.cos(plan.finalYaw));
    body.tick(dt);
  }

  private applyHands(t: number): void {
    const hands = this.hands!;
    const AT = this.plan.heli!.at;
    hands.visible = t >= this.plan.povSec && t < AT.total - 0.02;
    if (!hands.visible) return;
    const { pos, yaw } = this.pose;
    hands.position.set(pos.x, pos.y, pos.z);
    hands.rotation.set(0, yaw, 0);
    const off = ease(t, AT.touch, AT.settle + 0.1);
    const slip = ease(t, AT.slideFrom, AT.slideFrom + 0.25) * (1 - ease(t, AT.touch - 0.2, AT.touch));
    const shiver = Math.sin(t * 47) * 0.003 * slip;
    const [right, left] = hands.children as [GFX.Object3D, GFX.Object3D];
    right.position.set(off * 0.26, HAND_Y[0] - off * 0.5 + shiver, -INSERTION.eyeToRope + off * 0.1);
    left.position.set(-off * 0.26, HAND_Y[1] - off * 0.45 - shiver, -INSERTION.eyeToRope + off * 0.1);
    this.once('ownSlide', AT.slideFrom, () => this.deps.audio.playRopeSlide(pos, AT.touch - AT.slideFrom));
    this.once('ownLand', AT.touch, () => this.deps.audio.playBootLanding({ x: pos.x, y: pos.y - 1.5, z: pos.z }, 1, this.plan.place === 'deck'));
  }

  private applyDom(t: number): void {
    const total = this.plan.totalSec;
    const bar = ease(t, 0, INSERTION.barSec) * (1 - ease(t, total - INSERTION.barSec, total));
    this.bars[0]!.style.transform = `translateY(${(bar - 1) * 100}%)`;
    this.bars[1]!.style.transform = `translateY(${(1 - bar) * 100}%)`;
    this.fade.style.opacity = String(fadeAt(this.plan, t));
    this.skip.style.opacity = String(0.85 * ease(t, 0.35, 0.6) * (1 - ease(t, total - 0.4, total - 0.1)));
    const n = this.deps.startHour;
    const truck = this.plan.kind === 'truck';
    const turn = truck ? T.actorFromSec : this.plan.heli!.at.rope;
    const deck = this.plan.place === 'deck';
    const second = t >= turn;
    const text = truck
      ? second
        ? tr('降車、車両の裏へ', 'Dismount. Stack behind the truck')
        : tr(`通報から約 ${n} 時間 — 突入班、配置につく`, `About ${n} hours in — assault team moving into position`)
      : second
        ? deck
          ? tr('甲板へファストロープ降下', 'Fast-roping onto the deck')
          : tr('ファストロープ降下', 'Fast-roping in')
        : deck
          ? tr(`通報から約 ${n} 時間 — 突入班、甲板へ`, `About ${n} hours in — assault team inbound to the deck`)
        : this.plan.place === 'terrace'
          ? tr(`通報から約 ${n} 時間 — 突入班、ルーフテラスへ`, `About ${n} hours in — assault team inbound to the roof terrace`)
          : tr(`通報から約 ${n} 時間 — 突入班、屋上へ`, `About ${n} hours in — assault team inbound to the roof`);
    if (this.head.textContent !== text) this.head.textContent = text;
    const inAt = second ? turn : 0.25;
    const outAt = second ? (truck ? T.povSec : this.plan.povSec) - 0.5 : turn - 0.25;
    this.head.style.opacity = String(ease(t, inAt, inAt + 0.3) * (1 - ease(t, outAt, outAt + 0.25)));
  }
}
