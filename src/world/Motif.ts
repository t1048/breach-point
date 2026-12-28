import type {
  BoxDef,
  GeneratedMapRaw,
  ModularFurnitureDef,
  ModularGeneratorTemplate,
  ModuleCategory,
  MotifId,
  RoomDef,
} from '../core/types';
import { DEDICATED_MOTIF_IDS, LATE_MOTIF_IDS, MOTIF_IDS } from '../core/types';
import type { TextureName } from './Materials';
import { normalizeSeed, Rng } from './generator/Rng';

/** キャンバス塗りと材質の色乗算で共有する面の色。数値は 0xRRGGBB。 */
export interface SurfacePalette {
  id: string;
  wall: number;
  wallAlt: number;
  grout: number;
  tileA: number;
  tileB: number;
  carpetA: number;
  carpetB: number;
  woodA: number;
  woodB: number;
  metalA: number;
  metalB: number;
  marbleA: number;
  marbleVein: number;
  brickA: number;
  brickB: number;
  mortar: number;
  ceiling: number;
  ceilingLine: number;
  linenA: number;
  linenB: number;
  accent: number;
  concrete: number;
  doorA: number;
  doorB: number;
  frame: number;
  wallStyle: 'clinical' | 'plaster' | 'wood' | 'stone' | 'metal';
  ceilingStyle: 'acoustic' | 'wood' | 'coffer' | 'exposed' | 'tile';
  signText: string;
}

export type DecalKind =
  | 'blood'
  | 'dirt'
  | 'scuff'
  | 'poster'
  | 'graffiti'
  | 'hazard'
  | 'medcross'
  | 'vault'
  | 'sign'
  | 'stripe'
  /** 従業員エリアに貼る注意書き（客用の poster / sign の代わり） */
  | 'notice'
  /** ホテル正面の光る看板 */
  | 'hotel_sign'
  /** 従業員エリアの壁の下に貼る黄と黒の帯（横に繰り返す） */
  | 'wall_stripe';

export type RoomRole = 'wet' | 'service' | 'circ' | 'private' | 'work' | 'outdoor' | 'approach' | 'secure' | 'social' | 'stair';

export interface MotifAtmosphere {
  background: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  roomLights: readonly number[];
  roomIntensity: number;
  /** zone === 'staff' の部屋の点光源・拡散板の色（省略時は roomLights） */
  staffLights?: readonly number[];
  /** zone === 'staff' の部屋の照明強度（省略時は roomIntensity * 0.7） */
  staffIntensity?: number;
  exposure: number;
}

export interface MotifDef {
  id: MotifId;
  /** ブリーフィングと HUD に出す日本語名 */
  label: string;
  accentCss: string;
  summaries: readonly string[];
  atmosphere: MotifAtmosphere;
  palette: SurfacePalette;
  /** フルカラーテクスチャは 0xffffff。木・金属は乗算色。 */
  tint: Partial<Record<TextureName, number>>;
  interiorTex: TextureName;
  exteriorTex: TextureName;
  ceilingTex: TextureName;
  roofTex: TextureName;
  groundTex: TextureName;
  stairTex: TextureName;
  floorTex: Record<RoomRole, TextureName>;
  /** 役割別の内壁材（未指定の役割は interiorTex。wet は既定でタイル）。 */
  wallTex?: Partial<Record<RoomRole, TextureName>>;
  /** 地下階（floorY < 0）の内壁材と天井材。未指定は打放しコンクリート。 */
  basementWallTex?: TextureName;
  basementCeilingTex?: TextureName;
  /** zone === 'guest' の部屋に面する内壁材（省略時は interiorTex） */
  guestWallTex?: TextureName;
  /** zone === 'staff' の部屋に面する内壁材（省略時は interiorTex） */
  staffWallTex?: TextureName;
  /** zone === 'staff' の部屋の天井材・直上スラブ下面材（省略時は ceilingTex） */
  staffCeilingTex?: TextureName;
  /** 立入禁止扉のプレート文言（省略時は 'STAFF ONLY'） */
  restrictedSign?: 'CREW ONLY' | 'STAFF ONLY';
  /** 家具の見た目の差し替え（当たりと生成はそのまま） */
  propStyle?: Readonly<Record<string, string>>;
  /** ソファの張り地の色。指定すると木目に見えない織り地で描く */
  upholstery?: number;
  props: { vehicle: TextureName; tall: TextureName; low: TextureName; counter: TextureName; misc: TextureName };
  roomNames: Record<RoomRole, string | readonly [string, ...string[]]>;
  decals: readonly DecalKind[];
  /** モジュールカテゴリの重み倍率。1 が現状。必須室は minCount で残る。 */
  categoryWeight: Partial<Record<ModuleCategory, number>>;
  /** storyProfiles[].id の重み倍率 */
  profileWeight: Record<string, number>;
}

const css = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;

