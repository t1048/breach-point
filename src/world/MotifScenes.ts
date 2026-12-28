import type { BoxDef, DoorDef, GeneratedMapRaw, MotifId, RoomDef, StairDef } from '../core/types';
import { normalizeSeed, Rng } from './generator/Rng';
import { makesTightWallSlot, PROP_CLOSED_GAP, PROP_PASS_GAP } from './generator/Placement';
import type { Rect } from './generator/Layout';
import { inset, rectsOverlap, round3, sharedEdge, subtractRects } from './generator/Layout';
import { motifById, roleOf, type RoomRole } from './Motif';

/**
 * 生成済みの壁・扉・スポーンは動かさず、モチーフの小道具と
 * トイレ・メインホール・吹き抜け（二階床の開口と手すり）を足す。
 * 乱数はマップシードから独立したストリームなので、間取りの再現性は保つ。
 */

interface Spec {
  prop: string;
  width: number;
  depth: number;
  height: number;
  /** wall = 壁際、center = 部屋の中央寄り */
  place: 'wall' | 'center';
}

export const ATRIUM_GALLERY_TARGET = 1.8;
export const ATRIUM_GALLERY_MIN = 1.65;
export const ATRIUM_HOLE_MIN_SIDE = 2.4;
export const ATRIUM_MAX_AREA_RATIO = 0.4;
export const ATRIUM_VOID_MIN_SIDE = 2.0;
export const ATRIUM_SNAP = 0.25;
export const ATRIUM_DOOR_CLEAR_MARGIN = 0.45;
/** クラブハウスのミニステージ高さ（STEP_HEIGHT = 0.45m 未満で歩ける段床）。 */
export const STAGE_H = 0.36;

const HALL_NAME: Record<MotifId, string> = {
  hospital: 'メインホール',
  clubhouse: 'メインラウンジ',
  bank: '窓口ホール',
  downtown: '店舗ロビー',
  office: 'ロビー',
  warehouse: '荷捌きホール',
  embassy: 'レセプションホール',
  residence: 'リビング',
  japanese_house: '座敷',
  air_force_one: '会議室',
  diner: 'メインダイニング',
  datacenter: 'メインサーバーホール',
  motel: 'フロントロビー',
  museum: 'メインギャラリー',
  biolab: 'メイン実験ホール',
  supermarket: '売場',
  cargo_ship: '貨物甲板',
  university: '講堂ロビー',
  ferry: '客席ラウンジ',
  cruise_liner: '吹き抜けの大広間',
  hotel: 'ロビー',
};

const TOILET_NAME: Record<MotifId, string> = {
  hospital: 'トイレ',
  clubhouse: '化粧室',
  bank: '化粧室',
  downtown: 'トイレ',
  office: 'トイレ',
  warehouse: 'トイレ',
  embassy: '化粧室',
  residence: 'トイレ',
  japanese_house: 'トイレ',
  air_force_one: '化粧室',
  diner: '化粧室',
  datacenter: 'トイレ',
  motel: '共用トイレ',
  museum: '化粧室',
  biolab: 'トイレ',
  supermarket: '従業員トイレ',
  cargo_ship: '船内トイレ',
  university: 'トイレ',
  ferry: '船内化粧室',
  cruise_liner: '化粧室',
  hotel: '化粧室',
};

const HALL_FLOOR: Record<MotifId, string> = {
  hospital: 'linoleum',
  clubhouse: 'carpet',
  bank: 'marble',
  downtown: 'marble',
  office: 'carpet',
  warehouse: 'concrete',
  embassy: 'marble',
  residence: 'wood',
  japanese_house: 'tatami',
  air_force_one: 'carpet',
  diner: 'tile',
  datacenter: 'tile',
  motel: 'carpet',
  museum: 'marble',
  biolab: 'linoleum',
  supermarket: 'tile',
  cargo_ship: 'metal',
  university: 'wood',
  ferry: 'carpet',
  cruise_liner: 'marble',
  hotel: 'carpet',
};

const BOOTH: Spec = { prop: 'booth_seat', width: 1.75, depth: 1.25, height: 1.15, place: 'wall' };
const ORDER_COUNTER: Spec = { prop: 'order_counter', width: 2.4, depth: 0.72, height: 1.05, place: 'wall' };
const KITCHEN_COUNTER: Spec = { prop: 'kitchen_counter', width: 1.9, depth: 0.75, height: 0.92, place: 'wall' };
const FILE_CABINET: Spec = { prop: 'file_cabinet', width: 1.4, depth: 0.55, height: 1.4, place: 'wall' };
const EXEC_DESK: Spec = { prop: 'exec_desk', width: 1.9, depth: 0.9, height: 0.78, place: 'wall' };
const BOOKSHELF: Spec = { prop: 'bookshelf', width: 1.0, depth: 0.4, height: 1.95, place: 'wall' };
const COFFEE_TABLE: Spec = { prop: 'coffee_table', width: 1.1, depth: 0.6, height: 0.45, place: 'center' };
const DRUMS: Spec = { prop: 'drums', width: 1.2, depth: 1.2, height: 0.9, place: 'wall' };
const PALLET_RACK_WALL: Spec = { prop: 'pallet_rack', width: 2.8, depth: 1.1, height: 2.6, place: 'wall' };
const SERVER_RACK_WALL: Spec = { prop: 'server_rack', width: 1.8, depth: 1.0, height: 2.1, place: 'wall' };
const NOC_CONSOLE: Spec = { prop: 'noc_console', width: 2.0, depth: 0.85, height: 1.2, place: 'wall' };
const COOLING_UNIT: Spec = { prop: 'cooling_unit', width: 1.6, depth: 0.85, height: 1.95, place: 'wall' };
const RECEPTION_DESK: Spec = { prop: 'reception_desk', width: 2.4, depth: 0.9, height: 1.6, place: 'wall' };
const VENDING: Spec = { prop: 'vending_machine', width: 0.95, depth: 0.8, height: 1.85, place: 'wall' };
const WASHERS: Spec = { prop: 'laundry_washer', width: 2.1, depth: 0.7, height: 0.9, place: 'wall' };
const GUEST_BED: Spec = { prop: 'bed', width: 2.0, depth: 1.5, height: 0.6, place: 'wall' };
const WARDROBE: Spec = { prop: 'wardrobe', width: 1.0, depth: 0.6, height: 1.9, place: 'wall' };
const DISPLAY_CASE: Spec = { prop: 'display_case', width: 1.4, depth: 0.8, height: 1.25, place: 'wall' };
const PEDESTAL: Spec = { prop: 'pedestal', width: 0.7, depth: 0.7, height: 1.4, place: 'center' };
const LAB_BENCH_WALL: Spec = { prop: 'lab_bench', width: 2.0, depth: 0.9, height: 1.45, place: 'wall' };
const FUME_HOOD: Spec = { prop: 'fume_hood', width: 1.6, depth: 0.9, height: 2.2, place: 'wall' };
const BIO_TANK: Spec = { prop: 'bio_tank', width: 1.1, depth: 1.1, height: 2.0, place: 'wall' };

const BOLLARD: Spec = { prop: 'bollard', width: 0.24, depth: 0.24, height: 0.9, place: 'center' };
const WAITING_BENCH_AP: Spec = { prop: 'waiting_bench', width: 1.5, depth: 0.55, height: 0.85, place: 'wall' };
const ATM_KIOSK: Spec = { prop: 'atm_kiosk', width: 0.9, depth: 0.65, height: 1.85, place: 'wall' };
const VALET_STAND: Spec = { prop: 'valet_stand', width: 0.65, depth: 0.55, height: 1.15, place: 'center' };
const SIGN_BOARD: Spec = { prop: 'sign_board', width: 0.7, depth: 0.45, height: 1.15, place: 'center' };
const OUTDOOR_TABLE_AP: Spec = { prop: 'table', width: 0.9, depth: 0.9, height: 0.75, place: 'center' };
const GENERATOR_UNIT: Spec = { prop: 'generator_unit', width: 1.6, depth: 0.95, height: 1.18, place: 'wall' };
const PALLET_AP: Spec = { prop: 'pallet', width: 1.2, depth: 0.85, height: 0.16, place: 'center' };
const DRUMS_AP: Spec = { prop: 'drums', width: 1.2, depth: 1.2, height: 0.9, place: 'center' };
const FLAGPOLE: Spec = { prop: 'flagpole', width: 0.16, depth: 0.16, height: 3.6, place: 'center' };
const PEDESTAL_AP: Spec = { prop: 'pedestal', width: 0.7, depth: 0.7, height: 1.15, place: 'center' };
const ICE_MACHINE: Spec = { prop: 'ice_machine', width: 0.95, depth: 0.75, height: 1.75, place: 'wall' };

/**
 * 正面アプローチ（屋外）に置くモチーフ固有小道具（§3.1.2）。
 * テンプレートの approachFurniture（car / suv / patrol_car / planter / bench / barrier）とは重複させない。
 * 高さは原則 1.2m 以下（細柱 flagpole、外壁背付け atm_kiosk / vending_machine / ice_machine は例外）。
 */
const APPROACH_PROPS: Partial<Record<MotifId, readonly Spec[]>> = {
  hospital: [BOLLARD, BOLLARD, WAITING_BENCH_AP],
  bank: [ATM_KIOSK, BOLLARD, BOLLARD],
  downtown: [ATM_KIOSK, SIGN_BOARD, BOLLARD],
  clubhouse: [VALET_STAND, VALET_STAND, SIGN_BOARD],
  diner: [OUTDOOR_TABLE_AP, OUTDOOR_TABLE_AP, SIGN_BOARD],
  datacenter: [GENERATOR_UNIT, BOLLARD, BOLLARD],
  warehouse: [PALLET_AP, DRUMS_AP],
  office: [BOLLARD, BOLLARD, WAITING_BENCH_AP],
  embassy: [FLAGPOLE, BOLLARD, BOLLARD],
  museum: [PEDESTAL_AP, PEDESTAL_AP, WAITING_BENCH_AP],
  motel: [VENDING, ICE_MACHINE, BOLLARD],
  biolab: [SIGN_BOARD, BOLLARD, BOLLARD],
  university: [SIGN_BOARD, BOLLARD, WAITING_BENCH_AP],
};

/** 広い部屋が空になったときに足す、遮蔽になる高さの小道具（先頭から試す） */
const FILLERS: Partial<Record<MotifId, readonly Spec[]>> = {
  hospital: [{ prop: 'medcab', width: 0.95, depth: 0.42, height: 1.75, place: 'wall' }, { prop: 'shelf', width: 1.5, depth: 0.45, height: 1.8, place: 'wall' }],
  clubhouse: [BOOKSHELF, { prop: 'bar', width: 2.0, depth: 0.7, height: 1.05, place: 'wall' }],
  bank: [FILE_CABINET, BOOKSHELF],
  downtown: [FILE_CABINET, BOOKSHELF],
  office: [FILE_CABINET, { prop: 'partition', width: 1.7, depth: 0.08, height: 1.45, place: 'center' }],
  warehouse: [PALLET_RACK_WALL, { prop: 'container', width: 1.35, depth: 0.95, height: 1.25, place: 'wall' }],
  embassy: [FILE_CABINET, BOOKSHELF],
  japanese_house: [{ prop: 'wardrobe', width: 1.2, depth: 0.6, height: 1.9, place: 'wall' }],
  diner: [BOOTH, KITCHEN_COUNTER],
  datacenter: [SERVER_RACK_WALL, COOLING_UNIT],
  motel: [VENDING, WARDROBE],
  museum: [DISPLAY_CASE, { prop: 'shelf', width: 1.6, depth: 0.5, height: 1.85, place: 'wall' }],
  biolab: [FUME_HOOD, BIO_TANK],
  university: [BOOKSHELF, FILE_CABINET],
};

const WARM_HALL_LAMP: ReadonlySet<MotifId> = new Set<MotifId>(['clubhouse', 'bank', 'downtown', 'embassy', 'japanese_house', 'diner', 'residence', 'motel', 'university', 'cruise_liner', 'hotel']);

