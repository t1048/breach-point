import * as GFX from '../gfx';
import type { BoxDef } from '../core/types';
import type { TextureName } from './Materials';
import { blackboard, lecternDesk, lectureDeskRow, libraryStack, noticeBoard } from './SceneryUniversity';
import {
  proppedMattress, shovedSofa, stackedBoxes, stackedChairs, tippedDesk, tippedLowTable, tippedTable, toppledShelf,
} from './SceneryBarricade';
import { buffetCounter, chandelier, gamingTable, marineEngine, pipeRack, raftRack, theaterSeatRow, ventCowl } from './SceneryShip';

const DEG = Math.PI / 180;

/** WorldBuilder が破棄するマテリアルを返す。opacity < 1 はガラス。 */
export type SceneMat = (name: TextureName, color: number, opacity?: number) => GFX.Material;

/** 箱ではなく部品メッシュで描く小道具。 */
export const SCENERY_PROPS: ReadonlySet<string> = new Set([
  'bed', 'hbed', 'piano', 'stretcher', 'ivstand', 'curtain', 'medcab', 'bar', 'sofa', 'table', 'low_table',
  'teller', 'vault', 'bench', 'column', 'desk', 'chair', 'partition', 'shelf', 'metal_rack', 'tool_shelf',
  'pallet', 'container', 'crates', 'toilet', 'sink', 'stall', 'rail', 'wardrobe', 'fridge', 'bathtub',
  'counter', 'tv_board', 'lamp', 'engawa', 'post', 'planter', 'island', 'banquet_table', 'dining_table', 'conf_table',
  'booth_seat', 'kitchen_counter', 'order_counter', 'server_rack', 'noc_console', 'cooling_unit',
  'car', 'suv', 'patrol_car', 'shoe_cabinet', 'sideboard', 'credence', 'console', 'safe', 'bookshelf', 'file_cabinet',
  'pillar_display', 'waiting_bench', 'chair_row', 'gear_locker', 'barrier', 'console_bank', 'exec_desk', 'comm_desk',
  'podium', 'security_desk', 'coffee_table', 'vanity', 'cubicle_row', 'pallet_rack', 'teller_line', 'nurse_station',
  'pool_table', 'forklift', 'drums', 'jet_engine',
  'display_case', 'pedestal', 'gallery_wall', 'reception_desk', 'vending_machine', 'laundry_washer',
  'lab_bench', 'fume_hood', 'bio_tank', 'gondola_shelf', 'checkout_lane', 'freezer_case', 'cart_bay',
  'helm_console', 'ship_bunk', 'life_raft_box',
  'bollard', 'atm_kiosk', 'valet_stand', 'sign_board', 'generator_unit', 'flagpole', 'ice_machine',
  'mic_stand', 'speaker',
  'lecture_desk_row', 'blackboard', 'lectern_desk', 'library_stack', 'notice_board',
  'tipped_table', 'tipped_desk', 'tipped_low_table', 'stacked_chairs', 'toppled_shelf', 'propped_mattress', 'shoved_sofa', 'stacked_boxes',
  'marine_engine', 'pipe_rack', 'buffet_counter', 'gaming_table', 'theater_seat_row', 'chandelier',
  'banquet_set', 'flatbed_cart', 'vent_cowl', 'raft_rack',
]);

export type Builder = (g: GFX.Group, def: BoxDef, mat: SceneMat) => void;

export function box(g: GFX.Group, material: GFX.Material, w: number, h: number, d: number, x: number, y: number, z: number): void {
  if (w < 0.008 || h < 0.008 || d < 0.008) return;
  const mesh = new GFX.Mesh(new GFX.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  g.add(mesh);
}

export function cyl(g: GFX.Group, material: GFX.Material, r: number, h: number, x: number, y: number, z: number, axis: 'y' | 'x' | 'z' = 'y'): void {
  if (r < 0.004 || h < 0.008) return;
  const mesh = new GFX.Mesh(new GFX.CylinderGeometry(r, r, h, 10), material);
  mesh.position.set(x, y, z);
  if (axis === 'x') mesh.rotation.z = Math.PI / 2;
  if (axis === 'z') mesh.rotation.x = Math.PI / 2;
  g.add(mesh);
}

function bed(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const linen = mat('linen', 0xffffff);
  const blanket = mat('linen', 0xa06048);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) box(g, wood, 0.07, h * 0.34, 0.07, x * w * 0.42, h * 0.17, z * d * 0.38);
  }
  box(g, wood, w * 0.88, 0.06, d * 0.8, 0, h * 0.36, 0);
  box(g, linen, w * 0.8, h * 0.24, d * 0.7, 0, h * 0.5, d * 0.02);
  box(g, blanket, w * 0.8, h * 0.1, d * 0.38, 0, h * 0.6, d * 0.16);
  box(g, wood, w * 0.94, h * 1.05, 0.07, 0, h * 0.55, -d * 0.44);
  box(g, wood, w * 0.9, h * 0.28, 0.05, 0, h * 0.48, d * 0.42);
  box(g, linen, w * 0.26, h * 0.14, d * 0.18, -w * 0.16, h * 0.66, -d * 0.22);
  box(g, linen, w * 0.26, h * 0.14, d * 0.18, w * 0.16, h * 0.66, -d * 0.22);
}

/** 病棟用。金属フレーム、キャスター、サイドレール、白い寝台。 */
function hbed(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const metal = mat('metal', 0xd5dee6);
  const linen = mat('linen', 0xdfe4de);
  const rail = mat('metal', 0x6fa89c);
  box(g, metal, w * 0.86, 0.05, d * 0.78, 0, h * 0.42, 0);
  box(g, linen, w * 0.78, h * 0.18, d * 0.68, 0, h * 0.52, d * 0.02);
  box(g, linen, w * 0.72, h * 0.16, d * 0.22, 0, h * 0.66, -d * 0.18);
  box(g, metal, w * 0.84, h * 0.55, 0.04, 0, h * 0.72, -d * 0.4);
  box(g, rail, w * 0.5, 0.035, 0.03, 0, h * 0.7, d * 0.36);
  box(g, rail, w * 0.5, 0.035, 0.03, 0, h * 0.7, -d * 0.22);
  for (const x of [-1, 1]) {
    box(g, metal, 0.035, h * 0.28, 0.035, x * w * 0.38, h * 0.7, d * 0.36);
    box(g, metal, 0.035, h * 0.28, 0.035, x * w * 0.38, h * 0.7, -d * 0.22);
    for (const z of [-1, 1]) {
      cyl(g, metal, 0.055, 0.04, x * w * 0.36, 0.06, z * d * 0.32, 'x');
      box(g, metal, 0.04, h * 0.36, 0.04, x * w * 0.36, h * 0.2, z * d * 0.32);
    }
  }
}

function piano(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('wood', 0xffffff);
  const wood = mat('wood', 0xdcc9a8);
  const keys = mat('plaster', 0xe8e4da);
  const black = mat('metal', 0x2e2e30);
  const brass = mat('metal', 0xe6c56b);
  box(g, body, w * 0.96, h * 0.9, d * 0.58, 0, h * 0.48, -d * 0.14);
  box(g, wood, w, h * 0.045, d * 0.66, 0, h * 0.94, -d * 0.1);
  box(g, keys, w * 0.78, h * 0.045, d * 0.32, 0, h * 0.46, d * 0.28);
  box(g, wood, w * 0.82, h * 0.07, d * 0.08, 0, h * 0.52, d * 0.12);
  for (let i = -4; i <= 4; i++) {
    if (Math.abs(i) === 2) continue;
    box(g, black, w * 0.028, h * 0.03, d * 0.14, i * w * 0.078, h * 0.5, d * 0.22);
  }
  box(g, wood, w * 0.5, h * 0.2, 0.025, 0, h * 0.7, d * 0.14);
  for (const x of [-0.12, 0, 0.12]) box(g, brass, 0.028, 0.012, 0.07, x, h * 0.08, d * 0.18);
  box(g, body, w * 0.88, h * 0.05, d * 0.5, 0, h * 0.04, -d * 0.1);
}

function stretcher(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const metal = mat('metal', 0xffffff);
  const pad = mat('linen', 0xcfd8d2);
  box(g, metal, w * 0.92, 0.04, d * 0.12, 0, h * 0.55, -d * 0.38);
  box(g, metal, w * 0.92, 0.04, d * 0.12, 0, h * 0.55, d * 0.38);
  box(g, pad, w * 0.78, h * 0.16, d * 0.7, 0, h * 0.66, 0);
  box(g, linenMat(mat), w * 0.7, 0.02, d * 0.22, 0, h * 0.76, -d * 0.12);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      cyl(g, metal, 0.06, 0.05, x * w * 0.38, 0.08, z * d * 0.36, 'x');
      box(g, metal, 0.04, h * 0.48, 0.04, x * w * 0.38, h * 0.28, z * d * 0.36);
    }
  }
}

function linenMat(mat: SceneMat): GFX.Material {
  return mat('linen', 0xdfe4de);
}

function ivstand(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { height: h } = def;
  const metal = mat('metal', 0xd5dde4);
  const bag = mat('linen', 0xdff5ea);
  cyl(g, metal, 0.18, 0.04, 0, 0.03, 0);
  cyl(g, metal, 0.025, h * 0.86, 0, h * 0.46, 0);
  box(g, metal, 0.36, 0.02, 0.02, 0, h * 0.9, 0);
  box(g, bag, 0.12, 0.18, 0.04, 0.12, h * 0.72, 0);
}

function curtain(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const metal = mat('metal', 0xc5ccd2);
  const cloth = mat('linen', 0xd3dcd6);
  box(g, metal, w, 0.04, d, 0, h - 0.03, 0);
  box(g, cloth, w * 0.46, h * 0.86, d * 0.7, -w * 0.24, h * 0.44, 0);
  box(g, cloth, w * 0.46, h * 0.86, d * 0.7, w * 0.24, h * 0.44, 0);
}

function medcab(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0xdde2e2);
  const glass = mat('glass', 0xd5eee8, 0.45);
  const cross = mat('linen', 0x2a7a52);
  box(g, body, w, h * 0.92, d * 0.86, 0, h * 0.48, -d * 0.04);
  box(g, glass, w * 0.38, h * 0.62, 0.02, -w * 0.22, h * 0.52, d * 0.42);
  box(g, glass, w * 0.38, h * 0.62, 0.02, w * 0.22, h * 0.52, d * 0.42);
  box(g, cross, w * 0.08, h * 0.28, 0.025, 0, h * 0.55, d * 0.44);
  box(g, cross, w * 0.22, h * 0.08, 0.025, 0, h * 0.55, d * 0.44);
}

function bar(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xe8dcc4);
  const front = mat('wood', 0xffffff);
  const metal = mat('metal', 0xc8a860);
  box(g, front, w, h * 0.7, d * 0.82, 0, h * 0.35, 0);
  box(g, wood, w * 1.04, h * 0.1, d * 1.05, 0, h * 0.74, 0.02);
  cyl(g, metal, 0.035, w * 0.86, 0, h * 0.28, d * 0.46, 'x');
  for (const x of [-0.28, -0.1, 0.1, 0.28]) {
    const bottle = mat('glass', 0xd8f5c8, 0.72);
    cyl(g, bottle, 0.045, h * 0.28, x * w, h * 0.96, -d * 0.08);
  }
}

function sofa(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const cloth = mat('fabric', 0xffffff);
  const seat = mat('linen', 0xd0ccc2);
  const leg = mat('wood', 0x4a3428);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) box(g, leg, 0.06, h * 0.16, 0.06, x * w * 0.42, h * 0.08, z * d * 0.36);
  }
  box(g, cloth, w * 0.92, h * 0.28, d * 0.84, 0, h * 0.32, d * 0.02);
  box(g, cloth, w * 0.96, h * 0.48, d * 0.18, 0, h * 0.66, -d * 0.38);
  box(g, cloth, d * 0.18, h * 0.42, d * 0.62, -w * 0.44, h * 0.5, d * 0.02);
  box(g, cloth, d * 0.18, h * 0.42, d * 0.62, w * 0.44, h * 0.5, d * 0.02);
  box(g, seat, w * 0.36, h * 0.1, d * 0.42, -w * 0.18, h * 0.5, d * 0.06);
  box(g, seat, w * 0.36, h * 0.1, d * 0.42, w * 0.18, h * 0.5, d * 0.06);
}

function table(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  box(g, wood, w, Math.min(0.06, h * 0.14), d, 0, h - 0.03, 0);
  const leg = Math.max(0.04, Math.min(w, d) * 0.08);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      box(g, wood, leg, h - 0.06, leg, x * (w / 2 - leg), (h - 0.06) / 2, z * (d / 2 - leg));
    }
  }
}