export const MOTIFS: readonly MotifDef[] = [
  {
    id: 'hospital',
    label: '病院',
    accentCss: css(0x3ecf8e),
    summaries: [
      '市立総合病院の立てこもり発生から約1時間が経過。冷たい蛍光灯の病棟廊下を区画ごとに制圧し、各病室と人質を確保せよ。',
      '通報から約1時間、包囲が完了した病院籠城事案。処置室のストレッチャーと緑の誘導ラインに注意し、ナースステーション側から制圧せよ。',
    ],
    atmosphere: {
      background: 0x5c6d7a,
      fog: 0x647582,
      fogNear: 26,
      fogFar: 92,
      hemiSky: 0xb8cad4,
      hemiGround: 0x3a464e,
      hemiIntensity: 0.6,
      sunColor: 0xe4eef4,
      sunIntensity: 1.45,
      roomLights: [0xeef3f6, 0xe2ecf2, 0xeef3f6, 0xe2ecf2],
      roomIntensity: 10.5,
      exposure: 1.06,
    },
    palette: {
      id: 'hospital',
      wall: 0xdde4e0,
      wallAlt: 0xb9d2c7,
      grout: 0x9ec8bc,
      tileA: 0xeaf2ef,
      tileB: 0xcce2db,
      carpetA: 0xc5ddd4,
      carpetB: 0xa9c9be,
      woodA: 0xd7e4df,
      woodB: 0xb7cdc4,
      metalA: 0xe7eef1,
      metalB: 0xb7c6ce,
      marbleA: 0xe6eae9,
      marbleVein: 0x8fbfb0,
      brickA: 0xa8b4b0,
      brickB: 0x8e9c98,
      mortar: 0x7a8480,
      ceiling: 0xe8ecea,
      ceilingLine: 0xc5ddd6,
      linenA: 0xf4fffb,
      linenB: 0xd5eee6,
      accent: 0x1fa971,
      concrete: 0x687076,
      doorA: 0xdce4e0,
      doorB: 0xc2d4cc,
      frame: 0x6e8c84,
      wallStyle: 'clinical',
      ceilingStyle: 'acoustic',
      signText: 'WARD',
    },
    tint: { wood: 0xd5e6df, metal: 0xd5e4ea, fabric: 0xe7f4ef },
    interiorTex: 'panel',
    exteriorTex: 'brick',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'linoleum',
    floorTex: {
      wet: 'tile',
      service: 'linoleum',
      circ: 'linoleum',
      private: 'linoleum',
      work: 'tile',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'tile',
      social: 'tile',
      stair: 'linoleum',
    },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'metal', misc: 'linoleum' },
    roomNames: {
      wet: '処置室',
      service: ['器材庫', 'リネン庫', '配膳室'],
      circ: ['病棟廊下', '東病棟廊下', '西病棟廊下', '連絡通路'],
      private: ['病室', '個室病室', '4床病室', '回復室'],
      work: ['ナースステーション', '診察室', '検査室', '薬局', '医局', 'カンファレンス室'],
      outdoor: '中庭',
      approach: '救急搬入口',
      secure: ['薬品庫', '麻薬保管庫'],
      social: ['待合ホール', '面会ラウンジ', 'リハビリ室'],
      stair: '避難階段',
    },
    decals: ['medcross', 'hazard', 'stripe', 'sign', 'scuff', 'dirt', 'blood'],
    // 室種の比率と階数プロファイルの重みを施設特性に合わせて偏らせる。
    categoryWeight: { living_hub: 0.72, wing_private: 1.45, study_office: 0.9, basement_utility: 1.25, garage: 0.65, corridor: 1.2, courtyard: 0.6, terrace: 0.7 },
    profileWeight: { flat: 0.35, two_story: 1.6, basement: 0.8, three_level: 2.0 },
  },
  {
    id: 'clubhouse',
    label: 'クラブハウス',
    accentCss: css(0xe0a050),
    summaries: [
      '会員制クラブハウスの占拠から約1時間。暗いウッドパネルとカーペットのラウンジを、バーカウンターの死角に注意してクリアせよ。',
      '通報から約1時間、包囲が完了したクラブハウス事案。容疑者が潜む個室と暖色照明の奥を警戒し、確実に制圧せよ。',
    ],
    atmosphere: {
      background: 0x2c1814,
      fog: 0x3a221c,
      fogNear: 10,
      fogFar: 48,
      hemiSky: 0xffc090,
      hemiGround: 0x3a2418,
      hemiIntensity: 0.45,
      sunColor: 0xffb080,
      sunIntensity: 1.15,
      roomLights: [0xffb060, 0xffc888, 0xffb060, 0xffc888],
      roomIntensity: 10,
      exposure: 1.02,
    },
    palette: {
      id: 'clubhouse',
      wall: 0x7a4a30,
      wallAlt: 0x8a5f3c,
      grout: 0x4a3020,
      tileA: 0xc4a070,
      tileB: 0x8d6840,
      carpetA: 0x6a2428,
      carpetB: 0x3e1418,
      woodA: 0xb17341,
      woodB: 0x764627,
      metalA: 0xc4a46a,
      metalB: 0x8a7040,
      marbleA: 0xd8c4a4,
      marbleVein: 0x8a6844,
      brickA: 0x8a4034,
      brickB: 0x5c2a24,
      mortar: 0xc8b8a4,
      ceiling: 0x5c4030,
      ceilingLine: 0x2a1a12,
      linenA: 0x8a3038,
      linenB: 0x5c1c24,
      accent: 0xe0a050,
      concrete: 0x6a6058,
      doorA: 0x8a5a32,
      doorB: 0x5c3a22,
      frame: 0x3a2418,
      wallStyle: 'wood',
      ceilingStyle: 'wood',
      signText: 'BAR',
    },
    tint: { wood: 0xc48848, metal: 0xc4a060, fabric: 0xa84848 },
    interiorTex: 'panel',
    exteriorTex: 'siding',
    ceilingTex: 'ceiling',
    roofTex: 'brick',
    groundTex: 'concrete',
    stairTex: 'wood',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'wood',
      private: 'carpet',
      work: 'wood',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'wood',
      social: 'carpet',
      stair: 'wood',
    },
    props: { vehicle: 'metal', tall: 'wood', low: 'linen', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: 'パウダールーム',
      service: ['バックヤード', '酒庫', '配膳室', '機材室'],
      circ: ['クラブ廊下', 'ラウンジ通路', '奥廊下', '連絡通路'],
      private: ['個室', 'VIPルーム', 'シガールーム', 'カードルーム'],
      work: ['応接室', '支配人室', '事務所', '控室'],
      outdoor: 'テラス',
      approach: 'エントランス前',
      secure: 'ワインセラー',
      social: ['ラウンジ', 'VIPラウンジ', 'ビリヤード室'],
      stair: '主階段',
    },
    decals: ['poster', 'graffiti', 'scuff', 'dirt', 'sign', 'stripe'],
    categoryWeight: { living_hub: 1.55, wing_private: 1.15, study_office: 0.7, basement_utility: 0.75, garage: 0.6, corridor: 1.05, courtyard: 1.25, terrace: 1.3 },
    profileWeight: {},
  },
  {
    id: 'bank',
    label: '銀行',
    accentCss: css(0x8eb4e8),
    summaries: [
      '第一中央銀行の店舗籠城から約1時間が経過。大理石のロビーと窓口カウンターを越え、要所ごとに制圧を進めよ。',
      '通報から約1時間、包囲が完了した銀行強盗の立てこもり。冷たい照明のホールと窓口裏の事務区画を順に隔離せよ。',
    ],
    atmosphere: {
      background: 0x1a2433,
      fog: 0x243044,
      fogNear: 20,
      fogFar: 88,
      hemiSky: 0xd4dcea,
      hemiGround: 0x2a313c,
      hemiIntensity: 0.48,
      sunColor: 0xf2f5ff,
      sunIntensity: 1.9,
      roomLights: [0xfff4e0, 0xe6eef8, 0xfff4e0, 0xe6eef8],
      roomIntensity: 10.5,
      exposure: 1.05,
    },
    palette: {
      id: 'bank',
      wall: 0xd8d4cc,
      wallAlt: 0xbdb9b0,
      grout: 0x9a9890,
      tileA: 0xeeeae2,
      tileB: 0xd0ccc2,
      carpetA: 0x2c3f62,
      carpetB: 0x1a2844,
      woodA: 0x8d7048,
      woodB: 0x5e4830,
      metalA: 0xc5ccd4,
      metalB: 0x8a949e,
      marbleA: 0xe2ded4,
      marbleVein: 0xb7a48a,
      brickA: 0xc8c4bc,
      brickB: 0xa8a49c,
      mortar: 0xe8e6e0,
      ceiling: 0xe9e6de,
      ceilingLine: 0xc8c2b4,
      linenA: 0xd8d4c8,
      linenB: 0xb7b2a4,
      accent: 0x1a3a72,
      concrete: 0xb7bcc4,
      doorA: 0xdedad2,
      doorB: 0xc2beb4,
      frame: 0x8a929c,
      wallStyle: 'stone',
      ceilingStyle: 'coffer',
      signText: 'VAULT',
    },
    tint: { wood: 0xb09060, metal: 0xc8d0d8, fabric: 0xc8c4b8 },
    interiorTex: 'marble',
    exteriorTex: 'marble',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'marble',
    floorTex: {
      wet: 'marble',
      service: 'concrete',
      circ: 'marble',
      private: 'carpet',
      work: 'marble',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'marble',
      stair: 'marble',
    },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'marble', misc: 'wood' },
    roomNames: {
      wet: '化粧室',
      service: ['後方事務', '現金精査室', '書庫', '警備室'],
      circ: ['銀行ホール', '行員通路', '北側通路', '南側通路'],
      private: ['役員室', '支店長室', 'VIP相談室'],
      work: ['窓口', '融資相談室', '渉外課', '為替課'],
      outdoor: '中庭',
      approach: '正面アプローチ',
      secure: ['金庫室', '貸金庫室'],
      social: ['ロビー', '待合コーナー', '相談ロビー'],
      stair: '主階段',
    },
    decals: ['vault', 'sign', 'stripe', 'scuff', 'dirt', 'hazard'],
    categoryWeight: { living_hub: 1.2, wing_private: 0.65, study_office: 1.55, basement_utility: 1.45, garage: 0.65, corridor: 1.2, courtyard: 0.8, terrace: 0.65 },
    profileWeight: { flat: 0.6, two_story: 0.8, basement: 2.2, three_level: 1.6 },
  },
  {
    id: 'downtown',
    label: '市街地ビル',
    accentCss: css(0xe8cf8a),
    summaries: [
      '繁華街のレンガ造りビル「メリディアン信託」の籠城から約1時間が経過。通りは封鎖済み。1階の店舗窓口から上階のテナントまで、階ごとに制圧を進めよ。',
      '通報から約1時間、夜の市街地で武装グループが雑居ビルに立てこもったまま。ショーウィンドウ越しの射線と上階の窓に注意し、段階的に突入せよ。',
    ],
    atmosphere: {
      // タイトル画面と同じ夜の市街地（月明かりと街の照り返し）
      background: 0x0b1220,
      fog: 0x121c2c,
      fogNear: 22,
      fogFar: 90,
      hemiSky: 0x5a74a0,
      hemiGround: 0x1a1612,
      hemiIntensity: 0.55,
      sunColor: 0x9db8e8,
      sunIntensity: 0.9,
      roomLights: [0xffb870, 0xffd9a8, 0xe6eef8, 0xffc98a],
      roomIntensity: 11,
      exposure: 1.1,
    },
    palette: {
      id: 'downtown',
      wall: 0xcfc4b4,
      wallAlt: 0xb4a894,
      grout: 0x9a9890,
      tileA: 0xeeeae2,
      tileB: 0xd0ccc2,
      carpetA: 0x2c3f62,
      carpetB: 0x1a2844,
      woodA: 0x8d7048,
      woodB: 0x5e4830,
      metalA: 0xc5ccd4,
      metalB: 0x8a949e,
      marbleA: 0xe2ded4,
      marbleVein: 0xb7a48a,
      brickA: 0x8a5a48,
      brickB: 0x6c4636,
      mortar: 0x9a8c82,
      ceiling: 0xe9e6de,
      ceilingLine: 0xc8c2b4,
      linenA: 0xd8d4c8,
      linenB: 0xb7b2a4,
      accent: 0xc8a24a,
      concrete: 0x6a6e74,
      doorA: 0xdedad2,
      doorB: 0xc2beb4,
      frame: 0x8a929c,
      wallStyle: 'plaster',
      ceilingStyle: 'acoustic',
      signText: 'MERIDIAN TRUST',
    },
    tint: { wood: 0xb09060, metal: 0xc8d0d8, fabric: 0xc8c4b8 },
    interiorTex: 'plaster',
    exteriorTex: 'brick',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'concrete',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'linoleum',
      private: 'carpet',
      work: 'carpet',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'marble',
      stair: 'concrete',
    },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'marble', misc: 'wood' },
    roomNames: {
      wet: '化粧室',
      service: ['管理人室', '倉庫', '機械室', '後方事務'],
      circ: ['エレベーターホール', '共用廊下', '北側通路', '南側通路'],
      private: ['テナント事務所', '応接室', '住居'],
      work: ['窓口', '融資相談室', '貸事務所', '法律事務所'],
      outdoor: '裏通り',
      approach: '歩道',
      secure: ['金庫室', '貸金庫室'],
      social: ['店舗ロビー', '待合コーナー', '1階店舗'],
      stair: '内階段',
    },
    decals: ['sign', 'vault', 'scuff', 'dirt', 'stripe', 'blood'],
    categoryWeight: { living_hub: 1.2, wing_private: 0.65, study_office: 1.55, basement_utility: 1.45, garage: 0.65, corridor: 1.2, courtyard: 0.8, terrace: 0.65 },
    // タイトル画面のように通りから上階の窓が見える建物が中心（地上 1 層だけの平屋・地下のみは稀）
    profileWeight: { flat: 0.1, two_story: 3.0, basement: 0.15, three_level: 3.0 },
  },
  {
    id: 'office',
    label: 'オフィス',
    accentCss: css(0x7ec8e8),
    summaries: [
      'テナントオフィスの籠城発生から約1時間が経過。蛍光灯の執務フロアと会議室を順にクリアし、死角を潰して制圧せよ。',
      '通報から約1時間、包囲が完了したオフィス立てこもり。カーペットの執務室と長廊下・デスクの陰に潜む容疑者を警戒し、人質を救出せよ。',
    ],
    atmosphere: {
      background: 0x8ea6ba,
      fog: 0x9eb4c6,
      fogNear: 18,
      fogFar: 78,
      hemiSky: 0xe8eef6,
      hemiGround: 0x6a7684,
      hemiIntensity: 0.58,
      sunColor: 0xfff2e2,
      sunIntensity: 2.05,
      roomLights: [0xf4f7ff, 0xe8f0ff, 0xf4f7ff, 0xe8f0ff],
      roomIntensity: 10.5,
      exposure: 1.05,
    },
    palette: {
      id: 'office',
      wall: 0xd3d8de,
      wallAlt: 0xb3bdc8,
      grout: 0x9aa6b4,
      tileA: 0xe8eef2,
      tileB: 0xc9d3dc,
      carpetA: 0x4a6278,
      carpetB: 0x314556,
      woodA: 0xb08960,
      woodB: 0x7a5a38,
      metalA: 0xd5dbe2,
      metalB: 0xa8b2bc,
      marbleA: 0xe8eaee,
      marbleVein: 0x98a8b8,
      brickA: 0xd0d4da,
      brickB: 0xb0b6be,
      mortar: 0xe8eaee,
      ceiling: 0xe4e8ec,
      ceilingLine: 0xb7c2cc,
      linenA: 0xd5dde6,
      linenB: 0xb7c4d0,
      accent: 0x2f6f9a,
      concrete: 0xc5ccd2,
      doorA: 0xf2f4f6,
      doorB: 0xd5dbe2,
      frame: 0x8aa0b4,
      wallStyle: 'plaster',
      ceilingStyle: 'tile',
      signText: 'OFFICE',
    },
    tint: { wood: 0xc4a070, metal: 0xc8d2dc, fabric: 0xc5d0dc },
    interiorTex: 'panel',
    exteriorTex: 'concrete',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'tile',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'carpet',
      private: 'carpet',
      work: 'carpet',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'carpet',
      social: 'carpet',
      stair: 'tile',
    },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: '洗面',
      service: ['サーバ室', '印刷室', '給湯室', '倉庫室'],
      circ: ['オフィス廊下', '北廊下', '南廊下', '連絡通路'],
      private: ['役員室', '部長室', '応接個室'],
      work: ['執務室', '営業部', '企画部', '開発室', '経理部'],
      outdoor: '中庭',
      approach: '正面アプローチ',
      secure: ['資料庫', '機密書庫'],
      social: ['ミーティング', '会議室', '応接室'],
      stair: '非常階段',
    },
    decals: ['poster', 'sign', 'scuff', 'dirt', 'stripe', 'graffiti'],
    categoryWeight: { living_hub: 0.8, wing_private: 0.6, study_office: 1.6, basement_utility: 0.9, garage: 0.6, corridor: 1.35, courtyard: 0.7, terrace: 0.85 },
    profileWeight: { flat: 0.35, two_story: 1.8, basement: 0.6, three_level: 1.8 },
  },
  {
    id: 'warehouse',
    label: '倉庫',
    accentCss: css(0xe0b43a),
    summaries: [
      '港湾倉庫での立てこもりから約1時間。むき出しのコンクリートと危険物の黄黒ラインを目印に、荷捌きから保管区画へ押し込め。',
      '通報から約1時間、包囲が完了した物流倉庫事案。高い金属ラックとコンテナの陰に警戒し、各区画を制圧せよ。',
    ],
    atmosphere: {
      background: 0x6a6258,
      fog: 0x7a7268,
      fogNear: 12,
      fogFar: 55,
      hemiSky: 0xd8d0c4,
      hemiGround: 0x4a4038,
      hemiIntensity: 0.5,
      sunColor: 0xffe0b0,
      sunIntensity: 2.55,
      roomLights: [0xffc090, 0xe8d8c0, 0xffc090],
      roomIntensity: 9,
      exposure: 1.03,
    },
    palette: {
      id: 'warehouse',
      wall: 0x8a9094,
      wallAlt: 0x5c6468,
      grout: 0x3a4044,
      tileA: 0xb7bcc0,
      tileB: 0x8a9094,
      carpetA: 0x6a645c,
      carpetB: 0x4a453e,
      woodA: 0x8a6844,
      woodB: 0x5c4028,
      metalA: 0xb7bcc0,
      metalB: 0x6a7074,
      marbleA: 0xc8ccc8,
      marbleVein: 0x6a7070,
      brickA: 0x8a5848,
      brickB: 0x5c3830,
      mortar: 0xa8a49c,
      ceiling: 0x5c6266,
      ceilingLine: 0x2a3034,
      linenA: 0xc8b89a,
      linenB: 0x8a7860,
      accent: 0xe0b43a,
      concrete: 0x8a8680,
      doorA: 0x9aa0a4,
      doorB: 0x6a7074,
      frame: 0x3e4448,
      wallStyle: 'metal',
      ceilingStyle: 'exposed',
      signText: 'DOCK',
    },
    tint: { wood: 0xa07848, metal: 0xb0b6ba, fabric: 0xc8b898 },
    interiorTex: 'concrete',
    exteriorTex: 'corrugated',
    ceilingTex: 'ceiling',
    roofTex: 'corrugated',
    groundTex: 'concrete',
    stairTex: 'metal',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'concrete',
      private: 'linoleum',
      work: 'concrete',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'concrete',
      stair: 'metal',
    },
    props: { vehicle: 'metal', tall: 'metal', low: 'wood', counter: 'metal', misc: 'concrete' },
    roomNames: {
      wet: '洗面',
      service: ['保管区画', '資材置場', '梱包室', '仕分け区画'],
      circ: ['通路', '搬入通路', '主通路', '連絡通路'],
      private: ['休憩室', '更衣室', '仮眠室'],
      work: ['現場事務所', '管理室', '配車室', '検品室'],
      outdoor: 'ヤード',
      approach: '搬入ヤード',
      secure: ['危険物庫', '保税倉庫'],
      social: ['荷捌き', '出荷エリア', '仮置き場'],
      stair: '鉄階段',
    },
    decals: ['hazard', 'stripe', 'dirt', 'scuff', 'sign', 'graffiti', 'blood'],
    categoryWeight: { living_hub: 0.55, wing_private: 0.5, study_office: 0.65, basement_utility: 1.5, garage: 1.55, corridor: 1.1, courtyard: 1.1, terrace: 0.6 },
    profileWeight: { flat: 3.0, two_story: 0.35, basement: 0.6, three_level: 0.25 },
  },
  {
    id: 'embassy',
    label: '大使館',
    accentCss: css(0xc8a45c),
    summaries: [
      '在外大使館の占拠から約1時間。正面ロータリーから保安検査ロビーと館内大廊下を制圧し、館内の職員を保護せよ。',
      '通報から約1時間、包囲が完了した大使館複合施設事案。レセプションホールと領事窓口の死角、執務区画を警戒して進め。',
    ],
    atmosphere: {
      background: 0x465262,
      fog: 0x4f5c6d,
      fogNear: 24,
      fogFar: 92,
      hemiSky: 0xc4cdd8,
      hemiGround: 0x343840,
      hemiIntensity: 0.54,
      sunColor: 0xeadcc8,
      sunIntensity: 1.55,
      roomLights: [0xf5ead6, 0xe4ecf6, 0xf5ead6, 0xe4ecf6],
      roomIntensity: 10.2,
      exposure: 1.04,
    },
    palette: {
      id: 'embassy',
      wall: 0xc6bfb2,
      wallAlt: 0xb0a798,
      grout: 0x948c7e,
      tileA: 0xd2cbc0,
      tileB: 0xbdb5a8,
      carpetA: 0x384358,
      carpetB: 0x4a2c34,
      woodA: 0x78563c,
      woodB: 0x583e2b,
      metalA: 0xb8b2a6,
      metalB: 0x7d786e,
      marbleA: 0xcfc8bc,
      marbleVein: 0x9c9282,
      brickA: 0x9c9589,
      brickB: 0x878075,
      mortar: 0x756f66,
      ceiling: 0xd6d0c6,
      ceilingLine: 0xb2aa9c,
      linenA: 0xc8c0b4,
      linenB: 0xa69d90,
      accent: 0x866b43,
      concrete: 0x6c7075,
      doorA: 0x6e4e36,
      doorB: 0x543b28,
      frame: 0x3e2c1f,
      wallStyle: 'stone',
      ceilingStyle: 'coffer',
      signText: 'EMBASSY',
    },
    tint: { wood: 0x8c6848, metal: 0xc2bcb0, fabric: 0x7a3b42 },
    interiorTex: 'panel',
    exteriorTex: 'brick',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'marble',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'marble',
      private: 'carpet',
      work: 'carpet',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'wood',
      stair: 'marble',
    },
    props: { vehicle: 'metal', tall: 'wood', low: 'linen', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: '化粧室',
      service: ['暗号通信室', '警備指令室', '設備管理室', '公用車庫'],
      circ: ['館内大廊下', '東ウイング廊下', '西ウイング廊下', '連絡回廊'],
      private: ['大使執務室', '公使室', '参事官室'],
      work: ['外交会議室', '政務部', '経済部', '広報文化部', '総務部', '査証審査室'],
      outdoor: '中庭',
      approach: '正面ロータリー',
      secure: ['機密保管庫', '公文書庫'],
      social: ['領事窓口', '待合ラウンジ', '応接広間'],
      stair: '館内階段',
    },
    decals: ['sign', 'vault', 'stripe', 'scuff', 'dirt'],
    categoryWeight: { living_hub: 1.35, wing_private: 0.85, study_office: 1.5, basement_utility: 1.35, garage: 0.75, corridor: 1.35, courtyard: 1.3, terrace: 0.95 },
    profileWeight: { flat: 0.4, two_story: 1.5, basement: 1.0, three_level: 1.8 },
  },
  {
    // 質素な一般住宅（漆喰＋木の床）。部屋名・材質・家具は生成器の自然な構成をそのまま活かす。
    id: 'residence',
    label: '民家',
    accentCss: css(0xc8c0b0),
    summaries: [
      '郊外の民家で籠城発生から約1時間が経過。漆喰の壁と木の床の住宅を、玄関から各室へ順にクリアリングせよ。',
      '通報から約1時間、包囲が完了した一般住宅事案。廊下やリビング、寝室の家具の死角に注意しながら制圧せよ。',
    ],
    atmosphere: {
      background: 0x3a4656,
      fog: 0x3a4656,
      fogNear: 30,
      fogFar: 100,
      hemiSky: 0xb8c6dc,
      hemiGround: 0x2a2620,
      hemiIntensity: 0.5,
      sunColor: 0xffe6c4,
      sunIntensity: 2.4,
      roomLights: [0xffd9a8, 0xffe6c4, 0xe6eef8],
      roomIntensity: 10,
      exposure: 1.05,
    },
    palette: {
      id: 'residence',
      wall: 0xc8c0b0,
      wallAlt: 0xb8b0a0,
      grout: 0xa8a298,
      tileA: 0xd7d2c6,
      tileB: 0xc9c3b4,
      carpetA: 0x6a3a3a,
      carpetB: 0x4a2828,
      woodA: 0x8a6844,
      woodB: 0x7a5230,
      metalA: 0xb0b6bb,
      metalB: 0x5c6368,
      marbleA: 0xe8e4dc,
      marbleVein: 0xb0a898,
      brickA: 0xa35242,
      brickB: 0x8a4034,
      mortar: 0x6d5a52,
      ceiling: 0xd5d0c6,
      ceilingLine: 0xb8b2a6,
      linenA: 0xd8d2c4,
      linenB: 0xb8b0a0,
      accent: 0x8a7048,
      concrete: 0x555c64,
      doorA: 0x7c5536,
      doorB: 0x69462b,
      frame: 0x3d2a1c,
      wallStyle: 'plaster',
      ceilingStyle: 'acoustic',
      signText: '',
    },
    tint: { wood: 0x8a6844, metal: 0xffffff, fabric: 0xffffff },
    interiorTex: 'plaster',
    exteriorTex: 'plaster',
    ceilingTex: 'plaster',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'wood',
    floorTex: {
      wet: 'tile',
      service: 'wood',
      circ: 'wood',
      private: 'wood',
      work: 'wood',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'wood',
      social: 'wood',
      stair: 'wood',
    },
    props: { vehicle: 'metal', tall: 'wood', low: 'wood', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: '浴室',
      service: 'キッチン',
      circ: '廊下',
      private: '寝室',
      work: '書斎',
      outdoor: '前庭',
      approach: '前庭',
      secure: '物置',
      social: 'リビング',
      stair: '階段',
    },
    decals: [],
    categoryWeight: {},
    profileWeight: {},
  },
  {
    id: 'japanese_house',
    label: '和風民家',
    accentCss: css(0xc4783a),
    summaries: [
      '住宅街の和風民家で立てこもりから約1時間。漆喰の壁と畳の座敷を目印に、台所から寝室へ押し込め。',
      '通報から約1時間、包囲が完了した和風民家事案。続き間の座敷と風呂場の死角に警戒し、各室を制圧せよ。',
    ],
    atmosphere: {
      background: 0xb7c0c8,
      fog: 0xc8beb0,
      fogNear: 18,
      fogFar: 72,
      hemiSky: 0xb8c6dc,
      hemiGround: 0x2a2620,
      hemiIntensity: 0.5,
      sunColor: 0xffe6c4,
      sunIntensity: 2.2,
      roomLights: [0xffd9a8, 0xffe6c4, 0xffd9a8, 0xffe6c4],
      roomIntensity: 9,
      exposure: 1.05,
    },
    palette: {
      id: 'japanese_house',
      wall: 0xddd2bd,
      wallAlt: 0xc9b99c,
      grout: 0xa89880,
      tileA: 0xd7d2c6,
      tileB: 0xc9c3b4,
      carpetA: 0x6a8f4a,
      carpetB: 0x4f6d36,
      woodA: 0xc4a574,
      woodB: 0x8b5a2b,
      metalA: 0xc8c4bc,
      metalB: 0x6a6460,
      marbleA: 0xe6e0d4,
      marbleVein: 0xb0a898,
      brickA: 0x4a4038,
      brickB: 0x322c28,
      mortar: 0x2a2622,
      ceiling: 0xd5d0c6,
      ceilingLine: 0xb8b2a6,
      linenA: 0xe6dcc8,
      linenB: 0xc4b496,
      accent: 0x6b4a2a,
      concrete: 0x6a6e72,
      doorA: 0x8b5a2b,
      doorB: 0x6e4524,
      frame: 0x3d2a1c,
      wallStyle: 'plaster',
      ceilingStyle: 'wood',
      signText: '和風民家',
    },
    tint: { wood: 0xffffff, metal: 0xc8c0b4, fabric: 0xc4a882 },
    interiorTex: 'plaster',
    exteriorTex: 'siding',
    ceilingTex: 'ceiling',
    roofTex: 'brick',
    groundTex: 'concrete',
    stairTex: 'wood',
    floorTex: {
      wet: 'tile',
      service: 'wood',
      circ: 'wood',
      private: 'tatami',
      work: 'wood',
      outdoor: 'wood',
      approach: 'concrete',
      secure: 'wood',
      social: 'tatami',
      stair: 'wood',
    },
    props: { vehicle: 'metal', tall: 'wood', low: 'wood', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: '浴室',
      service: ['台所', '勝手口', '物置部屋'],
      circ: ['廊下', '広縁', '渡り廊下', '中廊下'],
      private: ['寝室', '和室', '離れ', '客間'],
      work: ['書斎', '仏間', '茶室'],
      outdoor: '縁側',
      approach: '門前アプローチ',
      secure: '納戸',
      social: ['座敷', '居間', '茶の間'],
      stair: '階段',
    },
    decals: ['dirt', 'scuff'],
    categoryWeight: { living_hub: 1.2, wing_private: 1.15, study_office: 0.9, basement_utility: 0.85, garage: 0.8, corridor: 1.05, courtyard: 0.9, terrace: 1.15 },
    profileWeight: {},
  },
  {
    id: 'air_force_one',
    label: '大統領専用機',
    accentCss: css(0x5b8fd6),
    summaries: [
      '駐機場でのハイジャック立てこもりから約1時間が経過した大統領専用機。タラップから機内へ突入し、狭い機内通路と各区画を確実にクリアリングして搭乗者を救出せよ。',
      '通報から約1時間、駐機場ごと包囲された大統領専用機。各デッキの死角に注意し、執務区画を含む機内の人質を全員確保せよ。',
    ],
    atmosphere: {
      background: 0x47566b,
      fog: 0x52627a,
      fogNear: 30,
      fogFar: 120,
      hemiSky: 0xc8d4e4,
      hemiGround: 0x3a3f46,
      hemiIntensity: 0.55,
      sunColor: 0xffd8b0,
      sunIntensity: 1.9,
      roomLights: [0xfff1dc, 0xf4f0e8, 0xfff1dc, 0xeef2f8],
      roomIntensity: 10,
      exposure: 1.05,
    },
    palette: {
      id: 'air_force_one',
      wall: 0xe2dccd,
      wallAlt: 0xcfc6b3,
      grout: 0xb4ab98,
      tileA: 0xe6e4de,
      tileB: 0xcbc7be,
      carpetA: 0x2c4a7a,
      carpetB: 0x1f3760,
      woodA: 0x9a6b42,
      woodB: 0x6e4a2c,
      metalA: 0xe9edf2,
      metalB: 0xa9b3be,
      marbleA: 0xe4e2dc,
      marbleVein: 0xa8a49c,
      brickA: 0xc8c8cc,
      brickB: 0xa4a8b0,
      mortar: 0xb8bcc2,
      ceiling: 0xe8e5dc,
      ceilingLine: 0xc8c2b4,
      linenA: 0xdfd9cc,
      linenB: 0xbab2a4,
      accent: 0x2b5797,
      concrete: 0x6e737b,
      doorA: 0xdad5c8,
      doorB: 0xc2bcb0,
      frame: 0x6e7782,
      wallStyle: 'plaster',
      ceilingStyle: 'acoustic',
      signText: 'VIP-01',
    },
    tint: { wood: 0x9a6b42, metal: 0xe9edf2, fabric: 0x3d5a8a },
    interiorTex: 'panel',
    exteriorTex: 'metal',
    ceilingTex: 'ceiling',
    roofTex: 'metal',
    groundTex: 'concrete',
    stairTex: 'metal',
    floorTex: {
      wet: 'tile',
      service: 'linoleum',
      circ: 'carpet',
      private: 'carpet',
      work: 'carpet',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'metal',
      social: 'carpet',
      stair: 'carpet',
    },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: '化粧室',
      service: 'ギャレー',
      circ: '機内通路',
      private: '大統領私室',
      work: '執務室',
      outdoor: '駐機場',
      approach: '駐機場エプロン',
      secure: '武器保管庫',
      social: '会議室',
      stair: '機内階段',
    },
    decals: ['sign', 'stripe', 'scuff', 'dirt'],
    categoryWeight: {},
    profileWeight: {},
  },
  {
    // 深夜営業のレストラン。明るい客席ブースと、冷たいステンレスの厨房・保冷庫の対比。
    id: 'diner',
    label: 'レストラン',
    accentCss: css(0xd8584a),
    summaries: [
      '深夜営業のレストランで立てこもりが始まってから約1時間が経過。客席ブースの陰と奥の厨房・保冷庫を順にクリアリングし、取り残された従業員と客を確保せよ。',
      '通報から約1時間、包囲が完了したレストラン籠城事案。背の高いボックス席越しの視線と、ステンレス調理台が並ぶ厨房の死角に警戒して制圧せよ。',
    ],
    atmosphere: {
      background: 0x232a3a,
      fog: 0x2c3446,
      fogNear: 22,
      fogFar: 84,
      hemiSky: 0xc8cede,
      hemiGround: 0x3a3028,
      hemiIntensity: 0.52,
      sunColor: 0xc8d4f0,
      sunIntensity: 1.2,
      roomLights: [0xffe2b8, 0xf2f0ea, 0xffe2b8, 0xf2f0ea],
      roomIntensity: 10,
      exposure: 1.04,
    },
    palette: {
      id: 'diner',
      wall: 0xc6beb2,
      wallAlt: 0xb4a48e,
      grout: 0x8e8478,
      tileA: 0xc8c2b6,
      tileB: 0x5c5650,
      carpetA: 0x8a3a34,
      carpetB: 0x6a2a28,
      woodA: 0xa87a50,
      woodB: 0x7a5434,
      metalA: 0xc4c8cc,
      metalB: 0x8c9298,
      marbleA: 0xd8d2c6,
      marbleVein: 0xa89c88,
      brickA: 0x8e4a3c,
      brickB: 0x6e3a30,
      mortar: 0xa49c90,
      ceiling: 0xd4cec2,
      ceilingLine: 0xb4ac9e,
      linenA: 0xa8443c,
      linenB: 0x7e2e2a,
      accent: 0xc8443a,
      concrete: 0x76726c,
      doorA: 0xb8bcc0,
      doorB: 0x949a9e,
      frame: 0x5a5e62,
      wallStyle: 'plaster',
      ceilingStyle: 'acoustic',
      signText: 'DINER',
    },
    tint: { wood: 0xb08858, metal: 0xc8ccd0, fabric: 0xa84840 },
    interiorTex: 'plaster',
    exteriorTex: 'brick',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'tile',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'linoleum',
      private: 'linoleum',
      work: 'tile',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'tile',
      stair: 'tile',
    },
    wallTex: { secure: 'metal' },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'metal', misc: 'wood' },
    roomNames: {
      wet: '洗い場',
      service: ['厨房', 'パントリー', '食材庫', '食器室'],
      circ: ['従業員通路', '配膳通路', '裏通路'],
      private: ['店長室', '更衣室', '控室'],
      work: ['仕込み場', '事務コーナー', '休憩スペース'],
      outdoor: 'テラス席',
      approach: '店前駐車場',
      secure: '保冷庫',
      social: ['客席フロア', 'ボックス席エリア', 'カウンター席'],
      stair: '従業員階段',
    },
    decals: ['poster', 'sign', 'scuff', 'dirt', 'stripe'],
    categoryWeight: { living_hub: 1.55, wing_private: 0.7, study_office: 0.75, basement_utility: 1.3, garage: 0.7, corridor: 0.95, courtyard: 0.9, terrace: 1.15 },
    profileWeight: { flat: 3.0, two_story: 0.5, basement: 0.5, three_level: 0.2 },
  },
  {
    // 郊外の企業データセンター。背の高いサーバーラック列が視線を細かく分断する。
    id: 'datacenter',
    label: 'データセンター',
    accentCss: css(0x4ac0d0),
    summaries: [
      '郊外のデータセンター占拠から約1時間が経過。非常電源で動き続けるサーバー室の、ラック列が作る細い通路を一本ずつクリアリングして職員を救出せよ。',
      '通報から約1時間、包囲が完了したデータセンター籠城事案。背の高いサーバーラックの端と監視室・電源室の死角に警戒し、区画ごとに制圧せよ。',
    ],
    atmosphere: {
      background: 0x2a323c,
      fog: 0x323c48,
      fogNear: 16,
      fogFar: 70,
      hemiSky: 0xbcc8d6,
      hemiGround: 0x30363e,
      hemiIntensity: 0.5,
      sunColor: 0xdce6f2,
      sunIntensity: 1.5,
      roomLights: [0xe6f0ff, 0xd8e8f4, 0xe6f0ff, 0xd8e8f4],
      roomIntensity: 9.2,
      exposure: 1.03,
    },
    palette: {
      id: 'datacenter',
      wall: 0x9ba2aa,
      wallAlt: 0x7e868e,
      grout: 0x5e666e,
      tileA: 0x98a0a8,
      tileB: 0x80888f,
      carpetA: 0x46505a,
      carpetB: 0x343c46,
      woodA: 0x8a7258,
      woodB: 0x5e4c3a,
      metalA: 0xaeb4ba,
      metalB: 0x6a7278,
      marbleA: 0xbcc2c8,
      marbleVein: 0x7e8890,
      brickA: 0x8a8e92,
      brickB: 0x6e7276,
      mortar: 0xa4a8ac,
      ceiling: 0x8e969e,
      ceilingLine: 0x5a626a,
      linenA: 0x8e98a2,
      linenB: 0x6a747e,
      accent: 0x2a9aae,
      concrete: 0x74787c,
      doorA: 0x9aa2aa,
      doorB: 0x7a828a,
      frame: 0x4a5258,
      wallStyle: 'metal',
      ceilingStyle: 'exposed',
      signText: 'SERVER',
    },
    tint: { wood: 0x9a8468, metal: 0xb4bac0, fabric: 0x7a8694 },
    interiorTex: 'panel',
    exteriorTex: 'concrete',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'metal',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'linoleum',
      private: 'carpet',
      work: 'tile',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'tile',
      stair: 'metal',
    },
    wallTex: { service: 'concrete', secure: 'concrete' },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'metal', misc: 'metal' },
    roomNames: {
      wet: '洗面',
      service: ['冷却機械室', '空調室', '蓄電池室', '搬入前室'],
      circ: ['セキュリティ通路', '管理通路', 'ケーブル通路', '連絡通路'],
      private: ['監視室', '運用制御室', '当直室'],
      work: ['ラック区画', 'ストレージ区画', 'ネットワーク区画', 'パッチ室', '検証室'],
      outdoor: '搬入ヤード',
      approach: '正面ゲート',
      secure: ['電源室', '非常発電室'],
      social: ['サーバー室', 'コロケーション室', 'ケージ区画'],
      stair: '非常階段',
    },
    decals: ['hazard', 'stripe', 'sign', 'scuff', 'dirt'],
    categoryWeight: { living_hub: 1.1, wing_private: 0.6, study_office: 1.45, basement_utility: 1.5, garage: 0.8, corridor: 1.35, courtyard: 0.7, terrace: 0.6 },
    profileWeight: { flat: 0.5, two_story: 0.6, basement: 2.4, three_level: 1.4 },
  },  {
    // ロードサイドのモーテル。廊下沿いに均一な客室が並び、一室ずつの連続ブリーチが主戦場になる。
    id: 'motel',
    label: 'モーテル',
    accentCss: css(0xe08a3a),
    summaries: [
      '幹線道路沿いのモーテルに容疑者らが立てこもってから約1時間が経過。廊下に並ぶ客室を一室ずつ確実に制圧し、取り残された宿泊客と従業員を確保せよ。',
      '通報から約1時間、封鎖が完了したモーテル籠城事案。同じ造りの客室が続く廊下で、角部屋からの飛び出しとフロント周りの死角に警戒せよ。',
    ],
    atmosphere: {
      background: 0x2a2230,
      fog: 0x342a38,
      fogNear: 18,
      fogFar: 76,
      hemiSky: 0xe0c8b0,
      hemiGround: 0x3a3026,
      hemiIntensity: 0.5,
      sunColor: 0xf0c890,
      sunIntensity: 1.2,
      roomLights: [0xffd8a0, 0xffe4b8, 0xffd8a0, 0xf2e6d2],
      roomIntensity: 9.4,
      exposure: 1.03,
    },
    palette: {
      id: 'motel',
      wall: 0xbeb7a8,
      wallAlt: 0xa8a290,
      grout: 0x8a8476,
      tileA: 0xd4d0c4,
      tileB: 0x9aa098,
      carpetA: 0x6a5a44,
      carpetB: 0x4e6046,
      woodA: 0x9a7048,
      woodB: 0x6a4a30,
      metalA: 0xb8bcc0,
      metalB: 0x8a8e92,
      marbleA: 0xd2ccbc,
      marbleVein: 0x9a907c,
      brickA: 0x9a6a4a,
      brickB: 0x7a5038,
      mortar: 0xb4aa98,
      ceiling: 0xdcd6c8,
      ceilingLine: 0xb8b0a0,
      linenA: 0xe8e2d2,
      linenB: 0xc8bea8,
      accent: 0xd8782a,
      concrete: 0x7a766e,
      doorA: 0x8a6a48,
      doorB: 0x6e5236,
      frame: 0x5a5048,
      wallStyle: 'plaster',
      ceilingStyle: 'acoustic',
      signText: 'MOTEL',
    },
    tint: { wood: 0xa07a52, metal: 0xc0c4c8, fabric: 0x8a6a48 },
    interiorTex: 'plaster',
    exteriorTex: 'siding',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'carpet',
    floorTex: {
      wet: 'tile',
      service: 'linoleum',
      circ: 'carpet',
      private: 'carpet',
      work: 'linoleum',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'carpet',
      stair: 'carpet',
    },
    props: { vehicle: 'metal', tall: 'wood', low: 'linen', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: '客室バスルーム',
      service: ['リネン室', 'ランドリー室', '清掃用具室', '機械室'],
      circ: ['客室廊下', '東廊下', '西廊下', '連絡通路'],
      private: ['客室', 'ツインルーム', '角部屋', 'シングルルーム'],
      work: ['フロント事務室', '管理室', '会計室'],
      outdoor: '中庭駐車場',
      approach: 'モーテル前駐車場',
      secure: '備品庫',
      social: ['ゲストルーム', '談話コーナー', 'ロビーラウンジ'],
      stair: '客室階段',
    },
    decals: ['sign', 'poster', 'scuff', 'dirt', 'blood'],
    categoryWeight: { living_hub: 0.85, wing_private: 1.65, study_office: 0.8, basement_utility: 0.9, garage: 0.8, corridor: 1.45, courtyard: 1.0, terrace: 0.9 },
    profileWeight: {},
  },
  {
    // 閉館後の美術館。白壁の開けたギャラリーに展示ケースと仮設壁が点在し、奥に薄暗い収蔵庫。
    id: 'museum',
    label: '美術館',
    accentCss: css(0xc8b070),
    summaries: [
      '閉館後の美術館に容疑者らが立てこもり、包囲から約1時間が経過。展示ケースと仮設壁が点在する開けたギャラリーを遮蔽物伝いに進み、奥の収蔵区画まで制圧せよ。',
      '通報から約1時間、包囲が完了した美術館事案。見通しの良い展示室の遠い射線と、仮設壁の裏・収蔵庫の暗がりに警戒して人質を確保せよ。',
    ],
    atmosphere: {
      background: 0x30343a,
      fog: 0x3a3e44,
      fogNear: 24,
      fogFar: 96,
      hemiSky: 0xdcdcd8,
      hemiGround: 0x3a3a38,
      hemiIntensity: 0.55,
      sunColor: 0xeeeae2,
      sunIntensity: 1.4,
      roomLights: [0xf4f2ec, 0xfff4e2, 0xf4f2ec, 0xfff4e2],
      roomIntensity: 9.8,
      exposure: 1.04,
    },
    palette: {
      id: 'museum',
      wall: 0xcfceca,
      wallAlt: 0xb8b6b0,
      grout: 0x9a9892,
      tileA: 0xd6d4ce,
      tileB: 0xb4b2ac,
      carpetA: 0x5a5856,
      carpetB: 0x44423f,
      woodA: 0xa88a62,
      woodB: 0x7a6244,
      metalA: 0xb8babc,
      metalB: 0x7e8284,
      marbleA: 0xdcdad4,
      marbleVein: 0xa8a49a,
      brickA: 0xb8b2a6,
      brickB: 0x9a9488,
      mortar: 0xc8c4bc,
      ceiling: 0xe4e2dc,
      ceilingLine: 0xc0bcb4,
      linenA: 0xe4e0d8,
      linenB: 0xc4c0b6,
      accent: 0xb89858,
      concrete: 0x86888a,
      doorA: 0xc8c6c0,
      doorB: 0xa8a6a0,
      frame: 0x6a6c6e,
      wallStyle: 'plaster',
      ceilingStyle: 'coffer',
      signText: 'MUSEUM',
    },
    tint: { wood: 0xa88a62, metal: 0xc0c2c4, fabric: 0x6a5a4a },
    interiorTex: 'plaster',
    exteriorTex: 'marble',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'marble',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'marble',
      private: 'wood',
      work: 'concrete',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'marble',
      stair: 'marble',
    },
    wallTex: { secure: 'concrete', service: 'concrete' },
    props: { vehicle: 'metal', tall: 'wood', low: 'linen', counter: 'marble', misc: 'wood' },
    roomNames: {
      wet: '化粧室',
      service: ['搬入室', '梱包室', '空調機械室', '警備室'],
      circ: ['回廊', '東回廊', '西回廊', '連絡通路'],
      private: ['学芸員室', '館長室', '図書室'],
      work: ['修復室', '資料調査室', '企画室', '撮影室'],
      outdoor: '彫刻庭園',
      approach: '美術館前広場',
      secure: ['収蔵庫', '特別収蔵庫'],
      social: ['展示室', '特別展示室', '常設展示室', '彫刻室'],
      stair: '館内階段',
    },
    decals: ['sign', 'poster', 'scuff', 'dirt', 'stripe'],
    categoryWeight: { living_hub: 1.6, wing_private: 0.7, study_office: 0.9, basement_utility: 1.15, garage: 0.6, corridor: 1.3, courtyard: 1.25, terrace: 0.8 },
    profileWeight: {},
  },
  {
    // 民間の化学・バイオ研究所。実験台とドラフトチャンバーが部屋を細かく区切る、冷たい閉塞空間。
    id: 'biolab',
    label: '研究所',
    accentCss: css(0x6ac8b0),
    summaries: [
      '民間の化学・バイオ研究施設が占拠され、隔離包囲から約1時間が経過。実験台とドラフトチャンバーが密集する実験室を一室ずつ制圧し、残された研究員を救出せよ。',
      '通報から約1時間、隔離包囲が完了した研究所籠城事案。島型実験台が作る死角と検体保管庫・機械室の奥に警戒し、近距離の交戦に備えて進め。',
    ],
    atmosphere: {
      background: 0x26302e,
      fog: 0x2e3a38,
      fogNear: 16,
      fogFar: 72,
      hemiSky: 0xc4d6d4,
      hemiGround: 0x303836,
      hemiIntensity: 0.52,
      sunColor: 0xdceeee,
      sunIntensity: 1.4,
      roomLights: [0xeaf6f6, 0xdcf0ee, 0xeaf6f6, 0xdcf0ee],
      roomIntensity: 9.6,
      exposure: 1.03,
    },
    palette: {
      id: 'biolab',
      wall: 0xb6c4c1,
      wallAlt: 0x9eb2ae,
      grout: 0x7e9490,
      tileA: 0xc8d4d2,
      tileB: 0xa4b4b2,
      carpetA: 0x5a6a68,
      carpetB: 0x46545a,
      woodA: 0x9a8a70,
      woodB: 0x6e604c,
      metalA: 0xc4ccce,
      metalB: 0x7e888c,
      marbleA: 0xd0d8d6,
      marbleVein: 0x98a8a6,
      brickA: 0x9aa4a2,
      brickB: 0x7e8886,
      mortar: 0xb0b8b6,
      ceiling: 0xdce4e2,
      ceilingLine: 0xb4c2c0,
      linenA: 0xe4ecea,
      linenB: 0xc0ccca,
      accent: 0x2aa888,
      concrete: 0x747c7c,
      doorA: 0xc4ceca,
      doorB: 0xa2aeaa,
      frame: 0x5a6866,
      wallStyle: 'clinical',
      ceilingStyle: 'tile',
      signText: 'BIO-LAB',
    },
    tint: { wood: 0xb0a890, metal: 0xc8d0d2, fabric: 0x8aa09c },
    interiorTex: 'panel',
    exteriorTex: 'concrete',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'metal',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'linoleum',
      private: 'linoleum',
      work: 'linoleum',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'tile',
      social: 'linoleum',
      stair: 'metal',
    },
    wallTex: { service: 'concrete' },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'metal', misc: 'metal' },
    roomNames: {
      wet: '除染シャワー室',
      service: ['機械室', '滅菌室', '試薬庫', '排気設備室'],
      circ: ['研究棟廊下', '隔離通路', '管理通路', '連絡通路'],
      private: ['主任研究員室', '研究員室', 'データ解析室'],
      work: ['実験室', '分析室', '培養室', '化学実験室', '遺伝子解析室'],
      outdoor: '搬入ヤード',
      approach: '研究所正門',
      secure: ['検体保管庫', '低温保管庫'],
      social: ['クリーンルーム', '前室', '観察室'],
      stair: '非常階段',
    },
    decals: ['hazard', 'stripe', 'sign', 'scuff', 'dirt', 'medcross'],
    categoryWeight: { living_hub: 0.9, wing_private: 1.25, study_office: 1.45, basement_utility: 1.4, garage: 0.7, corridor: 1.2, courtyard: 0.7, terrace: 0.6 },
    profileWeight: {},
  },
  {
    // 深夜のスーパーマーケット（専用生成器）。明るい売場の陳列棚迷路と、暗いバックヤード。
    id: 'supermarket',
    label: 'スーパーマーケット',
    accentCss: css(0x48b860),
    summaries: [
      '深夜のスーパーマーケットに容疑者らが立てこもり、駐車場側と裏口の包囲から約1時間が経過。レジ前の開けた射線と陳列棚の通路に警戒し、売場からバックヤードまで制圧せよ。',
      '通報から約1時間、包囲が完了したスーパーマーケット事案。正面のレジ帯と裏手の搬入口の二方向から突入路を選び、棚の列の奥に潜む容疑者を確保せよ。',
    ],
    atmosphere: {
      background: 0x1e2430,
      fog: 0x262e3a,
      fogNear: 26,
      fogFar: 100,
      hemiSky: 0xd8e0e8,
      hemiGround: 0x34383a,
      hemiIntensity: 0.55,
      sunColor: 0xd4dcf0,
      sunIntensity: 1.25,
      roomLights: [0xf4f8fc, 0xeef4f8, 0xf4f8fc, 0xeef4f8],
      roomIntensity: 10.2,
      exposure: 1.05,
    },
    palette: {
      id: 'supermarket',
      wall: 0xdcdcd6,
      wallAlt: 0x9ec8a4,
      grout: 0xa8aaa6,
      tileA: 0xe4e4de,
      tileB: 0xc8cac4,
      carpetA: 0x5a6a5a,
      carpetB: 0x46544a,
      woodA: 0xa88a62,
      woodB: 0x7a6244,
      metalA: 0xd0d4d8,
      metalB: 0x8a9298,
      marbleA: 0xdcdcd6,
      marbleVein: 0xa8a8a0,
      brickA: 0xb8a890,
      brickB: 0x988a74,
      mortar: 0xc8c0b0,
      ceiling: 0xe8e8e4,
      ceilingLine: 0xc4c4be,
      linenA: 0xeeeee8,
      linenB: 0xcacac2,
      accent: 0x38a850,
      concrete: 0x7a7c7c,
      doorA: 0xc8ccd0,
      doorB: 0xa4a8ac,
      frame: 0x5a6066,
      wallStyle: 'plaster',
      ceilingStyle: 'exposed',
      signText: 'MARKET',
    },
    tint: { wood: 0xa88a62, metal: 0xd0d4d8, fabric: 0x6a8a6a },
    interiorTex: 'plaster',
    exteriorTex: 'brick',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'concrete',
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'concrete',
      private: 'linoleum',
      work: 'concrete',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'tile',
      stair: 'concrete',
    },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'metal', misc: 'metal' },
    roomNames: {
      wet: '従業員トイレ',
      service: '在庫バックヤード',
      circ: '従業員通路',
      private: '店長事務所',
      work: '搬入ドック',
      outdoor: '店前駐車場',
      approach: '店前駐車場',
      secure: '冷蔵室',
      social: '売場',
      stair: '階段',
    },
    decals: ['sign', 'poster', 'stripe', 'scuff', 'dirt'],
    categoryWeight: {},
    profileWeight: {},
  },
  {
    // 接岸中の貨物フェリー（専用生成器）。鋼板の 3 層デッキと夜の港湾霧。
    id: 'cargo_ship',
    label: '貨物船',
    accentCss: css(0xd8a040),
    summaries: [
      '港湾に接岸中の貨物フェリーが占拠され、埠頭封鎖から約1時間が経過。岸壁タラップから貨物甲板へ踏み込み、船室区画と艦橋まで上下の階段を押さえながら制圧せよ。',
      '通報から約1時間、包囲が完了した貨物船事案。コンテナが並ぶ貨物甲板の長い射線と、狭い船内通路・両舷の屋外側廊からの挟撃に警戒し、艦橋の人質を確保せよ。',
    ],
    atmosphere: {
      background: 0x1c2430,
      fog: 0x2a3440,
      fogNear: 14,
      fogFar: 58,
      hemiSky: 0xa8b8c8,
      hemiGround: 0x262c32,
      hemiIntensity: 0.48,
      sunColor: 0xb8c8dc,
      sunIntensity: 1.1,
      roomLights: [0xf0f0e4, 0xe4ecf0, 0xf0f0e4, 0xffe4b8],
      roomIntensity: 9.2,
      exposure: 1.03,
    },
    palette: {
      id: 'cargo_ship',
      wall: 0x9da6ae,
      wallAlt: 0x7b8894,
      grout: 0x5e6870,
      tileA: 0x8e989e,
      tileB: 0x6e787e,
      carpetA: 0x4a5664,
      carpetB: 0x384250,
      woodA: 0x8a6a48,
      woodB: 0x5e4630,
      metalA: 0x9da6ae,
      metalB: 0x6a747c,
      marbleA: 0xb4bcc2,
      marbleVein: 0x7e8890,
      brickA: 0x8a8e92,
      brickB: 0x6e7276,
      mortar: 0xa4a8ac,
      ceiling: 0xb8c0c6,
      ceilingLine: 0x7e8890,
      linenA: 0xd8dcd4,
      linenB: 0xb0b4ac,
      accent: 0xd89a30,
      concrete: 0x6e747a,
      doorA: 0x8a949c,
      doorB: 0x6e7880,
      frame: 0x4a525a,
      wallStyle: 'metal',
      ceilingStyle: 'exposed',
      signText: 'DECK 2',
    },
    tint: { wood: 0x8a6a48, metal: 0x9da6ae, fabric: 0x4a5a6a },
    interiorTex: 'panel',
    exteriorTex: 'metal',
    ceilingTex: 'ceiling',
    roofTex: 'metal',
    groundTex: 'concrete',
    stairTex: 'metal',
    floorTex: {
      wet: 'tile',
      service: 'metal',
      circ: 'metal',
      private: 'linoleum',
      work: 'metal',
      outdoor: 'metal',
      approach: 'concrete',
      secure: 'metal',
      social: 'linoleum',
      stair: 'metal',
    },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'metal', misc: 'metal' },
    roomNames: {
      wet: '船内トイレ',
      service: '機関制御室',
      circ: '船内通路',
      private: '船室',
      work: '通信室',
      outdoor: '側廊',
      approach: '岸壁',
      secure: '貨物甲板',
      social: '乗組員食堂',
      stair: '船内階段',
    },
    decals: ['hazard', 'stripe', 'sign', 'scuff', 'dirt'],
    categoryWeight: {},
    profileWeight: {},
  },
  {
    // 大学の講義棟。明るい漆喰とレンガ・木の床に、講義室・研究室・図書室・学生ラウンジが並ぶ。
    id: 'university',
    label: '大学',
    accentCss: css(0xc46b48),
    summaries: [
      '大学の講義棟が占拠され、キャンパス封鎖から約1時間が経過。講義室や研究室、図書室へと続く校舎廊下を区画ごとに制圧し、取り残された学生と教職員を確保せよ。',
      '通報から約1時間、包囲が完了した大学校舎の立てこもり事案。机の列が並ぶ講義室と研究室・学生ラウンジの死角に警戒し、順を追って制圧せよ。',
    ],
    atmosphere: {
      background: 0x6f849c,
      fog: 0x7e92a8,
      fogNear: 24,
      fogFar: 94,
      hemiSky: 0xe6eef6,
      hemiGround: 0x5c5246,
      hemiIntensity: 0.6,
      sunColor: 0xfff0d8,
      sunIntensity: 1.95,
      roomLights: [0xfff4e2, 0xf2f4f8, 0xfff4e2, 0xf2f4f8],
      roomIntensity: 10.2,
      exposure: 1.05,
    },
    palette: {
      id: 'university',
      wall: 0xe6dfd2,
      wallAlt: 0xd2c7b4,
      grout: 0xa89f90,
      tileA: 0xe2dcd0,
      tileB: 0xc8c0b2,
      carpetA: 0x5c6a7a,
      carpetB: 0x44505e,
      woodA: 0xb68452,
      woodB: 0x865d38,
      metalA: 0xc4cacf,
      metalB: 0x889098,
      marbleA: 0xe6e0d4,
      marbleVein: 0xb0a490,
      brickA: 0xa6533e,
      brickB: 0x823e2e,
      mortar: 0xd0c6b6,
      ceiling: 0xeeeae0,
      ceilingLine: 0xc8c2b4,
      linenA: 0xe4dfd2,
      linenB: 0xc2bbaa,
      accent: 0xb85a3a,
      concrete: 0x8e8c86,
      doorA: 0x9c6d42,
      doorB: 0x7a5230,
      frame: 0x523924,
      wallStyle: 'plaster',
      ceilingStyle: 'acoustic',
      signText: 'UNIVERSITY',
    },
    tint: { wood: 0xb68452, metal: 0xc6ccd2, fabric: 0x6c7a88 },
    interiorTex: 'plaster',
    exteriorTex: 'brick',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'wood',
    floorTex: {
      wet: 'tile',
      service: 'linoleum',
      circ: 'wood',
      private: 'wood',
      work: 'wood',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'tile',
      social: 'wood',
      stair: 'wood',
    },
    props: { vehicle: 'metal', tall: 'wood', low: 'linen', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: '化粧室',
      service: ['事務室', '教材倉庫', '印刷室', '機械室'],
      circ: ['校舎廊下', '東棟廊下', '西棟廊下', '連絡通路'],
      private: ['研究室', '教授室', 'ゼミ室'],
      work: ['講義室', '大講義室', '演習室', '図書室'],
      outdoor: '中庭',
      approach: 'キャンパス前庭',
      secure: ['資料保管庫', '書庫'],
      social: ['学生ラウンジ', '講堂ロビー', '談話ホール'],
      stair: '校舎階段',
    },
    decals: ['sign', 'poster', 'scuff', 'dirt', 'stripe'],
    categoryWeight: { living_hub: 1.25, wing_private: 1.0, study_office: 1.55, basement_utility: 0.9, garage: 0.55, corridor: 1.35, courtyard: 1.1, terrace: 0.8 },
    profileWeight: { flat: 0.3, two_story: 1.8, basement: 0.6, three_level: 1.9 },
  },
  {
    // 接岸中の客船（専用生成器）。白い船体と青の客用エリア、鋼板の従業員エリアの対比。
    id: 'ferry',
    label: '客船',
    accentCss: css(0x3a82d6),
    summaries: [
      '港の岸壁に接岸中の客船で立てこもりが始まってから約1時間が経過。岸壁タラップからロビーや客席ラウンジへ踏み込み、船室区画と機関室側まで制圧して乗客を救出せよ。',
      '通報から約1時間、埠頭ごと封鎖された客船事案。見通しの良い客用ラウンジと狭く配管が入り組む従業員エリアの違いに警戒し、各デッキの乗客と乗組員を確保せよ。',
    ],
    atmosphere: {
      background: 0x223244,
      fog: 0x2e4054,
      fogNear: 18,
      fogFar: 74,
      hemiSky: 0xc2d4e8,
      hemiGround: 0x2a3440,
      hemiIntensity: 0.54,
      sunColor: 0xd8e6f6,
      sunIntensity: 1.35,
      roomLights: [0xffd49e, 0xffe2b8],
      roomIntensity: 10.5,
      staffLights: [0xd4e6f2, 0xc8dce8],
      staffIntensity: 6.8,
      exposure: 1.04,
    },
    palette: {
      id: 'ferry',
      wall: 0xe4e9f0,
      wallAlt: 0xc6d4e4,
      grout: 0x8ea2b8,
      tileA: 0xdce4ec,
      tileB: 0xb4c4d4,
      // 絨毯の粗さは地の明るさから作られ、濃い色を地に塗ると濡れたように光る。地は明るくし、色は tint で付ける
      carpetA: 0xf2f4f8,
      carpetB: 0xb8c4d4,
      woodA: 0x9c744c,
      woodB: 0x6e4f32,
      metalA: 0xe6ecf2,
      metalB: 0x7e90a4,
      marbleA: 0xe4e8ee,
      marbleVein: 0x94a8bc,
      brickA: 0xb4c0cc,
      brickB: 0x8c9aa8,
      mortar: 0xd2dae2,
      ceiling: 0xe8edf2,
      ceilingLine: 0xbac6d4,
      linenA: 0xf0f4f8,
      linenB: 0xc8d4e2,
      accent: 0x2668b0,
      concrete: 0x707880,
      doorA: 0xd0dae4,
      doorB: 0xa6b8ca,
      frame: 0x3b5878,
      wallStyle: 'wood',
      ceilingStyle: 'acoustic',
      signText: 'FERRY',
    },
    tint: { wood: 0x9c744c, metal: 0xe4eaf0, fabric: 0x345c8a, carpet: 0x2a4e7c },
    interiorTex: 'panel',
    exteriorTex: 'metal',
    ceilingTex: 'ceiling',
    roofTex: 'metal',
    groundTex: 'concrete',
    stairTex: 'metal',
    guestWallTex: 'panel',
    staffWallTex: 'metal',
    staffCeilingTex: 'metal',
    restrictedSign: 'CREW ONLY',
    upholstery: 0x4a6c94,
    floorTex: {
      wet: 'tile',
      service: 'metal',
      circ: 'carpet',
      private: 'carpet',
      work: 'metal',
      outdoor: 'metal',
      approach: 'concrete',
      secure: 'metal',
      social: 'carpet',
      stair: 'metal',
    },
    props: { vehicle: 'metal', tall: 'metal', low: 'linen', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: '船内化粧室',
      service: ['機関室', '機関制御室', '厨房'],
      circ: ['客室通路', '船内通路'],
      private: ['船室', '船員室'],
      work: ['売店', '操舵室'],
      outdoor: '側廊',
      approach: '岸壁',
      secure: '機関制御室',
      social: ['客席ラウンジ', 'ロビー'],
      stair: '船内階段',
    },
    decals: ['sign', 'hazard', 'stripe', 'scuff', 'dirt'],
    categoryWeight: {},
    profileWeight: {},
  },
  {
    // 接岸中の豪華客船（専用生成器）。大理石・金・深紅の絨毯の客用区画と、鋼板の従業員区画。
    id: 'cruise_liner',
    label: '豪華客船',
    accentCss: css(0xd4a64a),
    summaries: [
      '埠頭に係留中の豪華客船が占拠され、包囲から約1時間が経過。吹き抜けの大広間や劇場ラウンジ、レストラン、カジノの長い射線と、裏手の機関室・船員通路の死角に注意して制圧せよ。',
      '通報から約1時間、岸壁の封鎖が完了した豪華客船事案。大理石と深紅の絨毯が広がる客用区画と、鋼板に囲まれた従業員区画の双方から押し込み、乗客を全員救出せよ。',
    ],
    atmosphere: {
      background: 0x161c28,
      fog: 0x202838,
      fogNear: 20,
      fogFar: 86,
      hemiSky: 0xc8c2b4,
      hemiGround: 0x2c221c,
      hemiIntensity: 0.5,
      sunColor: 0xffe0b2,
      sunIntensity: 1.25,
      roomLights: [0xffcf90, 0xffe0b0],
      roomIntensity: 10.8,
      staffLights: [0xd0e2ee, 0xc4d8e6],
      staffIntensity: 6.6,
      exposure: 1.05,
    },
    palette: {
      id: 'cruise_liner',
      wall: 0xf6f5f1,
      wallAlt: 0xd4c8b4,
      grout: 0xa89b84,
      tileA: 0xeee8dc,
      tileB: 0xd2c8b4,
      // 絨毯の粗さは地の明るさから作られ、濃い色を地に塗ると濡れたように光る。地は明るくし、色は tint で付ける
      carpetA: 0xf8f4f2,
      carpetB: 0xd0b8b0,
      woodA: 0x8e5d38,
      woodB: 0x5c3a22,
      metalA: 0xe8e4dc,
      metalB: 0x9c8658,
      marbleA: 0xefeae0,
      marbleVein: 0xb8a074,
      brickA: 0xd8d2c6,
      brickB: 0xb4aa98,
      mortar: 0xe6e0d4,
      ceiling: 0xf0ebe0,
      ceilingLine: 0xcab894,
      linenA: 0xf4efe4,
      linenB: 0xd2c4aa,
      accent: 0xcfa44a,
      concrete: 0x6e7278,
      doorA: 0x7c4f30,
      doorB: 0x583620,
      frame: 0x9c7c3e,
      wallStyle: 'wood',
      ceilingStyle: 'coffer',
      signText: 'GRAND LINER',
    },
    // 鋼板は従業員区画にも使うので色を付けない。金は扉枠・格天井・什器の金具で出す
    tint: { wood: 0x8e5d38, metal: 0xe6e8ea, fabric: 0x84222e, carpet: 0x8a1c28 },
    interiorTex: 'marble',
    exteriorTex: 'plaster',
    ceilingTex: 'ceiling',
    roofTex: 'metal',
    groundTex: 'concrete',
    stairTex: 'marble',
    guestWallTex: 'marble',
    staffWallTex: 'metal',
    staffCeilingTex: 'metal',
    restrictedSign: 'CREW ONLY',
    upholstery: 0xb89a62,
    floorTex: {
      wet: 'marble',
      service: 'metal',
      circ: 'carpet',
      private: 'carpet',
      work: 'metal',
      outdoor: 'wood',
      approach: 'concrete',
      secure: 'metal',
      social: 'marble',
      stair: 'marble',
    },
    props: { vehicle: 'metal', tall: 'wood', low: 'linen', counter: 'marble', misc: 'wood' },
    roomNames: {
      wet: '化粧室',
      service: ['機関室', '発電機室', '洗濯室', '厨房'],
      circ: ['船員通路', '大廊下'],
      private: ['スイート', '船室'],
      work: ['カジノ', 'レストラン'],
      outdoor: 'プロムナード甲板',
      approach: '岸壁',
      secure: '機関室',
      social: ['吹き抜けの大広間', '劇場ラウンジ'],
      stair: '大階段',
    },
    decals: ['sign', 'hazard', 'stripe', 'scuff', 'dirt'],
    categoryWeight: {},
    profileWeight: {},
  },
  {
    // 都市部のホテル（専用生成器）。暖色の木と絨毯の客用フロアと、厨房・リネン室・機械室の裏動線。
    id: 'hotel',
    label: 'ホテル',
    accentCss: css(0xd69a4a),
    summaries: [
      '都市部のホテルで立てこもりが始まってから約1時間が経過。ロビーや宴会場、バー、客室階といった表の動線と、厨房やリネン室、機械室の裏動線を見極め、宿泊客と従業員を救出せよ。',
      '通報から約1時間、包囲が完了したホテル事案。暖色の木と絨毯の客室フロアから搬入口・従業員階段まで順を追って制圧し、人質を全員確保せよ。',
    ],
    atmosphere: {
      background: 0x1e202c,
      fog: 0x282a38,
      fogNear: 20,
      fogFar: 86,
      hemiSky: 0xd8ccb8,
      hemiGround: 0x342820,
      hemiIntensity: 0.52,
      sunColor: 0xffd6a4,
      sunIntensity: 1.35,
      roomLights: [0xffd69e, 0xffe4bc],
      roomIntensity: 10.5,
      staffLights: [0xdce8f0, 0xcfdde8],
      staffIntensity: 8.6,
      exposure: 1.04,
    },
    palette: {
      id: 'hotel',
      wall: 0xd8cbb8,
      wallAlt: 0xc2b29a,
      grout: 0x988a76,
      tileA: 0xe2dacb,
      tileB: 0xc4b8a4,
      // 絨毯の粗さは地の明るさから作られ、濃い色を地に塗ると濡れたように光る。地は明るくし、色は tint で付ける
      carpetA: 0xf8f4f2,
      carpetB: 0xd0b8b0,
      woodA: 0x9c6a3e,
      woodB: 0x6b4528,
      metalA: 0xd0c2a4,
      metalB: 0x8e7e62,
      marbleA: 0xe4dcd0,
      marbleVein: 0xb09e84,
      brickA: 0x9c765a,
      brickB: 0x785842,
      mortar: 0xc2b6a4,
      ceiling: 0xe6dfd2,
      ceilingLine: 0xc0b49e,
      linenA: 0xf2ece0,
      linenB: 0xd4cab8,
      accent: 0xc89644,
      concrete: 0x9a9ea2,
      doorA: 0x8c5c34,
      doorB: 0x664024,
      frame: 0x4a2e1a,
      wallStyle: 'wood',
      ceilingStyle: 'coffer',
      signText: 'HOTEL',
    },
    tint: { wood: 0x9c6a3e, metal: 0xc8ba9c, fabric: 0x7a3a32, carpet: 0x742c28 },
    interiorTex: 'panel',
    exteriorTex: 'brick',
    ceilingTex: 'ceiling',
    roofTex: 'concrete',
    groundTex: 'concrete',
    stairTex: 'carpet',
    guestWallTex: 'panel',
    staffWallTex: 'concrete',
    staffCeilingTex: 'plaster',
    restrictedSign: 'STAFF ONLY',
    propStyle: { banquet_table: 'banquet_set' },
    upholstery: 0xa85a3c,
    floorTex: {
      wet: 'tile',
      service: 'concrete',
      circ: 'carpet',
      private: 'carpet',
      work: 'tile',
      outdoor: 'concrete',
      approach: 'concrete',
      secure: 'concrete',
      social: 'carpet',
      stair: 'carpet',
    },
    props: { vehicle: 'metal', tall: 'wood', low: 'linen', counter: 'wood', misc: 'wood' },
    roomNames: {
      wet: '化粧室',
      service: ['厨房', 'リネン室', '機械室'],
      circ: ['客室廊下', '従業員通路'],
      private: ['客室', 'スイートルーム'],
      work: ['バー', 'フロント事務室'],
      outdoor: '中庭',
      approach: '正面車寄せ',
      secure: '搬入口',
      social: ['ロビー', '宴会場'],
      stair: '従業員階段',
    },
    decals: ['sign', 'poster', 'scuff', 'dirt', 'stripe'],
    categoryWeight: {},
    profileWeight: {},
  },
];