const ROOM_PROPS: Record<MotifId, Partial<Record<RoomRole, Spec[]>>> = {
  hospital: {
    private: [
      { prop: 'hbed', width: 2.05, depth: 1.35, height: 0.85, place: 'wall' },
      { prop: 'curtain', width: 1.5, depth: 0.12, height: 2.05, place: 'wall' },
      { prop: 'ivstand', width: 0.42, depth: 0.42, height: 1.65, place: 'wall' },
    ],
    work: [
      { prop: 'medcab', width: 0.95, depth: 0.42, height: 1.75, place: 'wall' },
      { prop: 'desk', width: 1.4, depth: 0.7, height: 0.75, place: 'wall' },
    ],
    social: [
      { prop: 'stretcher', width: 1.9, depth: 0.72, height: 0.85, place: 'center' },
      { prop: 'ivstand', width: 0.42, depth: 0.42, height: 1.65, place: 'wall' },
      { prop: 'bench', width: 1.4, depth: 0.5, height: 0.85, place: 'wall' },
    ],
    service: [{ prop: 'shelf', width: 1.5, depth: 0.45, height: 1.8, place: 'wall' }],
    secure: [
      { prop: 'shelf', width: 1.5, depth: 0.45, height: 1.8, place: 'wall' },
      { prop: 'medcab', width: 0.95, depth: 0.42, height: 1.75, place: 'wall' },
    ],
    wet: [{ prop: 'stretcher', width: 1.9, depth: 0.72, height: 0.85, place: 'center' }],
    circ: [
      { prop: 'bench', width: 1.4, depth: 0.5, height: 0.85, place: 'wall' },
      { prop: 'medcab', width: 0.95, depth: 0.42, height: 1.75, place: 'wall' },
    ],
  },
  clubhouse: {
    social: [
      { prop: 'piano', width: 1.45, depth: 0.7, height: 1.28, place: 'wall' },
      { prop: 'bar', width: 2.3, depth: 0.7, height: 1.05, place: 'wall' },
      { prop: 'sofa', width: 2.1, depth: 0.9, height: 0.85, place: 'wall' },
      COFFEE_TABLE,
    ],
    private: [{ prop: 'sofa', width: 1.8, depth: 0.85, height: 0.82, place: 'wall' }, COFFEE_TABLE],
    work: [{ prop: 'sofa', width: 1.9, depth: 0.85, height: 0.84, place: 'wall' }, COFFEE_TABLE, BOOKSHELF],
    secure: [
      { prop: 'shelf', width: 1.3, depth: 0.42, height: 1.7, place: 'wall' },
      { prop: 'shelf', width: 1.3, depth: 0.42, height: 1.7, place: 'wall' },
    ],
    circ: [{ prop: 'planter', width: 0.7, depth: 0.7, height: 0.55, place: 'wall' }],
    outdoor: [{ prop: 'table', width: 0.9, depth: 0.9, height: 0.74, place: 'center' }],
  },
  bank: {
    social: [
      { prop: 'teller', width: 2.6, depth: 0.75, height: 1.15, place: 'wall' },
      { prop: 'bench', width: 1.5, depth: 0.5, height: 0.82, place: 'wall' },
    ],
    secure: [
      { prop: 'vault', width: 1.35, depth: 0.38, height: 2.05, place: 'wall' },
      { prop: 'safe', width: 0.9, depth: 0.8, height: 1.5, place: 'wall' },
    ],
    work: [
      { prop: 'desk', width: 1.45, depth: 0.7, height: 0.75, place: 'wall' },
      { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'center' },
      FILE_CABINET,
    ],
    service: [FILE_CABINET, { prop: 'desk', width: 1.4, depth: 0.7, height: 0.75, place: 'wall' }],
    private: [EXEC_DESK, BOOKSHELF],
  },
  // 1 階は信託銀行の店舗、上階は貸事務所とテナント・住居が混在する
  downtown: {
    social: [
      { prop: 'teller', width: 2.6, depth: 0.75, height: 1.15, place: 'wall' },
      { prop: 'bench', width: 1.5, depth: 0.5, height: 0.82, place: 'wall' },
    ],
    secure: [
      { prop: 'vault', width: 1.35, depth: 0.38, height: 2.05, place: 'wall' },
      { prop: 'safe', width: 0.9, depth: 0.8, height: 1.5, place: 'wall' },
    ],
    work: [
      { prop: 'desk', width: 1.45, depth: 0.7, height: 0.75, place: 'wall' },
      { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'center' },
      FILE_CABINET,
    ],
    service: [{ prop: 'shelf', width: 1.4, depth: 0.45, height: 1.8, place: 'wall' }, { prop: 'crates', width: 1.0, depth: 0.8, height: 1.0, place: 'wall' }],
    private: [{ prop: 'sofa', width: 2.0, depth: 0.85, height: 0.85, place: 'wall' }, BOOKSHELF],
  },
  office: {
    work: [
      { prop: 'desk', width: 1.5, depth: 0.72, height: 0.75, place: 'wall' },
      { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'center' },
      FILE_CABINET,
    ],
    social: [
      { prop: 'conf_table', width: 2.4, depth: 1.1, height: 0.74, place: 'center' },
      { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'wall' },
    ],
    private: [EXEC_DESK, BOOKSHELF],
    secure: [FILE_CABINET, FILE_CABINET],
    service: [{ prop: 'server_rack', width: 1.2, depth: 1.0, height: 2.0, place: 'wall' }, FILE_CABINET],
  },
  warehouse: {
    service: [
      { prop: 'shelf', width: 1.8, depth: 0.5, height: 1.9, place: 'wall' },
      { prop: 'pallet', width: 1.2, depth: 0.85, height: 0.16, place: 'center' },
      { prop: 'container', width: 1.35, depth: 0.95, height: 1.25, place: 'wall' },
      DRUMS,
    ],
    social: [
      { prop: 'container', width: 1.6, depth: 1.05, height: 1.35, place: 'wall' },
      { prop: 'pallet', width: 1.2, depth: 0.85, height: 0.16, place: 'center' },
    ],
    work: [{ prop: 'desk', width: 1.4, depth: 0.7, height: 0.75, place: 'wall' }, FILE_CABINET],
    secure: [DRUMS, { prop: 'shelf', width: 1.6, depth: 0.48, height: 1.85, place: 'wall' }],
    private: [{ prop: 'table', width: 1.2, depth: 0.8, height: 0.74, place: 'center' }, { prop: 'gear_locker', width: 1.2, depth: 0.5, height: 1.9, place: 'wall' }],
  },
  embassy: {
    social: [
      { prop: 'banquet_table', width: 2.2, depth: 0.95, height: 0.78, place: 'center' },
      { prop: 'bench', width: 1.5, depth: 0.52, height: 0.82, place: 'wall' },
    ],
    work: [
      { prop: 'desk', width: 1.55, depth: 0.75, height: 0.76, place: 'wall' },
      { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'center' },
      FILE_CABINET,
    ],
    secure: [
      { prop: 'vault', width: 1.35, depth: 0.38, height: 2.05, place: 'wall' },
      FILE_CABINET,
    ],
    private: [
      { prop: 'sofa', width: 1.95, depth: 0.85, height: 0.84, place: 'wall' },
      EXEC_DESK,
      BOOKSHELF,
    ],
    circ: [
      { prop: 'bench', width: 1.45, depth: 0.5, height: 0.82, place: 'wall' },
      { prop: 'planter', width: 0.75, depth: 0.75, height: 0.65, place: 'wall' },
    ],
    outdoor: [
      { prop: 'planter', width: 0.85, depth: 0.85, height: 0.75, place: 'wall' },
      { prop: 'bench', width: 1.5, depth: 0.55, height: 0.82, place: 'wall' },
    ],
  },
  residence: {},
  japanese_house: {
    social: [{ prop: 'low_table', width: 1.2, depth: 0.72, height: 0.35, place: 'center' }],
    outdoor: [
      { prop: 'engawa', width: 2.2, depth: 0.72, height: 0.32, place: 'wall' },
      { prop: 'planter', width: 0.7, depth: 0.7, height: 0.55, place: 'wall' },
    ],
  },
  air_force_one: {},
  diner: {
    social: [
      BOOTH,
      BOOTH,
      { prop: 'table', width: 0.9, depth: 0.9, height: 0.75, place: 'center' },
      { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'center' },
    ],
    service: [
      KITCHEN_COUNTER,
      { prop: 'fridge', width: 0.9, depth: 0.75, height: 1.9, place: 'wall' },
      KITCHEN_COUNTER,
    ],
    work: [KITCHEN_COUNTER, { prop: 'shelf', width: 1.5, depth: 0.45, height: 1.8, place: 'wall' }],
    secure: [
      { prop: 'shelf', width: 1.6, depth: 0.5, height: 1.85, place: 'wall' },
      { prop: 'fridge', width: 0.9, depth: 0.75, height: 1.9, place: 'wall' },
    ],
    private: [
      { prop: 'desk', width: 1.3, depth: 0.65, height: 0.75, place: 'wall' },
      { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'center' },
    ],
    outdoor: [{ prop: 'table', width: 0.9, depth: 0.9, height: 0.75, place: 'center' }],
  },
  datacenter: {
    work: [SERVER_RACK_WALL, { prop: 'shelf', width: 1.4, depth: 0.5, height: 1.85, place: 'wall' }],
    private: [NOC_CONSOLE, { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'center' }],
    service: [COOLING_UNIT, { prop: 'shelf', width: 1.5, depth: 0.5, height: 1.85, place: 'wall' }],
    secure: [{ prop: 'cooling_unit', width: 1.3, depth: 0.8, height: 1.9, place: 'wall' }, SERVER_RACK_WALL],
    social: [NOC_CONSOLE, SERVER_RACK_WALL],
    circ: [{ prop: 'bench', width: 1.4, depth: 0.5, height: 0.82, place: 'wall' }],
  },
  motel: {
    // 客室: ベッド・テレビ台・クローゼット（客室ごとに同じ構成）
    private: [GUEST_BED, { prop: 'tv_board', width: 1.4, depth: 0.45, height: 0.6, place: 'wall' }, WARDROBE],
    social: [GUEST_BED, { prop: 'tv_board', width: 1.4, depth: 0.45, height: 0.6, place: 'wall' }],
    service: [WASHERS, { prop: 'shelf', width: 1.5, depth: 0.5, height: 1.85, place: 'wall' }],
    work: [
      { prop: 'desk', width: 1.4, depth: 0.7, height: 0.75, place: 'wall' },
      { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'center' },
      FILE_CABINET,
    ],
    secure: [{ prop: 'shelf', width: 1.5, depth: 0.5, height: 1.85, place: 'wall' }, { prop: 'shelf', width: 1.5, depth: 0.5, height: 1.85, place: 'wall' }],
    circ: [VENDING, { prop: 'planter', width: 0.7, depth: 0.7, height: 0.6, place: 'wall' }],
  },
  museum: {
    social: [DISPLAY_CASE, PEDESTAL, { prop: 'bench', width: 1.6, depth: 0.55, height: 0.48, place: 'center' }],
    circ: [PEDESTAL, { prop: 'bench', width: 1.5, depth: 0.5, height: 0.48, place: 'wall' }],
    secure: [
      { prop: 'crates', width: 1.2, depth: 0.9, height: 1.2, place: 'wall' },
      { prop: 'shelf', width: 1.8, depth: 0.6, height: 2.0, place: 'wall' },
    ],
    service: [{ prop: 'crates', width: 1.3, depth: 1.0, height: 1.1, place: 'wall' }, { prop: 'pallet', width: 1.2, depth: 0.85, height: 0.16, place: 'center' }],
    work: [{ prop: 'table', width: 1.8, depth: 0.9, height: 0.85, place: 'center' }, { prop: 'shelf', width: 1.5, depth: 0.5, height: 1.85, place: 'wall' }],
    private: [{ prop: 'desk', width: 1.4, depth: 0.7, height: 0.75, place: 'wall' }, BOOKSHELF],
    outdoor: [PEDESTAL, { prop: 'planter', width: 0.85, depth: 0.85, height: 0.75, place: 'wall' }],
  },
  biolab: {
    work: [FUME_HOOD, LAB_BENCH_WALL],
    social: [BIO_TANK, FUME_HOOD],
    secure: [BIO_TANK, { prop: 'medcab', width: 0.95, depth: 0.42, height: 1.75, place: 'wall' }],
    service: [BIO_TANK, DRUMS],
    private: [{ prop: 'desk', width: 1.4, depth: 0.7, height: 0.75, place: 'wall' }, BOOKSHELF],
    circ: [{ prop: 'medcab', width: 0.95, depth: 0.42, height: 1.75, place: 'wall' }],
  },
  supermarket: {},
  cargo_ship: {},
  university: {
    work: [
      { prop: 'desk', width: 1.5, depth: 0.72, height: 0.75, place: 'wall' },
      { prop: 'chair', width: 0.5, depth: 0.5, height: 0.9, place: 'center' },
      BOOKSHELF,
    ],
    social: [
      { prop: 'sofa', width: 1.9, depth: 0.85, height: 0.84, place: 'wall' },
      { prop: 'table', width: 1.2, depth: 0.8, height: 0.74, place: 'center' },
      { prop: 'bench', width: 1.4, depth: 0.5, height: 0.82, place: 'wall' },
    ],
    private: [
      { prop: 'desk', width: 1.45, depth: 0.7, height: 0.75, place: 'wall' },
      BOOKSHELF,
      FILE_CABINET,
    ],
    service: [
      FILE_CABINET,
      { prop: 'shelf', width: 1.5, depth: 0.45, height: 1.8, place: 'wall' },
    ],
    secure: [BOOKSHELF, FILE_CABINET],
    circ: [
      { prop: 'bench', width: 1.4, depth: 0.5, height: 0.82, place: 'wall' },
      { prop: 'planter', width: 0.7, depth: 0.7, height: 0.55, place: 'wall' },
    ],
  },
  ferry: {},
  cruise_liner: {},
  hotel: {},
};

function rectOf(r: RoomDef): Rect {
  return {
    x0: r.x - r.width / 2,
    z0: r.z - r.depth / 2,
    x1: r.x + r.width / 2,
    z1: r.z + r.depth / 2,
  };
}

function xzOf(b: BoxDef): Rect {
  const yaw = ((b.yaw ?? 0) * Math.PI) / 180;
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const hx = (b.width * c + b.depth * s) / 2;
  const hz = (b.width * s + b.depth * c) / 2;
  return { x0: b.x - hx, z0: b.z - hz, x1: b.x + hx, z1: b.z + hz };
}

function sameFloor(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.6;
}

interface FloorRect {
  y: number;
  rect: Rect;
}

const openingKeepOutsCache = new WeakMap<GeneratedMapRaw, FloorRect[]>();
/** applyMotifScenes 実行中に配置されたステージ矩形（床面付近の後続カバー重複防止用）。 */
let activeStageRects: FloorRect[] = [];

/** 隣接部屋の共有辺で壁に覆われていない幅 0.8m 以上の区間（アーチ・連絡口）の前後を禁止矩形にする。 */
function buildOpeningKeepOuts(map: GeneratedMapRaw): FloorRect[] {
  const cached = openingKeepOutsCache.get(map);
  if (cached) return cached;
  const out: FloorRect[] = [];
  const rooms = map.rooms;
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i]!;
      const b = rooms[j]!;
      const y = a.floorY ?? 0;
      if (!sameFloor(y, b.floorY ?? 0)) continue;
      const edge = sharedEdge(rectOf(a), rectOf(b));
      if (!edge) continue;
      const covered: [number, number][] = [];
      for (const w of map.walls) {
        // 床面から立つ壁（腰壁を含む）だけが通行を塞ぐ。垂れ壁（lintel）は開口として扱わない。
        if (!sameFloor(w.y ?? 0, y)) continue;
        const wr = xzOf(w);
        if (edge.axis === 'x') {
          if (wr.z0 - 0.06 <= edge.c && edge.c <= wr.z1 + 0.06) {
            const lo = Math.max(edge.lo, wr.x0);
            const hi = Math.min(edge.hi, wr.x1);
            if (hi > lo) covered.push([lo, hi]);
          }
        } else if (wr.x0 - 0.06 <= edge.c && edge.c <= wr.x1 + 0.06) {
          const lo = Math.max(edge.lo, wr.z0);
          const hi = Math.min(edge.hi, wr.z1);
          if (hi > lo) covered.push([lo, hi]);
        }
      }
      // 扉の開口は doorKeepRect で別途保護するので、アーチ検出からは除く。
      for (const d of map.doors) {
        if (!sameFloor(d.y ?? 0, y)) continue;
        const along = edge.axis === 'x' ? d.x : d.z;
        const perp = edge.axis === 'x' ? d.z : d.x;
        if (Math.abs(perp - edge.c) < 0.7 && along > edge.lo && along < edge.hi) {
          const half = (d.width ?? 1.2) / 2;
          covered.push([along - half, along + half]);
        }
      }
      const free = subtractIntervals([[edge.lo, edge.hi]], covered);
      for (const [f0, f1] of free) {
        if (f1 - f0 < 0.8) continue;
        out.push({
          y,
          rect: edge.axis === 'x'
            ? { x0: f0 - 0.25, z0: edge.c - 1.25, x1: f1 + 0.25, z1: edge.c + 1.25 }
            : { x0: edge.c - 1.25, z0: f0 - 0.25, x1: edge.c + 1.25, z1: f1 + 0.25 },
        });
      }
    }
  }
  openingKeepOutsCache.set(map, out);
  return out;
}

/** 階段フットプリントを進行方向前後 +1.1m・幅方向 +0.35m 広げた乗降口保護矩形。 */
function stairKeepRect(st: StairDef): Rect {
  const base = xzOf({ x: st.x, z: st.z, y: st.y ?? 0, width: st.width, depth: st.steps * st.run, height: 1, yaw: st.yaw });
  const yawRad = ((st.yaw ?? 0) * Math.PI) / 180;
  const runX = Math.abs(Math.sin(yawRad));
  const runZ = Math.abs(Math.cos(yawRad));
  const ex = 1.1 * runX + 0.35 * runZ;
  const ez = 1.1 * runZ + 0.35 * runX;
  return { x0: base.x0 - ex, z0: base.z0 - ez, x1: base.x1 + ex, z1: base.z1 + ez };
}

function blocked(covers: readonly BoxDef[], box: BoxDef, map: GeneratedMapRaw, gap: number): boolean {
  const r = xzOf(box);
  const y = box.y ?? 0;
  const padded = { x0: r.x0 - gap, z0: r.z0 - gap, x1: r.x1 + gap, z1: r.z1 + gap };
  for (const sr of activeStageRects) {
    if (Math.abs(y - sr.y) < 0.2) {
      const sp = { x0: sr.rect.x0 - 0.3, z0: sr.rect.z0 - 0.3, x1: sr.rect.x1 + 0.3, z1: sr.rect.z1 + 0.3 };
      if (rectsOverlap(r, sp)) return true;
    }
  }
  for (const c of covers) {
    if (!sameFloor(c.y ?? 0, y)) continue;
    if (rectsOverlap(padded, xzOf(c))) return true;
  }
  for (const d of map.doors) {
    if (!sameFloor(d.y ?? 0, y)) continue;
    if (rectsOverlap(r, doorKeepRect(d))) return true;
  }
  for (const k of buildOpeningKeepOuts(map)) {
    if (!sameFloor(k.y, y)) continue;
    if (rectsOverlap(r, k.rect)) return true;
  }
  for (const st of map.stairs ?? []) {
    const baseY = st.y ?? 0;
    if (!sameFloor(baseY, y) && !sameFloor(baseY + st.steps * st.rise, y)) continue;
    if (rectsOverlap(r, stairKeepRect(st))) return true;
  }
  const spawn = map.playerSpawn;
  if (sameFloor(spawn.y, y) && Math.hypot(spawn.x - box.x, spawn.z - box.z) < 1.7) return true;
  for (const a of map.allies) {
    if (sameFloor(a.y ?? 0, y) && Math.hypot(a.x - box.x, a.z - box.z) < 0.9) return true;
  }
  for (const e of map.entities) {
    if (sameFloor(e.y ?? 0, y) && Math.hypot(e.x - box.x, e.z - box.z) < 0.7) return true;
  }
  return false;
}

