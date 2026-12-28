import * as GFX from '../gfx';
import type { MapData, Vec3 } from '../core/types';
import { SHIP_MOTIF_IDS } from '../core/types';
import { subtractRects, type Rect } from './generator/Layout';
import { Rng } from './generator/Rng';
import type { TextureName } from './Materials';
import { batchStaticMeshes } from './StaticBatcher';
import { deckAxes } from './deckAxes';
import { entryTruckIndex } from './entryTruck';
import { frontSideOf } from './frontSide';

/**
 * 敷地の外側に置く「包囲網」の見た目（タイトル画面の夜の籠城現場と同じ構図）。
 * - 歩道・車道・向かいの街並み（専用生成器の機体 / 船は駐機場・岸壁の舗装だけ）
 * - 規制線のバリケード
 * - 突入側に装甲車とパトカー、他の三方にもパトカー。回転灯は毎フレーム点滅する
 *
 * 見た目だけの飾りでコライダは足さない（射撃・視線・AI の経路に影響しない）。
 * 乱数はマップのシードから作る（Math.random を消費すると AI の決定的テストがずれるため使わない）。
 */

type MatFn = (name: TextureName, color: number) => GFX.Material;

interface Strobe {
  red: GFX.MeshBasicMaterial;
  blue: GFX.MeshBasicMaterial;
  redGlow: GFX.SpriteMaterial;
  blueGlow: GFX.SpriteMaterial;
  phase: number;
  rate: number;
  /** 周りを赤青に照らす光（画質「低」では作らない） */
  light: GFX.PointLight | null;
}

/** ヘリの照明の、いつもの向き（機体の局所座標） */
const HELI_LAMP_AIM = new GFX.Vector3(1.8, -12, 0);
const HELI_LAMP_INTENSITY = 30;

/** 突入の演出が動かすヘリ */
export interface HeliRig {
  /** 姿勢を決める。呼んだ後は、いつもの揺れを止める。pitch は正で機首上げ */
  setPose(p: Vec3, yaw: number, pitch: number, roll: number): void;
  /** 照明を降下点（世界座標）へ向けて強める。null でいつもの向きと明るさへ戻す */
  aimLamp(at: Vec3 | null): void;
  /** 今の姿勢から、いつもの位置へ sec 秒で戻す */
  release(sec: number): void;
}
/** 突入の演出が動かす装甲車の後ろの扉 */
export interface TruckRig {
  /** map.vehicles の番号 */
  vehicleIndex: number;
  /** 0 = 閉じる（いつもの形）、1 = 開け放つ */
  setDoors(open01: number): void;
  /** 開いた扉を 1.5 秒ほどで閉じる。side = 隊員が並ぶ側（車の局所 z の符号）。通り道に人がいる間は待つ。onShut は 1 枚閉じるごと */
  close(side: 1 | -1, onShut: () => void): void;
}
export interface InsertionRigs {
  heli: HeliRig | null;
  trucks: readonly TruckRig[];
}

/** 装甲車の荷室の寸法（車の局所座標。+X が前） */
export const TRUCK_BODY = { rear: -4.08, bulkhead: 1.3, floor: 0.55, roof: 2.64, rearAxle: -2.75, frontAxle: 2.95 } as const;
/** 後ろの扉は、車体の側面に沿うまで開く（途中で止めると、降りる人の通り道をふさぐ） */
const TRUCK_DOOR_OPEN = (260 * Math.PI) / 180;
const TRUCK_DOOR_WIDTH = 1.16;
const TRUCK_DOOR_CLOSE_SEC = 0.9;
/** 閉じる扉が人から空ける距離（体の半幅と少しの余裕） */
const BODY_ROOM = 0.32;

interface TruckDoor {
  group: GFX.Group;
  side: number;
  open: number;
}
interface MovingDoors {
  holder: GFX.Group;
  doors: TruckDoor[];
  x: number;
  z: number;
  yaw: number;
  closing: { side: 1 | -1; t: number; onShut: () => void } | null;
}
export interface PerimeterOptions {
  urban: boolean;
  lights: 0 | 1 | 2;
  night: boolean;
  /** 突入の演出を流すことがあるか（装甲車の扉を動かせるようにしておく） */
  scene?: boolean;
  /** SWAT の今の位置。装甲車の扉が当たらないよう、閉じるときに見る */
  people?: () => Iterable<{ x: number; z: number }>;
}

/** 敷地の辺。n は外向き法線、t は辺に沿う向き。 */
interface Side {
  nx: number;
  nz: number;
  /** 敷地中心から辺までの距離 */
  half: number;
  /** 辺の長さの半分 */
  span: number;
}

const SIDEWALK = 3;
const ROAD = 12;
/** 敷地の縁から向かいの建物の正面まで */
const FACADE_OFFSET = SIDEWALK * 2 + ROAD;
const GROUND_REACH = 80;
/** 海面は霧の遠端（〜90m）を大きく超える距離まで広げ、水平線が途切れて見えないようにする */
const SEA_REACH = 180;
const SEA_Y_OUTER = -0.005;
const SEA_Y_QUAY = 0.025;
const BARRIER_OFFSET = 0.55;
const RED = 0xff2020;
const BLUE = 0x2a5cff;
/** 回転灯 1 台ぶんの明るさ */
const STROBE_INTENSITY = 7;
const LENS_OFF = 0x1a1416;

function sidesOf(map: MapData): Side[] {
  const hx = map.floor.width / 2;
  const hz = map.floor.depth / 2;
  return [
    { nx: -1, nz: 0, half: hx, span: hz },
    { nx: 1, nz: 0, half: hx, span: hz },
    { nx: 0, nz: -1, half: hz, span: hx },
    { nx: 0, nz: 1, half: hz, span: hx },
  ];
}

/** 外向き out・辺沿い along の局所座標を世界座標へ。 */
function place(side: Side, out: number, along: number): { x: number; z: number } {
  // 辺沿いの向き t = (-nz, nx)
  return { x: side.nx * (side.half + out) - side.nz * along, z: side.nz * (side.half + out) + side.nx * along };
}

/** 外向き法線の方位（Object3D.rotation.y）。ローカル +X を外向きにする角度。 */
function yawOut(side: Side): number {
  return Math.atan2(-side.nz, side.nx);
}

function box(g: GFX.Object3D, m: GFX.Material, w: number, h: number, d: number, x: number, y: number, z: number): GFX.Mesh {
  const mesh = new GFX.Mesh(new GFX.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): GFX.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = c.getContext('2d');
    if (!ctx) return null;
    draw(ctx);
  } catch {
    return null;
  }
  const tex = new GFX.CanvasTexture(c);
  tex.colorSpace = GFX.SRGBColorSpace;
  return tex;
}

/** 船の海面領域。8 通りの向きすべてで岸壁の反対側を海とする。 */
export interface SeaInfo {
  side: Side;
  pierSide: Side;
  /** 海側法線方向への開始位置（貨物船は敷地外縁 seaSide.half、客船系は pier の海側縁） */
  startCoord: number;
  rect: Rect;
  y: number;
}

/** 海側の辺と開始位置（1 引数）から海面の XZ 矩形を作る。 */
export function seaRectFromStart(side: Side, startCoord: number, reach = SEA_REACH): Rect {
  if (side.nx > 0) return { x0: startCoord, x1: side.half + reach, z0: -(side.span + reach), z1: side.span + reach };
  if (side.nx < 0) return { x0: -(side.half + reach), x1: -startCoord, z0: -(side.span + reach), z1: side.span + reach };
  if (side.nz > 0) return { x0: -(side.span + reach), x1: side.span + reach, z0: startCoord, z1: side.half + reach };
  return { x0: -(side.span + reach), x1: side.span + reach, z0: -(side.half + reach), z1: -startCoord };
}