const BY_ID = new Map<MotifId, MotifDef>(MOTIFS.map((m) => [m.id, m]));
/** 専用生成器が間取りごと決めるモチーフ。正本は types.ts。 */
export { DEDICATED_MOTIF_IDS };
/** 部屋名割り当て用の乱数ストリーム XOR（generator の他ストリームと衝突しない値）。 */
const ROOM_NAME_SEED_XOR = 0x2f6b1c3d;
const ROOM_ROLES: readonly RoomRole[] = ['wet', 'service', 'circ', 'private', 'work', 'outdoor', 'approach', 'secure', 'social', 'stair'];

export function roomNameCandidates(motif: MotifDef, role: RoomRole): readonly string[] {
  const entry = motif.roomNames[role];
  return typeof entry === 'string' ? [entry] : entry;
}
const SEEDED_MOTIFS = MOTIFS.filter((m) => !DEDICATED_MOTIF_IDS.has(m.id));
export const SEEDED_MOTIF_IDS: readonly MotifId[] = SEEDED_MOTIFS.map((m) => m.id);

export function motifById(id: MotifId): MotifDef {
  return BY_ID.get(id) ?? MOTIFS[0]!;
}

/** 同じシードなら同じモチーフ。生成器の乱数ストリームは消費しない。 */
// 後から追加したモチーフ（LATE_MOTIF_IDS）は既存シードの割り当てを変えないよう、別ハッシュで一定割合だけ差し替える。
// university は stages.json の重み経由でのみ選出するため、motifFromSeed の既定抽選からは外し既存シードの結果を保つ。
const DEFAULT_LOTTERY_EXCLUDED: ReadonlySet<MotifId> = new Set<MotifId>(['university']);
const DEFAULT_LOTTERY_MOTIFS = SEEDED_MOTIFS.filter((m) => !DEFAULT_LOTTERY_EXCLUDED.has(m.id));
const LEGACY_SEEDED = DEFAULT_LOTTERY_MOTIFS.filter((m) => !LATE_MOTIF_IDS.has(m.id));
const LATE_SEEDED = DEFAULT_LOTTERY_MOTIFS.filter((m) => LATE_MOTIF_IDS.has(m.id));