function inside(room: Rect, box: BoxDef, margin: number): boolean {
  const r = xzOf(box);
  return r.x0 >= room.x0 + margin && r.x1 <= room.x1 - margin && r.z0 >= room.z0 + margin && r.z1 <= room.z1 - margin;
}

function pushProp(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, spec: Spec, x: number, z: number, yaw = 0, gap = PROP_PASS_GAP): boolean {
  const box: BoxDef = {
    x: round3(x),
    z: round3(z),
    y: round3(room.floorY ?? 0),
    width: spec.width,
    depth: spec.depth,
    height: spec.height,
    yaw,
    prop: spec.prop,
  };
  if ((room.floorY ?? 0) === 0) delete box.y;
  const rect = rectOf(room);
  if (!inside(rect, box, 0.04)) return false;
  if (blocked(covers, box, map, gap)) return false;
  // 屋内は人が通る部屋なので、細い溝と、扉どうしの分断・行き止まりの袋小路を作る家具を置かない
  if (!room.outdoor && gap >= PROP_CLOSED_GAP) {
    if (makesTightWallSlot(rect, xzOf(box))) return false;
    const y = room.floorY ?? 0;
    const doors = roomOpenings(map, rect, y);
    const before = covers.filter((c) => sameFloor(c.y ?? 0, y) && rectsOverlap(xzOf(c), rect)).map((c) => xzOf(c));
    const was = roomReach(rect, before, doors);
    const now = roomReach(rect, [...before, xzOf(box)], doors);
    if ((was.connected && !now.connected) || now.unreached > was.unreached) return false;
  }
  covers.push(box);
  return true;
}

/**
 * 壁際へ置く。正面（ローカル +Z）が部屋の内側を向く。
 * 幅は壁に沿う長さ、奥行は壁から部屋へ出る厚み。
 */
/** 候補の背面（部屋の辺）に実際に床面から立つ全高壁（高さ >= 1.5m）があり、その壁片が候補中心を覆うか。 */
export function hasBackingWall(map: GeneratedMapRaw, room: RoomDef, box: BoxDef, side: 's' | 'n' | 'w' | 'e'): boolean {
  const rect = rectOf(room);
  const y = box.y ?? 0;
  for (const w of map.walls) {
    if (!sameFloor(w.y ?? 0, y)) continue;
    if (w.height < 1.5) continue;
    const wr = xzOf(w);
    if (side === 's' || side === 'n') {
      const c = side === 's' ? rect.z0 : rect.z1;
      if (wr.z0 - 0.25 <= c && c <= wr.z1 + 0.25 && wr.x0 - 0.05 <= box.x && box.x <= wr.x1 + 0.05) return true;
    } else {
      const c = side === 'w' ? rect.x0 : rect.x1;
      if (wr.x0 - 0.25 <= c && c <= wr.x1 + 0.25 && wr.z0 - 0.05 <= box.z && box.z <= wr.z1 + 0.05) return true;
    }
  }
  return false;
}

const WALL_TRIES_PER_SIDE = 3;

function placeAgainstWall(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, spec: Spec, rng: Rng, propGap = PROP_PASS_GAP): boolean {
  const rect = rectOf(room);
  const gap = 0.1;
  const options: { yaw: number; x: number; z: number; axis: 'x' | 'z'; side: 's' | 'n' | 'w' | 'e' }[] = [
    { yaw: 0, x: 0, z: rect.z0 + spec.depth / 2 + gap, axis: 'x', side: 's' },
    { yaw: 180, x: 0, z: rect.z1 - spec.depth / 2 - gap, axis: 'x', side: 'n' },
    { yaw: 90, x: rect.x0 + spec.depth / 2 + gap, z: 0, axis: 'z', side: 'w' },
    { yaw: 270, x: rect.x1 - spec.depth / 2 - gap, z: 0, axis: 'z', side: 'e' },
  ];
  for (let i = options.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    const tmp = options[i]!;
    options[i] = options[j]!;
    options[j] = tmp;
  }
  for (const o of options) {
    const span = (o.axis === 'x' ? rect.x1 - rect.x0 : rect.z1 - rect.z0) - spec.width - 0.5;
    if (span < 0.05) continue;
    // 同じ壁でも扉の開き代・開口を避けた位置なら置けることがあるため、1 面につき数か所を試す
    for (let k = 0; k < WALL_TRIES_PER_SIDE; k++) {
      const along = (o.axis === 'x' ? rect.x0 : rect.z0) + spec.width / 2 + 0.25 + rng.next() * span;
      const x = o.axis === 'x' ? along : o.x;
      const z = o.axis === 'z' ? along : o.z;
      const candidate: BoxDef = { x, z, y: room.floorY ?? 0, width: spec.width, depth: spec.depth, height: spec.height, yaw: o.yaw, prop: spec.prop };
      if (!hasBackingWall(map, room, candidate, o.side)) continue;
      if (pushProp(covers, map, room, spec, x, z, o.yaw, propGap)) return true;
    }
  }
  return false;
}

/**
 * 目玉家具用の壁際配置。まず通常の placeAgainstWall を試し、見つからなければ全壁面を等間隔走査する。
 * 扉・開口・階段・スポーン保護（pushProp → blocked）と背面壁（hasBackingWall）は厳守する。
 */
function placeSignatureAgainstWall(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, spec: Spec, rng: Rng, propGap = 0.5): boolean {
  if (placeAgainstWall(covers, map, room, spec, rng)) return true;
  const rect = rectOf(room);
  const gap = 0.1;
  const options: { yaw: number; x: number; z: number; axis: 'x' | 'z'; side: 's' | 'n' | 'w' | 'e' }[] = [
    { yaw: 0, x: 0, z: rect.z0 + spec.depth / 2 + gap, axis: 'x', side: 's' },
    { yaw: 180, x: 0, z: rect.z1 - spec.depth / 2 - gap, axis: 'x', side: 'n' },
    { yaw: 90, x: rect.x0 + spec.depth / 2 + gap, z: 0, axis: 'z', side: 'w' },
    { yaw: 270, x: rect.x1 - spec.depth / 2 - gap, z: 0, axis: 'z', side: 'e' },
  ];
  rng.shuffle(options);
  for (const o of options) {
    const lo = (o.axis === 'x' ? rect.x0 : rect.z0) + spec.width / 2 + 0.18;
    const hi = (o.axis === 'x' ? rect.x1 : rect.z1) - spec.width / 2 - 0.18;
    if (hi < lo) continue;
    const steps = Math.max(1, Math.ceil((hi - lo) / 0.35));
    for (let k = 0; k <= steps; k++) {
      const along = lo + ((hi - lo) * k) / steps;
      const x = o.axis === 'x' ? along : o.x;
      const z = o.axis === 'z' ? along : o.z;
      const candidate: BoxDef = { x, z, y: room.floorY ?? 0, width: spec.width, depth: spec.depth, height: spec.height, yaw: o.yaw, prop: spec.prop };
      if (!hasBackingWall(map, room, candidate, o.side)) continue;
      if (pushProp(covers, map, room, spec, x, z, o.yaw, propGap)) return true;
    }
  }
  return false;
}

/**
 * メインホールの目玉家具を、列柱や汎用家具より先に予約配置する（§3.1.1）。
 */
function placeHallSignature(covers: BoxDef[], map: GeneratedMapRaw, hall: RoomDef, motifId: MotifId, rng: Rng): void {
  const tryWithShrink = (spec: Spec): boolean =>
    placeSignatureAgainstWall(covers, map, hall, spec, rng) ||
    placeSignatureAgainstWall(covers, map, hall, { ...spec, width: round3(spec.width * 0.8) }, rng);

  if (motifId === 'clubhouse') {
    tryWithShrink({ prop: 'piano', width: 1.45, depth: 0.7, height: 1.28, place: 'wall' });
    tryWithShrink({ prop: 'bar', width: 2.3, depth: 0.7, height: 1.05, place: 'wall' });
    return;
  }
  if (motifId === 'bank' || motifId === 'downtown') {
    for (let n = 4; n >= 2 && !covers.some((c) => c.prop === 'teller_line'); n--) {
      placeSignatureAgainstWall(covers, map, hall, { prop: 'teller_line', width: round3(n * 1.3), depth: 0.8, height: 2.2, place: 'wall' }, rng);
    }
    if (!covers.some((c) => c.prop === 'teller_line')) {
      tryWithShrink({ prop: 'teller', width: 2.6, depth: 0.75, height: 1.15, place: 'wall' });
    }
    return;
  }
  if (motifId === 'diner') {
    tryWithShrink(ORDER_COUNTER);
    for (let i = 0; i < 2; i++) tryWithShrink(BOOTH);
    return;
  }
  if (motifId === 'hospital') {
    const nurseSpec: Spec = { prop: 'nurse_station', width: 2.6, depth: 1.0, height: 1.1, place: 'wall' };
    if (placeSignatureAgainstWall(covers, map, hall, RECEPTION_DESK, rng)) return;
    if (placeSignatureAgainstWall(covers, map, hall, nurseSpec, rng)) return;
    if (placeSignatureAgainstWall(covers, map, hall, { ...RECEPTION_DESK, width: round3(RECEPTION_DESK.width * 0.8) }, rng)) return;
    placeSignatureAgainstWall(covers, map, hall, { ...nurseSpec, width: round3(nurseSpec.width * 0.8) }, rng);
  }
}

const MIC_STAND_SPEC: Spec = { prop: 'mic_stand', width: 0.3, depth: 0.3, height: 1.5, place: 'center' };
const SPEAKER_SPEC: Spec = { prop: 'speaker', width: 0.6, depth: 0.5, height: 1.1, place: 'center' };
const STAGE_PIANO_SPEC: Spec = { prop: 'piano', width: 1.45, depth: 0.7, height: 1.28, place: 'wall' };
const AUDIENCE_TABLE_SPEC: Spec = { prop: 'table', width: 0.9, depth: 0.9, height: 0.75, place: 'center' };

function pointInExpandedRect(r: Rect, x: number, z: number, pad: number): boolean {
  return x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
}

function hasPersonInRect(map: GeneratedMapRaw, r: Rect, y: number, pad: number): boolean {
  if (sameFloor(map.playerSpawn.y, y) && pointInExpandedRect(r, map.playerSpawn.x, map.playerSpawn.z, pad)) return true;
  for (const a of map.allies) {
    if (sameFloor(a.y ?? 0, y) && pointInExpandedRect(r, a.x, a.z, pad)) return true;
  }
  for (const e of map.entities) {
    if (sameFloor(e.y ?? 0, y) && pointInExpandedRect(r, e.x, e.z, pad)) return true;
  }
  return false;
}

/** ステージ上面（y = floorY + STAGE_H）専用の小道具配置。 */
function pushStageProp(
  covers: BoxDef[],
  stageRect: Rect,
  topY: number,
  spec: Spec,
  x: number,
  z: number,
  yaw: number,
  gap = 0.15,
): boolean {
  const box: BoxDef = {
    x: round3(x),
    z: round3(z),
    y: round3(topY),
    width: spec.width,
    depth: spec.depth,
    height: spec.height,
    yaw,
    prop: spec.prop,
  };
  if (!inside(stageRect, box, 0.06)) return false;
  const br = xzOf(box);
  const padded = { x0: br.x0 - gap, z0: br.z0 - gap, x1: br.x1 + gap, z1: br.z1 + gap };
  for (const c of covers) {
    if (Math.abs((c.y ?? 0) - topY) < 0.2 && rectsOverlap(padded, xzOf(c))) return false;
  }
  covers.push(box);
  return true;
}

/**
 * クラブハウスのメインホールにミニステージ（歩ける段床 + 2 段ステップ + 小道具）を配置する（§3.2 2-3）。
 * 目玉家具予約の直後に呼び、置けた場合は stageRects に登録して後続の床面カバーが埋まらないようにする。
 */