export function pointInRect(rc: Rect, x: number, z: number, eps = 1e-4): boolean {
  return x >= rc.x0 - eps && x <= rc.x1 + eps && z >= rc.z0 - eps && z <= rc.z1 + eps;
}

/** 3 船（cargo_ship / ferry / cruise_liner）の海面情報を計算する。startCoordOverride で開始位置を 1 引数切替可能。 */
export function computeSeaInfo(map: MapData, startCoordOverride?: number): SeaInfo | null {
  if (!map.motif || !SHIP_MOTIF_IDS.has(map.motif)) return null;
  const sides = sidesOf(map);
  const front = map.entryPoints?.find((e) => e.method === 'ground');
  const sp = front?.spawn ?? map.playerSpawn;
  const pierSide = frontSideOf(map, sides, sp);
  const seaSide = sides.find((s) => s.nx === -pierSide.nx && s.nz === -pierSide.nz)!;
  let startCoord: number;
  if (startCoordOverride !== undefined) {
    startCoord = startCoordOverride;
  } else if (map.motif === 'cargo_ship') {
    startCoord = seaSide.half;
  } else {
    const pier = map.rooms.find((r) => r.id === 'pier');
    startCoord = pier
      ? pier.x * seaSide.nx + pier.z * seaSide.nz + (seaSide.nx !== 0 ? pier.width / 2 : pier.depth / 2)
      : seaSide.half;
  }
  const y = startCoord < seaSide.half - 1e-3 ? SEA_Y_QUAY : SEA_Y_OUTER;
  return { side: seaSide, pierSide, startCoord, rect: seaRectFromStart(seaSide, startCoord, SEA_REACH), y };
}

export class SiegePerimeter {
  readonly root = new GFX.Group();
  readonly sea: SeaInfo | null;
  private readonly strobes: Strobe[] = [];
  private readonly spill: GFX.PointLight | null = null;
  private readonly glowTex: GFX.Texture | null;
  private time = 0;
  private heli: GFX.Group | null = null;
  private heliBase: GFX.Vector3 | null = null;
  private heliBaseYaw = 0;
  private rotor: GFX.Group | null = null;
  private tailRotor: GFX.Group | null = null;
  private heliLamp: GFX.SpotLight | null = null;
  private heliBeacon: GFX.SpriteMaterial[] = [];
  /** 演出が姿勢を決めている間 true（update の揺れを止める） */
  private heliHeld = false;
  private heliReturn: { from: GFX.Vector3; yaw: number; pitch: number; roll: number; t: number; sec: number } | null = null;
  /** ヘリか装甲車の扉が動いて、太陽の影が古くなった */
  private shadowDirty = false;
  private shadowAt = -1;
  private readonly tmp = new GFX.Vector3();
  /** 突入の演出が動かす部品 */
  readonly rigs: InsertionRigs;
  private readonly truckRigs: TruckRig[] = [];
  private readonly sceneTruck: number;
  private moving: MovingDoors | null = null;
  private swatTex: GFX.Texture | null = null;
  private seaTex: GFX.Texture | null = null;

  constructor(map: MapData, mat: MatFn, private readonly opts: PerimeterOptions) {
    this.root.name = 'siege-perimeter';
    const rng = new Rng(((map.seed ?? 1) ^ 0x51e6e) >>> 0);
    const sides = sidesOf(map);
    this.sea = computeSeaInfo(map);
    this.sceneTruck = opts.scene ? entryTruckIndex(map) : -1;
    this.glowTex = canvasTexture(64, 64, (ctx) => {
      const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.3, 'rgba(255,255,255,0.45)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    });

    this.buildGround(map, mat, opts.urban, this.sea);
    if (this.sea) this.buildSeaSurface(this.sea.side, this.sea.startCoord, opts.night);
    if (opts.urban) for (const s of sides) this.buildBlock(s, mat, rng);
    if (opts.urban && opts.lights >= 2) for (const s of sides) this.buildStreetLamps(s, mat);
    for (const s of sides) this.buildBarrier(s, mat, this.sea);

    // 待機エリアの車両（EntryStaging が当たり付きで置いた装甲車・パトカー）。隊員はこの裏に並ぶ
    for (const [i, v] of (map.vehicles ?? []).entries()) {
      const rot = (v.rotY * Math.PI) / 180;
      if (v.kind === 'armored_truck') this.buildArmoredTruckAt(v.x, v.z, rot, mat, i);
      else this.buildPoliceCarAt(v.x, v.z, rot, mat, rng);
    }
    // 規制線の外（車道）にも応援のパトカー。海の外にある車の位置が変わらないよう乱数を引いてから海なら捨てる
    for (const s of sides) {
      const n = s.span > 14 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const along = (n === 1 ? 0 : (i - 0.5) * s.span) + rng.range(-4, 4);
        const out = rng.range(6, 9.5);
        const yaw = rng.range(-0.5, 0.5) + (rng.chance(0.5) ? Math.PI : 0);
        const strobePhase = rng.range(0, 10);
        const strobeRate = rng.range(5.5, 7.5);
        const doorOpen = rng.chance(0.5);
        const p = place(s, out, along);
        if (this.sea && pointInRect(this.sea.rect, p.x, p.z)) continue;
        this.buildPoliceCarAt(p.x, p.z, yawOut(s) + Math.PI / 2 + yaw, mat, undefined, { strobePhase, strobeRate, doorOpen });
      }
    }

    // 突入口の外壁に赤青の照り返し（影なし）。車両ごとの回転灯があるときも、壁面を拾う 1 灯として残す
    const active = map.entryPoints?.find((e) => e.id === map.activeEntryId) ?? map.entryPoints?.[0];
    const front = map.entryPoints?.find((e) => e.method === 'ground');
    const sp = front?.spawn ?? map.playerSpawn;
    this.spill = new GFX.PointLight(RED, 0, 22, 1.6);
    this.spill.position.set(sp.x, 2.6, sp.z);
    this.root.add(this.spill);
    // ヘリ降下: 屋上の上でホバリングする SWAT ヘリ（見た目のみ）
    if (active?.method === 'heli') {
      // 船では、上部構造や煙突に重ならないよう、船首の先の海の上で待つ
      const deck = active.zone === 'deck' ? deckAxes(map) : null;
      const b = deck ? deck.halfLong + 5 : 0;
      const wait = deck
        ? { x: deck.centre.x + deck.bow.x * b + deck.sea.x * 6, z: deck.centre.z + deck.bow.z * b + deck.sea.z * 6 }
        : { x: active.target.x + 7, z: active.target.z + 4 };
      this.buildHelicopter(active.target, wait, mat);
    }

    this.rigs = { heli: this.makeHeliRig(), trucks: this.truckRigs };

    batchStaticMeshes(this.root, {
      cellSize: 24,
      skip: (o) => Boolean(o.userData.dynamicStrobe) || Boolean(o.userData.dynamicHeli) || Boolean(o.userData.dynamicDoor) || (o as GFX.Light).isLight || (o as GFX.Sprite).isSprite,
    });
    this.root.traverse((obj) => {
      if ((obj as GFX.Light).isLight) (obj as GFX.Light).outdoor = true;
      if (obj === this.root || (obj as GFX.Light).isLight || obj.userData.dynamicHeli || obj.userData.dynamicDoor) return;
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    });
  }

  // ---------- 地面・街並み ----------

  private buildGround(map: MapData, mat: MatFn, urban: boolean, sea: SeaInfo | null): void {
    const hx = map.floor.width / 2;
    const hz = map.floor.depth / 2;
    const R = GROUND_REACH;
    const asphaltTex = canvasTexture(256, 256, (ctx) => {
      ctx.fillStyle = '#2c2e31';
      ctx.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 2600; i++) {
        const v = 30 + ((i * 7919) % 37);
        ctx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
        ctx.fillRect((i * 131) % 256, (i * 71 + (i >> 3)) % 256, 2, 2);
      }
    });
    if (asphaltTex) {
      asphaltTex.wrapS = asphaltTex.wrapT = GFX.RepeatWrapping;
      asphaltTex.repeat.set(R / 4, R / 4);
    }
    const asphalt = new GFX.MeshStandardMaterial({ color: 0xffffff, map: asphaltTex, roughness: 0.92 });
    // 敷地を囲む 4 枚（重ならない十字配置）。船マップでは海の矩形を subtractRects で抜く
    const baseRects: Rect[] = [
      { x0: -hx - R, z0: -hz - R, x1: hx + R, z1: -hz },
      { x0: -hx - R, z0: hz, x1: hx + R, z1: hz + R },
      { x0: -hx - R, z0: -hz, x1: -hx, z1: hz },
      { x0: hx, z0: -hz, x1: hx + R, z1: hz },
    ];
    const rects = sea ? baseRects.flatMap((rc) => subtractRects(rc, [sea.rect])) : baseRects;
    for (const rc of rects) {
      const rw = rc.x1 - rc.x0;
      const rd = rc.z1 - rc.z0;
      if (rw < 0.02 || rd < 0.02) continue;
      const g = new GFX.PlaneGeometry(rw, rd);
      const m = new GFX.Mesh(g, asphalt);
      m.rotation.x = -Math.PI / 2;
      m.position.set((rc.x0 + rc.x1) / 2, -0.005, (rc.z0 + rc.z1) / 2);
      m.castShadow = false;
      m.receiveShadow = true;
      m.userData.noShadow = true;
      m.name = 'asphalt';
      this.root.add(m);
    }
    if (!urban) return;
    // 歩道（敷地側と向かい側）と車道の破線
    const walk = mat('concrete', 0x9a9a96);
    const line = new GFX.MeshBasicMaterial({ color: 0xc8b46a });
    for (const s of sidesOf(map)) {
      // 角の正方形は X 側の辺だけが持つ（同一平面の重なりでちらつかないように）
      const len = s.span * 2 + (s.nx !== 0 ? SIDEWALK * 2 : 0);
      for (const out of [SIDEWALK / 2, SIDEWALK + ROAD + SIDEWALK / 2]) {
        const p = place(s, out, 0);
        const slab = box(this.root, walk, s.nx !== 0 ? SIDEWALK : len, 0.1, s.nx !== 0 ? len : SIDEWALK, p.x, 0.05, p.z);
        slab.castShadow = false;
        slab.receiveShadow = true;
        slab.userData.noShadow = true;
      }
      for (let a = -s.span; a <= s.span; a += 6) {
        const p = place(s, SIDEWALK + ROAD / 2, a);
        const dash = new GFX.Mesh(new GFX.PlaneGeometry(s.nx !== 0 ? 0.14 : 2.6, s.nx !== 0 ? 2.6 : 0.14), line);
        dash.rotation.x = -Math.PI / 2;
        dash.position.set(p.x, 0.005, p.z);
        dash.castShadow = false;
        dash.userData.noShadow = true;
        this.root.add(dash);
      }
    }
  }