export function motifFromSeed(seed: number): MotifDef {
  const n = normalizeSeed(seed);
  const h = Math.imul(n ^ 0x9e3779b1, 0x85ebca6b) >>> 0;
  let h2 = Math.imul(n ^ 0x3c6ef372, 0xc2b2ae35) >>> 0;
  h2 = (h2 ^ (h2 >>> 15)) >>> 0;
  const slot = h2 % DEFAULT_LOTTERY_MOTIFS.length;
  if (slot < LATE_SEEDED.length) return LATE_SEEDED[slot]!;
  return LEGACY_SEEDED[h % LEGACY_SEEDED.length]!;
}

export function roleOf(id: string): RoomRole {
  const s = id.toLowerCase();
  if (s.includes('stair') || s.startsWith('core')) return 'stair';
  if (/(bath|toilet|restroom|ensuite|wash|vanity)/.test(s)) return 'wet';
  if (/(kitchen|garage|motor|storage|closet|utility|plant|crate)/.test(s)) return 'service';
  if (/(vault|cellar|wine|archive|safe)/.test(s)) return 'secure';
  if (/(front_approach|approach)/.test(s)) return 'approach';
  if (/(court|terrace|balcony|porch|yard)/.test(s)) return 'outdoor';
  if (/(reception|ldk|living|dining|banquet|waiting)/.test(s)) return 'social';
  if (/(genkan|hall|lobby|corridor|entry|foyer)/.test(s)) return 'circ';
  if (/(bed|suite|vip|master)/.test(s)) return 'private';
  if (/(study|office|conference|consular|comm|ambassador|exec|secretary|security)/.test(s)) return 'work';
  return 'social';
}