function placeStage(
  covers: BoxDef[],
  floors: BoxDef[],
  map: GeneratedMapRaw,
  hall: RoomDef,
  rng: Rng,
  stageRects: FloorRect[],
): boolean {
  const hy = hall.floorY ?? 0;
  if (Math.min(hall.width, hall.depth) < 6.0 || hall.width * hall.depth < 40 || Math.abs(hy) >= 0.3) return false;
  const hr = rectOf(hall);
  const openings = buildOpeningKeepOuts(map).filter((k) => sameFloor(k.y, hy));
  const hallDoors = map.doors.filter((d) => sameFloor(d.y ?? 0, hy));
  const hallStairs = (map.stairs ?? []).filter((st) => {
    const baseY = st.y ?? 0;
    return sameFloor(baseY, hy) || sameFloor(baseY + st.steps * st.rise, hy);
  });

  // 扉とアーチの連結性検査用
  const connDoors: DoorDef[] = hallDoors.filter((d) => onRectBoundary(hr, d.x, d.z));
  for (const k of openings) {
    const cx = (k.rect.x0 + k.rect.x1) / 2;
    const cz = (k.rect.z0 + k.rect.z1) / 2;
    if (onRectBoundary(hr, cx, cz)) connDoors.push({ id: `arch_${connDoors.length}`, x: cx, z: cz, yaw: 0, locked: false, maxAngle: 0 });
  }
  const existingBlockers = covers
    .filter((c) => sameFloor(c.y ?? 0, hy) && rectsOverlap(xzOf(c), hr))
    .map((c) => xzOf(c));

  const rectClear = (r: Rect, coverPad: number): boolean => {
    if (r.x0 < hr.x0 + 0.02 || r.x1 > hr.x1 - 0.02 || r.z0 < hr.z0 + 0.02 || r.z1 > hr.z1 - 0.02) return false;
    if (hallDoors.some((d) => rectsOverlap(r, doorKeepRect(d)))) return false;
    if (openings.some((k) => rectsOverlap(r, k.rect))) return false;
    if (hallStairs.some((st) => rectsOverlap(r, stairKeepRect(st)))) return false;
    if (hasPersonInRect(map, r, hy, 0.4)) return false;
    const cp = { x0: r.x0 - coverPad, z0: r.z0 - coverPad, x1: r.x1 + coverPad, z1: r.z1 + coverPad };
    if (covers.some((c) => sameFloor(c.y ?? 0, hy) && rectsOverlap(cp, xzOf(c)))) return false;
    return true;
  };

  type SideInfo = { side: 's' | 'n' | 'w' | 'e'; axis: 'x' | 'z'; yaw: number; wallLen: number; wallCoord: number; inward: number };
  const sides: SideInfo[] = [
    { side: 's', axis: 'x', yaw: 0, wallLen: hall.width, wallCoord: hr.z0, inward: 1 },
    { side: 'n', axis: 'x', yaw: 180, wallLen: hall.width, wallCoord: hr.z1, inward: -1 },
    { side: 'w', axis: 'z', yaw: 90, wallLen: hall.depth, wallCoord: hr.x0, inward: 1 },
    { side: 'e', axis: 'z', yaw: 270, wallLen: hall.depth, wallCoord: hr.x1, inward: -1 },
  ];
  rng.shuffle(sides);

  const passes: { minW: number; widths: (maxW: number) => number[]; depths: number[]; coverPad: number; strictBack: boolean }[] = [
    {
      minW: 3.5,
      widths: (maxW) => [maxW, Math.min(maxW, 4.25), 3.5],
      depths: [2.4, 2.2, 2.0],
      coverPad: 0.12,
      strictBack: true,
    },
    {
      minW: 2.6,
      widths: (maxW) => [Math.min(maxW, 3.25), Math.min(maxW, 3.0), Math.min(maxW, 2.6)],
      depths: [2.0, 1.8, 1.6],
      coverPad: 0.04,
      strictBack: false,
    },
  ];

  for (const pass of passes) {
  for (const s of sides) {
    const maxW = Math.min(5.0, Math.floor((s.wallLen * 0.6) / 0.25) * 0.25);
    if (maxW < pass.minW - 1e-6) continue;
    const widthTries: number[] = [];
    for (const w of pass.widths(maxW)) {
      const rw = round3(w);
      if (rw >= pass.minW - 1e-6 && rw <= maxW + 1e-6 && !widthTries.includes(rw)) widthTries.push(rw);
    }
    const depthTries = pass.depths;

    for (const stW of widthTries) {
      for (const stD of depthTries) {
        const lo = (s.axis === 'x' ? hr.x0 : hr.z0) + stW / 2 + 0.06;
        const hi = (s.axis === 'x' ? hr.x1 : hr.z1) - stW / 2 - 0.06;
        if (hi < lo) continue;
        const mid = (lo + hi) / 2;
        const alongTries = [mid];
        const steps = Math.max(1, Math.ceil((hi - lo) / 0.25));
        for (let k = 0; k <= steps; k++) {
          const v = lo + ((hi - lo) * k) / steps;
          if (Math.abs(v - mid) > 0.08) alongTries.push(v);
        }

        for (const along of alongTries) {
          const backPad = 0.03;
          const cx = s.axis === 'x' ? along : s.wallCoord + s.inward * (stD / 2 + backPad);
          const cz = s.axis === 'z' ? along : s.wallCoord + s.inward * (stD / 2 + backPad);
          const sw = s.axis === 'x' ? stW : stD;
          const sd = s.axis === 'x' ? stD : stW;
          const stageRect: Rect = { x0: cx - sw / 2, z0: cz - sd / 2, x1: cx + sw / 2, z1: cz + sd / 2 };

          // 背面壁の連続確認（Pass 1 は中央+左右端、Pass 2 は中央）
          const backOffsets = pass.strictBack ? [-stW * 0.38, 0, stW * 0.38] : [0];
          const backOk = backOffsets.every((off) => {
            const bx = s.axis === 'x' ? along + off : cx;
            const bz = s.axis === 'z' ? along + off : cz;
            return hasBackingWall(map, hall, { x: bx, z: bz, y: hy, width: 0.4, depth: 0.4, height: STAGE_H }, s.side);
          });
          if (!backOk) continue;
          // 背面壁上に扉が無いこと（扉の開き代は rectClear の doorKeepRect でも検査）
          const hasBackDoor = hallDoors.some((d) => {
            if (s.axis === 'x') return Math.abs(d.z - s.wallCoord) < 0.45 && d.x >= stageRect.x0 - 0.15 && d.x <= stageRect.x1 + 0.15;
            return Math.abs(d.x - s.wallCoord) < 0.45 && d.z >= stageRect.z0 - 0.15 && d.z <= stageRect.z1 + 0.15;
          });
          if (hasBackDoor) continue;
          if (!rectClear(stageRect, pass.coverPad)) continue;
          if (!doorsStayConnected(hr, [...existingBlockers, stageRect], connDoors)) continue;

          // ステージ本体を floors に追加
          const stageBox: BoxDef = {
            x: round3(cx),
            z: round3(cz),
            y: round3(hy),
            width: round3(sw),
            depth: round3(sd),
            height: STAGE_H,
            material: 'wood',
          };
          if (hy === 0) delete stageBox.y;
          floors.push(stageBox);

          // 正面に 2 段ステップ（上面 0.24 / 0.12、各奥行 0.3、幅 1.2）
          const stepW = 1.2;
          const stepD = 0.3;
          const frontEdge = s.axis === 'x'
            ? (s.inward > 0 ? stageRect.z1 : stageRect.z0)
            : (s.inward > 0 ? stageRect.x1 : stageRect.x0);
          const step2Rect: Rect = s.axis === 'x'
            ? {
                x0: along - stepW / 2,
                x1: along + stepW / 2,
                z0: s.inward > 0 ? frontEdge : frontEdge - stepD,
                z1: s.inward > 0 ? frontEdge + stepD : frontEdge,
              }
            : {
                x0: s.inward > 0 ? frontEdge : frontEdge - stepD,
                x1: s.inward > 0 ? frontEdge + stepD : frontEdge,
                z0: along - stepW / 2,
                z1: along + stepW / 2,
              };
          const step1Rect: Rect = s.axis === 'x'
            ? {
                x0: along - stepW / 2,
                x1: along + stepW / 2,
                z0: s.inward > 0 ? frontEdge + stepD : frontEdge - stepD * 2,
                z1: s.inward > 0 ? frontEdge + stepD * 2 : frontEdge - stepD,
              }
            : {
                x0: s.inward > 0 ? frontEdge + stepD : frontEdge - stepD * 2,
                x1: s.inward > 0 ? frontEdge + stepD * 2 : frontEdge - stepD,
                z0: along - stepW / 2,
                z1: along + stepW / 2,
              };
          const combinedSteps: Rect = {
            x0: Math.min(step1Rect.x0, step2Rect.x0),
            z0: Math.min(step1Rect.z0, step2Rect.z0),
            x1: Math.max(step1Rect.x1, step2Rect.x1),
            z1: Math.max(step1Rect.z1, step2Rect.z1),
          };
          let occupiedRect = stageRect;
          if (rectClear(combinedSteps, 0.2)) {
            const pushStep = (sr: Rect, h: number): void => {
              const sb: BoxDef = {
                x: round3((sr.x0 + sr.x1) / 2),
                z: round3((sr.z0 + sr.z1) / 2),
                y: round3(hy),
                width: round3(sr.x1 - sr.x0),
                depth: round3(sr.z1 - sr.z0),
                height: h,
                material: 'wood',
              };
              if (hy === 0) delete sb.y;
              floors.push(sb);
            };
            pushStep(step2Rect, 0.24);
            pushStep(step1Rect, 0.12);
            occupiedRect = {
              x0: Math.min(stageRect.x0, combinedSteps.x0),
              z0: Math.min(stageRect.z0, combinedSteps.z0),
              x1: Math.max(stageRect.x1, combinedSteps.x1),
              z1: Math.max(stageRect.z1, combinedSteps.z1),
            };
          }
          stageRects.push({ y: hy, rect: occupiedRect });

          // ステージ上面に小道具を配置（y = hy + STAGE_H）
          const topY = hy + STAGE_H;
          const stagePt = (alongOff: number, depthOff: number): [number, number] =>
            s.axis === 'x'
              ? [cx + alongOff, cz + s.inward * depthOff]
              : [cx + s.inward * depthOff, cz + alongOff];

          // piano は予約に失敗していた場合のみステージ上に試す
          if (!covers.some((c) => c.prop === 'piano')) {
            const [px, pz] = stagePt(0, -stD * 0.24);
            pushStageProp(covers, stageRect, topY, STAGE_PIANO_SPEC, px, pz, s.yaw);
          }
          // マイクスタンド（前方中央）
          {
            const [mx, mz] = stagePt(0, stD * 0.26);
            pushStageProp(covers, stageRect, topY, MIC_STAND_SPEC, mx, mz, s.yaw);
          }
          // スピーカー × 2（前方左右）
          for (const sideSign of [-1, 1]) {
            const [kx, kz] = stagePt(sideSign * (stW / 2 - 0.45), stD * 0.18);
            pushStageProp(covers, stageRect, topY, SPEAKER_SPEC, kx, kz, s.yaw);
          }

          // 客席側にテーブル × 2〜3（通常の pushProp 経由なので stageRects・扉・人物を自動回避）
          const audienceOffs = [-1.4, 0, 1.4];
          let tablesPlaced = 0;
          for (const ao of audienceOffs) {
            if (tablesPlaced >= 3) break;
            const [tx, tz] = stagePt(ao, stD / 2 + 1.85);
            if (pushProp(covers, map, hall, AUDIENCE_TABLE_SPEC, tx, tz, 0, 0.55)) {
              tablesPlaced++;
            }
          }
          return true;
        }
      }
    }
  }
  }
  return false;
}

/** 2D 線分 (ax,az)-(bx,bz) と矩形 r の最短距離。交差・内包時は 0。 */
function distSegToRect(ax: number, az: number, bx: number, bz: number, r: Rect): number {
  const ptDist = (px: number, pz: number): number => {
    const dx = px < r.x0 ? r.x0 - px : px > r.x1 ? px - r.x1 : 0;
    const dz = pz < r.z0 ? r.z0 - pz : pz > r.z1 ? pz - r.z1 : 0;
    return Math.hypot(dx, dz);
  };
  const dx = bx - ax;
  const dz = bz - az;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (clip(-dx, ax - r.x0) && clip(dx, r.x1 - ax) && clip(-dz, az - r.z0) && clip(dz, r.z1 - az)) {
    return 0;
  }
  let best = Math.min(ptDist(ax, az), ptDist(bx, bz));
  const len2 = dx * dx + dz * dz;
  const segPtDist = (px: number, pz: number): number => {
    if (len2 < 1e-12) return Math.hypot(px - ax, pz - az);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  };
  return Math.min(
    best,
    segPtDist(r.x0, r.z0),
    segPtDist(r.x1, r.z0),
    segPtDist(r.x0, r.z1),
    segPtDist(r.x1, r.z1),
  );
}

const ASSAULT_LANE_HALF_WIDTH = 1.25;

/**
 * 正面アプローチ（屋外）にモチーフ固有の小道具を配置する（§3.1.2）。
 * プレイヤースポーン→アプローチ境界上の全屋外扉の突入レーン ±1.25m とスポーン 1.7m 保護を厳守する。
 */
function placeApproachProps(covers: BoxDef[], map: GeneratedMapRaw, rooms: readonly RoomDef[], motifId: MotifId, rng: Rng): void {
  const specs = APPROACH_PROPS[motifId];
  if (!specs || specs.length === 0) return;
  const approachRooms = rooms.filter((r) => r.outdoor && roleOf(r.id) === 'approach');
  if (approachRooms.length === 0) return;

  for (const ap of approachRooms) {
    const ar = rectOf(ap);
    const apY = ap.floorY ?? 0;
    const approachDoors = map.doors.filter(
      (d) => sameFloor(d.y ?? 0, apY) && d.x >= ar.x0 - 0.35 && d.x <= ar.x1 + 0.35 && d.z >= ar.z0 - 0.35 && d.z <= ar.z1 + 0.35,
    );
    const hitsLane = (box: BoxDef): boolean => {
      const cr = xzOf(box);
      return approachDoors.some((d) => distSegToRect(map.playerSpawn.x, map.playerSpawn.z, d.x, d.z, cr) < ASSAULT_LANE_HALF_WIDTH + 0.02);
    };
    const tryPush = (spec: Spec, x: number, z: number, yaw: number, gap: number): boolean => {
      const box: BoxDef = {
        x: round3(x),
        z: round3(z),
        y: round3(apY),
        width: spec.width,
        depth: spec.depth,
        height: spec.height,
        yaw,
        prop: spec.prop,
      };
      if (apY === 0) delete box.y;
      if (!inside(ar, box, 0.04)) return false;
      if (hitsLane(box)) return false;
      if (blocked(covers, box, map, gap)) return false;
      covers.push(box);
      return true;
    };

    for (const spec of specs) {
      if (spec.place === 'wall') {
        const wallGap = 0.1;
        const sides: { yaw: number; x: number; z: number; axis: 'x' | 'z'; side: 's' | 'n' | 'w' | 'e' }[] = [
          { yaw: 0, x: 0, z: ar.z0 + spec.depth / 2 + wallGap, axis: 'x', side: 's' },
          { yaw: 180, x: 0, z: ar.z1 - spec.depth / 2 - wallGap, axis: 'x', side: 'n' },
          { yaw: 90, x: ar.x0 + spec.depth / 2 + wallGap, z: 0, axis: 'z', side: 'w' },
          { yaw: 270, x: ar.x1 - spec.depth / 2 - wallGap, z: 0, axis: 'z', side: 'e' },
        ];
        rng.shuffle(sides);
        let placed = false;
        for (const o of sides) {
          const lo = (o.axis === 'x' ? ar.x0 : ar.z0) + spec.width / 2 + 0.25;
          const hi = (o.axis === 'x' ? ar.x1 : ar.z1) - spec.width / 2 - 0.25;
          if (hi < lo) continue;
          const steps = Math.max(1, Math.ceil((hi - lo) / 0.45));
          const idxs = Array.from({ length: steps + 1 }, (_, i) => i);
          rng.shuffle(idxs);
          for (const k of idxs) {
            const along = lo + ((hi - lo) * k) / steps;
            const x = o.axis === 'x' ? along : o.x;
            const z = o.axis === 'z' ? along : o.z;
            const cand: BoxDef = { x, z, y: apY, width: spec.width, depth: spec.depth, height: spec.height, yaw: o.yaw, prop: spec.prop };
            if (!hasBackingWall(map, ap, cand, o.side)) continue;
            if (tryPush(spec, x, z, o.yaw, 0.55)) {
              placed = true;
              break;
            }
          }
          if (placed) break;
        }
      } else {
        const padX = spec.width / 2 + 0.3;
        const padZ = spec.depth / 2 + 0.3;
        if (ar.x1 - ar.x0 < padX * 2 || ar.z1 - ar.z0 < padZ * 2) continue;
        const step = 0.75;
        const pts: [number, number][] = [];
        for (let x = ar.x0 + padX; x <= ar.x1 - padX + 1e-6; x += step) {
          for (let z = ar.z0 + padZ; z <= ar.z1 - padZ + 1e-6; z += step) {
            pts.push([x, z]);
          }
        }
        rng.shuffle(pts);
        for (const [x, z] of pts) {
          if (tryPush(spec, x, z, 0, 0.55)) break;
        }
      }
    }
  }
}

function placeCenter(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, spec: Spec, rng: Rng): boolean {
  for (let i = 0; i < 6; i++) {
    const x = room.x + (rng.next() - 0.5) * Math.max(0.2, room.width - spec.width - 1.2);
    const z = room.z + (rng.next() - 0.5) * Math.max(0.2, room.depth - spec.depth - 1.2);
    if (pushProp(covers, map, room, spec, x, z, 0)) return true;
  }
  return placeAgainstWall(covers, map, room, spec, rng);
}

function countProp(covers: readonly BoxDef[], prop: string): number {
  return covers.reduce((n, c) => n + (c.prop === prop ? 1 : 0), 0);
}

function placeSpec(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, spec: Spec, rng: Rng, limit: number): void {
  if (countProp(covers, spec.prop) >= limit) return;
  if (spec.place === 'center') placeCenter(covers, map, room, spec, rng);
  else placeAgainstWall(covers, map, room, spec, rng);
}

function isToiletId(id: string): boolean {
  return /(bath|toilet|restroom|washroom|wash_|ensuite)/.test(id);
}

const TOILET_EXCLUDED_ID = /(genkan|security_lobby|foyer|entry|hall|corridor|core|approach|stair)/i;

function isToiletCandidate(r: RoomDef, hall: RoomDef | undefined): boolean {
  return !r.outdoor && r !== hall && !TOILET_EXCLUDED_ID.test(r.id);
}

function pickToilet(rooms: readonly RoomDef[], hall: RoomDef | undefined): RoomDef | null {
  const indoor = rooms.filter((r) => isToiletCandidate(r, hall));
  const named = indoor.find((r) => isToiletId(r.id));
  if (named) return named;
  const candidates = indoor.filter((r) => {
    const short = Math.min(r.width, r.depth);
    const long = Math.max(r.width, r.depth);
    return short >= 2.2 && long <= 8.5 && r.width * r.depth >= 6 && r.width * r.depth <= 40;
  });
  candidates.sort((a, b) => a.width * a.depth - b.width * b.depth);
  return candidates[0] ?? null;
}