function teller(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const stone = mat('marble', 0xffffff);
  const metal = mat('metal', 0xd8dee6);
  const glass = mat('glass', 0xd5e4f0, 0.38);
  const slot = mat('metal', 0x2a3038);
  box(g, stone, w, h * 0.58, d * 0.9, 0, h * 0.29, 0);
  box(g, stone, w * 1.02, 0.06, d, 0, h * 0.62, 0);
  box(g, slot, w * 0.34, 0.045, d * 0.16, 0, h * 0.55, d * 0.4);
  box(g, metal, 0.045, h * 0.78, 0.045, -w * 0.38, h * 0.98, d * 0.02);
  box(g, metal, 0.045, h * 0.78, 0.045, w * 0.38, h * 0.98, d * 0.02);
  box(g, glass, w * 0.7, h * 0.62, 0.02, 0, h * 1.02, d * 0.02);
  box(g, metal, w * 0.76, 0.04, 0.05, 0, h * 1.34, d * 0.02);
}

function vault(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const metal = mat('metal', 0xc5ccd4);
  const dark = mat('metal', 0x6e7680);
  box(g, dark, w, h, d * 0.35, 0, h / 2, -d * 0.2);
  box(g, metal, w * 0.78, h * 0.82, d * 0.7, 0, h * 0.48, d * 0.05);
  cyl(g, dark, Math.min(w, h) * 0.16, d * 0.2, 0, h * 0.48, d * 0.42, 'z');
  for (const y of [0.3, 0.5, 0.7]) {
    cyl(g, dark, 0.035, d * 0.12, w * 0.28, h * y, d * 0.4, 'z');
  }
}

function bench(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const metal = mat('metal', 0xb7bdc4);
  box(g, wood, w, h * 0.12, d * 0.9, 0, h * 0.48, 0);
  box(g, wood, w, h * 0.42, d * 0.12, 0, h * 0.72, -d * 0.38);
  for (const x of [-w * 0.38, w * 0.38]) {
    box(g, metal, 0.05, h * 0.46, 0.05, x, h * 0.23, 0);
  }
}

function column(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const stone = mat('marble', 0xffffff);
  const r = Math.min(w, d) * 0.42;
  box(g, stone, w, h * 0.08, d, 0, h * 0.04, 0);
  box(g, stone, w * 1.05, h * 0.07, d * 1.05, 0, h * 0.94, 0);
  cyl(g, stone, r, h * 0.78, 0, h * 0.48, 0);
}

function desk(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const screen = mat('metal', 0x243040);
  box(g, wood, w, 0.05, d, 0, h - 0.03, 0);
  box(g, wood, w * 0.28, h - 0.08, d * 0.86, -w * 0.32, (h - 0.08) / 2, 0);
  box(g, wood, 0.05, h - 0.08, d * 0.8, w * 0.4, (h - 0.08) / 2, 0);
  box(g, screen, w * 0.22, h * 0.32, 0.03, w * 0.12, h + h * 0.14, -d * 0.12);
  box(g, mat('metal', 0x9aa3ad), 0.04, h * 0.08, 0.04, w * 0.12, h + 0.01, -d * 0.12);
}

function chair(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const cloth = mat('fabric', 0xffffff);
  box(g, cloth, w * 0.86, 0.06, d * 0.86, 0, h * 0.48, 0);
  box(g, cloth, w * 0.84, h * 0.42, 0.05, 0, h * 0.74, -d * 0.4);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      box(g, wood, 0.04, h * 0.46, 0.04, x * w * 0.38, h * 0.23, z * d * 0.38);
    }
  }
}

function partition(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const panel = mat('panel', 0xdde2e8);
  const metal = mat('metal', 0x5d6b7a);
  const cap = mat('metal', 0x2f6f9f);
  const footD = Math.max(d, 0.1);
  box(g, metal, 0.08, h * 0.14, footD, -w * 0.42, h * 0.07, 0);
  box(g, metal, 0.08, h * 0.14, footD, w * 0.42, h * 0.07, 0);
  box(g, metal, 0.04, h * 0.78, 0.04, -w * 0.46, h * 0.48, 0);
  box(g, metal, 0.04, h * 0.78, 0.04, w * 0.46, h * 0.48, 0);
  box(g, panel, w * 0.86, h * 0.58, Math.max(d * 0.7, 0.03), 0, h * 0.48, 0);
  box(g, cap, w * 0.96, 0.045, Math.max(d, 0.06), 0, h * 0.84, 0);
}

function shelf(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const metal = mat('metal', 0xffffff);
  box(g, metal, 0.05, h, d * 0.9, -w * 0.46, h / 2, 0);
  box(g, metal, 0.05, h, d * 0.9, w * 0.46, h / 2, 0);
  for (let i = 1; i <= 4; i++) {
    box(g, metal, w * 0.92, 0.03, d * 0.86, 0, h * (i / 5), 0);
  }
  box(g, mat('wood', 0xc4a574), w * 0.28, h * 0.12, d * 0.5, -w * 0.12, h * 0.28, 0);
}

function pallet(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xd7b07a);
  for (const z of [-d * 0.32, 0, d * 0.32]) box(g, wood, w, h * 0.35, d * 0.12, 0, h * 0.2, z);
  for (const x of [-w * 0.32, 0, w * 0.32]) box(g, wood, w * 0.1, h * 0.45, d * 0.9, x, h * 0.62, 0);
}

function container(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const metal = mat('corrugated', 0xffffff);
  const dark = mat('metal', 0x3d4450);
  box(g, metal, w * 0.92, h * 0.88, d * 0.92, 0, h * 0.48, 0);
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) box(g, dark, 0.07, h * 0.96, 0.07, x * w * 0.46, h * 0.48, z * d * 0.46);
  }
  for (const y of [0.28, 0.5, 0.72]) box(g, dark, w * 0.9, 0.025, 0.02, 0, h * y, d * 0.48);
  box(g, dark, 0.025, h * 0.62, 0.02, 0, h * 0.48, d * 0.49);
  box(g, dark, w * 0.16, 0.05, 0.03, w * 0.22, h * 0.48, d * 0.49);
}

function toilet(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const ceramic = mat('plaster', 0xdfe0da);
  box(g, ceramic, w * 0.7, h * 0.42, d * 0.55, 0, h * 0.28, -d * 0.08);
  cyl(g, ceramic, Math.min(w, d) * 0.28, h * 0.16, 0, h * 0.52, d * 0.05);
  box(g, ceramic, w * 0.62, h * 0.08, d * 0.48, 0, h * 0.62, d * 0.02);
  box(g, ceramic, w * 0.55, h * 0.32, d * 0.22, 0, h * 0.78, -d * 0.32);
}

function sink(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const ceramic = mat('plaster', 0xdfe0da);
  const metal = mat('metal', 0xd5dbe2);
  box(g, ceramic, w * 0.28, h * 0.7, d * 0.28, 0, h * 0.35, 0);
  box(g, ceramic, w * 0.9, h * 0.16, d * 0.7, 0, h * 0.74, 0);
  box(g, ceramic, w * 0.55, h * 0.08, d * 0.35, 0, h * 0.84, d * 0.05);
  cyl(g, metal, 0.015, h * 0.22, 0, h * 0.95, -d * 0.05);
  box(g, metal, 0.08, 0.02, 0.04, 0, h * 0.95, d * 0.02);
}

function stall(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const panel = mat('plaster', 0xd8dcd8);
  const metal = mat('metal', 0x8e9894);
  box(g, panel, w, h * 0.78, d, 0, h * 0.52, 0);
  box(g, metal, w, 0.04, d * 1.2, 0, h * 0.92, 0);
  box(g, metal, 0.04, h * 0.9, d * 1.15, -w * 0.48, h * 0.48, 0);
}

function rail(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const metal = mat('metal', 0xd5dbe3);
  const alongX = w >= d;
  const length = alongX ? w : d;
  const thick = Math.max(alongX ? d : w, 0.04);
  box(g, metal, alongX ? length : thick, 0.04, alongX ? thick : length, 0, h - 0.03, 0);
  box(g, metal, alongX ? length : thick * 0.6, 0.025, alongX ? thick * 0.6 : length, 0, h * 0.48, 0);
  const posts = Math.max(2, Math.round(length / 0.75));
  for (let i = 0; i < posts; i++) {
    const t = posts === 1 ? 0 : -length / 2 + (length * i) / (posts - 1);
    box(g, metal, 0.035, h, 0.035, alongX ? t : 0, h / 2, alongX ? 0 : t);
  }
}

function wardrobe(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const door = mat('wood', 0xb08d5e);
  box(g, wood, w, h, d * 0.86, 0, h / 2, -d * 0.04);
  box(g, mat('wood', 0x5c4030), w, 0.04, d * 0.2, 0, h * 0.96, d * 0.4);
  box(g, door, w * 0.46, h * 0.82, 0.04, -w * 0.24, h * 0.48, d * 0.44);
  box(g, door, w * 0.46, h * 0.82, 0.04, w * 0.24, h * 0.48, d * 0.44);
  box(g, mat('wood', 0x3d2a1c), 0.03, h * 0.82, 0.02, 0, h * 0.48, d * 0.47);
}

function fridge(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const metal = mat('metal', 0xd0d4d8);
  box(g, metal, w, h * 0.62, d, 0, h * 0.68, 0);
  box(g, metal, w, h * 0.32, d, 0, h * 0.16, 0);
  box(g, mat('metal', 0x9aa3ad), w * 0.08, 0.28, 0.03, w * 0.36, h * 0.62, d * 0.5);
}

function bathtub(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const ceramic = mat('plaster', 0xd8dcd8);
  box(g, ceramic, w, h * 0.7, d, 0, h * 0.35, 0);
  box(g, mat('glass', 0xd5e8ee, 0.35), w * 0.7, h * 0.18, d * 0.55, 0, h * 0.62, 0);
  cyl(g, mat('metal', 0xd5dbe2), 0.02, h * 0.28, -w * 0.28, h * 0.85, -d * 0.2);
}

function counter(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const top = mat('wood', 0xc9b48e);
  const metal = mat('metal', 0xd5dbe2);
  box(g, wood, w * 0.96, h * 0.72, d * 0.9, 0, h * 0.36, 0);
  box(g, mat('wood', 0x5c4030), 0.02, h * 0.62, 0.02, 0, h * 0.34, d * 0.42);
  box(g, top, w, h * 0.08, d, 0, h * 0.76, 0);
  box(g, mat('plaster', 0xe8e4dc), w * 0.28, 0.04, d * 0.42, w * 0.22, h * 0.78, 0);
  box(g, mat('metal', 0x8a9094), w * 0.16, 0.03, d * 0.22, w * 0.22, h * 0.8, 0);
  cyl(g, metal, 0.015, h * 0.22, w * 0.22, h * 0.92, -d * 0.12);
  box(g, wood, w, h * 0.18, 0.04, 0, h * 0.88, -d * 0.48);
}

function planter(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0x8a6f52);
  const darkWood = mat('wood', 0x5c4632);
  const soil = mat('wood', 0x4a3828);
  const foliage = mat('linen', 0x5f7d4f);
  const foliageDark = mat('linen', 0x49663e);
  box(g, wood, w * 0.92, h * 0.52, d * 0.92, 0, h * 0.26, 0);
  box(g, darkWood, w, h * 0.1, d, 0, h * 0.55, 0);
  box(g, soil, w * 0.82, h * 0.06, d * 0.82, 0, h * 0.62, 0);
  cyl(g, foliageDark, Math.min(w, d) * 0.16, h * 0.34, 0, h * 0.78, 0);
  box(g, foliage, w * 0.52, h * 0.3, d * 0.52, -w * 0.12, h * 0.82, -d * 0.08);
  box(g, foliageDark, w * 0.42, h * 0.24, d * 0.42, w * 0.16, h * 0.78, d * 0.14);
  box(g, foliage, w * 0.3, h * 0.2, d * 0.3, w * 0.05, h * 0.92, -d * 0.16);
}

function engawa(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const dark = mat('wood', 0x5c4030);
  const slats = 5;
  for (let i = 0; i < slats; i++) {
    const z = -d * 0.42 + (d * 0.84 * i) / (slats - 1);
    box(g, i % 2 === 0 ? wood : dark, w * 0.96, h * 0.28, d * 0.12, 0, h * 0.72, z);
  }
  for (const x of [-w * 0.32, 0, w * 0.32]) box(g, dark, w * 0.08, h * 0.55, d * 0.9, x, h * 0.28, 0);
}

function post(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  box(g, wood, w * 0.72, h, d * 0.72, 0, h / 2, 0);
  box(g, mat('wood', 0x5c4030), w, h * 0.06, d, 0, h * 0.96, 0);
  box(g, mat('wood', 0x5c4030), w, h * 0.05, d, 0, h * 0.08, 0);
}