function scaleLabel(mapId: string): string {
  if (mapId.includes('small') || mapId.includes('compact')) return '小';
  if (mapId.includes('embassy')) return '大';
  return '中';
}

function roomAt(rooms: readonly RoomDef[], x: number, z: number, surfaceY: number): RoomDef | undefined {
  let best: RoomDef | undefined;
  let bestArea = Infinity;
  for (const r of rooms) {
    if (Math.abs((r.floorY ?? 0) - surfaceY) > 0.45) continue;
    if (Math.abs(r.x - x) > r.width / 2 + 0.08) continue;
    if (Math.abs(r.z - z) > r.depth / 2 + 0.08) continue;
    const area = r.width * r.depth;
    if (area < bestArea) {
      bestArea = area;
      best = r;
    }
  }
  return best;
}

function indoorBounds(rooms: readonly RoomDef[]): { x0: number; z0: number; x1: number; z1: number } | null {
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  let n = 0;
  for (const r of rooms) {
    if (r.outdoor) continue;
    n++;
    x0 = Math.min(x0, r.x - r.width / 2);
    x1 = Math.max(x1, r.x + r.width / 2);
    z0 = Math.min(z0, r.z - r.depth / 2);
    z1 = Math.max(z1, r.z + r.depth / 2);
  }
  return n === 0 ? null : { x0, z0, x1, z1 };
}