  /** 3 船共通の海面（見た目のみ・コライダなし）。startCoord の 1 引数で外縁開始／岸壁縁開始を切り替えられる。 */
  private buildSeaSurface(seaSide: Side, startCoord: number, night: boolean): void {
    const rc = seaRectFromStart(seaSide, startCoord, SEA_REACH);
    const w = rc.x1 - rc.x0;
    const d = rc.z1 - rc.z0;
    if (w < 0.1 || d < 0.1) return;
    const y = startCoord < seaSide.half - 1e-3 ? SEA_Y_QUAY : SEA_Y_OUTER;
    const seaTex = canvasTexture(256, 256, (ctx) => {
      ctx.fillStyle = night ? '#060e1a' : '#0e2238';
      ctx.fillRect(0, 0, 256, 256);
      // 暗い紺のうねり帯
      for (let row = 0; row < 256; row += 4) {
        const wave = Math.sin((row / 256) * Math.PI * 12);
        const alpha = night ? 0.12 + wave * 0.06 : 0.16 + wave * 0.08;
        ctx.fillStyle = wave >= 0
          ? (night ? `rgba(18,38,66,${alpha.toFixed(3)})` : `rgba(30,68,108,${alpha.toFixed(3)})`)
          : (night ? `rgba(2,6,14,${(-alpha).toFixed(3)})` : `rgba(5,14,28,${(-alpha).toFixed(3)})`);
        ctx.fillRect(0, row, 256, 4);
      }
      // 細かな波目の筋（タイル境界をまたいでも途切れないよう折り返し描画）
      for (let i = 0; i < 420; i++) {
        const x = (i * 97 + (i >> 2) * 31) % 256;
        const py = (i * 53 + (i % 7) * 19) % 256;
        const len = 14 + (i % 5) * 8;
        const bright = i % 5 === 0;
        ctx.fillStyle = bright
          ? (night ? 'rgba(42,74,114,0.22)' : 'rgba(72,118,162,0.28)')
          : (night ? 'rgba(3,9,18,0.32)' : 'rgba(6,16,30,0.30)');
        ctx.fillRect(x, py, len, 2);
        if (x + len > 256) ctx.fillRect(0, py, x + len - 256, 2);
      }
    });
    if (seaTex) {
      seaTex.wrapS = seaTex.wrapT = GFX.RepeatWrapping;
      seaTex.repeat.set(Math.max(1, w / 6), Math.max(1, d / 6));
      this.seaTex = seaTex;
    }
    // 波の凹凸。無いと水面が鏡のように平らで、日差しの反射が白い板に見える
    const waves = canvasTexture(128, 128, (ctx) => {
      const img = ctx.createImageData(128, 128);
      const k = (Math.PI * 2) / 128;
      for (let v = 0; v < 128; v++) {
        for (let u = 0; u < 128; u++) {
          const a = Math.sin(k * (v * 3 + u) + 0.9 * Math.sin(k * u * 2));
          const b = Math.sin(k * (v * 5 - u * 3) + 1.7);
          const c = Math.sin(k * (u * 7 + v * 6) + 0.6 * Math.sin(k * v * 3));
          const h = 128 + 62 * a + 36 * b + 20 * c;
          const i = (v * 128 + u) * 4;
          img.data[i] = img.data[i + 1] = img.data[i + 2] = h;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    });
    if (waves) {
      waves.colorSpace = GFX.NoColorSpace;
      waves.wrapS = waves.wrapT = GFX.RepeatWrapping;
    }
    const seaMat = new GFX.MeshStandardMaterial({
      color: 0xffffff,
      map: seaTex,
      roughness: night ? 0.62 : 0.4,
      metalness: night ? 0.2 : 0.12,
      ...(waves ? { bumpMap: waves, bumpScale: night ? 0.34 : 0.22 } : {}),
    });
    const mesh = new GFX.Mesh(new GFX.PlaneGeometry(w, d), seaMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set((rc.x0 + rc.x1) / 2, y, (rc.z0 + rc.z1) / 2);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.userData.noShadow = true;
    mesh.name = 'sea-surface';
    this.root.add(mesh);
  }

  /** 通りの向かいの建物列。窓明かりは InstancedMesh 2 色でまとめる。 */
  private buildBlock(side: Side, mat: MatFn, rng: Rng): void {
    const facades: TextureName[] = ['brick', 'concrete', 'plaster', 'brick', 'siding'];
    const tints = [0x9a8c82, 0x8a8e94, 0xa49c90, 0x7e6a5e, 0x8c9298];
    const windowsWarm: GFX.Matrix4[] = [];
    const windowsCool: GFX.Matrix4[] = [];
    const windowsDark: GFX.Matrix4[] = [];
    const yaw = yawOut(side);
    const q = new GFX.Quaternion().setFromAxisAngle(new GFX.Vector3(0, 1, 0), yaw - Math.PI / 2);
    // 交差点（直交する車道）は空け、その先の角地は X 側の辺だけが建てる
    const inner = side.span + SIDEWALK;
    const ranges: [number, number][] = [[-inner, inner]];
    if (side.nx !== 0) {
      const outer = side.span + FACADE_OFFSET;
      ranges.push([-outer - 14, -outer], [outer, outer + 14]);
    }
    for (const [lo, hi] of ranges) {
    let a = lo;
    while (a < hi - 4) {
      const w = Math.min(rng.range(9, 16), hi - a);
      const h = rng.range(8, 22);
      const d = 12;
      const center = a + w / 2;
      const p = place(side, FACADE_OFFSET + d / 2, center);
      const i = rng.int(0, facades.length - 1);
      const bldg = box(this.root, mat(facades[i]!, tints[i]!), side.nx !== 0 ? d : w, h, side.nx !== 0 ? w : d, p.x, h / 2, p.z);
      bldg.castShadow = true;
      bldg.receiveShadow = true;
      // 屋上の縁
      const top = place(side, FACADE_OFFSET + 0.2, center);
      const parapet = box(this.root, mat('concrete', 0x5a5a5c), side.nx !== 0 ? 0.5 : w + 0.2, 0.45, side.nx !== 0 ? w + 0.2 : 0.5, top.x, h + 0.2, top.z);
      parapet.castShadow = false;
      parapet.userData.noShadow = true;
      // 窓
      const cols = Math.floor((w - 1.2) / 2.4);
      const rows = Math.floor((h - 1.5) / 3.1);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const along = a + 1.2 + (w - 2.4) * ((c + 0.5) / cols);
          const wp = place(side, FACADE_OFFSET - 0.03, along);
          const m4 = new GFX.Matrix4().compose(new GFX.Vector3(wp.x, 2.2 + r * 3.1, wp.z), q, new GFX.Vector3(1, 1, 1));
          const roll = rng.next();
          (roll < 0.22 ? windowsWarm : roll < 0.32 ? windowsCool : windowsDark).push(m4);
        }
      }
      a += w + rng.range(0, 1.2);
    }
    }
    const geo = new GFX.PlaneGeometry(1.2, 1.5);
    const add = (list: GFX.Matrix4[], m: GFX.Material): void => {
      if (list.length === 0) return;
      const inst = new GFX.InstancedMesh(list === windowsWarm ? geo : geo.clone(), m, list.length);
      list.forEach((m4, k) => inst.setMatrixAt(k, m4));
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.castShadow = false;
      inst.userData.noShadow = true;
      this.root.add(inst);
    };
    add(windowsWarm, new GFX.MeshBasicMaterial({ color: 0xffc98a, side: GFX.DoubleSide }));
    add(windowsCool, new GFX.MeshBasicMaterial({ color: 0xa8c8ff, side: GFX.DoubleSide }));
    add(windowsDark, new GFX.MeshStandardMaterial({ color: 0x141a22, roughness: 0.15, metalness: 0.4, side: GFX.DoubleSide }));
  }

  /** 規制線: 青白のバリケードとテープ（見た目のみ。敷地外は支持面が無いのでプレイヤーはもともと出られない）。 */
  private buildBarrier(side: Side, mat: MatFn, sea: SeaInfo | null): void {
    const len = side.span * 2;
    const white = mat('metal', 0xe8eaec);
    const blue = mat('metal', 0x1f4fa8);
    const leg = mat('metal', 0x3a3d42);
    const tape = new GFX.MeshStandardMaterial({ color: 0xe8c22a, roughness: 0.6, side: GFX.DoubleSide });
    const yaw = yawOut(side) + Math.PI / 2;
    const n = Math.max(2, Math.round(len / 4.5));
    for (let i = 0; i <= n; i++) {
      const along = -side.span + (len * i) / n;
      const p = place(side, BARRIER_OFFSET, along);
      const pInSea = sea !== null && pointInRect(sea.rect, p.x, p.z);
      if (!pInSea) {
        const g = new GFX.Group();
        g.name = 'barrier-post';
        g.position.set(p.x, 0, p.z);
        g.rotation.y = yaw;
        g.userData.noShadow = true;
        // ローカル X が辺に沿う
        const rail = box(g, i % 2 === 0 ? blue : white, 1.5, 0.22, 0.05, 0, 0.92, 0);
        rail.castShadow = false;
        rail.userData.noShadow = true;
        for (const lx of [-0.62, 0.62]) {
          for (const lz of [-0.16, 0.16]) {
            const l = box(g, leg, 0.05, 1.0, 0.05, lx, 0.5, lz);
            l.rotation.x = lz > 0 ? -0.3 : 0.3;
            l.castShadow = false;
            l.userData.noShadow = true;
          }
        }
        this.root.add(g);
      }
      if (i < n) {
        const nextAlong = -side.span + (len * (i + 1)) / n;
        const pNext = place(side, BARRIER_OFFSET, nextAlong);
        const mid = place(side, BARRIER_OFFSET, along + len / n / 2);
        const tapeInSea =
          pInSea ||
          (sea !== null && (pointInRect(sea.rect, pNext.x, pNext.z) || pointInRect(sea.rect, mid.x, mid.z)));
        if (!tapeInSea) {
          const t = new GFX.Mesh(new GFX.PlaneGeometry(len / n - 1.4, 0.08), tape);
          t.name = 'barrier-tape';
          t.position.set(mid.x, 1.05, mid.z);
          t.rotation.y = yaw;
          t.castShadow = false;
          t.userData.noShadow = true;
          this.root.add(t);
        }
      }
    }
  }

  /** 街灯: 歩道の縁に立ち、夜だけ点く。敷地の外なので当たりは無い */
  private buildStreetLamps(side: Side, mat: MatFn): void {
    const pole = mat('metal', 0x3a3f46);
    const lens = new GFX.MeshBasicMaterial({ color: this.opts.night ? 0xffd9a0 : 0x8a8f96 });
    const n = side.span > 14 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const along = ((i + 0.5) / n - 0.5) * side.span * 2;
      const base = place(side, SIDEWALK - 0.4, along);
      const head = place(side, SIDEWALK - 1.6, along);
      const meshes = [
        box(this.root, pole, 0.12, 5.6, 0.12, base.x, 2.8, base.z),
        box(this.root, pole, side.nx !== 0 ? 1.4 : 0.08, 0.08, side.nx !== 0 ? 0.08 : 1.4, (base.x + head.x) / 2, 5.6, (base.z + head.z) / 2),
        box(this.root, lens, 0.42, 0.08, 0.42, head.x, 5.52, head.z),
      ];
      for (const m of meshes) {
        m.castShadow = false;
        m.userData.noShadow = true;
      }
      if (!this.opts.night) continue;
      const lamp = new GFX.PointLight(0xffc98a, 9, 13, 1.5);
      lamp.position.set(head.x, 5.3, head.z);
      this.root.add(lamp);
    }
  }