function lamp(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { height: h } = def;
  const metal = mat('metal', 0xc8a860);
  const glass = mat('glass', 0xf2e2c0);
  if (glass instanceof GFX.MeshStandardMaterial) {
    glass.emissive = new GFX.Color(0xffd98a);
    glass.emissiveIntensity = 0.6;
  }
  cyl(g, metal, 0.015, h * 0.42, 0, h * 0.76, 0);
  cyl(g, metal, 0.1, 0.025, 0, h * 0.54, 0);
  cyl(g, glass, 0.16, h * 0.28, 0, h * 0.36, 0);
  cyl(g, metal, 0.17, 0.03, 0, h * 0.2, 0);
}

/**
 * レストランのボックス席。ローカル X に「背もたれ付きベンチ／テーブル／ベンチ」が並び、
 * テーブルの短辺が壁（-Z）に付く。背もたれは立位の目線より低く、しゃがむと身を隠せる高さ。
 */
function booth_seat(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const vinyl = mat('fabric', 0xa83c34);
  const cushion = mat('fabric', 0xc8584c);
  const frame = mat('wood', 0x6a4a32);
  const top = mat('marble', 0xe2dcd0);
  const chrome = mat('metal', 0xc8ccd0);
  const benchW = Math.min(0.55, w * 0.3);
  for (const side of [-1, 1]) {
    const cx = side * (w / 2 - benchW / 2);
    box(g, frame, benchW, h * 0.36, d * 0.94, cx, h * 0.18, 0);
    box(g, cushion, benchW * 0.82, h * 0.08, d * 0.88, cx - side * benchW * 0.04, h * 0.4, 0);
    box(g, vinyl, benchW * 0.28, h * 0.64, d * 0.94, side * (w / 2 - benchW * 0.14), h * 0.66, 0);
    box(g, frame, benchW * 0.32, 0.05, d * 0.96, side * (w / 2 - benchW * 0.16), h - 0.025, 0);
  }
  const tableW = Math.max(0.3, w - benchW * 2 - 0.12);
  box(g, top, tableW, 0.045, d * 0.82, 0, h * 0.64, -d * 0.04);
  box(g, chrome, tableW * 1.02, 0.025, d * 0.84, 0, h * 0.62, -d * 0.04);
  cyl(g, chrome, 0.04, h * 0.6, 0, h * 0.31, 0);
  box(g, chrome, tableW * 0.5, 0.03, 0.3, 0, 0.015, 0);
  // 卓上の調味料とナプキン立て
  box(g, mat('metal', 0x9aa0a6), 0.1, 0.1, 0.06, 0, h * 0.7, -d * 0.36);
  cyl(g, mat('glass', 0xd84030), 0.025, 0.14, 0.09, h * 0.73, -d * 0.36);
  cyl(g, mat('glass', 0xd8b830), 0.025, 0.14, -0.09, h * 0.73, -d * 0.36);
}

/** 業務用ステンレス調理台。下段棚とコンロ天板、奥の跳ね返し板。 */
function kitchen_counter(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const steel = mat('metal', 0xd2d6da);
  const dark = mat('metal', 0x3a3e44);
  const leg = 0.045;
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) box(g, steel, leg, h * 0.94, leg, x * (w / 2 - leg), h * 0.47, z * (d / 2 - leg));
  }
  box(g, steel, w * 0.96, 0.03, d * 0.9, 0, h * 0.18, 0);
  box(g, steel, w, 0.05, d, 0, h - 0.025, 0);
  box(g, steel, w, h * 0.16, 0.03, 0, h + h * 0.08, -d / 2 + 0.015);
  // 片側はコンロ（五徳）、もう片側はシンク
  const burnerX = -w * 0.22;
  box(g, dark, w * 0.4, 0.02, d * 0.7, burnerX, h + 0.01, 0);
  for (const bx of [-0.12, 0.12]) {
    for (const bz of [-0.12, 0.12]) cyl(g, dark, 0.07, 0.025, burnerX + bx * Math.min(1, w / 1.6), h + 0.03, bz * Math.min(1, d / 0.75));
  }
  box(g, dark, w * 0.26, 0.02, d * 0.5, w * 0.24, h - 0.035, 0);
  cyl(g, steel, 0.014, 0.28, w * 0.24, h + 0.14, -d * 0.32);
  box(g, mat('metal', 0x9aa0a6), w * 0.3, 0.08, 0.05, w * 0.24, h * 0.62, d / 2 - 0.02);
}

/** 注文カウンター。客席側は化粧板、天板にレジ、奥に低いメニューボード支柱。 */
function order_counter(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const front = mat('wood', 0xffffff);
  const top = mat('marble', 0xe2dcd0);
  const steel = mat('metal', 0xc4c8cc);
  const dark = mat('metal', 0x2e3238);
  const red = mat('fabric', 0xc8443a);
  box(g, front, w * 0.98, h * 0.88, d * 0.86, 0, h * 0.44, 0);
  box(g, red, w * 0.98, h * 0.1, 0.02, 0, h * 0.7, d * 0.44);
  box(g, steel, w * 0.98, 0.04, 0.03, 0, h * 0.08, d * 0.44);
  box(g, top, w, 0.05, d, 0, h * 0.9, 0);
  // レジ
  box(g, dark, 0.38, 0.1, 0.34, w * 0.28, h * 0.97, -d * 0.05);
  box(g, dark, 0.3, 0.2, 0.03, w * 0.28, h * 1.05, -d * 0.18);
  // パイケース（ガラス）
  box(g, mat('glass', 0xdde8ee, 0.4), w * 0.3, 0.26, d * 0.55, -w * 0.22, h * 1.05, 0);
  box(g, steel, w * 0.31, 0.02, d * 0.56, -w * 0.22, h * 1.18, 0);
}

/**
 * サーバーラック列。幅に応じて 19 インチ筐体を並べ、前面（+Z）に小さな LED 列を描く。
 * LED は emissive を弱く入れ、停電時の暗視でも筐体の輪郭が読める程度に留める。
 */
function server_rack(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0x6c747e);
  const frame = mat('metal', 0x464c54);
  const mesh = mat('metal', 0x8a929a);
  const cyan = mat('glass', 0x7ad8e8);
  const amber = mat('glass', 0xe8b860);
  for (const m of [cyan, amber]) {
    if (m instanceof GFX.MeshStandardMaterial) {
      m.emissive = m.color.clone();
      m.emissiveIntensity = 0.45;
    }
  }
  const units = Math.max(1, Math.round(w / 0.6));
  const unitW = w / units;
  for (let i = 0; i < units; i++) {
    const cx = -w / 2 + unitW * (i + 0.5);
    box(g, body, unitW - 0.02, h * 0.98, d * 0.96, cx, h * 0.49, 0);
    box(g, frame, unitW, 0.04, d, cx, h - 0.02, 0);
    box(g, mesh, unitW * 0.82, h * 0.86, 0.015, cx, h * 0.5, d / 2 - 0.004);
    for (let k = 0; k < 6; k++) {
      const y = h * (0.18 + k * 0.12);
      box(g, frame, unitW * 0.74, 0.012, 0.012, cx, y - 0.04, d / 2 + 0.004);
      box(g, (i + k) % 3 === 0 ? amber : cyan, 0.03, 0.012, 0.01, cx - unitW * 0.28, y, d / 2 + 0.008);
      box(g, cyan, 0.018, 0.012, 0.01, cx - unitW * 0.2, y, d / 2 + 0.008);
    }
  }
  box(g, frame, w, 0.06, d, 0, 0.03, 0);
}

/** 監視卓（NOC）。天板の奥にモニターを 2〜3 面、collision 箱の高さ内に収める。 */
function noc_console(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const desk = mat('metal', 0x8c949c);
  const dark = mat('metal', 0x24282e);
  const screen = mat('glass', 0x4a7ea0);
  if (screen instanceof GFX.MeshStandardMaterial) {
    screen.emissive = new GFX.Color(0x3a6a8a);
    screen.emissiveIntensity = 0.5;
  }
  const deskH = Math.min(0.76, h * 0.6);
  box(g, desk, w, 0.05, d, 0, deskH - 0.025, 0);
  box(g, dark, w * 0.96, deskH - 0.05, d * 0.12, 0, (deskH - 0.05) / 2, -d * 0.4);
  box(g, desk, 0.05, deskH - 0.05, d * 0.9, -w / 2 + 0.03, (deskH - 0.05) / 2, 0);
  box(g, desk, 0.05, deskH - 0.05, d * 0.9, w / 2 - 0.03, (deskH - 0.05) / 2, 0);
  const n = w >= 1.6 ? 3 : 2;
  const monW = Math.min(0.6, (w * 0.9) / n - 0.04);
  const monH = Math.max(0.2, Math.min(0.38, h - deskH - 0.12));
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * (monW + 0.05);
    box(g, dark, 0.05, 0.1, 0.05, x, deskH + 0.05, -d * 0.26);
    box(g, dark, monW, monH, 0.04, x, deskH + 0.1 + monH / 2, -d * 0.28);
    box(g, screen, monW * 0.92, monH * 0.86, 0.01, x, deskH + 0.1 + monH / 2, -d * 0.28 + 0.025);
  }
  box(g, dark, w * 0.3, 0.02, 0.16, 0, deskH + 0.01, d * 0.12);
}

/** 精密空調（CRAC）ユニット。前面に吸気ルーバー、上部に操作パネル。 */
function cooling_unit(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0xc8ccd0);
  const dark = mat('metal', 0x4a5058);
  const panel = mat('glass', 0x6ab0c0);
  box(g, body, w, h * 0.96, d * 0.96, 0, h * 0.48, 0);
  box(g, dark, w, h * 0.04, d, 0, h * 0.98, 0);
  const slats = Math.max(4, Math.round(h / 0.16));
  for (let i = 0; i < slats; i++) {
    const y = h * 0.08 + (h * 0.62 * i) / (slats - 1);
    box(g, dark, w * 0.86, 0.02, 0.02, 0, y, d / 2 + 0.005);
  }
  box(g, dark, w * 0.3, h * 0.12, 0.02, w * 0.25, h * 0.84, d / 2 + 0.005);
  box(g, panel, w * 0.2, h * 0.06, 0.01, w * 0.25, h * 0.85, d / 2 + 0.017);
  box(g, mat('fabric', 0xd8b830), w * 0.16, 0.05, 0.012, -w * 0.3, h * 0.86, d / 2 + 0.008);
}

// ---------------------------------------------------------------- 既存テンプレート家具（以前は素の箱で描いていたもの）

/** 乗用車・SUV・パトカー。ローカル X が車長。車輪・窓・灯火を部品で描く。 */
function vehicle(kind: 'car' | 'suv' | 'patrol'): Builder {
  return (g, def, mat) => {
    const { width: w, height: h, depth: d } = def;
    const paint = kind === 'patrol' ? mat('metal', 0x1e2228) : kind === 'suv' ? mat('metal', 0x4a5560) : mat('metal', 0x8a3a34);
    const white = mat('metal', 0xd8dcde);
    const glass = mat('glass', 0x6a7c8c, 0.75);
    const tire = mat('metal', 0x1c1c1e);
    const rim = mat('metal', 0x9aa0a6);
    const trim = mat('metal', 0x2a2e34);
    const bodyH = h * (kind === 'suv' ? 0.5 : 0.44);
    const clear = h * 0.16;
    box(g, paint, w * 0.98, bodyH, d * 0.96, 0, clear + bodyH / 2, 0);
    if (kind === 'patrol') box(g, white, w * 0.5, bodyH * 0.7, d * 0.97, -w * 0.02, clear + bodyH * 0.45, 0);
    // キャビン（前後で長さを変える）
    const cabL = w * (kind === 'suv' ? 0.62 : 0.5);
    const cabH = h - clear - bodyH - 0.02;
    const cabX = kind === 'suv' ? -w * 0.08 : -w * 0.04;
    box(g, paint, cabL, cabH * 0.16, d * 0.84, cabX, h - cabH * 0.08, 0);
    box(g, glass, cabL * 0.96, cabH * 0.84, d * 0.86, cabX, clear + bodyH + cabH * 0.42, 0);
    for (const s of [-1, 1]) box(g, trim, 0.05, cabH * 0.84, d * 0.87, cabX + s * cabL * 0.12, clear + bodyH + cabH * 0.42, 0);
    // 車輪
    const r = Math.min(clear * 1.9, h * 0.24);
    for (const x of [-w * 0.32, w * 0.32]) {
      for (const z of [-1, 1]) {
        cyl(g, tire, r, 0.22, x, r, z * (d / 2 - 0.1), 'z');
        cyl(g, rim, r * 0.55, 0.23, x, r, z * (d / 2 - 0.1), 'z');
      }
    }
    // 灯火とバンパー
    box(g, trim, 0.06, bodyH * 0.3, d * 0.94, w / 2 - 0.02, clear + bodyH * 0.2, 0);
    box(g, trim, 0.06, bodyH * 0.3, d * 0.94, -w / 2 + 0.02, clear + bodyH * 0.2, 0);
    for (const z of [-d * 0.34, d * 0.34]) {
      box(g, mat('glass', 0xf0ecd8), 0.03, bodyH * 0.18, d * 0.16, w / 2 - 0.005, clear + bodyH * 0.65, z);
      box(g, mat('glass', 0xc83a30), 0.03, bodyH * 0.18, d * 0.16, -w / 2 + 0.005, clear + bodyH * 0.65, z);
    }
    if (kind === 'patrol') {
      box(g, trim, cabL * 0.36, 0.06, d * 0.6, cabX, h + 0.01, 0);
      box(g, mat('glass', 0xc83a30), cabL * 0.16, 0.07, d * 0.26, cabX, h + 0.05, -d * 0.16);
      box(g, mat('glass', 0x3a5ac8), cabL * 0.16, 0.07, d * 0.26, cabX, h + 0.05, d * 0.16);
    }
  };
}