function isExteriorWall(w: BoxDef, bounds: { x0: number; z0: number; x1: number; z1: number }): boolean {
  const nearX = Math.min(Math.abs(w.x - w.width / 2 - bounds.x0), Math.abs(w.x + w.width / 2 - bounds.x1)) < 0.42;
  const nearZ = Math.min(Math.abs(w.z - w.depth / 2 - bounds.z0), Math.abs(w.z + w.depth / 2 - bounds.z1)) < 0.42;
  return nearX || nearZ;
}

function coverTex(motif: MotifDef, box: BoxDef, room: RoomDef | undefined): TextureName {
  const h = box.height;
  const long = Math.max(box.width, box.depth);
  const short = Math.min(box.width, box.depth);
  if (h >= 1.2 && long >= 3.2) return motif.props.vehicle;
  if (h >= 1.5 && short <= 0.9) return motif.props.tall;
  if (h <= 0.72 && long >= 1.45 && short >= 0.85) return motif.props.low;
  if (h >= 0.68 && h <= 1.25 && long >= 1.35) return motif.props.counter;
  if (room && roleOf(room.id) === 'secure') return motif.props.tall;
  return motif.props.misc;
}

/** 2 階以上の屋外区画を「屋上テラス」と呼ぶ施設 */
const ROOF_TERRACE_MOTIFS: ReadonlySet<MotifId> = new Set<MotifId>(['office', 'hospital', 'bank', 'datacenter', 'museum', 'biolab', 'downtown', 'university']);