function doorSide(room: RoomDef, doors: readonly DoorDef[]): 'n' | 's' | 'e' | 'w' {
  const rect = rectOf(room);
  let best: 'n' | 's' | 'e' | 'w' = 's';
  let bestD = Infinity;
  for (const d of doors) {
    if (!sameFloor(d.y ?? 0, room.floorY ?? 0)) continue;
    const dist = [
      ['s', Math.abs(d.z - rect.z0)],
      ['n', Math.abs(d.z - rect.z1)],
      ['w', Math.abs(d.x - rect.x0)],
      ['e', Math.abs(d.x - rect.x1)],
    ] as const;
    for (const [side, dd] of dist) {
      if (dd < bestD && dd < 1.4) {
        bestD = dd;
        best = side;
      }
    }
  }
  return best;
}

function placeToiletFixtures(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef): void {
  const side = doorSide(room, map.doors);
  const rect = rectOf(room);
  const alongX = side === 'n' || side === 's';
  const far = side === 's' ? rect.z1 : side === 'n' ? rect.z0 : side === 'w' ? rect.x1 : rect.x0;
  const sign = side === 's' || side === 'w' ? -1 : 1;
  const yaw = alongX ? (side === 's' ? 180 : 0) : side === 'w' ? 90 : 270;
  const toilet: Spec = { prop: 'toilet', width: 0.48, depth: 0.7, height: 0.78, place: 'wall' };
  const sink: Spec = { prop: 'sink', width: 0.55, depth: 0.48, height: 0.85, place: 'wall' };
  const span = alongX ? room.width : room.depth;
  if (span >= 2.4 && Math.min(room.width, room.depth) >= 2.3) {
    const n = span >= 3.3 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const t = (i - (n - 1) / 2) * 0.95;
      const x = alongX ? room.x + t : far + sign * 0.42;
      const z = alongX ? far + sign * 0.42 : room.z + t;
      pushProp(covers, map, room, toilet, x, z, yaw);
      if (i < n - 1 || n === 1) {
        const stall: Spec = { prop: 'stall', width: 0.06, depth: 1.15, height: 1.85, place: 'wall' };
        const sx = alongX ? room.x + t + 0.48 : far + sign * 0.7;
        const sz = alongX ? far + sign * 0.7 : room.z + t + 0.48;
        // stall は便器に隣接させる設計のため、家具間ギャップだけ例外で 0.05 を許可する（扉・開口・階段の保護は不変）。
        pushProp(covers, map, room, stall, sx, sz, alongX ? 0 : 90, 0.05);
      }
    }
  } else {
    const x = alongX ? room.x : far + sign * 0.45;
    const z = alongX ? far + sign * 0.45 : room.z;
    pushProp(covers, map, room, toilet, x, z, yaw);
  }
  const sinkSide = side === 'n' || side === 's' ? room.x - room.width / 2 + 0.4 : room.z - room.depth / 2 + 0.4;
  const sinkX = alongX ? sinkSide : room.x;
  const sinkZ = alongX ? room.z : sinkSide;
  if (!pushProp(covers, map, room, sink, sinkX, sinkZ, alongX ? 90 : 0)) {
    pushProp(covers, map, room, sink, room.x, room.z, 0);
  }
  if (!covers.some((c) => c.prop === 'toilet' && sameFloor(c.y ?? 0, room.floorY ?? 0) && Math.hypot(c.x - room.x, c.z - room.z) < Math.max(room.width, room.depth))) {
    const rect = rectOf(room);
    for (let i = 1; i <= 4 && !covers.some((c) => c.prop === 'toilet'); i++) {
      for (let j = 1; j <= 4; j++) {
        const x = rect.x0 + (room.width * i) / 5;
        const z = rect.z0 + (room.depth * j) / 5;
        if (pushProp(covers, map, room, toilet, x, z, 0)) break;
      }
    }
  }
}

function pickHall(rooms: readonly RoomDef[], doors: readonly DoorDef[]): RoomDef | undefined {
  const indoor = rooms.filter((r) => !r.outdoor && !r.id.includes('stair') && !r.id.startsWith('core') && !isToiletId(r.id) && (r.floorY ?? 0) > -0.4 && (r.floorY ?? 0) < 1.2);
  let best: RoomDef | undefined;
  let bestScore = 12;
  for (const r of indoor) {
    const area = r.width * r.depth;
    if (area < 16 || Math.min(r.width, r.depth) < 3.2) continue;
    let doorsN = 0;
    const rect = rectOf(r);
    for (const d of doors) {
      if (!sameFloor(d.y ?? 0, r.floorY ?? 0)) continue;
      const onEdge =
        (Math.abs(d.z - rect.z0) < 1.3 || Math.abs(d.z - rect.z1) < 1.3 || Math.abs(d.x - rect.x0) < 1.3 || Math.abs(d.x - rect.x1) < 1.3) &&
        d.x >= rect.x0 - 0.6 &&
        d.x <= rect.x1 + 0.6 &&
        d.z >= rect.z0 - 0.6 &&
        d.z <= rect.z1 + 0.6;
      if (onEdge) doorsN++;
    }
    const hub = /(ldk|hall|lobby|reception|living|genkan)/.test(r.id) ? 8 : 0;
    const score = doorsN * 6 + area * 0.15 + hub;
    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best;
}

/** 民家では寝室・リビングを候補から除外し、物置・書斎・浴室などからトイレを選ぶ。 */
function pickHouseToilet(rooms: readonly RoomDef[], hall: RoomDef | undefined): RoomDef | null {
  const indoor = rooms.filter(
    (r) => isToiletCandidate(r, hall) && !/(bedroom|ldk|living|\bbed)/i.test(r.id),
  );
  const rank = (r: RoomDef): number => {
    if (/storage|closet|study/.test(r.id)) return 0;
    if (/garage|kitchen|cellar|utility/.test(r.id)) return 10;
    if (/bath|ensuite/.test(r.id)) return 30;
    return 20;
  };
  const candidates = indoor.filter((r) => rank(r) < 30 && r.width * r.depth < 22);
  candidates.sort((a, b) => rank(a) - rank(b) || a.width * a.depth - b.width * b.depth);
  if (candidates[0]) return candidates[0];
  const fallback = [...indoor].sort((a, b) => rank(a) - rank(b) || a.width * a.depth - b.width * b.depth);
  return fallback[0] ?? null;
}

function placeColumns(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, prop: 'column' | 'post' = 'column'): void {
  if (Math.min(room.width, room.depth) < (prop === 'post' ? 4.2 : 5.2)) return;
  const spec: Spec = prop === 'post'
    ? { prop: 'post', width: 0.18, depth: 0.18, height: 2.2, place: 'wall' }
    : { prop: 'column', width: 0.42, depth: 0.42, height: 2.12, place: 'wall' };
  const ix = room.width / 2 - 0.7;
  const iz = room.depth / 2 - 0.7;
  for (const x of [-ix, ix]) {
    for (const z of [-iz, iz]) {
      pushProp(covers, map, room, spec, room.x + x, room.z + z, 0);
    }
  }
}

/** 天井際の吊り灯。歩行高さ（目線 1.6m）より上なので通路は塞がない。階段上は避ける。 */
function placeHallDress(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef): void {
  const floorY = room.floorY ?? 0;
  const lamp: Spec = { prop: 'lamp', width: 0.36, depth: 0.36, height: 0.7, place: 'center' };
  pushHigh(covers, map, room, lamp, room.x, room.z - room.depth * 0.18, floorY + 1.92);
  if (Math.min(room.width, room.depth) >= 5) {
    pushHigh(covers, map, room, lamp, room.x, room.z + room.depth * 0.18, floorY + 1.92);
  }
}

function pushHigh(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, spec: Spec, x: number, z: number, y: number): boolean {
  const box: BoxDef = {
    x: round3(x),
    z: round3(z),
    y: round3(y),
    width: spec.width,
    depth: spec.depth,
    height: spec.height,
    prop: spec.prop,
  };
  if (!inside(rectOf(room), box, 0.02)) return false;
  const floorY = room.floorY ?? 0;
  const r = xzOf(box);
  for (const st of map.stairs ?? []) {
    const baseY = st.y ?? 0;
    if (!sameFloor(baseY, floorY) && !sameFloor(baseY + st.steps * st.rise, floorY)) continue;
    if (rectsOverlap(r, stairKeepRect(st))) return false;
  }
  covers.push(box);
  return true;
}

function retile(floors: BoxDef[], room: RoomDef, material: string): void {
  const rect = rectOf(room);
  const y = room.floorY ?? 0;
  for (const f of floors) {
    const surface = (f.y ?? 0) + f.height;
    if (Math.abs(surface - y) > 0.35) continue;
    const cx = f.x;
    const cz = f.z;
    if (cx < rect.x0 || cx > rect.x1 || cz < rect.z0 || cz > rect.z1) continue;
    f.material = material;
  }
}

function carveAtrium(rooms: RoomDef[], floors: BoxDef[], covers: BoxDef[], map: GeneratedMapRaw, hall: RoomDef | undefined): void {
  const grounds = rooms.filter((r) => !r.outdoor && !r.id.includes('stair') && !r.id.startsWith('core') && (r.floorY ?? 0) > -0.4 && (r.floorY ?? 0) < 1.2 && r.width * r.depth >= 14);
  grounds.sort((a, b) => (b === hall ? 1 : 0) - (a === hall ? 1 : 0) || b.width * b.depth - a.width * a.depth);
  for (const ground of grounds) {
    if (carveOneAtrium(rooms, floors, covers, map, ground)) return;
  }
}

type Interval = [number, number];

function subtractIntervals(base: readonly Interval[], cuts: readonly Interval[]): Interval[] {
  let free: Interval[] = base.map(([a, b]): Interval => [a, b]).filter(([a, b]) => b - a > 1e-9);
  for (const [c0, c1] of cuts) {
    const next: Interval[] = [];
    for (const [f0, f1] of free) {
      if (c1 <= f0 || c0 >= f1) { next.push([f0, f1]); continue; }
      if (c0 > f0) next.push([f0, Math.min(c0, f1)]);
      if (c1 < f1) next.push([Math.max(c1, f0), f1]);
    }
    free = next.filter(([a, b]) => b - a > 1e-9);
  }
  free.sort((a, b) => a[0] - b[0]);
  return free;
}

/** 扉の中心が部屋矩形の辺上（壁厚ぶんの余裕込み）にあるか */
function onRectBoundary(r: Rect, x: number, z: number): boolean {
  const tol = 0.35;
  const inX = x > r.x0 - tol && x < r.x1 + tol;
  const inZ = z > r.z0 - tol && z < r.z1 + tol;
  if (!inX || !inZ) return false;
  return Math.min(Math.abs(x - r.x0), Math.abs(x - r.x1), Math.abs(z - r.z0), Math.abs(z - r.z1)) < tol;
}

/** 人が通れる幅（体の半径 + 余裕） */
const WALK_CLEAR = 0.4;
const WALK_GRID = 0.2;

/** 部屋の境界上にある扉と連絡口（アーチ）。室内の動線の起点にする。 */
function roomOpenings(map: GeneratedMapRaw, rect: Rect, y: number): DoorDef[] {
  const doors: DoorDef[] = map.doors.filter((d) => sameFloor(d.y ?? 0, y) && onRectBoundary(rect, d.x, d.z));
  for (const k of buildOpeningKeepOuts(map)) {
    if (!sameFloor(k.y, y)) continue;
    const cx = (k.rect.x0 + k.rect.x1) / 2;
    const cz = (k.rect.z0 + k.rect.z1) / 2;
    if (onRectBoundary(rect, cx, cz)) doors.push({ id: `arch_${doors.length}`, x: cx, z: cz, yaw: 0, locked: false, maxAngle: 0 });
  }
  return doors;
}

/** これ未満の孤立した自由域（格子セル数）は「人が立てる袋小路」とみなさない（格子の端数） */
const POCKET_MIN_CELLS = 3;

/**
 * 部屋 room の中で、blockers（吹き抜け・家具）を体の半径 + 余裕（WALK_CLEAR）だけ太らせて避けたときの動線。
 * - connected: 扉の内側どうしが格子上で繋がっているか（扉が 1 枚以下なら true）
 * - unreached: 扉から（扉が無ければ最大の連結域から）歩いて行けない自由域のセル数（袋小路・閉じ込め）
 */
function roomReach(room: Rect, blockers: readonly Rect[], doors: readonly DoorDef[]): { connected: boolean; unreached: number } {
  const nx = Math.max(1, Math.floor((room.x1 - room.x0) / WALK_GRID));
  const nz = Math.max(1, Math.floor((room.z1 - room.z0) / WALK_GRID));
  const cx = (i: number): number => room.x0 + (i + 0.5) * ((room.x1 - room.x0) / nx);
  const cz = (j: number): number => room.z0 + (j + 0.5) * ((room.z1 - room.z0) / nz);
  const free = new Uint8Array(nx * nz);
  const near = blockers.filter((b) => b.x1 > room.x0 - WALK_CLEAR && b.x0 < room.x1 + WALK_CLEAR && b.z1 > room.z0 - WALK_CLEAR && b.z0 < room.z1 + WALK_CLEAR);
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = cx(i);
      const z = cz(j);
      if (x < room.x0 + WALK_CLEAR - 0.1 || x > room.x1 - WALK_CLEAR + 0.1 || z < room.z0 + WALK_CLEAR - 0.1 || z > room.z1 - WALK_CLEAR + 0.1) continue;
      const hit = near.some((b) => x > b.x0 - WALK_CLEAR && x < b.x1 + WALK_CLEAR && z > b.z0 - WALK_CLEAR && z < b.z1 + WALK_CLEAR);
      if (!hit) free[i * nz + j] = 1;
    }
  }
  // 連結成分ラベリング（4 近傍）
  const label = new Int32Array(nx * nz).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let k0 = 0; k0 < nx * nz; k0++) {
    if (!free[k0] || label[k0]! >= 0) continue;
    const id = sizes.length;
    let size = 0;
    label[k0] = id;
    stack.push(k0);
    while (stack.length > 0) {
      const k = stack.pop()!;
      size++;
      const i = Math.floor(k / nz);
      const j = k % nz;
      const nb = [i > 0 ? k - nz : -1, i < nx - 1 ? k + nz : -1, j > 0 ? k - 1 : -1, j < nz - 1 ? k + 1 : -1];
      for (const n of nb) {
        if (n < 0 || !free[n] || label[n]! >= 0) continue;
        label[n] = id;
        stack.push(n);
      }
    }
    sizes.push(size);
  }
  /** 扉の室内側で最も近い通行可能セル（扉から 1m 以内） */
  const seedOf = (d: DoorDef): number => {
    let best = -1;
    let bestD = 1.0;
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        if (!free[i * nz + j]) continue;
        const dd = Math.hypot(cx(i) - d.x, cz(j) - d.z);
        if (dd < bestD) {
          bestD = dd;
          best = i * nz + j;
        }
      }
    }
    return best;
  };
  const seedLabels = doors.map((d) => {
    const s0 = seedOf(d);
    return s0 < 0 ? -1 : label[s0]!;
  });
  const connected = doors.length < 2 || (seedLabels.every((l) => l >= 0) && seedLabels.every((l) => l === seedLabels[0]));
  const reached = new Set(seedLabels.filter((l) => l >= 0));
  if (reached.size === 0 && sizes.length > 0) {
    let big = 0;
    for (let i = 1; i < sizes.length; i++) if (sizes[i]! > sizes[big]!) big = i;
    reached.add(big);
  }
  let unreached = 0;
  for (let i = 0; i < sizes.length; i++) {
    if (!reached.has(i) && sizes[i]! >= POCKET_MIN_CELLS) unreached += sizes[i]!;
  }
  return { connected, unreached };
}

/**
 * 部屋 room の中で、blockers（吹き抜け・家具）を体の半径だけ太らせて避けたとき、扉の内側どうしが格子上で繋がっているか。
 * 扉が 1 枚以下なら常に true。
 */
function doorsStayConnected(room: Rect, blockers: readonly Rect[], doors: readonly DoorDef[]): boolean {
  return roomReach(room, blockers, doors).connected;
}