/** 扉付きの収納（下駄箱・サイドボード・クレデンザ）。doors 枚の扉と取っ手。 */
function cabinet(doors: number, legs: boolean, top: number): Builder {
  return (g, def, mat) => {
    const { width: w, height: h, depth: d } = def;
    const wood = mat('wood', 0xffffff);
    const face = mat('wood', 0xc8a878);
    const pull = mat('metal', 0xb8a070);
    const legH = legs ? Math.min(0.14, h * 0.15) : 0.04;
    box(g, wood, w, h - legH, d * 0.94, 0, legH + (h - legH) / 2, -d * 0.03);
    box(g, mat('wood', top), w * 1.02, 0.035, d, 0, h - 0.017, 0);
    const n = Math.max(1, doors);
    const dw = (w * 0.94) / n;
    for (let i = 0; i < n; i++) {
      const x = -w * 0.47 + dw * (i + 0.5);
      box(g, face, dw - 0.02, (h - legH) * 0.82, 0.02, x, legH + (h - legH) * 0.47, d / 2 - 0.02);
      box(g, pull, 0.02, 0.1, 0.025, x + (i % 2 === 0 ? dw * 0.36 : -dw * 0.36), legH + (h - legH) * 0.6, d / 2);
    }
    if (legs) {
      for (const x of [-1, 1]) for (const z of [-1, 1]) box(g, mat('wood', 0x4a3428), 0.05, legH, 0.05, x * (w / 2 - 0.06), legH / 2, z * (d / 2 - 0.06));
    } else {
      box(g, mat('wood', 0x4a3428), w * 0.98, legH, d * 0.9, 0, legH / 2, -d * 0.05);
    }
  };
}

/** 玄関脇のコンソール台。引き出しと花瓶。 */
function consoleTable(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  box(g, wood, w, 0.04, d, 0, h - 0.02, 0);
  box(g, wood, w * 0.92, h * 0.16, d * 0.86, 0, h * 0.86, 0);
  box(g, mat('metal', 0xb8a070), 0.08, 0.02, 0.02, 0, h * 0.86, d * 0.44);
  for (const x of [-1, 1]) for (const z of [-1, 1]) box(g, wood, 0.045, h * 0.8, 0.045, x * (w / 2 - 0.05), h * 0.4, z * (d / 2 - 0.05));
  box(g, wood, w * 0.86, 0.025, d * 0.8, 0, h * 0.16, 0);
  cyl(g, mat('plaster', 0x5a7a8a), 0.06, 0.2, w * 0.28, h + 0.1, 0);
}

/** 金庫。厚い扉・ダイヤル・ハンドル・蝶番。 */
function safeBox(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0x4e565e);
  const door = mat('metal', 0x5e666e);
  const brass = mat('metal', 0xb8a070);
  box(g, body, w, h * 0.94, d * 0.9, 0, h * 0.5, -d * 0.04);
  box(g, mat('metal', 0x30363c), w * 1.02, h * 0.05, d, 0, h * 0.025, 0);
  box(g, door, w * 0.82, h * 0.8, 0.05, 0, h * 0.5, d / 2 - 0.02);
  cyl(g, brass, 0.08, 0.04, w * 0.12, h * 0.58, d / 2 + 0.01, 'z');
  box(g, brass, 0.2, 0.03, 0.03, w * 0.12, h * 0.42, d / 2 + 0.02);
  for (const y of [0.25, 0.75]) box(g, body, 0.05, 0.12, 0.06, -w * 0.42, h * y, d / 2);
}

/** 本棚。棚板ごとに色違いの本を並べる。 */
function bookshelf(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const covers = [0x7a3a32, 0x3a5a6a, 0x5a6a3a, 0x8a7448, 0x4a4058].map((c) => mat('fabric', c));
  box(g, wood, 0.04, h, d, -w / 2 + 0.02, h / 2, 0);
  box(g, wood, 0.04, h, d, w / 2 - 0.02, h / 2, 0);
  box(g, wood, w, 0.02, d, 0, h / 2, -d / 2 + 0.01);
  const shelves = 5;
  for (let i = 0; i <= shelves; i++) box(g, wood, w - 0.06, 0.03, d * 0.96, 0, (h * i) / shelves + (i === shelves ? -0.015 : 0.015), 0);
  for (let i = 0; i < shelves; i++) {
    const y0 = (h * i) / shelves + 0.03;
    const sh = h / shelves - 0.06;
    let x = -w / 2 + 0.06;
    let k = i * 3;
    while (x < w / 2 - 0.14) {
      const bw = 0.04 + ((k * 7) % 5) * 0.012;
      const bh = sh * (0.68 + ((k * 3) % 4) * 0.07);
      box(g, covers[k % covers.length]!, bw, bh, d * 0.7, x + bw / 2, y0 + bh / 2, d * 0.08);
      x += bw + 0.006;
      k++;
      if (k % 9 === 0) x += 0.12;
    }
  }
}

/** スチール書類キャビネット（4 段）を幅に応じて並べる。 */
function fileCabinet(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const steel = mat('metal', 0x9aa2a8);
  const dark = mat('metal', 0x50565c);
  const units = Math.max(1, Math.round(w / 0.47));
  const uw = w / units;
  const drawers = h > 1.4 ? 4 : 3;
  for (let i = 0; i < units; i++) {
    const x = -w / 2 + uw * (i + 0.5);
    box(g, steel, uw - 0.012, h, d * 0.96, x, h / 2, -d * 0.02);
    for (let k = 0; k < drawers; k++) {
      const y = (h * (k + 0.5)) / drawers;
      box(g, steel, uw * 0.9, h / drawers - 0.03, 0.02, x, y, d / 2 - 0.01);
      box(g, dark, uw * 0.3, 0.025, 0.025, x, y + h / drawers * 0.22, d / 2 + 0.005);
      box(g, mat('plaster', 0xe2ddd0), uw * 0.22, 0.04, 0.005, x, y - 0.02, d / 2 + 0.002);
    }
  }
}

/** 展示台。台座＋ガラスケース＋中の展示物。 */
function pillarDisplay(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const stone = mat('marble', 0xffffff);
  const brass = mat('metal', 0xb8a070);
  const baseH = h * 0.66;
  box(g, stone, w * 0.86, baseH, d * 0.86, 0, baseH / 2, 0);
  box(g, stone, w, 0.05, d, 0, 0.025, 0);
  box(g, brass, w * 0.9, 0.03, d * 0.9, 0, baseH + 0.015, 0);
  box(g, mat('glass', 0xdde8ee, 0.32), w * 0.8, h - baseH - 0.04, d * 0.8, 0, baseH + (h - baseH) / 2, 0);
  box(g, brass, w * 0.82, 0.02, d * 0.82, 0, h - 0.01, 0);
  cyl(g, mat('plaster', 0x8a6a4a), Math.min(w, d) * 0.14, (h - baseH) * 0.5, 0, baseH + (h - baseH) * 0.3, 0);
  box(g, brass, w * 0.36, 0.06, 0.01, 0, baseH * 0.7, d * 0.435);
}

/** 連結式の待合椅子（ビーム脚に座面が並ぶ）。 */
function chairRow(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const seat = mat('fabric', 0xffffff);
  const steel = mat('metal', 0x8a929a);
  const n = Math.max(2, Math.round(w / 0.56));
  const sw = w / n;
  box(g, steel, w * 0.98, 0.05, 0.06, 0, h * 0.4, -d * 0.05);
  for (const x of [-w * 0.42, w * 0.42]) {
    box(g, steel, 0.05, h * 0.4, 0.05, x, h * 0.2, -d * 0.05);
    box(g, steel, 0.06, 0.03, d * 0.8, x, 0.015, -d * 0.05);
  }
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + sw * (i + 0.5);
    box(g, seat, sw - 0.06, 0.06, d * 0.7, x, h * 0.5, d * 0.06);
    box(g, seat, sw - 0.06, h * 0.42, 0.05, x, h * 0.76, -d * 0.4);
    if (i > 0) box(g, steel, 0.03, 0.04, d * 0.5, x - sw / 2, h * 0.68, d * 0.02);
  }
}

/** 装備ロッカー（通気スリット付きの縦長扉）。 */
function gearLocker(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const steel = mat('metal', 0x5a6a5c);
  const dark = mat('metal', 0x2e3630);
  const units = Math.max(2, Math.round(w / 0.4));
  const uw = w / units;
  box(g, steel, w, h, d * 0.94, 0, h / 2, -d * 0.03);
  for (let i = 0; i < units; i++) {
    const x = -w / 2 + uw * (i + 0.5);
    box(g, steel, uw - 0.02, h * 0.9, 0.02, x, h * 0.5, d / 2 - 0.01);
    for (let k = 0; k < 4; k++) box(g, dark, uw * 0.5, 0.015, 0.01, x, h * (0.78 + k * 0.035), d / 2 + 0.002);
    box(g, dark, 0.025, 0.12, 0.03, x + uw * 0.32, h * 0.5, d / 2 + 0.01);
  }
}

/** 車止め・警備バリケード（台形断面のコンクリート＋反射帯）。 */
function barrier(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const conc = mat('concrete', 0xc8c4bc);
  box(g, conc, w, h * 0.25, d, 0, h * 0.125, 0);
  box(g, conc, w, h * 0.3, d * 0.7, 0, h * 0.4, 0);
  box(g, conc, w, h * 0.45, d * 0.42, 0, h * 0.775, 0);
  box(g, mat('fabric', 0xd8a030), w * 0.96, h * 0.08, 0.01, 0, h * 0.75, d * 0.215);
  box(g, mat('fabric', 0xd8a030), w * 0.96, h * 0.08, 0.01, 0, h * 0.75, -d * 0.215);
}

/** 監視・通信コンソール列。傾斜した操作面とモニター。 */
function consoleBank(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0x5a626a);
  const dark = mat('metal', 0x24282e);
  const screen = mat('glass', 0x4a7ea0);
  if (screen instanceof GFX.MeshStandardMaterial) {
    screen.emissive = new GFX.Color(0x3a6a8a);
    screen.emissiveIntensity = 0.45;
  }
  box(g, body, w, h * 0.7, d * 0.7, 0, h * 0.35, -d * 0.12);
  box(g, dark, w, 0.04, d * 0.4, 0, h * 0.72, d * 0.16);
  const n = Math.max(2, Math.round(w / 0.7));
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (w / n) * (i + 0.5);
    box(g, dark, w / n - 0.08, h * 0.26, 0.04, x, h * 0.86, -d * 0.3);
    box(g, screen, w / n - 0.12, h * 0.2, 0.01, x, h * 0.86, -d * 0.275);
    for (let k = 0; k < 4; k++) box(g, mat('glass', k % 2 ? 0x7ad8a0 : 0xe8b860), 0.03, 0.01, 0.03, x - 0.12 + k * 0.08, h * 0.745, d * 0.2);
  }
}

/** 執務机。天板・袖・幕板、卓上ランプと書類。 */
function execDesk(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const dark = mat('wood', 0x4a3020);
  const brass = mat('metal', 0xb8a070);
  box(g, wood, w, 0.06, d, 0, h - 0.03, 0);
  box(g, mat('fabric', 0x2e4a3a), w * 0.5, 0.008, d * 0.5, 0, h + 0.004, d * 0.05);
  for (const s of [-1, 1]) {
    box(g, wood, w * 0.28, h - 0.06, d * 0.92, s * w * 0.34, (h - 0.06) / 2, 0);
    for (let k = 0; k < 3; k++) box(g, brass, 0.08, 0.015, 0.02, s * w * 0.34, (h - 0.06) * (0.2 + k * 0.3), -d * 0.47);
  }
  box(g, dark, w * 0.42, (h - 0.06) * 0.6, 0.03, 0, h * 0.6, d * 0.44);
  cyl(g, brass, 0.012, 0.32, w * 0.36, h + 0.16, d * 0.25);
  cyl(g, mat('glass', 0x3a6a4a), 0.09, 0.08, w * 0.36, h + 0.33, d * 0.25);
  box(g, mat('plaster', 0xe8e2d4), 0.24, 0.02, 0.3, -w * 0.22, h + 0.01, 0);
}