/**
 * 生成済みマップの座標・扉・スポーンは動かさず、部屋名とマテリアルだけをモチーフへ寄せる。
 * 当たり判定の箱寸法は変えない。
 */
export function dressWithMotif<T extends GeneratedMapRaw>(map: T, seed: number, motifId?: MotifId): T {
  const motif = motifId !== undefined ? motifById(motifId) : motifFromSeed(seed);
  if (motif.id === 'residence') {
    return { ...map, name: `民家（${scaleLabel(map.id)}）`, motif: 'residence' };
  }
  const rng = new Rng((normalizeSeed(seed) ^ ROOM_NAME_SEED_XOR) >>> 0);
  const roles: string[] = new Array<string>(map.rooms.length);
  for (const role of ROOM_ROLES) {
    const cand = roomNameCandidates(motif, role);
    const rest = cand.length > 1 ? rng.shuffle(cand.slice(1)) : [];
    let idx = 0;
    for (let i = 0; i < map.rooms.length; i++) {
      const r = map.rooms[i]!;
      if (roleOf(r.id) !== role) continue;
      if (role === 'outdoor' && (r.floorY ?? 0) > 0.5 && ROOF_TERRACE_MOTIFS.has(motif.id)) {
        roles[i] = '屋上テラス';
        continue;
      }
      roles[i] = idx === 0 || rest.length === 0 ? cand[0]! : rest[(idx - 1) % rest.length]!;
      idx++;
    }
  }
  const totals = new Map<string, number>();
  for (const name of roles) totals.set(name, (totals.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  const rooms = map.rooms.map((r, i) => {
    const base = roles[i] ?? motif.label;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const multi = (totals.get(base) ?? 0) > 1;
    return { ...r, name: multi ? `${base}${n}` : base };
  });
  const bounds = indoorBounds(rooms);
  const floors = map.floors?.map((f) => {
    const surfaceY = (f.y ?? 0) + f.height;
    const room = roomAt(rooms, f.x, f.z, surfaceY);
    const tex = !room || room.outdoor ? motif.groundTex : motif.floorTex[roleOf(room.id)];
    return { ...f, material: tex };
  });
  const walls = map.walls.map((w) => ({
    ...w,
    material: bounds && isExteriorWall(w, bounds) ? motif.exteriorTex : motif.interiorTex,
  }));
  const covers = map.covers.map((c) => {
    const room = roomAt(rooms, c.x, c.z, c.y ?? 0);
    return { ...c, material: coverTex(motif, c, room) };
  });
  const summary = motif.summaries[normalizeSeed(seed) % motif.summaries.length] ?? motif.summaries[0]!;
  return {
    ...map,
    name: `${motif.label}（${scaleLabel(map.id)}）`,
    motif: motif.id,
    briefing: { ...map.briefing, summary },
    rooms,
    ...(floors !== undefined ? { floors } : {}),
    walls,
    covers,
  };
}

/**
 * フォールバック最小構成の検証に使う元テンプレートは壊さず、計画用の複製だけ重みを偏らせる。
 * 寸法・個数の範囲・家具の寸法は変えない（当たりの契約を維持する）。
 */
export function withMotifBias(tpl: ModularGeneratorTemplate, motif: MotifDef): ModularGeneratorTemplate {
  return {
    ...tpl,
    storyProfiles: tpl.storyProfiles.map((p) => ({
      ...p,
      weight: p.weight * (motif.profileWeight[p.id] ?? 1),
    })),
    modules: tpl.modules.map((m) => {
      if (m.allowedMotifs && !m.allowedMotifs.includes(motif.id)) {
        return {
          ...m,
          weight: 0,
          allowedLevels: [],
        };
      }
      return {
        ...m,
        weight: m.weight * (motif.categoryWeight[m.category] ?? 1),
      };
    }),
  };
}

/** 住宅テンプレート由来の家具のうち、施設ではオフィス家具に置き換えるもの（寸法はそのまま） */
const OFFICE_LIKE_REMAP: Record<string, string | null> = {
  bathtub: null,
  bed: 'desk',
  wardrobe: 'file_cabinet',
  shoe_cabinet: 'bench',
  tv_board: 'desk',
  fridge: 'file_cabinet',
  island: 'table',
  low_table: 'coffee_table',
  dining_table: 'conf_table',
  bookshelf: 'file_cabinet',
  sideboard: 'credence',
  console: 'credence',
};

const FACILITY_FURNITURE_REMAP: Partial<Record<MotifId, Record<string, string | null>>> = {
  hospital: {
    bathtub: null,
    bed: 'hbed',
    wardrobe: 'medcab',
    shoe_cabinet: 'bench',
    tv_board: 'medcab',
    fridge: 'medcab',
    island: 'counter',
    low_table: 'table',
    dining_table: 'table',
    sofa: 'waiting_bench',
    bookshelf: 'medcab',
    sideboard: 'counter',
    console: 'medcab',
    coffee_table: 'table',
    pillar_display: 'medcab',
    podium: 'counter',
  },
  bank: { ...OFFICE_LIKE_REMAP },
  downtown: { ...OFFICE_LIKE_REMAP },
  office: { ...OFFICE_LIKE_REMAP },
  embassy: { ...OFFICE_LIKE_REMAP, wardrobe: 'shelf', bookshelf: 'bookshelf', console: 'console' },
  clubhouse: {
    bathtub: null,
    bed: 'sofa',
    wardrobe: 'shelf',
    shoe_cabinet: 'bench',
    tv_board: 'bar',
    fridge: 'bar',
    island: 'counter',
    low_table: 'coffee_table',
    dining_table: 'table',
    file_cabinet: 'bookshelf',
    gear_locker: 'shelf',
    console_bank: 'bar',
    comm_desk: 'desk',
    security_desk: 'bar',
    server_rack: 'shelf',
    waiting_bench: 'sofa',
  },
  warehouse: {
    bathtub: null,
    bed: 'crates',
    wardrobe: 'metal_rack',
    shoe_cabinet: 'crates',
    tv_board: 'crates',
    fridge: 'metal_rack',
    island: 'crates',
    low_table: 'pallet',
    dining_table: 'table',
    bookshelf: 'metal_rack',
    sideboard: 'tool_shelf',
    console: 'tool_shelf',
    pillar_display: 'drums',
    podium: 'crates',
    credence: 'tool_shelf',
    coffee_table: 'pallet',
    exec_desk: 'desk',
    waiting_bench: 'bench',
    banquet_table: 'table',
    conf_table: 'table',
    server_rack: 'metal_rack',
    console_bank: 'tool_shelf',
  },
  diner: {
    bathtub: null,
    bed: 'dining_table',
    wardrobe: 'shelf',
    shoe_cabinet: 'bench',
    tv_board: 'counter',
    island: 'kitchen_counter',
    low_table: 'table',
    bookshelf: 'shelf',
    sideboard: 'counter',
    console: 'counter',
    coffee_table: 'table',
    pillar_display: 'planter',
    podium: 'order_counter',
    conf_table: 'dining_table',
    server_rack: 'shelf',
    waiting_bench: 'bench',
    console_bank: 'counter',
    file_cabinet: 'shelf',
  },
  datacenter: {
    ...OFFICE_LIKE_REMAP,
    wardrobe: 'server_rack',
    fridge: 'server_rack',
    sofa: 'bench',
    low_table: 'table',
    pillar_display: 'cooling_unit',
    podium: 'noc_console',
    banquet_table: 'conf_table',
  },
  // モーテルの客室は寝具・テレビ台・クローゼットをそのまま使う（実物がある）。
  motel: {
    shoe_cabinet: 'bench',
    island: 'counter',
    low_table: 'coffee_table',
    dining_table: 'table',
    fridge: 'vending_machine',
    bookshelf: 'wardrobe',
    console: 'counter',
    podium: 'counter',
    security_desk: 'counter',
    pillar_display: 'planter',
    conf_table: 'table',
    banquet_table: 'table',
    server_rack: 'shelf',
    exec_desk: 'desk',
    comm_desk: 'desk',
    file_cabinet: 'shelf',
    console_bank: 'counter',
    waiting_bench: 'bench',
    gear_locker: 'wardrobe',
  },
  museum: {
    ...OFFICE_LIKE_REMAP,
    bed: 'display_case',
    wardrobe: 'gallery_wall',
    tv_board: 'display_case',
    fridge: 'shelf',
    island: 'display_case',
    dining_table: 'display_case',
    bookshelf: 'bookshelf',
    sideboard: 'display_case',
    console: 'pedestal',
    pillar_display: 'pedestal',
    podium: 'pedestal',
    sofa: 'bench',
    low_table: 'bench',
    banquet_table: 'display_case',
    server_rack: 'shelf',
  },
  biolab: {
    ...OFFICE_LIKE_REMAP,
    bed: 'lab_bench',
    wardrobe: 'fume_hood',
    tv_board: 'lab_bench',
    fridge: 'bio_tank',
    island: 'lab_bench',
    dining_table: 'lab_bench',
    bookshelf: 'shelf',
    pillar_display: 'bio_tank',
    podium: 'lab_bench',
    sofa: 'bench',
    low_table: 'table',
    coffee_table: 'table',
    banquet_table: 'lab_bench',
    conf_table: 'lab_bench',
  },
  university: {
    ...OFFICE_LIKE_REMAP,
    bookshelf: 'bookshelf',
    dining_table: 'conf_table',
    sofa: 'sofa',
  },
};

/**
 * 住宅系テンプレートの家具定義をモチーフに適合する SCENERY_PROPS へ変換・除外する。
 * residence / japanese_house / air_force_one はそのまま複製して返す。
 * 当たり判定・配置寸法は変えない。
 */
export function remapFurnitureForMotif(
  furniture: readonly ModularFurnitureDef[],
  motifId: MotifId,
): ModularFurnitureDef[] {
  if (motifId === 'residence' || motifId === 'japanese_house' || DEDICATED_MOTIF_IDS.has(motifId)) {
    return furniture.map((f) => ({ ...f, count: { ...f.count } }));
  }
  const table = FACILITY_FURNITURE_REMAP[motifId];
  if (!table) {
    return furniture.map((f) => ({ ...f, count: { ...f.count } }));
  }
  const out: ModularFurnitureDef[] = [];
  for (const f of furniture) {
    if (Object.prototype.hasOwnProperty.call(table, f.id)) {
      const nextId = table[f.id];
      if (nextId === null || nextId === undefined) continue;
      out.push({ ...f, id: nextId, count: { ...f.count } });
    } else {
      out.push({ ...f, count: { ...f.count } });
    }
  }
  return out;
}

export function isMotifId(value: string): value is MotifId {
  return (MOTIF_IDS as readonly string[]).includes(value);
}