function doorKeepRect(d: DoorDef): Rect {
  const width = d.width ?? 1.2;
  const leaf = d.double ? width / 2 : width;
  const reach = leaf + ATRIUM_DOOR_CLEAR_MARGIN;
  const along = width / 2 + 0.3;
  const yaw = ((d.yaw % 180) + 180) % 180;
  const wallAlongX = yaw < 45 || yaw > 135;
  return wallAlongX
    ? { x0: d.x - along, z0: d.z - reach, x1: d.x + along, z1: d.z + reach }
    : { x0: d.x - reach, z0: d.z - along, x1: d.x + reach, z1: d.z + along };
}

function carveOneAtrium(rooms: RoomDef[], floors: BoxDef[], covers: BoxDef[], map: GeneratedMapRaw, hall: RoomDef): boolean {
  const hallY = hall.floorY ?? 0;
  const upper = rooms.filter((r) => !r.outdoor && !r.id.includes('stair') && !r.id.startsWith('core') && (r.floorY ?? 0) > hallY + 2);
  if (upper.length === 0) return false;
  const hallRect = rectOf(hall);
  const minOverlap = 2 * ATRIUM_GALLERY_MIN + ATRIUM_HOLE_MIN_SIDE;
  interface Candidate { room: RoomDef; hole: Rect; upperRect: Rect; upY: number }
  const candidates: Candidate[] = [];
  for (const r of upper) {
    const upperRect = rectOf(r);
    const o = overlap(hallRect, upperRect);
    if (!o || o.x1 - o.x0 < minOverlap || o.z1 - o.z0 < minOverlap) continue;
    let hole: Rect | undefined;
    let g = ATRIUM_GALLERY_TARGET;
    for (;;) {
      const cand = inset(o, g);
      if (cand.x1 - cand.x0 >= ATRIUM_HOLE_MIN_SIDE && cand.z1 - cand.z0 >= ATRIUM_HOLE_MIN_SIDE) { hole = cand; break; }
      if (g <= ATRIUM_GALLERY_MIN + 1e-9) break;
      g = Math.max(ATRIUM_GALLERY_MIN, g - ATRIUM_SNAP);
    }
    if (!hole) continue;
    const roomArea = r.width * r.depth;
    let rejected = false;
    while ((hole.x1 - hole.x0) * (hole.z1 - hole.z0) > ATRIUM_MAX_AREA_RATIO * roomArea) {
      hole = inset(hole, ATRIUM_SNAP / 2);
      if (hole.x1 - hole.x0 < ATRIUM_HOLE_MIN_SIDE || hole.z1 - hole.z0 < ATRIUM_HOLE_MIN_SIDE) { rejected = true; break; }
    }
    if (rejected) continue;
    candidates.push({ room: r, hole, upperRect, upY: r.floorY ?? 0 });
  }
  if (candidates.length === 0) return false;

  interface Attempt { cand: Candidate; hole: Rect; voidRect: Rect; keep: Rect[]; doorKeeps: Rect[]; stairKeeps: Rect[]; coverKeeps: { rect: Rect; height: number }[] }
  const attempts: Attempt[] = [];
  for (const cand of candidates) {
    const { hole, upY } = cand;
    const keep: Rect[] = [];
    const stairKeeps: Rect[] = [];
    for (const st of map.stairs ?? []) {
      const rect = xzOf({ x: st.x, z: st.z, y: st.y ?? 0, width: st.width + 0.5, depth: st.steps * st.run + 0.5, height: 1, yaw: st.yaw });
      stairKeeps.push(rect); keep.push(rect);
    }
    const coverKeeps: { rect: Rect; height: number }[] = [];
    for (const c of covers) if (sameFloor(c.y ?? 0, upY)) { const rect = xzOf(c); coverKeeps.push({ rect, height: c.height }); keep.push(rect); }
    const doorKeeps: Rect[] = [];
    for (const d of map.doors) {
      if (!sameFloor(d.y ?? 0, upY)) continue;
      const rect = doorKeepRect(d); doorKeeps.push(rect); keep.push(rect);
    }
    const spawn = map.playerSpawn;
    if (sameFloor(spawn.y, upY)) keep.push({ x0: spawn.x - 1.0, z0: spawn.z - 1.0, x1: spawn.x + 1.0, z1: spawn.z + 1.0 });
    for (const a of map.allies) if (sameFloor(a.y ?? 0, upY)) keep.push({ x0: a.x - 0.9, z0: a.z - 0.9, x1: a.x + 0.9, z1: a.z + 0.9 });
    for (const e of map.entities) if (sameFloor(e.y ?? 0, upY)) keep.push({ x0: e.x - 0.6, z0: e.z - 0.6, x1: e.x + 0.6, z1: e.z + 0.6 });
    const voids = subtractRects(hole, keep).filter((v) => v.x1 - v.x0 >= ATRIUM_VOID_MIN_SIDE && v.z1 - v.z0 >= ATRIUM_VOID_MIN_SIDE);
    if (voids.length === 0) continue;
    let voidRect = voids[0]!;
    for (const v of voids) if ((v.x1 - v.x0) * (v.z1 - v.z0) > (voidRect.x1 - voidRect.x0) * (voidRect.z1 - voidRect.z0)) voidRect = v;
    attempts.push({ cand, hole, voidRect, keep, doorKeeps, stairKeeps, coverKeeps });
  }
  attempts.sort((a, b) => (b.voidRect.x1 - b.voidRect.x0) * (b.voidRect.z1 - b.voidRect.z0) - (a.voidRect.x1 - a.voidRect.x0) * (a.voidRect.z1 - a.voidRect.z0) || a.voidRect.x0 - b.voidRect.x0 || a.voidRect.z0 - b.voidRect.z0);

  for (const att of attempts) {
    const { hole, voidRect, doorKeeps, stairKeeps, coverKeeps } = att;
    const { upperRect, upY } = att.cand;
    const next: BoxDef[] = [];
    for (const f of floors) {
      const surface = (f.y ?? 0) + f.height;
      if (Math.abs(surface - upY) > 0.35 || !rectsOverlap(xzOf(f), hole)) { next.push(f); continue; }
      const base: Rect = xzOf(f);
      for (const piece of subtractRects(base, [voidRect])) {
        const w = piece.x1 - piece.x0; const d = piece.z1 - piece.z0;
        if (w < 0.18 || d < 0.18) continue;
        next.push({ ...f, x: round3((piece.x0 + piece.x1) / 2), z: round3((piece.z0 + piece.z1) / 2), width: round3(w), depth: round3(d) });
      }
    }
    const floorRects: Rect[] = [];
    for (const f of next) if (Math.abs((f.y ?? 0) + f.height - upY) <= 0.35) floorRects.push(xzOf(f));

    interface Edge { axis: 'x' | 'z'; coord: number; lo: number; hi: number; band: Rect; outward: -1 | 1 }
    const v = voidRect;
    const edges: Edge[] = [
      { axis: 'x', coord: v.z0, lo: v.x0, hi: v.x1, band: { x0: v.x0, z0: v.z0 - 0.3, x1: v.x1, z1: v.z0 }, outward: -1 },
      { axis: 'x', coord: v.z1, lo: v.x0, hi: v.x1, band: { x0: v.x0, z0: v.z1, x1: v.x1, z1: v.z1 + 0.3 }, outward: 1 },
      { axis: 'z', coord: v.x0, lo: v.z0, hi: v.z1, band: { x0: v.x0 - 0.3, z0: v.z0, x1: v.x0, z1: v.z1 }, outward: -1 },
      { axis: 'z', coord: v.x1, lo: v.z0, hi: v.z1, band: { x0: v.x1, z0: v.z0, x1: v.x1 + 0.3, z1: v.z1 }, outward: 1 },
    ];
    const pending: BoxDef[] = [];
    let failed = false;
    let hasRequired = false;
    for (const edge of edges) {
      if (!floorRects.some((fr) => rectsOverlap(fr, edge.band))) continue;
      hasRequired = true;
      const cutsFor = (rects: readonly Rect[], pad: number): Interval[] => {
        const out: Interval[] = [];
        for (const k of rects) {
          if (edge.axis === 'x') {
            if (k.z0 > edge.coord + 0.15 || k.z1 < edge.coord - 0.15) continue;
            const lo = Math.max(edge.lo, k.x0 - pad); const hi = Math.min(edge.hi, k.x1 + pad);
            if (hi > lo) out.push([lo, hi]);
          } else {
            if (k.x0 > edge.coord + 0.15 || k.x1 < edge.coord - 0.15) continue;
            const lo = Math.max(edge.lo, k.z0 - pad); const hi = Math.min(edge.hi, k.z1 + pad);
            if (hi > lo) out.push([lo, hi]);
          }
        }
        return out;
      };
      const passage: Interval[] = [...cutsFor(doorKeeps, 0.1), ...cutsFor(stairKeeps, 0)];
      const tallRects = coverKeeps.filter((c) => c.height >= 0.9).map((c) => c.rect);
      const remaining = subtractIntervals([[edge.lo, edge.hi]], passage);
      const railIntervals = subtractIntervals(remaining, cutsFor(tallRects, 0));
      for (const [a, b] of railIntervals) {
        if (b - a < 0.5) continue;
        const ea = a <= edge.lo + 1e-9 ? a - 0.08 : a;
        const eb = b >= edge.hi - 1e-9 ? b + 0.08 : b;
        const mid = (ea + eb) / 2; const len = eb - ea;
        const box: BoxDef = edge.axis === 'x'
          ? { x: round3(mid), z: round3(edge.coord + edge.outward * 0.05), y: round3(upY), width: round3(len), depth: 0.08, height: 1.05, prop: 'rail' }
          : { x: round3(edge.coord + edge.outward * 0.05), z: round3(mid), y: round3(upY), width: 0.08, depth: round3(len), height: 1.05, prop: 'rail' };
        const foot = xzOf(box);
        if (foot.x0 < upperRect.x0 - 0.06 || foot.x1 > upperRect.x1 + 0.06 || foot.z0 < upperRect.z0 - 0.06 || foot.z1 > upperRect.z1 + 0.06) { failed = true; break; }
        if (doorKeeps.some((k) => rectsOverlap(foot, k))) { failed = true; break; }
        if (covers.some((c) => sameFloor(c.y ?? 0, upY) && rectsOverlap(foot, xzOf(c)))) { failed = true; break; }
        pending.push(box);
      }
      if (failed) break;
    }
    if (failed || !hasRequired) continue;
    // 吹き抜けと家具で、上階の部屋の扉どうしが歩いて行き来できなくなる配置は採らない（突入・巡回の経路が塞がる）
    const blockers = [voidRect, ...coverKeeps.map((c) => c.rect)];
    const roomDoors = map.doors.filter((d) => sameFloor(d.y ?? 0, upY) && onRectBoundary(upperRect, d.x, d.z));
    if (!doorsStayConnected(upperRect, blockers, roomDoors)) continue;
    floors.splice(0, floors.length, ...next);
    for (const box of pending) covers.push(box);
    return true;
  }
  return false;
}

function overlap(a: Rect, b: Rect): Rect | null {
  const r = {
    x0: Math.max(a.x0, b.x0),
    z0: Math.max(a.z0, b.z0),
    x1: Math.min(a.x1, b.x1),
    z1: Math.min(a.z1, b.z1),
  };
  return r.x1 - r.x0 > 0.2 && r.z1 - r.z0 > 0.2 ? r : null;
}