/** 通信卓。デスク＋無線機ラック＋ハンドセット。 */
function commDesk(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const steel = mat('metal', 0x8a929a);
  const dark = mat('metal', 0x2a2e34);
  box(g, steel, w, 0.04, d, 0, h - 0.02, 0);
  for (const x of [-1, 1]) box(g, steel, 0.05, h - 0.04, d * 0.9, x * (w / 2 - 0.03), (h - 0.04) / 2, 0);
  box(g, dark, w * 0.6, 0.3, d * 0.5, -w * 0.1, h + 0.15, -d * 0.2);
  for (let k = 0; k < 3; k++) {
    box(g, mat('glass', 0x7ad8a0), 0.06, 0.02, 0.01, -w * 0.3 + k * 0.12, h + 0.24, d * 0.055);
    cyl(g, steel, 0.02, 0.02, -w * 0.3 + k * 0.12, h + 0.1, d * 0.06, 'z');
  }
  box(g, dark, 0.06, 0.18, 0.05, w * 0.32, h + 0.09, d * 0.1);
  box(g, dark, w * 0.34, 0.02, 0.16, w * 0.12, h + 0.01, d * 0.22);
}

/** 演台。前面に紋章、上面は傾斜した原稿台。 */
function podium(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  box(g, wood, w * 0.9, h * 0.1, d * 0.9, 0, h * 0.05, 0);
  box(g, wood, w * 0.7, h * 0.78, d * 0.66, 0, h * 0.49, 0);
  box(g, wood, w, 0.06, d * 0.8, 0, h - 0.05, -d * 0.04);
  cyl(g, mat('metal', 0xb8a070), w * 0.16, 0.02, 0, h * 0.55, d * 0.34, 'z');
  cyl(g, mat('fabric', 0x2a4a7a), w * 0.12, 0.022, 0, h * 0.55, d * 0.34, 'z');
  cyl(g, mat('metal', 0x2a2e34), 0.01, 0.3, w * 0.25, h + 0.1, -d * 0.2);
}

/** 警備受付カウンター。腰高の前板、天板の奥にモニター。 */
function securityDesk(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const front = mat('wood', 0xffffff);
  const top = mat('marble', 0xffffff);
  const dark = mat('metal', 0x24282e);
  box(g, front, w, h * 0.94, d * 0.3, 0, h * 0.47, d * 0.35);
  box(g, top, w * 1.02, 0.05, d * 0.36, 0, h, d * 0.35);
  box(g, front, w * 0.96, 0.04, d * 0.66, 0, h * 0.74, -d * 0.15);
  for (const x of [-1, 1]) box(g, front, 0.05, h * 0.74, d * 0.66, x * (w / 2 - 0.03), h * 0.37, -d * 0.15);
  for (const x of [-w * 0.22, w * 0.18]) {
    box(g, dark, 0.48, 0.3, 0.04, x, h * 0.74 + 0.2, -d * 0.3);
    box(g, mat('glass', 0x4a6a80), 0.44, 0.26, 0.01, x, h * 0.74 + 0.2, -d * 0.275);
  }
  box(g, mat('metal', 0xb8a070), w * 0.3, 0.06, 0.01, 0, h * 0.62, d / 2 + 0.003);
}

/** ローテーブル（ガラス天板・金属フレーム）。 */
function coffeeTable(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const metal = mat('metal', 0x8a7a5a);
  box(g, mat('glass', 0xcfdde4, 0.45), w, 0.02, d, 0, h - 0.01, 0);
  box(g, metal, w, 0.03, 0.03, 0, h - 0.035, d / 2 - 0.015);
  box(g, metal, w, 0.03, 0.03, 0, h - 0.035, -d / 2 + 0.015);
  for (const x of [-1, 1]) for (const z of [-1, 1]) box(g, metal, 0.03, h - 0.03, 0.03, x * (w / 2 - 0.02), (h - 0.03) / 2, z * (d / 2 - 0.02));
  box(g, mat('wood', 0xffffff), w * 0.9, 0.025, d * 0.85, 0, h * 0.25, 0);
  box(g, mat('fabric', 0x7a3a32), 0.22, 0.03, 0.3, -w * 0.2, h + 0.015, 0);
}

/** 洗面化粧台。天板にボウル、奥に鏡。 */
function vanity(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const ceramic = mat('plaster', 0xdfe0da);
  box(g, wood, w, h * 0.88, d * 0.9, 0, h * 0.44, -d * 0.05);
  box(g, mat('marble', 0xffffff), w * 1.02, 0.04, d, 0, h * 0.9, 0);
  const n = w >= 1.4 ? 2 : 1;
  for (let i = 0; i < n; i++) {
    const x = n === 1 ? 0 : (i - 0.5) * w * 0.5;
    cyl(g, ceramic, Math.min(0.2, d * 0.32), 0.06, x, h * 0.92 + 0.02, d * 0.05);
    cyl(g, mat('metal', 0xd5dbe2), 0.014, 0.18, x, h * 0.92 + 0.09, -d * 0.32);
    box(g, mat('glass', 0xcfdde4, 0.55), Math.min(0.6, w / n - 0.1), 0.6, 0.02, x, h + 0.45, -d / 2 + 0.01);
  }
}

// ---------------------------------------------------------------- 施設モチーフの作り込み用（列配置・目玉家具）

/** 背中合わせのワークステーション列。中央に背の高いパーテーション、両側に机と椅子。 */
function cubicleRow(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const panel = mat('panel', 0xb8c4cc);
  const cap = mat('metal', 0x5d6b7a);
  const top = mat('wood', 0xffffff);
  const dark = mat('metal', 0x24282e);
  const chairC = mat('fabric', 0x46505a);
  const deskH = 0.74;
  box(g, panel, w, h * 0.96, 0.06, 0, h * 0.48, 0);
  box(g, cap, w * 1.01, 0.03, 0.08, 0, h - 0.015, 0);
  const seats = Math.max(1, Math.round(w / 1.4));
  const sw = w / seats;
  for (let i = 0; i <= seats; i++) {
    const x = -w / 2 + sw * i;
    box(g, panel, 0.05, h * 0.82, d * 0.7, Math.max(-w / 2 + 0.025, Math.min(w / 2 - 0.025, x)), h * 0.41, 0);
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < seats; i++) {
      const x = -w / 2 + sw * (i + 0.5);
      const z = side * d * 0.2;
      box(g, top, sw - 0.08, 0.035, d * 0.34, x, deskH, z);
      box(g, dark, 0.46, 0.28, 0.03, x + sw * 0.1, deskH + 0.17, side * 0.09);
      box(g, mat('glass', 0x4a6a80), 0.42, 0.24, 0.005, x + sw * 0.1, deskH + 0.17, side * 0.107);
      box(g, dark, 0.3, 0.02, 0.12, x + sw * 0.1, deskH + 0.03, z + side * 0.04);
      // 椅子（箱の外へは出さない）
      box(g, chairC, 0.44, 0.07, 0.4, x - sw * 0.12, 0.46, side * (d / 2 - 0.22));
      box(g, chairC, 0.42, 0.42, 0.05, x - sw * 0.12, 0.74, side * (d / 2 - 0.03));
      cyl(g, dark, 0.025, 0.4, x - sw * 0.12, 0.22, side * (d / 2 - 0.22));
    }
  }
}

/** 重量パレットラック。オレンジのビーム・青い支柱、段ごとにパレット荷。 */
function palletRack(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const upright = mat('metal', 0x3a5a8a);
  const beam = mat('metal', 0xd8742a);
  const pallet = mat('wood', 0xc8a070);
  const loads = [mat('fabric', 0xb89a70), mat('corrugated', 0xffffff), mat('fabric', 0x8a9aa8), mat('plaster', 0xd8d2c4)];
  const bays = Math.max(1, Math.round(w / 1.4));
  const bw = w / bays;
  const levels = 3;
  for (let i = 0; i <= bays; i++) {
    const x = -w / 2 + bw * i;
    const cx = Math.max(-w / 2 + 0.04, Math.min(w / 2 - 0.04, x));
    for (const z of [-1, 1]) box(g, upright, 0.07, h, 0.07, cx, h / 2, z * (d / 2 - 0.035));
    for (let k = 1; k < 6; k++) box(g, upright, 0.03, 0.03, d - 0.08, cx, (h * k) / 6, 0);
  }
  for (let lv = 0; lv < levels; lv++) {
    const y = lv === 0 ? 0.12 : (h * lv) / levels;
    for (const z of [-1, 1]) box(g, beam, w, 0.1, 0.05, 0, y, z * (d / 2 - 0.035));
    for (let i = 0; i < bays; i++) {
      if ((i * 5 + lv * 3) % 7 === 3) continue; // ところどころ空き棚
      const x = -w / 2 + bw * (i + 0.5);
      box(g, pallet, bw * 0.8, 0.12, d * 0.86, x, y + 0.11, 0);
      const lh = Math.min(h / levels - 0.35, 0.7 + ((i + lv) % 3) * 0.12);
      box(g, loads[(i + lv * 2) % loads.length]!, bw * 0.74, lh, d * 0.8, x, y + 0.17 + lh / 2, 0);
    }
  }
}

/** 銀行の窓口列。一定間隔の窓口ブース（防弾ガラス・番号札・受け渡し口）。 */
function tellerLine(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const stone = mat('marble', 0xffffff);
  const metal = mat('metal', 0xd8dee6);
  const glass = mat('glass', 0xd5e4f0, 0.34);
  const slot = mat('metal', 0x2a3038);
  const wood = mat('wood', 0xffffff);
  const deskH = 1.05;
  box(g, mat('wood', 0x8a6440), w, deskH * 0.94, d * 0.9, 0, deskH * 0.47, 0);
  box(g, stone, w * 1.01, deskH * 0.1, d * 0.92, 0, deskH * 0.06, 0);
  for (let k = 1; k < Math.max(2, Math.round(w / 1.3)); k++) box(g, mat('wood', 0x5a4028), 0.04, deskH * 0.8, 0.02, -w / 2 + (w * k) / Math.max(2, Math.round(w / 1.3)), deskH * 0.5, d * 0.455);
  box(g, wood, w * 1.01, 0.06, d, 0, deskH, 0);
  const n = Math.max(1, Math.round(w / 1.3));
  const uw = w / n;
  for (let i = 0; i <= n; i++) {
    const x = Math.max(-w / 2 + 0.03, Math.min(w / 2 - 0.03, -w / 2 + uw * i));
    box(g, metal, 0.05, h - deskH, 0.06, x, deskH + (h - deskH) / 2, 0);
  }
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + uw * (i + 0.5);
    box(g, glass, uw - 0.06, h - deskH - 0.1, 0.02, x, deskH + (h - deskH) / 2 + 0.04, 0);
    box(g, slot, uw * 0.4, 0.05, d * 0.5, x, deskH + 0.03, d * 0.1);
    box(g, mat('fabric', 0x1a3a72), 0.16, 0.12, 0.02, x, h - 0.08, 0.04);
    box(g, mat('plaster', 0xe8e4da), 0.1, 0.08, 0.005, x, h - 0.08, 0.052);
  }
  box(g, metal, w, 0.04, 0.08, 0, h - 0.02, 0);
}

/** ナースステーション。L 字の受付カウンターとモニター・カルテ棚。 */
function nurseStation(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const panel = mat('panel', 0xd5e0dc);
  const top = mat('marble', 0xffffff);
  const green = mat('fabric', 0x3a8a6a);
  const dark = mat('metal', 0x2e3438);
  box(g, panel, w, h * 0.96, 0.12, 0, h * 0.48, d / 2 - 0.06);
  box(g, top, w * 1.02, 0.04, 0.3, 0, h, d / 2 - 0.12);
  box(g, green, w * 0.98, 0.08, 0.01, 0, h * 0.8, d / 2 + 0.002);
  box(g, panel, 0.12, h * 0.96, d * 0.8, -w / 2 + 0.06, h * 0.48, 0);
  box(g, top, w * 0.96, 0.04, d * 0.5, 0, 0.74, -d * 0.05);
  for (const x of [-w * 0.2, w * 0.2]) {
    box(g, dark, 0.46, 0.3, 0.04, x, 0.94, -d * 0.12);
    box(g, mat('glass', 0x4a7a6a), 0.42, 0.26, 0.01, x, 0.94, -d * 0.095);
  }
  box(g, mat('metal', 0xb7c6ce), w * 0.28, 0.4, 0.3, w * 0.34, 0.95, -d * 0.3);
}