  // ---------- 車両 ----------

  private addLightBar(
    parent: GFX.Object3D,
    x: number,
    y: number,
    z: number,
    width: number,
    rng: Rng | undefined,
    pre?: { strobePhase: number; strobeRate: number },
  ): void {
    const barBase = box(parent, new GFX.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5 }), 0.28, 0.09, width, x, y, z);
    barBase.castShadow = false;
    barBase.userData.noShadow = true;
    const red = new GFX.MeshBasicMaterial({ color: RED });
    const blue = new GFX.MeshBasicMaterial({ color: BLUE });
    const redGlow = new GFX.SpriteMaterial({ map: this.glowTex, color: RED, transparent: true, depthWrite: false, blending: GFX.AdditiveBlending });
    const blueGlow = new GFX.SpriteMaterial({ map: this.glowTex, color: BLUE, transparent: true, depthWrite: false, blending: GFX.AdditiveBlending });
    for (const [side, lens, glow] of [[-1, red, redGlow], [1, blue, blueGlow]] as const) {
      const lensMesh = box(parent, lens, 0.24, 0.12, width * 0.44, x, y + 0.09, z + (side * width) / 4);
      lensMesh.castShadow = false;
      lensMesh.userData.noShadow = true;
      lensMesh.userData.dynamicStrobe = true;
      const s = new GFX.Sprite(glow);
      s.position.set(x, y + 0.12, z + (side * width) / 4);
      s.scale.setScalar(1.6);
      parent.add(s);
    }
    let light: GFX.PointLight | null = null;
    if (this.opts.lights >= 1) {
      light = new GFX.PointLight(RED, 0, 15, 1.6);
      light.position.set(x, y + 0.7, z);
      parent.add(light);
    }
    const phase = pre ? pre.strobePhase : rng!.range(0, 10);
    const rate = pre ? pre.strobeRate : rng!.range(5.5, 7.5);
    this.strobes.push({ light, red, blue, redGlow, blueGlow, phase, rate });
  }

  private wheel(parent: GFX.Object3D, x: number, z: number, r: number, w: number, mat: MatFn): void {
    const tire = new GFX.Mesh(new GFX.CylinderGeometry(r, r, w, 16), mat('metal', 0x151517));
    tire.rotation.x = Math.PI / 2;
    tire.position.set(x, r, z);
    tire.castShadow = false;
    tire.userData.noShadow = true;
    const hub = new GFX.Mesh(new GFX.CylinderGeometry(r * 0.55, r * 0.55, w + 0.02, 10), mat('metal', 0x8a8f96));
    hub.rotation.x = Math.PI / 2;
    hub.position.copy(tire.position);
    hub.castShadow = false;
    hub.userData.noShadow = true;
    parent.add(tire, hub);
  }

  /** 白黒パトカー。ローカル X が車長（+X が前）。rotY は Object3D.rotation.y */
  private buildPoliceCarAt(
    x: number,
    z: number,
    rotY: number,
    mat: MatFn,
    rng?: Rng,
    pre?: { strobePhase: number; strobeRate: number; doorOpen: boolean },
  ): void {
    const g = new GFX.Group();
    g.name = 'police-car';
    const black = mat('metal', 0x16181c);
    const white = mat('metal', 0xe4e6e8);
    const glass = mat('glass', 0x2a3644);
    const trim = mat('metal', 0x2a2e34);
    box(g, black, 4.6, 0.62, 1.86, 0, 0.62, 0);
    box(g, white, 2.2, 0.5, 1.88, -0.1, 0.66, 0);
    box(g, glass, 2.3, 0.56, 1.66, -0.25, 1.22, 0);
    box(g, white, 2.0, 0.08, 1.64, -0.3, 1.52, 0);
    const b1 = box(g, trim, 0.08, 0.2, 1.8, 2.3, 0.46, 0);
    const b2 = box(g, trim, 0.08, 0.2, 1.8, -2.3, 0.46, 0);
    b1.castShadow = false;
    b1.userData.noShadow = true;
    b2.castShadow = false;
    b2.userData.noShadow = true;
    for (const z of [-0.65, 0.65]) {
      const hl = box(g, new GFX.MeshBasicMaterial({ color: 0xfff4d8 }), 0.03, 0.12, 0.32, 2.31, 0.72, z);
      const tl = box(g, new GFX.MeshBasicMaterial({ color: 0xa82018 }), 0.03, 0.12, 0.32, -2.31, 0.72, z);
      hl.castShadow = false;
      hl.userData.noShadow = true;
      tl.castShadow = false;
      tl.userData.noShadow = true;
    }
    for (const x of [-1.45, 1.45]) for (const z of [-0.86, 0.86]) this.wheel(g, x, z, 0.36, 0.26, mat);
    this.addLightBar(g, -0.3, 1.58, 0, 1.3, rng, pre);
    if (this.opts.night && this.opts.lights >= 2) {
      const beam = new GFX.SpotLight(0xfff1d6, 14, 18, 0.5, 0.7, 1.5);
      beam.position.set(2.4, 0.72, 0);
      beam.target.position.set(10, 0.2, 0);
      g.add(beam, beam.target);
    }
    // 開いたままの運転席ドア（現場に急行した直後の雰囲気）
    const doorOpen = pre ? pre.doorOpen : rng!.chance(0.5);
    if (doorOpen) {
      const door = box(g, black, 1.05, 0.95, 0.06, 0, 0.0, 0);
      door.geometry.translate(0.52, 0.85, 0);
      door.position.set(0.15, 0, 0.94);
      door.rotation.y = -0.9;
    }
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    g.traverse((o) => {
      if ((o as GFX.Mesh).isMesh && !o.userData.noShadow) (o as GFX.Mesh).castShadow = true;
    });
    this.root.add(g);
  }

  /**
   * SWAT の装甲車。(x, z) は当たり箱（VEHICLE_DIMS）の中心。ローカル X が車長（+X が前）。
   * 荷室は中空。後ろの 2 枚の扉はいつも閉じていて、突入の演出の間だけ開く。
   */
  private buildArmoredTruckAt(x: number, z: number, rotY: number, mat: MatFn, vehicleIndex: number): void {
    const g = new GFX.Group();
    g.name = 'armored-truck';
    const paint = (color: number, roughness: number, metalness: number): GFX.MeshStandardMaterial => new GFX.MeshStandardMaterial({ color, roughness, metalness });
    const body = paint(0x2b343e, 0.6, 0.18);
    const panel = paint(0x35404b, 0.58, 0.18);
    const inner = paint(0x59626b, 0.8, 0.05);
    const seat = paint(0x23282d, 0.95, 0);
    const dark = mat('metal', 0x0e1013);
    const trim = mat('metal', 0x3a3d42);
    const glass = mat('glass', 0x22303c);
    const flat = (m: GFX.Mesh): GFX.Mesh => {
      m.userData.noShadow = true;
      return m;
    };
    const T = TRUCK_BODY;
    const midX = (T.rear + T.bulkhead) / 2;
    const lenX = T.bulkhead - T.rear;
    const midY = (T.floor + T.roof) / 2;
    // 荷室: 床・屋根・左右の壁・運転席との仕切り
    box(g, body, lenX, 0.14, 2.4, midX, T.floor - 0.07, 0);
    box(g, body, lenX, 0.1, 2.4, midX, T.roof - 0.05, 0);
    box(g, inner, 0.08, T.roof - T.floor, 2.24, T.bulkhead - 0.04, midY, 0);
    for (const s of [-1, 1]) {
      box(g, body, lenX, T.roof - T.floor - 0.1, 0.06, midX, midY - 0.05, s * 1.17);
      flat(box(g, inner, lenX - 0.1, T.roof - T.floor - 0.12, 0.02, midX, midY - 0.05, s * 1.13));
      // 長椅子（床まで塞ぎ、後輪が荷室の中に見えないようにする）と背もたれ
      box(g, trim, 4.6, 0.4, 0.42, -1.55, T.floor + 0.2, s * 0.91);
      flat(box(g, seat, 4.6, 0.07, 0.44, -1.55, T.floor + 0.44, s * 0.9));
      flat(box(g, seat, 4.4, 0.42, 0.05, -1.55, T.floor + 0.9, s * 1.1));
      flat(box(g, trim, 4.6, 0.04, 0.04, -1.55, T.roof - 0.24, s * 0.62));
      // 外板の補強・小窓・銃眼・足場
      for (const px of [-3.75, -2.1, -0.45, 1.1]) flat(box(g, panel, 0.1, 1.86, 0.03, px, 1.64, s * 1.215));
      flat(box(g, panel, lenX, 0.12, 0.05, midX, T.roof - 0.1, s * 1.22));
      for (const px of [-2.9, -1.28, 0.33]) {
        flat(box(g, panel, 0.86, 0.36, 0.03, px, 2.22, s * 1.21));
        flat(box(g, glass, 0.7, 0.22, 0.02, px, 2.22, s * 1.232));
        flat(box(g, dark, 0.13, 0.13, 0.03, px, 1.92, s * 1.225));
      }
      // 側面の文字帯（左右 1 枚ずつの薄い板）
      flat(box(g, mat('metal', 0xd8dade), 3.1, 0.05, 0.02, -1.28, 1.2, s * 1.222));
      this.addTruckLettering(g, s);
      box(g, dark, 3.3, 0.08, 0.16, -0.1, 0.5, s * 1.2);
      // 運転席の扉と窓、鏡
      box(g, body, 1.55, 1.1, 0.08, 2.05, 1.18, s * 1.13);
      flat(box(g, glass, 0.8, 0.5, 0.03, 1.95, 2.02, s * 1.1));
      flat(box(g, trim, 0.2, 0.05, 0.04, 1.75, 1.5, s * 1.18));
      box(g, dark, 0.08, 0.34, 0.16, 2.78, 1.85, s * 1.2);
      // 車輪の覆い
      for (const wx of [T.rearAxle, T.frontAxle]) box(g, dark, 1.3, 0.1, 0.24, wx, 1.1, s * 1.17);
      for (const wx of [T.rearAxle, T.frontAxle]) this.wheel(g, wx, s * 1.08, 0.5, 0.36, mat);
      // 前照灯と尾灯
      flat(box(g, new GFX.MeshBasicMaterial({ color: 0xfff4d8 }), 0.03, 0.16, 0.26, 4.07, 1.16, s * 0.88));
      flat(box(g, new GFX.MeshBasicMaterial({ color: 0xb02018 }), 0.03, 0.22, 0.09, T.rear - 0.02, 0.62, s * 1.12));
    }
    // 運転席: 後ろへ傾いた前面の窓と、低いボンネット
    box(g, body, 1.55, 0.1, 2.24, 2.05, 2.5, 0);
    box(g, body, 0.1, 1.0, 2.24, 2.78, 1.2, 0);
    const wind = flat(box(g, glass, 0.05, 0.88, 2.06, 2.88, 2.06, 0));
    wind.rotation.z = 0.24;
    flat(box(g, body, 0.09, 0.92, 0.09, 2.9, 2.06, 0)).rotation.z = 0.24;
    const hood = box(g, body, 1.3, 0.78, 2.2, 3.42, 1.05, 0);
    const pos = hood.geometry.getAttribute('position')!;
    for (let k = 0; k < pos.count; k++) if (pos.getX(k) > 0) {
      if (pos.getY(k) > 0) pos.setY(k, pos.getY(k) - 0.16);
      pos.setZ(k, pos.getZ(k) * 0.93);
    }
    for (let k = 0; k < 4; k++) flat(box(g, dark, 0.03, 0.05, 1.2, 4.07, 0.92 + k * 0.1, 0));
    box(g, dark, 0.14, 0.3, 2.36, 4.08, 0.6, 0);
    for (const s of [-0.5, 0.5]) box(g, trim, 0.08, 0.62, 0.08, 4.1, 0.82, s);
    box(g, dark, 6.6, 0.22, 1.5, -0.1, 0.34, 0);
    // 屋根: 監視口と照明
    const hatch = new GFX.Mesh(new GFX.CylinderGeometry(0.46, 0.5, 0.1, 18), trim);
    hatch.position.set(-1.6, T.roof + 0.04, 0);
    g.add(hatch);
    const lamp = new GFX.Mesh(new GFX.CylinderGeometry(0.16, 0.2, 0.26, 14), new GFX.MeshBasicMaterial({ color: 0xfff2d0 }));
    lamp.rotation.z = Math.PI / 2;
    lamp.position.set(-0.5, T.roof + 0.2, 0.5);
    g.add(flat(lamp));
    this.addLightBar(g, 1.0, T.roof + 0.05, 0, 1.6, new Rng(0x7a11));
    // 荷室の天井の灯り（車の電源なので停電でも点く）と、後ろの踏み段
    flat(box(g, new GFX.MeshBasicMaterial({ color: 0xffd9a0 }), 3.6, 0.03, 0.1, -1.9, T.roof - 0.115, 0));
    box(g, dark, 0.22, 0.06, 1.5, T.rear - 0.02, 0.36, 0);

    // 後ろの扉。蝶番は左右の端。いつもは閉じている（当たりは車全体の箱なので、開けておくと見えない壁になる）
    const holder = new GFX.Group();
    holder.name = 'truck-doors';
    g.add(holder);
    const doors: TruckDoor[] = [];
    for (const s of [-1, 1]) {
      const d = new GFX.Group();
      d.position.set(T.rear, 0, s * 1.17);
      const h = T.roof - T.floor;
      box(d, body, 0.07, h, 1.16, 0, midY, -s * 0.58);
      flat(box(d, inner, 0.02, h - 0.2, 0.98, 0.045, midY, -s * 0.58));
      flat(box(d, panel, 0.03, 0.4, 0.64, -0.045, 2.18, -s * 0.58));
      flat(box(d, glass, 0.02, 0.24, 0.48, -0.065, 2.18, -s * 0.58));
      flat(box(d, trim, 0.05, 0.9, 0.05, -0.06, 1.5, -s * 1.02));
      holder.add(d);
      doors.push({ group: d, side: s, open: 0 });
    }
    // 演出で動かす車の扉だけ、静的バッチから外しておく
    if (vehicleIndex === this.sceneTruck) {
      holder.traverse((o) => {
        o.userData.dynamicDoor = true;
      });
      this.moving = { holder, doors, x, z, yaw: rotY, closing: null };
      const setDoor = (d: TruckDoor, open01: number): void => this.setTruckDoor(d, open01);
      this.truckRigs.push({
        vehicleIndex,
        setDoors: (open01) => {
          for (const d of doors) setDoor(d, open01);
        },
        close: (side, onShut) => {
          if (this.moving) this.moving.closing = { side, t: 0, onShut };
        },
      });
    }

    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    g.traverse((o) => {
      if ((o as GFX.Mesh).isMesh && !o.userData.noShadow) (o as GFX.Mesh).castShadow = true;
    });
    this.root.add(g);
  }

  private setTruckDoor(d: TruckDoor, open01: number): void {
    const k = Math.max(0, Math.min(1, open01));
    if (k === d.open || !this.moving) return;
    d.open = k;
    d.group.rotation.y = d.side * k * TRUCK_DOOR_OPEN;
    this.shadowDirty = true;
  }

  /** 演出の後: 建物側の扉、隊員が並ぶ側の扉の順に閉じる。通り道に人がいる間は待つ */
  private updateTruckDoors(dt: number): void {
    const m = this.moving;
    const c = m?.closing;
    if (!m || !c) return;
    c.t += dt;
    for (const d of m.doors) {
      if (d.open <= 0 || c.t < (d.side === c.side ? 0.6 : 0.1) || this.doorBlocked(m, d)) continue;
      this.setTruckDoor(d, Math.max(0, d.open - dt / TRUCK_DOOR_CLOSE_SEC));
      if (d.open <= 0) c.onShut();
    }
    if (m.doors.every((d) => d.open <= 0)) {
      m.closing = null;
      this.settleTruckDoors();
    }
  }

  /** 扉が今の角度から閉じるまでに通る扇形の中に、人がいるか */
  private doorBlocked(m: MovingDoors, d: TruckDoor): boolean {
    const cos = Math.cos(m.yaw);
    const sin = Math.sin(m.yaw);
    const angle = d.open * TRUCK_DOOR_OPEN;
    for (const p of this.opts.people?.() ?? []) {
      const lx = (p.x - m.x) * cos - (p.z - m.z) * sin - TRUCK_BODY.rear;
      const lz = ((p.x - m.x) * sin + (p.z - m.z) * cos) * d.side - 1.17;
      const r = Math.hypot(lx, lz);
      if (r > TRUCK_DOOR_WIDTH + BODY_ROOM) continue;
      if (r < BODY_ROOM) return true;
      // 閉じた向きを 0 として、開く向きに測った角度
      let at = Math.atan2(-lx, -lz);
      if (at < -Math.PI / 2) at += Math.PI * 2;
      const pad = Math.asin(BODY_ROOM / r);
      if (at > -pad && at < angle + pad) return true;
    }
    return false;
  }

  /** 閉じた扉を静的な形にまとめる（操作に移るときと、閉じ終わったとき）。開いているか、閉じる途中なら何もしない */
  settleTruckDoors(): void {
    const m = this.moving;
    if (!m || m.closing || m.doors.some((d) => d.open > 0)) return;
    this.moving = null;
    batchStaticMeshes(m.holder);
    m.holder.traverse((o) => {
      const mesh = o as GFX.Mesh;
      if (!mesh.isMesh) return;
      mesh.receiveShadow = true;
      mesh.castShadow = !mesh.userData.noShadow;
      mesh.userData.shadowSet = true;
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
    });
  }

  /** 装甲車の側面の「SWAT」。左右それぞれ外から読める向きに貼る */
  private addTruckLettering(g: GFX.Group, side: number): void {
    this.swatTex ??= canvasTexture(512, 128, (ctx) => {
      ctx.fillStyle = '#35404b';
      ctx.fillRect(0, 0, 512, 128);
      ctx.fillStyle = '#e6eaee';
      ctx.font = '900 108px Impact, "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('S W A T', 256, 68);
    });
    if (!this.swatTex) return;
    const m = new GFX.Mesh(new GFX.PlaneGeometry(1.9, 0.475), new GFX.MeshStandardMaterial({ map: this.swatTex, roughness: 0.6, metalness: 0.1 }));
    m.position.set(-1.28, 1.52, side * 1.222);
    if (side < 0) m.rotation.y = Math.PI;
    m.userData.noShadow = true;
    g.add(m);
  }

  /** 屋上の降下点の上でホバリングする SWAT ヘリ（見た目のみ。当たりなし）。局所 +X が機首、+Z が右舷 */
  private buildHelicopter(target: { x: number; y: number; z: number }, wait: { x: number; z: number }, mat: MatFn): void {
    const heli = new GFX.Group();
    heli.userData.dynamicHeli = true;
    heli.rotation.order = 'YZX';
    const body = new GFX.MeshStandardMaterial({ color: 0x3c4752, roughness: 0.62, metalness: 0.15 });
    const dark = mat('metal', 0x0c0e11);
    const trim = mat('metal', 0x3a3d42);
    const glass = mat('glass', 0x22303c);
    /** 前後で太さの違う箱（x0 → x1、前の面を fy・fz 倍にして dy だけ上下にずらす） */
    const taper = (m: GFX.Material, x0: number, x1: number, y: number, h: number, w: number, fy: number, fz: number, dy: number): GFX.Mesh => {
      const mesh = box(heli, m, x1 - x0, h, w, (x0 + x1) / 2, y, 0);
      const pos = mesh.geometry.getAttribute('position')!;
      for (let k = 0; k < pos.count; k++) {
        if (pos.getX(k) <= 0) continue;
        pos.setY(k, pos.getY(k) * fy + dy);
        pos.setZ(k, pos.getZ(k) * fz);
      }
      return mesh;
    };
    // 客室: 左右の扉は開け放し、床・天井・前後の壁だけにする
    box(heli, body, 4.9, 0.2, 2.1, 0.05, -0.86, 0);
    box(heli, body, 4.9, 0.24, 2.1, 0.05, 0.9, 0);
    box(heli, body, 1.5, 1.6, 2.1, -1.65, 0.02, 0);
    box(heli, body, 1.0, 1.6, 2.1, 2.0, 0.02, 0);
    box(heli, dark, 0.05, 1.5, 1.9, 1.47, 0.02, 0);
    box(heli, dark, 0.05, 1.5, 1.9, -0.87, 0.02, 0);
    box(heli, dark, 0.5, 0.42, 1.7, -0.6, -0.55, 0);
    // 機首と風防
    taper(body, 2.5, 3.9, -0.36, 1.2, 2.1, 0.42, 0.62, -0.16);
    taper(glass, 2.5, 3.35, 0.55, 0.86, 1.9, 0.2, 0.82, -0.34);
    for (const zz of [-1.06, 1.06]) box(heli, glass, 0.8, 0.66, 0.03, 2.05, 0.4, zz);
    // エンジンとローターの軸
    taper(body, -2.1, 1.3, 1.24, 0.5, 1.5, 0.55, 0.8, -0.1);
    for (const zz of [-0.62, 0.62]) {
      const pipe = new GFX.Mesh(new GFX.CylinderGeometry(0.2, 0.24, 0.9, 12), dark);
      pipe.rotation.z = Math.PI / 2;
      pipe.position.set(-1.9, 1.3, zz);
      heli.add(pipe);
    }
    box(heli, trim, 0.26, 0.5, 0.26, 0.1, 1.6, 0);
    // 尾部
    const boom = taper(body, 0, 4.7, 0.42, 0.95, 0.8, 0.4, 0.35, 0.2);
    boom.rotation.y = Math.PI;
    boom.position.x = -4.7;
    const fin = box(heli, body, 0.95, 1.9, 0.14, 0, 0, 0);
    fin.position.set(-7.25, 1.25, 0);
    fin.rotation.z = 0.5;
    box(heli, body, 0.75, 0.08, 2.7, -6.7, 0.5, 0);
    // 脚（車輪）
    for (const [wx, wz] of [[1.9, 0.98], [1.9, -0.98], [-6.2, 0]] as const) {
      box(heli, trim, 0.1, 0.5, 0.1, wx, wz === 0 ? 0 : -1.05, wz * 0.95);
      const w = new GFX.Mesh(new GFX.CylinderGeometry(0.25, 0.25, 0.18, 14), dark);
      w.rotation.x = Math.PI / 2;
      w.position.set(wx, wz === 0 ? -0.25 : -1.32, wz);
      heli.add(w);
    }
    // 降下用の腕（ロープを吊る。InsertionPlan の ropeTop と合わせる）
    box(heli, trim, 0.12, 0.12, 3.4, 0.2, 0.76, 0);
    // 客室の赤い灯りと航法灯
    const glowBox = (color: number, w: number, h: number, d: number, x: number, y: number, z: number): GFX.MeshBasicMaterial => {
      const m = new GFX.MeshBasicMaterial({ color });
      const b = box(heli, m, w, h, d, x, y, z);
      b.userData.noShadow = true;
      return m;
    };
    glowBox(0xff3a28, 1.6, 0.04, 0.14, 0.3, 0.76, 0);
    glowBox(0xff2a20, 0.12, 0.1, 0.1, 2.2, -0.3, -1.1);
    glowBox(0x28ff6a, 0.12, 0.1, 0.1, 2.2, -0.3, 1.1);
    if (this.opts.lights >= 1) {
      const cabin = new GFX.PointLight(0xff4a30, 5, 5, 1.6);
      cabin.position.set(0.3, 0.45, 0);
      heli.add(cabin);
    }
    const glow = (color: number, size: number, x: number, y: number, z: number): GFX.SpriteMaterial => {
      const m = new GFX.SpriteMaterial({ color, map: this.glowTex, blending: GFX.AdditiveBlending, depthWrite: false });
      const s = new GFX.Sprite(m);
      s.scale.set(size, size, 1);
      s.position.set(x, y, z);
      heli.add(s);
      return m;
    };
    this.heliBeacon = [glow(0xff2818, 1.5, -0.6, -1.05, 0), glow(0xffffff, 1.1, -7.6, 2.1, 0)];
    glow(0xfff2d0, 1.1, 1.85, -1.12, 0);

    const rotor = new GFX.Group();
    rotor.position.set(0.1, 1.85, 0);
    const blade = new GFX.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6, transparent: true, opacity: 0.55 });
    const blur = new GFX.MeshBasicMaterial({ color: 0x20262e, transparent: true, opacity: 0.16, depthWrite: false, side: GFX.DoubleSide });
    for (let i = 0; i < 4; i++) {
      const b = new GFX.Mesh(new GFX.BoxGeometry(5.6, 0.04, 0.36), blade);
      b.geometry.translate(2.9, 0, 0);
      b.rotation.set(0, (i * Math.PI) / 2, 0.04);
      b.userData.noShadow = true;
      rotor.add(b);
    }
    const disc = new GFX.Mesh(new GFX.CircleGeometry(5.7, 40), blur);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.06;
    disc.userData.noShadow = true;
    rotor.add(disc);
    heli.add(rotor);
    this.rotor = rotor;
    const tail = new GFX.Group();
    tail.position.set(-7.55, 1.85, 0.2);
    for (let i = 0; i < 2; i++) {
      const b = new GFX.Mesh(new GFX.BoxGeometry(2.3, 0.18, 0.03), blade);
      b.rotation.z = (i * Math.PI) / 2;
      b.userData.noShadow = true;
      tail.add(b);
    }
    heli.add(tail);
    this.tailRotor = tail;
    // サーチライト
    const lamp = new GFX.SpotLight(0xfff2d0, HELI_LAMP_INTENSITY, 30, 0.35, 0.5, 1.4);
    lamp.position.set(1.8, -1.05, 0);
    lamp.target.position.copy(HELI_LAMP_AIM);
    heli.add(lamp, lamp.target);
    this.heliLamp = lamp;
    heli.traverse((o) => {
      // 毎フレーム動かすので静的バッチ・行列凍結の対象から外す
      o.userData.dynamicHeli = true;
      if ((o as GFX.Mesh).isMesh && !o.userData.noShadow) (o as GFX.Mesh).castShadow = true;
    });
    heli.position.set(wait.x, target.y + 11, wait.z);
    heli.rotation.y = Math.atan2(-(target.z - heli.position.z), target.x - heli.position.x);
    this.heli = heli;
    this.heliBase = heli.position.clone();
    this.heliBaseYaw = heli.rotation.y;
    this.root.add(heli);
  }

  /** 突入の演出が動かすヘリ。無ければ null */
  private makeHeliRig(): HeliRig | null {
    const heli = this.heli;
    const lamp = this.heliLamp;
    if (!heli || !lamp) return null;
    return {
      setPose: (p, yaw, pitch, roll) => {
        this.heliHeld = true;
        this.heliReturn = null;
        heli.position.set(p.x, p.y, p.z);
        heli.rotation.set(roll, yaw, pitch);
        this.shadowDirty = true;
      },
      aimLamp: (at) => {
        if (!at) {
          lamp.target.position.copy(HELI_LAMP_AIM);
          lamp.intensity = HELI_LAMP_INTENSITY;
          return;
        }
        lamp.intensity = HELI_LAMP_INTENSITY * 3;
        heli.updateWorldMatrix(true, false);
        lamp.target.position.copy(heli.worldToLocal(this.tmp.set(at.x, at.y, at.z)));
      },
      release: (sec) => {
        if (!this.heliHeld) return;
        this.heliHeld = false;
        this.heliReturn = { from: heli.position.clone(), yaw: heli.rotation.y, pitch: heli.rotation.z, roll: heli.rotation.x, t: 0, sec: Math.max(0.01, sec) };
      },
    };
  }

  private updateHeli(dt: number): void {
    if (this.rotor) this.rotor.rotation.y += dt * 24;
    if (this.tailRotor) this.tailRotor.rotation.z += dt * 40;
    const beat = this.time % 1.1;
    if (this.heliBeacon[0]) this.heliBeacon[0].opacity = beat < 0.12 ? 1 : 0.12;
    if (this.heliBeacon[1]) this.heliBeacon[1].opacity = beat > 0.55 && beat < 0.62 ? 1 : 0;
    if (!this.heli || !this.heliBase || this.heliHeld) return;
    const y = this.heliBase.y + Math.sin(this.time * 0.9) * 0.25;
    const x = this.heliBase.x + Math.sin(this.time * 0.37) * 0.4;
    const r = this.heliReturn;
    if (!r) {
      this.heli.position.set(x, y, this.heliBase.z);
      return;
    }
    // 演出の終わりの姿勢から、いつもの位置へ戻して今の揺れに合流する
    r.t = Math.min(r.sec, r.t + dt);
    const k = GFX.MathUtils.smoothstep(r.t / r.sec, 0, 1);
    const lerp = GFX.MathUtils.lerp;
    this.heli.position.set(lerp(r.from.x, x, k), lerp(r.from.y, y, k), lerp(r.from.z, this.heliBase.z, k));
    const turn = Math.atan2(Math.sin(this.heliBaseYaw - r.yaw), Math.cos(this.heliBaseYaw - r.yaw));
    this.heli.rotation.set(r.roll * (1 - k), r.yaw + turn * k, r.pitch * (1 - k));
    this.shadowDirty = true;
    if (r.t >= r.sec) this.heliReturn = null;
  }

  /** ヘリや車の扉が動いて、太陽の影を描き直す必要があるか（読むと下りる。約 12 回/秒まで） */
  takeShadowDirty(): boolean {
    if (!this.shadowDirty) return false;
    if (this.time - this.shadowAt < 1 / 12) return false;
    this.shadowDirty = false;
    this.shadowAt = this.time;
    return true;
  }

  /** 毎フレーム: 回転灯の点滅と外壁への照り返し。 */
  update(dt: number): void {
    this.time += dt;
    // 波をゆっくり流す（凹凸も同じ座標で動く）
    if (this.seaTex) this.seaTex.offset.set((this.time * 0.02) % 1, (this.time * 0.035) % 1);
    this.updateHeli(dt);
    this.updateTruckDoors(dt);
    let redSum = 0;
    let blueSum = 0;
    for (const s of this.strobes) {
      const ph = this.time * s.rate + s.phase;
      // 2 回ずつ素早く点滅して左右が入れ替わる
      const cycle = ph % 4;
      const redOn = cycle < 2 && cycle % 1 < 0.55;
      const blueOn = cycle >= 2 && cycle % 1 < 0.55;
      s.red.color.setHex(redOn ? RED : LENS_OFF);
      s.blue.color.setHex(blueOn ? BLUE : LENS_OFF);
      s.redGlow.opacity = redOn ? 0.95 : 0;
      s.blueGlow.opacity = blueOn ? 0.95 : 0;
      if (s.light) {
        s.light.intensity = redOn || blueOn ? STROBE_INTENSITY : 0;
        s.light.color.setHex(redOn ? RED : BLUE);
      }
      if (redOn) redSum++;
      if (blueOn) blueSum++;
    }
    if (this.spill) {
      const total = redSum + blueSum;
      this.spill.intensity = total > 0 ? 9 : 0;
      if (total > 0) this.spill.color.setHex(redSum >= blueSum ? RED : BLUE);
    }
  }

  dispose(): void {
    this.glowTex?.dispose();
    this.swatTex?.dispose();
    this.strobes.length = 0;
  }
}