function renumberDuplicateRoomNames(rooms: RoomDef[]): void {
  const bases = rooms.map((r) => r.name.replace(/\d+$/, '') || r.name);
  const totals = new Map<string, number>();
  for (const base of bases) totals.set(base, (totals.get(base) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (let i = 0; i < rooms.length; i++) {
    const base = bases[i]!;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    rooms[i]!.name = (totals.get(base) ?? 0) > 1 ? `${base}${n}` : base;
  }
}

/**
 * 部屋の長辺に平行な「列」家具（サーバーラック・パレットラック・島型デスク・待合椅子）の並べ方。
 * unit は列の長さの刻み（筐体 1 台・1 席の幅）。flip は列ごとに向きを反転させるか（向かい合う通路）。
 */
interface RowLayout {
  prop: string;
  depth: number;
  height: number;
  /** 列と列の間に残す通路幅 */
  aisle: number;
  /** 列の両端と壁の間に残す横断通路幅 */
  endClear: number;
  unit: number;
  maxLen: number;
  minLen: number;
  maxRows: number;
  flip: boolean;
}

const RACK_ROWS: RowLayout = { prop: 'server_rack', depth: 1.0, height: 2.1, aisle: 1.4, endClear: 1.25, unit: 0.6, maxLen: 4.2, minLen: 1.8, maxRows: 3, flip: true };
const PALLET_ROWS: RowLayout = { prop: 'pallet_rack', depth: 1.1, height: 2.6, aisle: 1.8, endClear: 1.4, unit: 1.4, maxLen: 5.6, minLen: 2.8, maxRows: 3, flip: false };
const CUBICLE_ROWS: RowLayout = { prop: 'cubicle_row', depth: 1.6, height: 1.3, aisle: 1.15, endClear: 1.0, unit: 1.4, maxLen: 5.6, minLen: 2.8, maxRows: 3, flip: false };
const CHAIR_ROWS: RowLayout = { prop: 'chair_row', depth: 0.62, height: 0.85, aisle: 1.2, endClear: 1.1, unit: 0.56, maxLen: 3.4, minLen: 1.68, maxRows: 3, flip: false };
/** 展示室中央の仮設パーティション壁（1 本）。両脇に回り込み動線を残す。 */
const GALLERY_WALL_ROW: RowLayout = { prop: 'gallery_wall', depth: 0.2, height: 2.2, aisle: 2.0, endClear: 1.4, unit: 0.8, maxLen: 4.0, minLen: 1.6, maxRows: 1, flip: false };
/** 展示ケースの列 */
const DISPLAY_ROWS: RowLayout = { prop: 'display_case', depth: 0.8, height: 1.25, aisle: 1.7, endClear: 1.3, unit: 1.2, maxLen: 3.6, minLen: 1.2, maxRows: 2, flip: false };
/** 島型実験台の列 */
const LAB_ROWS: RowLayout = { prop: 'lab_bench', depth: 1.2, height: 1.45, aisle: 1.3, endClear: 1.15, unit: 0.6, maxLen: 3.6, minLen: 1.8, maxRows: 3, flip: false };

/** 列を並べる範囲と向きを指定する（講義室の机の列）。region は通路を除いた、列を置いてよい範囲。 */
interface RowArea {
  region: Rect;
  alongX: boolean;
  yaw: number;
}

/**
 * 長辺に平行な列家具を等間隔に並べる。列の両端には横断通路を残し、列を足すたびに
 * 室内の扉・連絡口どうしが歩いて繋がっているかを確かめる（繋がらなくなる列は置かない）。
 * 戻り値は置けた列の数。
 */
function placeRows(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, rng: Rng, layout: RowLayout, maxRows: number, area?: RowArea): number {
  const rect = rectOf(room);
  const y = room.floorY ?? 0;
  const span = area?.region ?? rect;
  const alongX = area ? area.alongX : room.width >= room.depth;
  const long = alongX ? span.x1 - span.x0 : span.z1 - span.z0;
  const short = alongX ? span.z1 - span.z0 : span.x1 - span.x0;
  // 範囲指定のときは両端と前後の通路が region の外に取ってある
  const endClear = area ? 0 : layout.endClear;
  const sideAisle = area ? 0 : layout.aisle;
  const rowLen = Math.min(layout.maxLen, long - endClear * 2);
  if (rowLen < layout.minLen || short < layout.depth + sideAisle * 2) return 0;
  const pitch = layout.depth + layout.aisle;
  const rows = Math.min(maxRows, layout.maxRows, Math.floor((short + (area ? layout.aisle : -layout.aisle)) / pitch));
  if (rows <= 0) return 0;
  // 列ブロック全体を短辺方向の中央に寄せ、長辺方向は少しだけ揺らす（シード決定論）
  const blockSpan = rows * layout.depth + (rows - 1) * layout.aisle;
  const midX = (span.x0 + span.x1) / 2;
  const midZ = (span.z0 + span.z1) / 2;
  const shortC = alongX ? midZ : midX;
  const longC = (alongX ? midX : midZ) + (rng.next() - 0.5) * Math.max(0, long - rowLen - endClear * 2);
  const units = Math.max(1, Math.floor(rowLen / layout.unit + 1e-6));
  const doors = roomOpenings(map, rect, y);
  let placed = 0;
  for (let i = 0; i < rows; i++) {
    const offset = -blockSpan / 2 + layout.depth / 2 + i * (layout.depth + layout.aisle);
    const yaw = area ? area.yaw : (alongX ? 0 : 90) + (layout.flip && i % 2 === 1 ? 180 : 0);
    // 扉の開き代・スポーン・既存家具に当たったら、列を短くする／長辺方向にずらして置き直す
    let done = false;
    for (let u = units; u * layout.unit >= layout.minLen - 1e-6 && !done; u--) {
      const len = round3(u * layout.unit);
      const slack = Math.max(0, (long - endClear * 2 - len) / 2);
      for (const shift of [0, -slack, slack, -slack / 2, slack / 2]) {
        const along = longC + shift;
        const x = alongX ? along : shortC + offset;
        const z = alongX ? shortC + offset : along;
        const spec: Spec = { prop: layout.prop, width: len, depth: layout.depth, height: layout.height, place: 'center' };
        const before = covers.length;
        if (!pushProp(covers, map, room, spec, x, z, yaw)) continue;
        const blockers = covers
          .filter((c) => sameFloor(c.y ?? 0, y) && rectsOverlap(xzOf(c), rect))
          .map((c) => xzOf(c));
        if (!doorsStayConnected(rect, blockers, doors)) {
          covers.splice(before, covers.length - before);
          continue;
        }
        done = true;
        break;
      }
    }
    if (done) placed++;
  }
  return placed;
}

/** 列家具を部屋群へ配分する。ホールを最優先に、残りは広い順。budget は全体の列数上限。 */
function placeRowsInRooms(
  covers: BoxDef[],
  map: GeneratedMapRaw,
  rooms: readonly RoomDef[],
  hall: RoomDef | undefined,
  rng: Rng,
  layout: RowLayout,
  budget: number,
  perRoom: number,
): number {
  const ordered = [...rooms].sort((a, b) => (b === hall ? 1 : 0) - (a === hall ? 1 : 0) || b.width * b.depth - a.width * a.depth);
  let left = budget;
  for (const room of ordered) {
    if (left <= 0) break;
    left -= placeRows(covers, map, room, rng, layout, Math.min(left, room === hall ? layout.maxRows : perRoom));
  }
  return budget - left;
}

// ---------------------------------------------------------------- 大学の講義室・図書室

const LECTURE_ROWS: RowLayout = { prop: 'lecture_desk_row', depth: 0.95, height: 0.85, aisle: 0.95, endClear: 1.0, unit: 0.6, maxLen: 6.0, minLen: 1.8, maxRows: 4, flip: false };
const LIBRARY_ROWS: RowLayout = { prop: 'library_stack', depth: 0.6, height: 2.1, aisle: 1.1, endClear: 1.0, unit: 0.8, maxLen: 4.8, minLen: 1.6, maxRows: 4, flip: false };
const NOTICE_BOARD: Spec = { prop: 'notice_board', width: 1.6, depth: 0.1, height: 1.9, place: 'wall' };
const LIBRARY_STACK_WALL: Spec = { prop: 'library_stack', width: 2.4, depth: 0.6, height: 2.1, place: 'wall' };

/** 部屋を作り直すときに残すもの（構造物と灯り） */
const UNIVERSITY_KEEP: ReadonlySet<string> = new Set(['column', 'post', 'rail', 'lamp']);

/** 部屋の中の生成器由来の家具を除いた一覧。講義室・図書室は什器で作り直す。 */
function withoutRoomFurniture(covers: readonly BoxDef[], room: RoomDef): BoxDef[] {
  const rect = rectOf(room);
  const y = room.floorY ?? 0;
  return covers.filter((c) => !sameFloor(c.y ?? 0, y) || UNIVERSITY_KEEP.has(c.prop ?? '') || !inside(rect, c, -0.05));
}

/** 長い什器は中心からの距離だけでは人に重なるので、箱の範囲でも確かめる。 */
function coversPerson(map: GeneratedMapRaw, box: BoxDef): boolean {
  const r = xzOf(box);
  const y = box.y ?? 0;
  const people = [map.playerSpawn, ...map.allies, ...map.entities];
  return people.some((p) => sameFloor(p.y ?? 0, y) && pointInExpandedRect(r, p.x, p.z, 0.45));
}

/** 追加した什器（covers の from 番目以降）が人に重なっていないか。 */
function peopleClear(map: GeneratedMapRaw, covers: readonly BoxDef[], from: number): boolean {
  return covers.slice(from).every((c) => !coversPerson(map, c));
}

/**
 * 黒板の壁を 1 面決めて、黒板・教壇の机・黒板を向いた机の列を 1 組置く。
 * 4 面を試して机の列がいちばん長く取れる面を使う。置けなければ covers を変えずに false。
 */
function placeLectureSet(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, rng: Rng, compact: boolean): boolean {
  const rect = rectOf(room);
  const base = withoutRoomFurniture(covers, room);
  const wallGap = 0.1;
  const boardDepth = 0.14;
  const lecternDepth = 0.75;
  // 通常は教員が通れる幅、狭いときは立てるだけの幅（どちらも pushProp の間隔より少し広く）
  const gap = compact ? PROP_CLOSED_GAP : PROP_PASS_GAP;
  const teacher = gap + 0.05;
  let best: BoxDef[] | null = null;
  let bestScore = 0;
  for (const side of ['s', 'n', 'w', 'e'] as const) {
    const alongX = side === 's' || side === 'n';
    const wallLen = alongX ? rect.x1 - rect.x0 : rect.z1 - rect.z0;
    const roomDepth = alongX ? rect.z1 - rect.z0 : rect.x1 - rect.x0;
    const inward = side === 's' || side === 'w' ? 1 : -1;
    const wall = side === 's' ? rect.z0 : side === 'n' ? rect.z1 : side === 'w' ? rect.x0 : rect.x1;
    const yaw = side === 's' ? 0 : side === 'n' ? 180 : side === 'w' ? 90 : 270;
    /** 壁からの距離 v と、壁に沿う位置 u から x, z を作る */
    const at = (u: number, v: number): { x: number; z: number } => (alongX ? { x: u, z: wall + inward * v } : { x: wall + inward * v, z: u });
    const boardW = round3(Math.min(3.2, Math.max(2.0, wallLen - 2.0)));
    if (wallLen < boardW + 0.3) continue;
    const mid = alongX ? room.x : room.z;
    const slack = Math.max(0, (wallLen - boardW) / 2 - 0.95);
    for (const shift of [0, -slack, slack]) {
      const trial = base.slice();
      const board: Spec = { prop: 'blackboard', width: boardW, depth: boardDepth, height: 2.1, place: 'wall' };
      const b = at(mid + shift, wallGap + boardDepth / 2);
      const probe: BoxDef = { ...b, y: room.floorY ?? 0, width: board.width, depth: board.depth, height: board.height, yaw, prop: board.prop };
      if (!hasBackingWall(map, room, probe, side)) continue;
      if (!pushProp(trial, map, room, board, b.x, b.z, yaw, gap)) continue;
      const lecternV = wallGap + boardDepth + teacher + lecternDepth / 2;
      const lectern: Spec = { prop: 'lectern_desk', width: 1.6, depth: lecternDepth, height: 1.1, place: 'center' };
      const l = at(mid + shift, lecternV);
      if (!pushProp(trial, map, room, lectern, l.x, l.z, yaw, gap)) continue;
      const v0 = lecternV + lecternDepth / 2 + 0.95;
      const v1 = roomDepth - PROP_PASS_GAP - 0.05;
      const u0 = (alongX ? rect.x0 : rect.z0) + LECTURE_ROWS.endClear;
      const u1 = (alongX ? rect.x1 : rect.z1) - LECTURE_ROWS.endClear;
      if (v1 - v0 < LECTURE_ROWS.depth || u1 - u0 < LECTURE_ROWS.minLen) continue;
      const a = at(u0, v0);
      const c = at(u1, v1);
      const region: Rect = { x0: Math.min(a.x, c.x), z0: Math.min(a.z, c.z), x1: Math.max(a.x, c.x), z1: Math.max(a.z, c.z) };
      const before = trial.length;
      // 座る人（ローカル +Z）が黒板の壁を向く
      if (placeRows(trial, map, room, rng, LECTURE_ROWS, LECTURE_ROWS.maxRows, { region, alongX, yaw: (yaw + 180) % 360 }) === 0) continue;
      if (!peopleClear(map, trial, before - 2)) continue;
      const score = trial.slice(before).reduce((n, r) => n + r.width, 0);
      if (score > bestScore) {
        bestScore = score;
        best = trial;
      }
      break;
    }
  }
  if (!best) return false;
  covers.splice(0, covers.length, ...best);
  return true;
}

/** 書架の列を並べる。置けなければ covers を変えずに false。 */
function placeLibrary(covers: BoxDef[], map: GeneratedMapRaw, room: RoomDef, rng: Rng): boolean {
  const trial = withoutRoomFurniture(covers, room);
  const before = trial.length;
  if (placeRows(trial, map, room, rng, LIBRARY_ROWS, LIBRARY_ROWS.maxRows) === 0) return false;
  const kept = trial.filter((c, i) => i < before || !coversPerson(map, c));
  if (kept.length === before) return false;
  covers.splice(0, covers.length, ...kept);
  return true;
}

/**
 * 大学の部屋割り。生成器の部屋の役割だけでは講義室や図書室が出ないマップがあるので、
 * 広い部屋から順に什器を置き、置けた部屋に名前を付ける。講義室の名前は黒板と机の列がある部屋だけ。
 */
function furnishUniversity(covers: BoxDef[], map: GeneratedMapRaw, rooms: readonly RoomDef[], rng: Rng): void {
  const teaching = rooms
    .filter((r) => !/corridor|hall|genkan|stair|^core/.test(r.id) && ['work', 'social', 'private'].includes(roleOf(r.id)))
    .sort((a, b) => b.width * b.depth - a.width * a.depth);
  const lectureTarget = Math.max(1, Math.floor(teaching.length / 3));
  const libraryTarget = teaching.length >= 9 ? 2 : 1;
  const others = ['研究室', '学生ラウンジ', '教授室', 'ゼミ室'];
  let lectures = 0;
  let libraries = 0;
  let rest = 0;
  for (const room of teaching) {
    if (lectures < lectureTarget && lectures <= libraries && placeLectureSet(covers, map, room, rng, false)) {
      const large = room.width * room.depth >= 70;
      room.name = large ? '大講義室' : lectures === 0 ? '講義室' : '演習室';
      lectures++;
    } else if (libraries < libraryTarget && placeLibrary(covers, map, room, rng)) {
      room.name = '図書室';
      libraries++;
    } else {
      room.name = others[rest % others.length]!;
      rest++;
    }
  }
  if (!rooms.some((r) => r.name.startsWith('事務室'))) {
    const office =
      rooms.find((r) => roleOf(r.id) === 'service') ??
      [...teaching].reverse().find((r) => r.name === '教授室' || r.name === 'ゼミ室');
    if (office) office.name = '事務室';
  }
  if (!rooms.some((r) => r.name.startsWith('学生ラウンジ'))) {
    const lounge =
      teaching.find((r) => r.name === '教授室' || r.name === 'ゼミ室') ?? rooms.find((r) => roleOf(r.id) === 'service' && r.name !== '事務室');
    if (lounge) lounge.name = '学生ラウンジ';
  }
}

/** 大学の小部屋に置く家具は、役割ではなく付け直した部屋名で決める。 */
function universitySpecs(room: RoomDef): readonly Spec[] | null {
  const table = ROOM_PROPS.university;
  if (/^(講義室|大講義室|演習室|図書室)/.test(room.name)) return [];
  if (/^(研究室|教授室|ゼミ室)/.test(room.name)) return table.private ?? [];
  if (room.name.startsWith('学生ラウンジ')) return table.social ?? [];
  if (room.name.startsWith('事務室')) return table.work?.filter((s) => s.prop === 'desk').concat(FILE_CABINET) ?? [];
  return null;
}

export function applyMotifScenes<T extends GeneratedMapRaw>(map: T): T {
  // 民家は生成器の自然な部屋名と家具のまま。階段・壁・扉のコリジョンは生成器側が既に持つ。
  if (!map.motif || map.motif === 'residence' || map.seed === undefined) return map;
  const motif = motifById(map.motif);
  buildOpeningKeepOuts(map);
  const rng = new Rng((normalizeSeed(map.seed) ^ 0x51e11e) >>> 0);
  const covers = map.covers.map((c) => ({ ...c }));
  const rooms = map.rooms.map((r) => ({ ...r }));
  const floors = map.floors?.map((f) => ({ ...f }));
  activeStageRects = [];
  try {

  const hall = pickHall(rooms, map.doors);
  if (hall) {
    hall.name = HALL_NAME[motif.id];
    if (floors) retile(floors, hall, HALL_FLOOR[motif.id]);
    // 目玉家具を列柱・汎用家具より先に予約配置する（§3.1.1）
    placeHallSignature(covers, map, hall, motif.id, rng);
    // クラブハウスのミニステージ（§3.2 2-3。目玉家具予約の直後）
    if (motif.id === 'clubhouse' && floors) {
      placeStage(covers, floors, map, hall, rng, activeStageRects);
    }
    placeColumns(covers, map, hall, motif.id === 'japanese_house' ? 'post' : 'column');
    // 真鍮の吊り灯は内装が暖色のモチーフだけ（病院・オフィス・倉庫・サーバーホールは天井の蛍光灯のみ）
    if (WARM_HALL_LAMP.has(motif.id)) placeHallDress(covers, map, hall);
  }
  // 正面アプローチ（屋外）のモチーフ固有小道具（§3.1.2）
  placeApproachProps(covers, map, rooms, motif.id, rng);
  const toilet = motif.id === 'japanese_house' ? pickHouseToilet(rooms, hall) : pickToilet(rooms, hall);
  if (toilet) {
    toilet.name = TOILET_NAME[motif.id];
    if (floors) retile(floors, toilet, 'tile');
    placeToiletFixtures(covers, map, toilet);
  }

  const limit: Record<string, number> = { bed: 3, hbed: 8, curtain: 8, ivstand: 4, nurse_station: 1, teller_line: 1, chair_row: 8, cubicle_row: 8, pallet_rack: 12, pool_table: 1, forklift: 1, drums: 4, coffee_table: 4, file_cabinet: 8, exec_desk: 3, bookshelf: 3, podium: 1, safe: 2, conf_table: 3, gear_locker: 3, piano: 1, bar: 1, sofa: 2, teller: 1, vault: 1, stretcher: 1, medcab: 1, container: 2, shelf: 2, desk: 3, chair: 4, partition: 2, low_table: 3, engawa: 2, planter: 2, banquet_table: 2, bench: 3, booth_seat: 6, kitchen_counter: 4, order_counter: 1, fridge: 2, table: 4, server_rack: 14, noc_console: 2, cooling_unit: 4, reception_desk: 1, vending_machine: 3, laundry_washer: 2, tv_board: 8, wardrobe: 8, display_case: 10, pedestal: 6, gallery_wall: 3, lab_bench: 10, fume_hood: 4, bio_tank: 4, crates: 3, pallet: 2 };
  // モーテルは客室ごとにベッドを置く
  if (motif.id === 'motel') limit.bed = 10;
  // 病院は病棟ウイングの各病室・廊下へ十分に行き渡るよう上限を引き上げる（§3.2 2-2）
  if (motif.id === 'university') {
    limit.desk = 8;
    limit.bookshelf = 6;
  }
  if (motif.id === 'hospital') {
    limit.hbed = 14;
    limit.curtain = 14;
    limit.ivstand = 10;
    limit.medcab = 4;
  }
  if (motif.id === 'datacenter') {
    // 室ごとの小道具より先に、サーバー室（ホール）とラック区画にラック列を並べる。ホールを最優先に、残りは大きい順。
    const rackRooms = rooms
      .filter((r) => r !== toilet && !r.outdoor && !r.id.includes('stair') && !r.id.startsWith('core') && (r === hall || roleOf(r.id) === 'work' || roleOf(r.id) === 'social'))
      .sort((a, b) => (b === hall ? 1 : 0) - (a === hall ? 1 : 0) || b.width * b.depth - a.width * a.depth);
    placeRowsInRooms(covers, map, rackRooms, hall, rng, RACK_ROWS, 8, 2);
    if (hall) placeSpec(covers, map, hall, NOC_CONSOLE, rng, limit.noc_console ?? 2);
  }
  // ---- 施設モチーフの目玉レイアウト（室ごとの小道具より先に置き、通路の確保を優先する）
  const indoorFree = (r: RoomDef): boolean => r !== toilet && !r.outdoor && !r.id.includes('stair') && !r.id.startsWith('core');
  const byRole = (...roles: RoomRole[]): RoomDef[] => rooms.filter((r) => indoorFree(r) && (r === hall || roles.includes(roleOf(r.id))));
  if (motif.id === 'university') {
    furnishUniversity(covers, map, rooms.filter((r) => indoorFree(r) && r !== hall), rng);
    // 廊下とホールに掲示板
    const halls = rooms.filter((r) => indoorFree(r) && (r === hall || /corridor|hall_/.test(r.id)));
    for (const room of halls) placeSpec(covers, map, room, NOTICE_BOARD, rng, 6);
  }
  if (motif.id === 'office') {
    // 執務フロア: 背中合わせの島型デスク列
    placeRowsInRooms(covers, map, byRole('work'), hall, rng, CUBICLE_ROWS, 6, 2);
  }
  if (motif.id === 'warehouse') {
    // 荷捌きホールと保管区画: 重量パレットラックの通路
    placeRowsInRooms(covers, map, byRole('service', 'social'), hall, rng, PALLET_ROWS, 8, 2);
    if (hall) placeSpec(covers, map, hall, { prop: 'forklift', width: 2.3, depth: 1.15, height: 2.1, place: 'center' }, rng, 1);
  }
  if (motif.id === 'hospital') {
    // 待合ホール: 予約で置けなかった場合のみナースステーションを再試行し、待合椅子の列を中央に
    if (hall && !covers.some((c) => c.prop === 'reception_desk' || c.prop === 'nurse_station')) {
      placeSpec(covers, map, hall, { prop: 'nurse_station', width: 2.6, depth: 1.0, height: 1.1, place: 'wall' }, rng, 1);
    }
    placeRowsInRooms(covers, map, byRole('social'), hall, rng, CHAIR_ROWS, 4, 2);
  }
  if ((motif.id === 'bank' || motif.id === 'downtown') && hall) {
    // 窓口ホール: 窓口列は placeHallSignature で予約済み。客側の待合椅子を並べる
    placeRows(covers, map, hall, rng, CHAIR_ROWS, 2);
  }
  if (motif.id === 'embassy') {
    // 領事窓口: 待合椅子の列。レセプションホールには演台。
    placeRowsInRooms(covers, map, rooms.filter((r) => indoorFree(r) && r !== hall && roleOf(r.id) === 'social'), undefined, rng, CHAIR_ROWS, 4, 2);
    if (hall) placeSpec(covers, map, hall, { prop: 'podium', width: 1.0, depth: 0.7, height: 1.15, place: 'wall' }, rng, 1);
  }
  if (motif.id === 'motel' && hall) {
    // フロントロビー: 受付カウンターを先に壁へ、自販機とベンチ
    placeSpec(covers, map, hall, RECEPTION_DESK, rng, 1);
    placeSpec(covers, map, hall, VENDING, rng, limit.vending_machine ?? 3);
  }
  if (motif.id === 'museum') {
    // メインギャラリー: 中央に仮設壁、壁沿いに展示ケース。ほかの展示室は展示ケースの列。
    if (hall) {
      placeRows(covers, map, hall, rng, GALLERY_WALL_ROW, 1);
      for (let i = 0; i < 3; i++) placeSpec(covers, map, hall, DISPLAY_CASE, rng, limit.display_case ?? 10);
      placeSpec(covers, map, hall, PEDESTAL, rng, limit.pedestal ?? 6);
    }
    const galleries = rooms.filter((r) => indoorFree(r) && r !== hall && (roleOf(r.id) === 'social' || roleOf(r.id) === 'circ') && !/corridor|hall_/.test(r.id));
    placeRowsInRooms(covers, map, galleries, undefined, rng, DISPLAY_ROWS, 6, 2);
    placeRowsInRooms(covers, map, galleries.filter((r) => Math.min(r.width, r.depth) >= 5.5), undefined, rng, GALLERY_WALL_ROW, 2, 1);
  }
  if (motif.id === 'biolab') {
    // 実験室とクリーンルーム: 島型実験台の列。ホールの壁際にはドラフトチャンバー。
    placeRowsInRooms(covers, map, byRole('work', 'social'), hall, rng, LAB_ROWS, 8, 2);
    if (hall) placeSpec(covers, map, hall, FUME_HOOD, rng, limit.fume_hood ?? 4);
  }
  if (motif.id === 'clubhouse') {
    // ビリヤード台はラウンジか、広い個室・応接室に 1 台
    const cand = [hall, ...rooms.filter((r) => indoorFree(r) && r !== hall && Math.min(r.width, r.depth) >= 3.6)].filter((r): r is RoomDef => !!r);
    for (const room of cand) {
      placeSpec(covers, map, room, { prop: 'pool_table', width: 2.3, depth: 1.3, height: 0.85, place: 'center' }, rng, 1);
      if (covers.some((c) => c.prop === 'pool_table')) break;
    }
  }
  for (const room of rooms) {
    if (room.id.includes('stair') || room === toilet) continue;
    if (room.outdoor && motif.id !== 'japanese_house' && motif.id !== 'embassy' && motif.id !== 'diner' && motif.id !== 'museum') continue;
    const role = roleOf(room.id);
    const specs = (motif.id === 'university' && room !== hall ? universitySpecs(room) : null) ?? ROOM_PROPS[motif.id][role] ?? [];
    for (const spec of specs) placeSpec(covers, map, room, spec, rng, limit[spec.prop] ?? 2);
  }
  if (hall && motif.id === 'clubhouse') {
    for (const spec of ROOM_PROPS.clubhouse.social ?? []) placeSpec(covers, map, hall, spec, rng, limit[spec.prop] ?? 1);
  }
  if (hall && (motif.id === 'bank' || motif.id === 'downtown')) {
    for (const spec of ROOM_PROPS.bank.social ?? []) placeSpec(covers, map, hall, spec, rng, limit[spec.prop] ?? 1);
  }
  if (hall && motif.id === 'warehouse') {
    for (const spec of ROOM_PROPS.warehouse.service ?? []) placeSpec(covers, map, hall, spec, rng, limit[spec.prop] ?? 2);
  }
  if (hall && motif.id === 'hospital') {
    placeSpec(covers, map, hall, { prop: 'stretcher', width: 1.9, depth: 0.72, height: 0.85, place: 'center' }, rng, 1);
  }
  if (motif.id === 'hospital') {
    // 大部屋の病室: 2 床目とその間のカーテン
    for (const room of rooms) {
      if (!indoorFree(room) || roleOf(room.id) !== 'private' || Math.max(room.width, room.depth) < 5) continue;
      placeSpec(covers, map, room, { prop: 'hbed', width: 2.05, depth: 1.35, height: 0.85, place: 'wall' }, rng, limit.hbed ?? 8);
      placeSpec(covers, map, room, { prop: 'curtain', width: 1.5, depth: 0.12, height: 2.05, place: 'wall' }, rng, limit.curtain ?? 8);
    }
  }
  if (hall && motif.id === 'office') {
    placeSpec(covers, map, hall, { prop: 'partition', width: 1.8, depth: 0.08, height: 1.45, place: 'center' }, rng, 2);
  }
  if (hall && motif.id === 'embassy') {
    for (const spec of ROOM_PROPS.embassy.social ?? []) placeSpec(covers, map, hall, spec, rng, limit[spec.prop] ?? 2);
  }
  if (hall && motif.id === 'diner') {
    // 客席ホール: 注文カウンターを先に壁へ、残りの壁沿いにボックス席、中央に 2 人掛け
    placeSpec(covers, map, hall, ORDER_COUNTER, rng, 1);
    for (let i = 0; i < 3; i++) placeSpec(covers, map, hall, BOOTH, rng, limit.booth_seat ?? 6);
    placeSpec(covers, map, hall, { prop: 'table', width: 0.9, depth: 0.9, height: 0.75, place: 'center' }, rng, limit.table ?? 4);
  }
  if (hall && motif.id === 'japanese_house') {
    placeSpec(covers, map, hall, { prop: 'low_table', width: 1.2, depth: 0.72, height: 0.35, place: 'center' }, rng, 2);
  }
  if (motif.id === 'japanese_house' && floors) {
    for (const room of rooms) if (room.outdoor && roleOf(room.id) === 'outdoor') retile(floors, room, 'wood');
  }

  const placeFallback = (prop: string, candidates: readonly RoomDef[], spec: Spec): void => {
    if (covers.some((c) => c.prop === prop)) return;
    // 置けるまで候補室を順に試す（最初の候補室が扉・スポーン・他の家具で埋まっていても必須家具を欠かさない）
    for (const room of candidates) {
      placeSpec(covers, map, room, spec, rng, 1);
      if (covers.some((c) => c.prop === prop)) return;
    }
    // 必須家具: 狭い部屋で通路幅の隙間が取れないときは、閉じた隙間（人も経路も通らない幅）まで詰めて壁際に置く。
    // 細い溝・扉の分断・袋小路を作らない検査は pushProp が引き続き行う
    if (spec.place !== 'wall') return;
    for (const room of candidates) {
      if (placeAgainstWall(covers, map, room, spec, rng, PROP_CLOSED_GAP)) return;
    }
  };

  if (motif.id === 'hospital') {
    placeFallback(
      'hbed',
      rooms.filter((r) => !r.outdoor && r !== toilet && Math.min(r.width, r.depth) >= 2.6),
      { prop: 'hbed', width: 2.0, depth: 1.3, height: 0.85, place: 'wall' },
    );
  }
  if (motif.id === 'clubhouse') {
    const rest = rooms.filter((r) => r !== hall && r !== toilet && !r.outdoor && !r.id.includes('stair') && Math.min(r.width, r.depth) >= 3);
    placeFallback('piano', hall ? [hall, ...rest] : rest, { prop: 'piano', width: 1.45, depth: 0.7, height: 1.28, place: 'wall' });
  }
  if (motif.id === 'embassy') {
    const rest = rooms.filter((r) => r !== hall && r !== toilet && !r.outdoor && !r.id.includes('stair') && Math.min(r.width, r.depth) >= 3);
    placeFallback('banquet_table', hall ? [hall, ...rest] : rest, { prop: 'banquet_table', width: 2.2, depth: 0.95, height: 0.78, place: 'center' });
  }
  if (motif.id === 'diner') {
    const rest = rooms.filter((r) => r !== hall && r !== toilet && !r.outdoor && !r.id.includes('stair') && Math.min(r.width, r.depth) >= 2.6);
    placeFallback('booth_seat', hall ? [hall, ...rest] : rest, BOOTH);
    placeFallback('kitchen_counter', [...rest].reverse(), KITCHEN_COUNTER);
  }
  if (motif.id === 'datacenter') {
    const rest = rooms.filter((r) => r !== hall && r !== toilet && !r.outdoor && !r.id.includes('stair') && Math.min(r.width, r.depth) >= 2.4);
    placeFallback('server_rack', hall ? [hall, ...rest] : rest, SERVER_RACK_WALL);
  }
  if (motif.id === 'motel') {
    const rest = rooms.filter((r) => r !== hall && r !== toilet && !r.outdoor && !r.id.includes('stair') && Math.min(r.width, r.depth) >= 2.6);
    placeFallback('reception_desk', hall ? [hall, ...rest] : rest, RECEPTION_DESK);
    placeFallback('reception_desk', hall ? [hall, ...rest] : rest, { ...RECEPTION_DESK, width: 1.8, height: 1.4 });
    placeFallback('bed', rest.filter((r) => roleOf(r.id) === 'private' || roleOf(r.id) === 'social'), GUEST_BED);
  }
  if (motif.id === 'museum') {
    const rest = rooms.filter((r) => r !== hall && r !== toilet && !r.outdoor && !r.id.includes('stair') && Math.min(r.width, r.depth) >= 2.4);
    placeFallback('display_case', hall ? [hall, ...rest] : rest, DISPLAY_CASE);
    placeFallback('display_case', hall ? [hall, ...rest] : rest, { ...DISPLAY_CASE, width: 1.0, depth: 0.7 });
  }
  if (motif.id === 'biolab') {
    const rest = rooms.filter((r) => r !== hall && r !== toilet && !r.outdoor && !r.id.includes('stair') && Math.min(r.width, r.depth) >= 2.4);
    placeFallback('lab_bench', hall ? [hall, ...rest] : rest, LAB_BENCH_WALL);
    placeFallback('lab_bench', hall ? [hall, ...rest] : rest, { ...LAB_BENCH_WALL, width: 1.4, depth: 0.8 });
  }
  if (motif.id === 'university') {
    const indoor = rooms.filter((r) => indoorFree(r)).sort((a, b) => b.width * b.depth - a.width * a.depth);
    if (!covers.some((c) => c.prop === 'blackboard')) {
      // 通常の寸法でどの部屋にも置けないときは、教員の立ち幅を詰めて置く
      const room = indoor.find((r) => placeLectureSet(covers, map, r, rng, true));
      if (room && room !== hall) room.name = '講義室';
    }
    placeFallback('library_stack', indoor, LIBRARY_STACK_WALL);
    placeFallback('notice_board', indoor, NOTICE_BOARD);
  }
  if (motif.id === 'japanese_house') {
    const bedrooms = rooms.filter((r) => !r.outdoor && r !== toilet && /bedroom|private/.test(r.id));
    const others = rooms.filter(
      (r) => !r.outdoor && r !== toilet && !/bedroom|private/.test(r.id) && !r.id.includes('stair') && Math.min(r.width, r.depth) >= 2.4,
    );
    placeFallback('bed', [...bedrooms, ...others], { prop: 'bed', width: 2.0, depth: 1.4, height: 0.6, place: 'wall' });
  }

  {
    // 全体上限で取りこぼした広い部屋にも、身を隠せる高さの小道具を 1 つは置く（大規模マップ対策）
    const fillers = FILLERS[motif.id] ?? [];
    for (const room of rooms) {
      if (fillers.length === 0) break;
      if (room.outdoor || room === toilet || room.id.includes('stair') || room.id.startsWith('core') || /corridor|hall_|genkan/.test(room.id)) continue;
      if (room.width * room.depth < 20) continue;
      if (motif.id === 'university' && universitySpecs(room)?.length === 0) continue;
      const y = room.floorY ?? 0;
      const rect = rectOf(room);
      const hasCover = (): boolean =>
        covers.some((c) => c.prop !== 'lamp' && c.height >= 0.9 && sameFloor(c.y ?? 0, y) && rectsOverlap(xzOf(c), rect));
      for (const spec of fillers) {
        if (hasCover()) break;
        placeSpec(covers, map, room, spec, rng, Infinity);
      }
    }
  }
  if (floors && hall) carveAtrium(rooms, floors, covers, map, hall);
  renumberDuplicateRoomNames(rooms);

  return {
    ...map,
    rooms,
    covers,
    ...(floors ? { floors } : {}),
  };
  } finally {
    activeStageRects = [];
  }
}