/** ビリヤード台。緑ラシャ・木枠・脚・ボール。 */
function poolTable(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const felt = mat('fabric', 0x2e7a50);
  for (const x of [-1, 1]) for (const z of [-1, 1]) box(g, wood, 0.12, h * 0.8, 0.12, x * (w / 2 - 0.14), h * 0.4, z * (d / 2 - 0.14));
  box(g, wood, w * 0.94, h * 0.18, d * 0.9, 0, h * 0.8, 0);
  box(g, felt, w * 0.86, 0.02, d * 0.78, 0, h * 0.9, 0);
  box(g, wood, w, 0.09, 0.08, 0, h * 0.93, d / 2 - 0.04);
  box(g, wood, w, 0.09, 0.08, 0, h * 0.93, -d / 2 + 0.04);
  box(g, wood, 0.08, 0.09, d, w / 2 - 0.04, h * 0.93, 0);
  box(g, wood, 0.08, 0.09, d, -w / 2 + 0.04, h * 0.93, 0);
  const colors = [0xe8e4da, 0xd8b830, 0x2a4a9a, 0xc83a30, 0x6a2a8a, 0xd8742a];
  colors.forEach((c, i) => cyl(g, mat('plaster', c), 0.03, 0.06, -w * 0.15 + (i % 3) * 0.08, h * 0.93, (Math.floor(i / 3) - 0.5) * 0.08));
  cyl(g, mat('wood', 0xc8a878), 0.012, w * 0.6, w * 0.05, h * 0.93, d * 0.2, 'x');
}

/** フォークリフト。ローカル +X がフォーク側。 */
function forklift(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0xd8a030);
  const dark = mat('metal', 0x2a2e34);
  const tire = mat('metal', 0x1c1c1e);
  const bodyL = w * 0.62;
  box(g, body, bodyL, h * 0.36, d * 0.9, -w * 0.15, h * 0.26, 0);
  box(g, dark, bodyL * 0.36, h * 0.3, d * 0.86, -w * 0.38, h * 0.32, 0);
  for (const z of [-1, 1]) {
    box(g, dark, 0.05, h * 0.52, 0.05, -w * 0.38, h * 0.7, z * d * 0.4);
    box(g, dark, 0.05, h * 0.52, 0.05, w * 0.02, h * 0.7, z * d * 0.4);
  }
  box(g, dark, bodyL * 0.72, 0.05, d * 0.86, -w * 0.18, h * 0.96, 0);
  box(g, mat('fabric', 0x2a2e34), 0.3, 0.32, 0.4, -w * 0.18, h * 0.6, 0);
  for (const z of [-0.25, 0.25]) box(g, dark, 0.08, h * 0.96, 0.08, w * 0.2, h * 0.48, z * d);
  for (const z of [-0.2, 0.2]) box(g, dark, w * 0.3, 0.04, 0.1, w * 0.35, 0.08, z * d);
  for (const x of [-w * 0.3, w * 0.08]) for (const z of [-1, 1]) cyl(g, tire, 0.16, 0.18, x, 0.16, z * (d / 2 - 0.09), 'z');
}

/** ドラム缶の固まり（2×2）。 */
function drums(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const cols = [0x2a5a8a, 0x8a3a2a, 0x2a5a8a, 0x5a6a3a];
  const r = Math.min(w, d) * 0.24;
  let i = 0;
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      const m = mat('metal', cols[i++ % cols.length]!);
      cyl(g, m, r, h, x * w * 0.25, h / 2, z * d * 0.25);
      for (const y of [0.33, 0.66]) cyl(g, mat('metal', 0x3a3e44), r * 1.03, 0.025, x * w * 0.25, h * y, z * d * 0.25);
    }
  }
}

/** 主翼下のジェットエンジン。ローカル X が機首方向（-X が吸気口）。当たりの箱に収まる円筒ナセル。 */
function jetEngine(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const skin = mat('metal', 0xd8dce0);
  const dark = mat('metal', 0x2a2e34);
  const r = Math.min(h, d) * 0.46;
  const cy = r + 0.02;
  cyl(g, skin, r, w * 0.8, w * 0.02, cy, 0, 'x');
  cyl(g, skin, r * 0.82, w * 0.12, w * 0.46, cy, 0, 'x');
  cyl(g, dark, r * 0.5, w * 0.1, w * 0.5 - 0.02, cy, 0, 'x');
  // 吸気口（縁と奥のファン）
  cyl(g, mat('metal', 0xb8bec4), r * 1.02, 0.08, -w * 0.38, cy, 0, 'x');
  cyl(g, dark, r * 0.9, 0.04, -w * 0.38 + 0.08, cy, 0, 'x');
  cyl(g, mat('metal', 0x8a9298), r * 0.22, 0.12, -w * 0.38 + 0.12, cy, 0, 'x');
  // パイロン（翼へ伸びる支柱）
  box(g, skin, w * 0.5, h - cy - r * 0.6, 0.16, w * 0.05, (h + cy + r * 0.6) / 2, 0);
}

// ---------------------------------------------------------------- 美術館・モーテル・研究所・スーパー・貨物船

/** 美術館の展示ケース。腰高の台座に透明ガラスの覆い、内部に展示品。 */
function displayCase(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const plinth = mat('plaster', 0xe6e2da);
  const trim = mat('metal', 0x5a5e64);
  const glass = mat('glass', 0xdfeef4, 0.28);
  const baseH = h * 0.62;
  box(g, plinth, w, baseH, d, 0, baseH / 2, 0);
  box(g, trim, w * 1.01, 0.03, d * 1.01, 0, baseH + 0.015, 0);
  box(g, glass, w * 0.96, h - baseH - 0.05, d * 0.94, 0, baseH + (h - baseH) / 2, 0);
  box(g, trim, w * 0.97, 0.025, d * 0.95, 0, h - 0.0125, 0);
  for (const x of [-1, 1]) for (const z of [-1, 1]) box(g, trim, 0.025, h - baseH - 0.03, 0.025, x * w * 0.48, baseH + (h - baseH) / 2, z * d * 0.46);
  // 展示品（壺と小さな台）
  box(g, mat('marble', 0xd8d0c0), w * 0.22, 0.04, d * 0.3, -w * 0.18, baseH + 0.05, 0);
  cyl(g, mat('wood', 0x8a5a34), Math.min(0.09, d * 0.12), Math.min(0.24, (h - baseH) * 0.5), -w * 0.18, baseH + 0.07 + Math.min(0.12, (h - baseH) * 0.25), 0);
  box(g, mat('metal', 0xc8a860), w * 0.18, 0.12, 0.02, w * 0.2, baseH + 0.1, -d * 0.1);
}

/** 彫刻台座。石の角柱の上に抽象彫刻。 */
function pedestal(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const stone = mat('marble', 0xe0dcd2);
  const bronze = mat('metal', 0x8a6a3a);
  const baseH = h * 0.6;
  box(g, stone, w * 0.86, baseH, d * 0.86, 0, baseH / 2, 0);
  box(g, stone, w, 0.06, d, 0, 0.03, 0);
  box(g, stone, w * 0.92, 0.04, d * 0.92, 0, baseH + 0.02, 0);
  const top = h - baseH - 0.04;
  cyl(g, bronze, Math.min(w, d) * 0.16, top * 0.55, 0, baseH + 0.04 + top * 0.275, 0);
  box(g, bronze, w * 0.3, top * 0.3, d * 0.18, 0, baseH + 0.04 + top * 0.7, 0);
  box(g, mat('metal', 0xc8a860), w * 0.3, 0.06, 0.01, 0, baseH * 0.7, d * 0.432);
}

/** 展示室中央の自立パーティション壁。両面に額装作品、足元に幅木。 */
function galleryWall(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wall = mat('plaster', 0xf0ede6);
  const base = mat('wood', 0x4a3a2c);
  box(g, wall, w, h, d, 0, h / 2, 0);
  box(g, base, w * 1.005, 0.1, d * 1.2, 0, 0.05, 0);
  const frames = Math.max(1, Math.floor(w / 1.4));
  for (let i = 0; i < frames; i++) {
    const x = (i - (frames - 1) / 2) * (w / frames);
    for (const side of [-1, 1]) {
      const fw = Math.min(0.9, (w / frames) * 0.66);
      box(g, mat('wood', 0xb08850), fw, h * 0.32, 0.03, x, h * 0.58, side * (d / 2 + 0.015));
      box(g, mat('fabric', [0x7a4a3a, 0x3a5a7a, 0x8a7a3a][(i + (side > 0 ? 1 : 0)) % 3]!), fw * 0.84, h * 0.26, 0.012, x, h * 0.58, side * (d / 2 + 0.032));
    }
  }
}

/** モーテルの受付カウンター。客側は化粧板、奥に鍵ラックの背板。 */
function receptionDesk(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0xffffff);
  const top = mat('marble', 0xd8d0c2);
  const dark = mat('metal', 0x2e3238);
  const counterH = Math.min(1.08, h * 0.72);
  box(g, wood, w, counterH * 0.96, d * 0.5, 0, counterH * 0.48, d * 0.22);
  box(g, top, w * 1.02, 0.05, d * 0.56, 0, counterH, d * 0.22);
  box(g, wood, w * 0.98, counterH * 0.7, 0.04, 0, counterH * 0.35, -d * 0.05);
  // 鍵ラック（背板）
  const rackH = h - counterH - 0.04;
  if (rackH > 0.1) {
    box(g, wood, w * 0.7, rackH, 0.05, 0, counterH + rackH / 2, -d / 2 + 0.03);
    for (let i = 0; i < 8; i++) {
      const x = -w * 0.3 + (i % 4) * w * 0.2;
      const y = counterH + rackH * (i < 4 ? 0.65 : 0.35);
      box(g, mat('metal', 0xc8a860), 0.03, 0.06, 0.02, x, y, -d / 2 + 0.065);
    }
  }
  box(g, dark, 0.34, 0.22, 0.03, w * 0.25, counterH + 0.14, d * 0.1);
  box(g, dark, 0.3, 0.02, 0.18, w * 0.25, counterH + 0.035, d * 0.2);
  box(g, mat('metal', 0xd8d8d0), 0.08, 0.06, 0.08, -w * 0.3, counterH + 0.055, d * 0.3);
}

/** 自動販売機。前面にガラスの商品窓・ボタン列・取り出し口。窓は薄く発光させる。 */
function vendingMachine(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0xc83a32);
  const dark = mat('metal', 0x24282e);
  const pane = mat('glass', 0xe8f2f6, 0.8);
  if (pane instanceof GFX.MeshStandardMaterial) {
    pane.emissive = new GFX.Color(0xcfe0e8);
    pane.emissiveIntensity = 0.35;
  }
  box(g, body, w, h * 0.98, d, 0, h * 0.49, 0);
  box(g, dark, w * 1.01, h * 0.03, d * 1.01, 0, h * 0.985, 0);
  box(g, pane, w * 0.6, h * 0.5, 0.02, -w * 0.12, h * 0.62, d / 2 + 0.01);
  for (let r = 0; r < 4; r++) box(g, dark, w * 0.58, 0.012, 0.03, -w * 0.12, h * (0.42 + r * 0.12), d / 2 + 0.022);
  box(g, dark, w * 0.2, h * 0.36, 0.02, w * 0.33, h * 0.62, d / 2 + 0.01);
  for (let k = 0; k < 5; k++) box(g, mat('glass', 0xe8c860), 0.04, 0.03, 0.01, w * 0.33, h * (0.5 + k * 0.06), d / 2 + 0.024);
  box(g, dark, w * 0.6, h * 0.08, 0.04, -w * 0.12, h * 0.16, d / 2 + 0.01);
}

/** ランドリーのドラム式洗濯機の列。幅 0.7m ごとに 1 台。 */
function laundryWasher(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0xe4e6e8);
  const dark = mat('metal', 0x3a3e44);
  const glass = mat('glass', 0x9ab4c4, 0.6);
  const units = Math.max(1, Math.round(w / 0.7));
  const uw = w / units;
  for (let i = 0; i < units; i++) {
    const x = -w / 2 + uw * (i + 0.5);
    box(g, body, uw - 0.02, h, d, x, h / 2, 0);
    box(g, dark, uw * 0.86, h * 0.1, 0.02, x, h * 0.88, d / 2 + 0.01);
    cyl(g, dark, Math.min(uw, h) * 0.3, 0.03, x, h * 0.45, d / 2 + 0.01, 'z');
    cyl(g, glass, Math.min(uw, h) * 0.24, 0.02, x, h * 0.45, d / 2 + 0.03, 'z');
  }
}

