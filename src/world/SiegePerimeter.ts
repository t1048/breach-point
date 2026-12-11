import * as THREE from 'three';
import type { MapData } from '../core/types';
import { Rng } from './generator/Rng';
import type { TextureName } from './Materials';
import { batchStaticMeshes } from './StaticBatcher';

/**
 * 敷地の外側に置く「包囲網」の見た目（タイトル画面の夜の籠城現場と同じ構図）。
 * - 歩道・車道・向かいの街並み（専用生成器の機体 / 船は駐機場・岸壁の舗装だけ）
 * - 規制線のバリケード
 * - 突入側に装甲車とパトカー、他の三方にもパトカー。回転灯は毎フレーム点滅する
 *
 * 見た目だけの飾りでコライダは足さない（射撃・視線・AI の経路に影響しない）。
 * 乱数はマップのシードから作る（Math.random を消費すると AI の決定的テストがずれるため使わない）。
 */

type MatFn = (name: TextureName, color: number) => THREE.Material;

interface Strobe {
  red: THREE.MeshBasicMaterial;
  blue: THREE.MeshBasicMaterial;
  redGlow: THREE.SpriteMaterial;
  blueGlow: THREE.SpriteMaterial;
  phase: number;
  rate: number;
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
const BARRIER_OFFSET = 0.55;
const RED = 0xff2020;
const BLUE = 0x2a5cff;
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

function box(g: THREE.Object3D, m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  g.add(mesh);
  return mesh;
}

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.Texture | null {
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
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class SiegePerimeter {
  readonly root = new THREE.Group();
  private readonly strobes: Strobe[] = [];
  private readonly spill: THREE.PointLight | null = null;
  private readonly glowTex: THREE.Texture | null;
  private time = 0;
  private heli: THREE.Group | null = null;
  private heliBase: THREE.Vector3 | null = null;
  private rotor: THREE.Group | null = null;

  constructor(map: MapData, mat: MatFn, opts: { urban: boolean }) {
    this.root.name = 'siege-perimeter';
    const rng = new Rng(((map.seed ?? 1) ^ 0x51e6e) >>> 0);
    const sides = sidesOf(map);
    this.glowTex = canvasTexture(64, 64, (ctx) => {
      const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 31);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.3, 'rgba(255,255,255,0.45)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    });

    this.buildGround(map, mat, opts.urban);
    if (opts.urban) for (const s of sides) this.buildBlock(s, mat, rng);
    for (const s of sides) this.buildBarrier(s, mat);

    // 待機エリアの車両（EntryStaging が当たり付きで置いた装甲車・パトカー）。隊員はこの裏に並ぶ
    for (const v of map.vehicles ?? []) {
      const rot = (v.rotY * Math.PI) / 180;
      if (v.kind === 'armored_truck') this.buildArmoredTruckAt(v.x, v.z, rot, mat);
      else this.buildPoliceCarAt(v.x, v.z, rot, mat, rng);
    }
    // 規制線の外（車道）にも応援のパトカー
    for (const s of sides) {
      const n = s.span > 14 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const along = (n === 1 ? 0 : (i - 0.5) * s.span) + rng.range(-4, 4);
        this.buildPoliceCar(s, rng.range(6, 9.5), along, rng.range(-0.5, 0.5) + (rng.chance(0.5) ? Math.PI : 0), mat, rng);
      }
    }

    // 突入口の外壁に赤青の照り返し（ライト 1 灯だけ。影なし）
    const active = map.entryPoints?.find((e) => e.id === map.activeEntryId) ?? map.entryPoints?.[0];
    const front = map.entryPoints?.find((e) => e.method === 'ground');
    const sp = front?.spawn ?? map.playerSpawn;
    this.spill = new THREE.PointLight(RED, 0, 22, 1.6);
    this.spill.position.set(sp.x, 2.6, sp.z);
    this.root.add(this.spill);
    // ヘリ降下: 屋上の上でホバリングする SWAT ヘリ（見た目のみ）
    if (active?.method === 'heli') this.buildHelicopter(active.target, mat);

    batchStaticMeshes(this.root, {
      cellSize: 24,
      skip: (o) => Boolean(o.userData.dynamicStrobe) || Boolean(o.userData.dynamicHeli) || (o as THREE.Light).isLight || (o as THREE.Sprite).isSprite,
    });
    this.root.traverse((obj) => {
      if (obj === this.root || (obj as THREE.Light).isLight || obj.userData.dynamicHeli) return;
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    });
  }

  // ---------- 地面・街並み ----------

  private buildGround(map: MapData, mat: MatFn, urban: boolean): void {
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
      asphaltTex.wrapS = asphaltTex.wrapT = THREE.RepeatWrapping;
      asphaltTex.repeat.set(R / 4, R / 4);
    }
    const asphalt = new THREE.MeshStandardMaterial({ color: 0xffffff, map: asphaltTex, roughness: 0.92 });
    // 敷地を囲む 4 枚（重ならない十字配置）
    const rects: [number, number, number, number][] = [
      [-hx - R, -hz - R, hx + R, -hz],
      [-hx - R, hz, hx + R, hz + R],
      [-hx - R, -hz, -hx, hz],
      [hx, -hz, hx + R, hz],
    ];
    for (const [x0, z0, x1, z1] of rects) {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
      const m = new THREE.Mesh(g, asphalt);
      m.rotation.x = -Math.PI / 2;
      m.position.set((x0 + x1) / 2, -0.005, (z0 + z1) / 2);
      m.castShadow = false;
      m.receiveShadow = true;
      m.userData.noShadow = true;
      this.root.add(m);
    }
    if (!urban) return;
    // 歩道（敷地側と向かい側）と車道の破線
    const walk = mat('concrete', 0x9a9a96);
    const line = new THREE.MeshBasicMaterial({ color: 0xc8b46a });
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
        const dash = new THREE.Mesh(new THREE.PlaneGeometry(s.nx !== 0 ? 0.14 : 2.6, s.nx !== 0 ? 2.6 : 0.14), line);
        dash.rotation.x = -Math.PI / 2;
        dash.position.set(p.x, 0.005, p.z);
        dash.castShadow = false;
        dash.userData.noShadow = true;
        this.root.add(dash);
      }
    }
  }

  /** 通りの向かいの建物列。窓明かりは InstancedMesh 2 色でまとめる。 */
  private buildBlock(side: Side, mat: MatFn, rng: Rng): void {
    const facades: TextureName[] = ['brick', 'concrete', 'plaster', 'brick', 'siding'];
    const tints = [0x9a8c82, 0x8a8e94, 0xa49c90, 0x7e6a5e, 0x8c9298];
    const windowsWarm: THREE.Matrix4[] = [];
    const windowsCool: THREE.Matrix4[] = [];
    const windowsDark: THREE.Matrix4[] = [];
    const yaw = yawOut(side);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw - Math.PI / 2);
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
          const m4 = new THREE.Matrix4().compose(new THREE.Vector3(wp.x, 2.2 + r * 3.1, wp.z), q, new THREE.Vector3(1, 1, 1));
          const roll = rng.next();
          (roll < 0.22 ? windowsWarm : roll < 0.32 ? windowsCool : windowsDark).push(m4);
        }
      }
      a += w + rng.range(0, 1.2);
    }
    }
    const geo = new THREE.PlaneGeometry(1.2, 1.5);
    const add = (list: THREE.Matrix4[], m: THREE.Material): void => {
      if (list.length === 0) return;
      const inst = new THREE.InstancedMesh(list === windowsWarm ? geo : geo.clone(), m, list.length);
      list.forEach((m4, k) => inst.setMatrixAt(k, m4));
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.castShadow = false;
      inst.userData.noShadow = true;
      this.root.add(inst);
    };
    add(windowsWarm, new THREE.MeshBasicMaterial({ color: 0xffc98a, side: THREE.DoubleSide }));
    add(windowsCool, new THREE.MeshBasicMaterial({ color: 0xa8c8ff, side: THREE.DoubleSide }));
    add(windowsDark, new THREE.MeshStandardMaterial({ color: 0x141a22, roughness: 0.15, metalness: 0.4, side: THREE.DoubleSide }));
  }

  /** 規制線: 青白のバリケードとテープ（見た目のみ。敷地外は支持面が無いのでプレイヤーはもともと出られない）。 */
  private buildBarrier(side: Side, mat: MatFn): void {
    const len = side.span * 2;
    const white = mat('metal', 0xe8eaec);
    const blue = mat('metal', 0x1f4fa8);
    const leg = mat('metal', 0x3a3d42);
    const tape = new THREE.MeshStandardMaterial({ color: 0xe8c22a, roughness: 0.6, side: THREE.DoubleSide });
    const yaw = yawOut(side) + Math.PI / 2;
    const n = Math.max(2, Math.round(len / 4.5));
    for (let i = 0; i <= n; i++) {
      const along = -side.span + (len * i) / n;
      const p = place(side, BARRIER_OFFSET, along);
      const g = new THREE.Group();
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
      if (i < n) {
        const mid = place(side, BARRIER_OFFSET, along + len / n / 2);
        const t = new THREE.Mesh(new THREE.PlaneGeometry(len / n - 1.4, 0.08), tape);
        t.position.set(mid.x, 1.05, mid.z);
        t.rotation.y = yaw;
        t.castShadow = false;
        t.userData.noShadow = true;
        this.root.add(t);
      }
    }
  }

  // ---------- 車両 ----------

  private addLightBar(parent: THREE.Object3D, x: number, y: number, z: number, width: number, rng: Rng): void {
    const barBase = box(parent, new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5 }), 0.28, 0.09, width, x, y, z);
    barBase.castShadow = false;
    barBase.userData.noShadow = true;
    const red = new THREE.MeshBasicMaterial({ color: RED });
    const blue = new THREE.MeshBasicMaterial({ color: BLUE });
    const redGlow = new THREE.SpriteMaterial({ map: this.glowTex, color: RED, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const blueGlow = new THREE.SpriteMaterial({ map: this.glowTex, color: BLUE, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    for (const [side, lens, glow] of [[-1, red, redGlow], [1, blue, blueGlow]] as const) {
      const lensMesh = box(parent, lens, 0.24, 0.12, width * 0.44, x, y + 0.09, z + (side * width) / 4);
      lensMesh.castShadow = false;
      lensMesh.userData.noShadow = true;
      lensMesh.userData.dynamicStrobe = true;
      const s = new THREE.Sprite(glow);
      s.position.set(x, y + 0.12, z + (side * width) / 4);
      s.scale.setScalar(1.6);
      parent.add(s);
    }
    this.strobes.push({ red, blue, redGlow, blueGlow, phase: rng.range(0, 10), rate: rng.range(5.5, 7.5) });
  }

  private wheel(parent: THREE.Object3D, x: number, z: number, r: number, w: number, mat: MatFn): void {
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 16), mat('metal', 0x151517));
    tire.rotation.x = Math.PI / 2;
    tire.position.set(x, r, z);
    tire.castShadow = false;
    tire.userData.noShadow = true;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.02, 10), mat('metal', 0x8a8f96));
    hub.rotation.x = Math.PI / 2;
    hub.position.copy(tire.position);
    hub.castShadow = false;
    hub.userData.noShadow = true;
    parent.add(tire, hub);
  }

  /** 白黒パトカー（辺基準の配置）。yaw は「車首を辺に沿わせる」基準からのずれ */
  private buildPoliceCar(side: Side, out: number, along: number, yaw: number, mat: MatFn, rng: Rng): void {
    const p = place(side, out, along);
    this.buildPoliceCarAt(p.x, p.z, yawOut(side) + Math.PI / 2 + yaw, mat, rng);
  }

  /** 白黒パトカー。ローカル X が車長（+X が前）。rotY は Object3D.rotation.y */
  private buildPoliceCarAt(x: number, z: number, rotY: number, mat: MatFn, rng: Rng): void {
    const g = new THREE.Group();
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
      const hl = box(g, new THREE.MeshBasicMaterial({ color: 0xfff4d8 }), 0.03, 0.12, 0.32, 2.31, 0.72, z);
      const tl = box(g, new THREE.MeshBasicMaterial({ color: 0xa82018 }), 0.03, 0.12, 0.32, -2.31, 0.72, z);
      hl.castShadow = false;
      hl.userData.noShadow = true;
      tl.castShadow = false;
      tl.userData.noShadow = true;
    }
    for (const x of [-1.45, 1.45]) for (const z of [-0.86, 0.86]) this.wheel(g, x, z, 0.36, 0.26, mat);
    this.addLightBar(g, -0.3, 1.58, 0, 1.3, rng);
    // 開いたままの運転席ドア（現場に急行した直後の雰囲気）
    if (rng.chance(0.5)) {
      const door = box(g, black, 1.05, 0.95, 0.06, 0, 0.0, 0);
      door.geometry.translate(0.52, 0.85, 0);
      door.position.set(0.15, 0, 0.94);
      door.rotation.y = -0.9;
    }
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !o.userData.noShadow) (o as THREE.Mesh).castShadow = true;
    });
    this.root.add(g);
  }

  /** SWAT の装甲車。(x, z) は当たり箱（VEHICLE_DIMS）の中心。ローカル X が車長（+X が前） */
  private buildArmoredTruckAt(x: number, z: number, rotY: number, mat: MatFn): void {
    const outer = new THREE.Group();
    const g = new THREE.Group();
    // 車体は -3.2〜+5.05（荷室＋運転台）。中心を当たり箱の中心へ合わせる
    g.position.x = -0.925;
    outer.add(g);
    const body = mat('metal', 0x1d2228);
    const dark = mat('metal', 0x0e1013);
    const glass = mat('glass', 0x22303c);
    box(g, body, 6.4, 2.1, 2.5, 0, 1.6, 0);
    box(g, body, 1.9, 1.4, 2.4, 3.9, 1.25, 0);
    box(g, glass, 0.06, 0.6, 2.0, 4.86, 1.62, 0);
    box(g, dark, 0.2, 0.4, 2.5, 4.95, 0.6, 0);
    for (const z of [-1.27, 1.27]) {
      const w1 = box(g, glass, 1.2, 0.3, 0.04, -0.8, 2.1, z);
      const w2 = box(g, glass, 1.2, 0.3, 0.04, 1.3, 2.1, z);
      w1.castShadow = false;
      w1.userData.noShadow = true;
      w2.castShadow = false;
      w2.userData.noShadow = true;
    }
    for (const x of [-2.2, 0.4, 3.6]) for (const z of [-1.2, 1.2]) this.wheel(g, x, z, 0.55, 0.42, mat);
    // 側面の文字帯
    const stripe = box(g, mat('metal', 0xd8dade), 3.6, 0.32, 2.52, -0.5, 1.4, 0);
    stripe.castShadow = false;
    stripe.userData.noShadow = true;
    this.addLightBar(g, 1.7, 2.7, 0, 1.6, new Rng(0x7a11));
    // ルーフのサーチライト
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.36, 14), new THREE.MeshBasicMaterial({ color: 0xfff2d0 }));
    lamp.rotation.z = Math.PI / 2;
    lamp.position.set(-0.4, 2.9, 0.5);
    lamp.castShadow = false;
    lamp.userData.noShadow = true;
    g.add(lamp);
    // 後部の開いた扉
    const rear = box(g, body, 0.08, 1.7, 1.15, 0, 0, 0);
    rear.geometry.translate(0, 0.85, 0.58);
    rear.position.set(-3.2, 0.7, 1.2);
    rear.rotation.y = 0.9;
    outer.position.set(x, 0, z);
    outer.rotation.y = rotY;
    outer.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !o.userData.noShadow) (o as THREE.Mesh).castShadow = true;
    });
    this.root.add(outer);
  }

  /** 屋上の降下点の上でホバリングする SWAT ヘリ（見た目のみ。当たりなし） */
  private buildHelicopter(target: { x: number; y: number; z: number }, mat: MatFn): void {
    const heli = new THREE.Group();
    heli.userData.dynamicHeli = true;
    const body = mat('metal', 0x1b1f25);
    const glass = mat('glass', 0x22303c);
    box(heli, body, 4.2, 1.7, 1.9, 0, 0, 0);
    box(heli, glass, 1.2, 1.1, 1.7, 2.35, 0.1, 0);
    box(heli, body, 4.6, 0.45, 0.45, -4.3, 0.35, 0);
    box(heli, body, 0.25, 1.2, 0.12, -6.5, 0.9, 0);
    for (const zz of [-1.15, 1.15]) {
      box(heli, mat('metal', 0x3a3d42), 3.6, 0.08, 0.08, 0.2, -1.25, zz);
      box(heli, mat('metal', 0x3a3d42), 0.08, 0.4, 0.08, 1.2, -1.05, zz);
      box(heli, mat('metal', 0x3a3d42), 0.08, 0.4, 0.08, -0.8, -1.05, zz);
    }
    const rotor = new THREE.Group();
    rotor.position.set(0, 1.05, 0);
    rotor.userData.dynamicHeli = true;
    const blade = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6, transparent: true, opacity: 0.55 });
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(11, 0.04, 0.32), blade);
      b.rotation.y = (i * Math.PI) / 4;
      b.castShadow = false;
      b.userData.noShadow = true;
      rotor.add(b);
    }
    heli.add(rotor);
    this.rotor = rotor;
    // サーチライト
    const lamp = new THREE.SpotLight(0xfff2d0, 30, 30, 0.35, 0.5, 1.4);
    lamp.position.set(1.8, -0.9, 0);
    lamp.target.position.set(1.8, -12, 0);
    heli.add(lamp, lamp.target);
    heli.traverse((o) => {
      // 毎フレーム動かすので静的バッチ・行列凍結の対象から外す
      o.userData.dynamicHeli = true;
      if ((o as THREE.Mesh).isMesh && !o.userData.noShadow) (o as THREE.Mesh).castShadow = true;
    });
    heli.position.set(target.x + 7, target.y + 11, target.z + 4);
    heli.rotation.y = Math.atan2(-(target.z - heli.position.z), target.x - heli.position.x);
    this.heli = heli;
    this.heliBase = heli.position.clone();
    this.root.add(heli);
  }

  /** 毎フレーム: 回転灯の点滅と外壁への照り返し。 */
  update(dt: number): void {
    this.time += dt;
    if (this.rotor) this.rotor.rotation.y += dt * 24;
    if (this.heli && this.heliBase) {
      this.heli.position.y = this.heliBase.y + Math.sin(this.time * 0.9) * 0.25;
      this.heli.position.x = this.heliBase.x + Math.sin(this.time * 0.37) * 0.4;
    }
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
    this.strobes.length = 0;
  }
}