/** 島型実験台。黒い天板・下部キャビネット・中央の試薬棚・流し。 */
function labBench(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const cab = mat('metal', 0xd8dee0);
  const top = mat('metal', 0x2a2e32);
  const frame = mat('metal', 0x8a9298);
  const glass = mat('glass', 0xc8e0e8, 0.7);
  const benchH = Math.min(0.92, h * 0.64);
  box(g, cab, w * 0.98, benchH - 0.05, d * 0.9, 0, (benchH - 0.05) / 2, 0);
  box(g, top, w, 0.05, d, 0, benchH - 0.025, 0);
  for (let i = 0; i < Math.max(2, Math.round(w / 0.6)); i++) {
    const n = Math.max(2, Math.round(w / 0.6));
    const x = -w / 2 + (w / n) * (i + 0.5);
    for (const side of [-1, 1]) box(g, frame, (w / n) * 0.8, 0.02, 0.01, x, benchH * 0.75, side * (d * 0.45 + 0.006));
  }
  // 中央の試薬棚（2 段）
  const shelfTop = h;
  for (const x of [-1, 1]) box(g, frame, 0.03, shelfTop - benchH, 0.03, x * w * 0.46, (benchH + shelfTop) / 2, 0);
  for (const y of [benchH + (shelfTop - benchH) * 0.5, shelfTop - 0.02]) box(g, frame, w * 0.94, 0.02, 0.28, 0, y, 0);
  for (let k = 0; k < 6; k++) {
    cyl(g, glass, 0.035, 0.16, -w * 0.38 + k * w * 0.15, benchH + (shelfTop - benchH) * 0.5 + 0.09, (k % 2 ? 1 : -1) * 0.06);
  }
  // 流し
  box(g, mat('metal', 0xb8c0c6), w * 0.16, 0.02, d * 0.3, w * 0.3, benchH + 0.005, d * 0.28);
  cyl(g, frame, 0.012, 0.25, w * 0.3, benchH + 0.12, d * 0.12);
}

/** ドラフトチャンバー。下部キャビネット・ガラスサッシの作業室・上部の排気フード。 */
function fumeHood(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0xdfe4e6);
  const dark = mat('metal', 0x3a3e44);
  const glass = mat('glass', 0xd8ecf2, 0.32);
  const baseH = h * 0.44;
  box(g, body, w, baseH, d, 0, baseH / 2, 0);
  box(g, dark, w * 1.01, 0.04, d * 1.01, 0, baseH + 0.02, 0);
  box(g, body, 0.08, h - baseH, d, -w / 2 + 0.04, baseH + (h - baseH) / 2, 0);
  box(g, body, 0.08, h - baseH, d, w / 2 - 0.04, baseH + (h - baseH) / 2, 0);
  box(g, body, w, h - baseH, 0.05, 0, baseH + (h - baseH) / 2, -d / 2 + 0.025);
  box(g, body, w, h * 0.18, d, 0, h * 0.91, 0);
  box(g, glass, w * 0.84, (h - baseH) * 0.5, 0.02, 0, baseH + (h - baseH) * 0.42, d / 2 - 0.02);
  box(g, dark, w * 0.84, 0.04, 0.04, 0, baseH + (h - baseH) * 0.18, d / 2 - 0.02);
  box(g, mat('fabric', 0xd8b830), w * 0.3, 0.06, 0.01, 0, h * 0.9, d / 2 + 0.006);
  for (const x of [-0.3, 0.3]) box(g, dark, 0.04, baseH * 0.3, 0.02, x * w, baseH * 0.6, d / 2 + 0.01);
}

/** 金属フレームに収まった大型培養・試薬タンク。 */
function bioTank(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const steel = mat('metal', 0xc8ced2);
  const frame = mat('metal', 0x5a6268);
  const glass = mat('glass', 0x8ad0b8, 0.55);
  const r = Math.min(w, d) * 0.42;
  box(g, frame, w, 0.08, d, 0, 0.04, 0);
  cyl(g, steel, r, h * 0.16, 0, h * 0.16, 0);
  cyl(g, glass, r * 0.94, h * 0.5, 0, h * 0.49, 0);
  cyl(g, steel, r, h * 0.12, 0, h * 0.8, 0);
  cyl(g, frame, r * 0.3, h * 0.1, 0, h * 0.93, 0);
  for (const x of [-1, 1]) for (const z of [-1, 1]) box(g, frame, 0.04, h * 0.96, 0.04, x * (w / 2 - 0.03), h * 0.48, z * (d / 2 - 0.03));
  box(g, mat('fabric', 0xd8b830), r * 0.8, 0.08, 0.01, 0, h * 0.16, r + 0.005);
}

/** スーパーの陳列ゴンドラ棚。両面に 4 段の棚と商品、上端に値札レール。 */
function gondolaShelf(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const frame = mat('metal', 0xd4d8dc);
  const back = mat('metal', 0xb8bec4);
  const goods = [0xc83a32, 0x3a7ac8, 0xe8c040, 0x48a858, 0xe88a30, 0xf0f0ea];
  box(g, back, w, h, 0.05, 0, h / 2, 0);
  box(g, frame, w, 0.12, d, 0, 0.06, 0);
  for (const x of [-1, 1]) box(g, frame, 0.04, h, d * 0.9, x * (w / 2 - 0.02), h / 2, 0);
  const levels = 4;
  const bays = Math.max(1, Math.round(w / 1.0));
  for (let l = 0; l < levels; l++) {
    const y = 0.14 + ((h - 0.3) * l) / levels;
    for (const side of [-1, 1]) {
      box(g, frame, w * 0.98, 0.025, d * 0.44, 0, y, side * d * 0.25);
      for (let b = 0; b < bays; b++) {
        const x = -w / 2 + (w / bays) * (b + 0.5);
        box(g, mat('fabric', goods[(l * 3 + b + (side > 0 ? 2 : 0)) % goods.length]!), (w / bays) * 0.82, (h - 0.3) / levels * 0.62, d * 0.34, x, y + 0.0125 + ((h - 0.3) / levels) * 0.31, side * d * 0.26);
      }
      box(g, mat('linen', 0xf2f2ea), w * 0.98, 0.04, 0.01, 0, y - 0.02, side * (d * 0.47 + 0.005));
    }
  }
}

/** レジレーン。ベルトコンベア付きの腰高カウンター、レジ端末、袋詰め台。 */
function checkoutLane(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0xe6e8ea);
  const belt = mat('metal', 0x24282c);
  const dark = mat('metal', 0x3a3e44);
  const counterH = Math.min(0.9, h * 0.75);
  box(g, body, w, counterH, d * 0.7, 0, counterH / 2, -d * 0.15);
  box(g, belt, w * 0.62, 0.03, d * 0.5, -w * 0.16, counterH + 0.015, -d * 0.15);
  box(g, mat('metal', 0xb8c0c6), w * 0.26, 0.04, d * 0.6, w * 0.34, counterH + 0.02, -d * 0.15);
  // レジ端末と番号灯
  box(g, dark, 0.3, 0.12, 0.3, w * 0.2, counterH + 0.06, d * 0.12);
  box(g, dark, 0.26, 0.18, 0.03, w * 0.2, counterH + 0.2, d * 0.02);
  cyl(g, dark, 0.02, h - counterH - 0.1, -w * 0.45, counterH + (h - counterH - 0.1) / 2, -d * 0.4);
  box(g, mat('glass', 0xe8c040), 0.18, 0.12, 0.06, -w * 0.45, h - 0.06, -d * 0.4);
  // 店員側の足元パネル
  box(g, mat('fabric', 0x3a7a48), w * 0.98, 0.12, 0.02, 0, counterH * 0.7, d * 0.2 + 0.01);
}

/** 平置き冷凍ショーケース。腰高の箱にガラスのスライド蓋、内部に冷凍食品。 */
function freezerCase(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0xe8eaec);
  const glass = mat('glass', 0xd8eef6, 0.35);
  const goods = mat('fabric', 0x3a7ac8);
  box(g, body, w, h * 0.9, d, 0, h * 0.45, 0);
  box(g, mat('metal', 0x3a3e44), w * 1.005, h * 0.1, d * 1.005, 0, h * 0.05, 0);
  box(g, goods, w * 0.9, 0.12, d * 0.8, 0, h * 0.86, 0);
  box(g, glass, w * 0.96, 0.02, d * 0.9, 0, h - 0.01, 0);
  box(g, mat('metal', 0xb8c0c6), w * 0.96, 0.03, 0.03, 0, h - 0.01, 0);
  box(g, mat('fabric', 0xc83a32), w * 0.6, 0.06, 0.01, 0, h * 0.6, d / 2 + 0.006);
}

/** カート置き場。金属の柵の中に買い物カートが入れ子で並ぶ。 */
function cartBay(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const rail = mat('metal', 0xc8ccd0);
  const cart = mat('metal', 0x9aa0a6);
  const red = mat('fabric', 0xc83a32);
  for (const z of [-1, 1]) box(g, rail, w, 0.04, 0.04, 0, h * 0.85, z * (d / 2 - 0.02));
  for (const x of [-1, 1]) for (const z of [-1, 1]) box(g, rail, 0.04, h * 0.85, 0.04, x * (w / 2 - 0.02), h * 0.425, z * (d / 2 - 0.02));
  const n = Math.max(2, Math.floor(w / 0.32));
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + 0.25 + i * ((w - 0.5) / Math.max(1, n - 1));
    box(g, cart, 0.5, h * 0.36, d * 0.6, x, h * 0.55, 0);
    box(g, red, 0.06, 0.04, d * 0.62, x - 0.22, h * 0.78, 0);
    box(g, cart, 0.02, h * 0.36, 0.02, x, h * 0.2, d * 0.24);
  }
}

/** 操舵盤。斜めの計器パネル、レーダー表示、中央の舵輪。 */
function helmConsole(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0x5a6670);
  const dark = mat('metal', 0x24282e);
  const screen = mat('glass', 0x5ac08a);
  if (screen instanceof GFX.MeshStandardMaterial) {
    screen.emissive = new GFX.Color(0x3a8a5a);
    screen.emissiveIntensity = 0.5;
  }
  const deskH = h * 0.75;
  box(g, body, w, deskH, d * 0.8, 0, deskH / 2, -d * 0.1);
  const panel = new GFX.Mesh(new GFX.BoxGeometry(w * 0.96, 0.04, d * 0.5), dark);
  panel.position.set(0, deskH + 0.08, d * 0.02);
  panel.rotation.x = -0.35;
  g.add(panel);
  for (const x of [-0.3, 0.3]) box(g, screen, w * 0.22, h - deskH - 0.06, 0.02, x * w, deskH + (h - deskH) / 2, -d * 0.32);
  for (let k = 0; k < 6; k++) box(g, mat('glass', k % 2 ? 0xe8c040 : 0xd84030), 0.03, 0.02, 0.03, -w * 0.4 + k * w * 0.16, deskH + 0.11, d * 0.05);
  cyl(g, mat('wood', 0x8a5a34), Math.min(0.22, w * 0.12), 0.04, 0, deskH + 0.1, d * 0.38, 'z');
  cyl(g, dark, 0.03, 0.12, 0, deskH + 0.1, d * 0.32, 'z');
}

/** 船員用の二段寝台。鋼製フレーム・上下段のマットレス・転落防止柵・はしご。 */
function shipBunk(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const frame = mat('metal', 0x8a949c);
  const linen = mat('linen', 0xd8dcd4);
  const blanket = mat('fabric', 0x3a4a6a);
  for (const x of [-1, 1]) for (const z of [-1, 1]) box(g, frame, 0.05, h, 0.05, x * (w / 2 - 0.025), h / 2, z * (d / 2 - 0.025));
  for (const y of [h * 0.22, h * 0.68]) {
    box(g, frame, w, 0.05, d, 0, y, 0);
    box(g, linen, w * 0.94, 0.12, d * 0.9, 0, y + 0.085, 0);
    box(g, blanket, w * 0.6, 0.04, d * 0.92, w * 0.15, y + 0.16, 0);
  }
  box(g, frame, w * 0.8, 0.04, 0.03, 0, h * 0.86, d / 2 - 0.02);
  for (let k = 0; k < 4; k++) box(g, frame, 0.03, 0.03, 0.3, w / 2 - 0.1, h * (0.15 + k * 0.18), d / 2 - 0.12);
  box(g, frame, w, 0.04, 0.04, 0, h - 0.02, -d / 2 + 0.02);
}

/** 救命いかだのコンテナ架台。白い樽型筐体を鋼製の架台に載せる。 */
function lifeRaftBox(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const cradle = mat('metal', 0x5a6670);
  const shell = mat('plaster', 0xeceae4);
  const strap = mat('fabric', 0xd86a30);
  box(g, cradle, w, 0.08, d, 0, 0.04, 0);
  for (const x of [-0.35, 0.35]) box(g, cradle, 0.06, h * 0.4, d * 0.9, x * w, h * 0.2, 0);
  const r = Math.min(d * 0.45, h * 0.32);
  cyl(g, shell, r, w * 0.92, 0, h - r - 0.02, 0, 'x');
  for (const x of [-0.25, 0, 0.25]) cyl(g, strap, r * 1.02, 0.05, x * w, h - r - 0.02, 0, 'x');
  box(g, cradle, w * 0.9, 0.04, 0.04, 0, h * 0.4, d * 0.42);
}

/** 車両止めボラード。鋼製円柱に控えめな反射帯。 */
function bollard(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const r = Math.min(w, d) * 0.42;
  const body = mat('metal', 0x5c646c);
  const band = mat('metal', 0xc89838);
  const cap = mat('metal', 0x485058);
  cyl(g, cap, r * 1.12, 0.06, 0, 0.03, 0);
  cyl(g, body, r, h - 0.08, 0, h * 0.5, 0);
  cyl(g, band, r * 1.03, 0.08, 0, h * 0.78, 0);
  cyl(g, cap, r * 0.96, 0.04, 0, h - 0.02, 0);
}

/** 銀行外壁の ATM キオスク。暗色金属筐体に画面と操作棚。 */
function atmKiosk(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0x485464);
  const trim = mat('metal', 0x7c8692);
  const screen = mat('glass', 0x5a7a92);
  const dark = mat('metal', 0x2c323a);
  box(g, body, w * 0.94, h * 0.96, d * 0.88, 0, h * 0.48, -d * 0.04);
  box(g, trim, w * 0.98, h * 0.14, d * 0.96, 0, h * 0.93, 0);
  box(g, dark, w * 0.76, h * 0.34, 0.04, 0, h * 0.64, d * 0.4);
  box(g, screen, w * 0.56, h * 0.2, 0.02, 0, h * 0.68, d * 0.425);
  box(g, trim, w * 0.82, 0.06, d * 0.24, 0, h * 0.44, d * 0.38);
}

/** クラブハウス前のバレーパーキング台。木目筐体に真鍮の天板枠。 */
function valetStand(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const wood = mat('wood', 0x7a5034);
  const brass = mat('metal', 0xb89852);
  const top = mat('wood', 0x5c3c28);
  box(g, wood, w * 0.86, h * 0.84, d * 0.82, 0, h * 0.42, 0);
  box(g, top, w * 0.96, 0.08, d * 0.92, 0, h * 0.88, 0);
  box(g, brass, w * 0.92, 0.04, 0.03, 0, h * 0.96, -d * 0.4);
  box(g, brass, w * 0.72, 0.04, 0.02, 0, h * 0.64, d * 0.42);
}

/** 屋外の案内看板（A 型スタンド）。 */
function signBoard(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const frame = mat('wood', 0x62503e);
  const face = mat('plaster', 0xc8c2b4);
  const panel = (zSign: number): void => {
    const p = new GFX.Mesh(new GFX.BoxGeometry(w * 0.9, h * 0.86, 0.03), frame);
    p.position.set(0, h * 0.46, zSign * d * 0.22);
    p.rotation.x = zSign * -0.18;
    g.add(p);
    const f = new GFX.Mesh(new GFX.BoxGeometry(w * 0.76, h * 0.66, 0.015), face);
    f.position.set(0, h * 0.5, zSign * (d * 0.22 + 0.022));
    f.rotation.x = zSign * -0.18;
    g.add(f);
  };
  panel(-1);
  panel(1);
}

/** 屋外の非常用発電機ユニット。金属筐体・排気管・吸気ルーバー。 */
function generatorUnit(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0x6c747a);
  const base = mat('metal', 0x3e444a);
  const louver = mat('metal', 0x485058);
  box(g, base, w * 0.98, 0.1, d * 0.96, 0, 0.05, 0);
  box(g, body, w * 0.92, h * 0.78, d * 0.88, 0, 0.1 + h * 0.39, 0);
  for (let i = 0; i < 4; i++) {
    box(g, louver, w * 0.34, 0.04, 0.03, -w * 0.22, 0.26 + i * 0.14, d * 0.45);
    box(g, louver, w * 0.34, 0.04, 0.03, w * 0.22, 0.26 + i * 0.14, -d * 0.45);
  }
  cyl(g, base, 0.045, h * 0.18, w * 0.36, h * 0.92, 0);
}

/** 大使館正面の掲揚ポール。細い金属柱と落ち着いた布地の旗。 */
function flagpole(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const plinth = mat('concrete', 0x8a8880);
  const pole = mat('metal', 0xb8bcc0);
  const finial = mat('metal', 0xb89852);
  const flag = mat('fabric', 0x3e5272);
  const baseSide = Math.min(w, d);
  box(g, plinth, baseSide, 0.24, baseSide, 0, 0.12, 0);
  cyl(g, pole, Math.min(0.035, baseSide * 0.24), h - 0.24, 0, 0.24 + (h - 0.24) / 2, 0);
  cyl(g, finial, 0.048, 0.08, 0, h - 0.02, 0);
  box(g, flag, 0.02, Math.min(0.55, h * 0.18), 0.75, 0, h - 0.42, 0.38);
}

/** モーテル外壁の製氷機。金属筐体と取り出し口凹み。 */
function iceMachine(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const body = mat('metal', 0xc4c8cc);
  const trim = mat('metal', 0x5c6670);
  const chute = mat('metal', 0x2e343a);
  box(g, body, w * 0.94, h * 0.96, d * 0.9, 0, h * 0.48, -d * 0.02);
  box(g, trim, w * 0.96, h * 0.16, d * 0.92, 0, h * 0.9, 0);
  box(g, chute, w * 0.56, h * 0.28, 0.06, 0, h * 0.52, d * 0.43);
  box(g, trim, w * 0.62, 0.04, 0.12, 0, h * 0.36, d * 0.45);
}

/** ステージ用のマイクスタンド。円形ベース・細支柱・マイクヘッド。 */
function micStand(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const base = mat('metal', 0x2e3238);
  const pole = mat('metal', 0x8c929a);
  const head = mat('metal', 0x585e66);
  const r = Math.min(w, d) * 0.44;
  cyl(g, base, r, 0.04, 0, 0.02, 0);
  cyl(g, pole, 0.016, h * 0.88, 0, 0.04 + h * 0.44, 0);
  box(g, base, 0.04, 0.04, 0.16, 0, h * 0.92, 0.04);
  cyl(g, head, 0.032, 0.08, 0, h * 0.94, 0.12, 'z');
}

/** ステージ用の PA スピーカー。暗色キャビネット・グリル・ウーファー/ツイーター。 */
function speaker(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const cab = mat('wood', 0x2c2e32);
  const grille = mat('metal', 0x464a50);
  const cone = mat('metal', 0x363a40);
  const trim = mat('metal', 0x686e74);
  box(g, cab, w * 0.96, h * 0.98, d * 0.94, 0, h * 0.49, -d * 0.02);
  box(g, grille, w * 0.86, h * 0.86, 0.03, 0, h * 0.5, d * 0.45);
  cyl(g, cone, Math.min(w, h) * 0.28, 0.03, 0, h * 0.34, d * 0.46, 'z');
  cyl(g, trim, Math.min(w, h) * 0.12, 0.035, 0, h * 0.34, d * 0.465, 'z');
  cyl(g, cone, Math.min(w, h) * 0.16, 0.03, 0, h * 0.72, d * 0.46, 'z');
  box(g, trim, w * 0.98, 0.04, d * 0.96, 0, 0.02, 0);
}

/** 白い布を掛けた丸い宴会テーブルと椅子。椅子も家具の当たりの枠の内側に収める。 */
function banquetSet(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const size = Math.min(w, d);
  const cloth = mat('linen', 0xffffff);
  const wood = mat('wood', 0x8a5a38);
  const seat = mat('fabric', 0x9a2c28);
  const r = size * 0.29;
  cyl(g, cloth, r, 0.04, 0, h - 0.02, 0);
  cyl(g, cloth, r * 0.92, h * 0.5, 0, h * 0.72, 0);
  cyl(g, wood, 0.07, h * 0.5, 0, h * 0.25, 0);
  cyl(g, mat('metal', 0xd8b060), 0.05, 0.2, 0, h + 0.1, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const chair = new GFX.Group();
    chair.position.set(Math.sin(a) * size * 0.39, 0, Math.cos(a) * size * 0.39);
    chair.rotation.y = a;
    const s = size * 0.19;
    box(chair, seat, s, 0.06, s, 0, 0.46, 0);
    box(chair, seat, s, 0.42, 0.04, 0, 0.72, s / 2);
    for (const x of [-1, 1]) for (const z of [-1, 1]) box(chair, wood, 0.035, 0.45, 0.035, x * s * 0.4, 0.22, z * s * 0.4);
    g.add(chair);
    cyl(g, mat('plaster', 0xfaf8f2), size * 0.05, 0.012, Math.sin(a) * r * 0.72, h + 0.008, Math.cos(a) * r * 0.72);
  }
}

/** 荷台（手押しの平台車）と積んだ段ボール。 */
function flatbedCart(g: GFX.Group, def: BoxDef, mat: SceneMat): void {
  const { width: w, height: h, depth: d } = def;
  const steel = mat('metal', 0x6a7884);
  const tire = mat('plaster', 0x1c1c1e);
  const carton = mat('fabric', 0xb89a70);
  box(g, steel, w, 0.08, d, 0, 0.24, 0);
  for (const x of [-1, 1]) for (const z of [-1, 1]) cyl(g, tire, 0.11, 0.07, x * w * 0.36, 0.11, z * d * 0.42, 'z');
  for (const z of [-1, 1]) box(g, steel, 0.05, h - 0.28, 0.05, -w * 0.47, 0.28 + (h - 0.28) / 2, z * d * 0.4);
  box(g, steel, 0.05, 0.05, d * 0.86, -w * 0.47, h - 0.02, 0);
  box(g, carton, w * 0.38, h * 0.42, d * 0.8, -w * 0.18, 0.28 + h * 0.21, 0);
  box(g, carton, w * 0.34, h * 0.3, d * 0.66, w * 0.24, 0.28 + h * 0.15, d * 0.04);
}

const BUILDERS: Record<string, Builder> = {
  banquet_set: banquetSet, flatbed_cart: flatbedCart,
  bed, hbed, piano, stretcher, ivstand, curtain, medcab, bar, sofa, table, low_table: table, teller, vault, bench,
  column, desk, chair, partition, shelf, metal_rack: shelf, tool_shelf: shelf, pallet, container, crates: container,
  toilet, sink, stall, rail, wardrobe, fridge, bathtub, counter, tv_board: desk, lamp, engawa, post,
  planter, island: counter, banquet_table: table, dining_table: table, conf_table: table,
  booth_seat, kitchen_counter, order_counter, server_rack, noc_console, cooling_unit,
  car: vehicle('car'), suv: vehicle('suv'), patrol_car: vehicle('patrol'),
  shoe_cabinet: cabinet(2, false, 0x8a6a4a), sideboard: cabinet(3, true, 0x6a4a32), credence: cabinet(4, false, 0x5a3e2a),
  console: consoleTable, safe: safeBox, bookshelf, file_cabinet: fileCabinet, pillar_display: pillarDisplay,
  waiting_bench: chairRow, chair_row: chairRow, gear_locker: gearLocker, barrier, console_bank: consoleBank,
  exec_desk: execDesk, comm_desk: commDesk, podium, security_desk: securityDesk, coffee_table: coffeeTable, vanity,
  cubicle_row: cubicleRow, pallet_rack: palletRack, teller_line: tellerLine, nurse_station: nurseStation,
  pool_table: poolTable, forklift, drums, jet_engine: jetEngine,
  display_case: displayCase, pedestal, gallery_wall: galleryWall,
  reception_desk: receptionDesk, vending_machine: vendingMachine, laundry_washer: laundryWasher,
  lab_bench: labBench, fume_hood: fumeHood, bio_tank: bioTank,
  gondola_shelf: gondolaShelf, checkout_lane: checkoutLane, freezer_case: freezerCase, cart_bay: cartBay,
  helm_console: helmConsole, ship_bunk: shipBunk, life_raft_box: lifeRaftBox,
  bollard, atm_kiosk: atmKiosk, valet_stand: valetStand, sign_board: signBoard,
  generator_unit: generatorUnit, flagpole, ice_machine: iceMachine,
  mic_stand: micStand, speaker,
  lecture_desk_row: lectureDeskRow, blackboard, lectern_desk: lecternDesk, library_stack: libraryStack, notice_board: noticeBoard,
  tipped_table: tippedTable, tipped_desk: tippedDesk, tipped_low_table: tippedLowTable, stacked_chairs: stackedChairs,
  toppled_shelf: toppledShelf, propped_mattress: proppedMattress, shoved_sofa: shovedSofa, stacked_boxes: stackedBoxes,
  marine_engine: marineEngine, pipe_rack: pipeRack, buffet_counter: buffetCounter, gaming_table: gamingTable, theater_seat_row: theaterSeatRow, chandelier,
  vent_cowl: ventCowl, raft_rack: raftRack,
};

/** 小道具メッシュ。未知の prop は null（呼び出し側が箱のまま描く）。原点は足元中心。 */
export function buildScenery(def: BoxDef, mat: SceneMat): GFX.Group | null {
  const kind = def.prop;
  const build = kind ? BUILDERS[kind] : undefined;
  if (!build) return null;
  const g = new GFX.Group();
  g.name = `prop:${kind}`;
  build(g, def, mat);
  g.position.set(def.x, def.y ?? 0, def.z);
  g.rotation.y = (def.yaw ?? 0) * DEG;
  return g;
}
