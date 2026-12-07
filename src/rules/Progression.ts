import type { MotifId } from '../core/types';

/** ゲームモード（SWAT / 容疑者） */
export type GameMode = 'swat' | 'suspect';

/** ステージ ID */
export type StageId = 'random_small' | 'random_house' | 'random_embassy';

/** ミッション評価ランク */
export type RankGrade = 'S' | 'A' | 'B' | 'C' | 'D';

/** SWAT プライマリ武器 ID（weapons.json と対応） */
export type SwatPrimaryWeaponId = 'rifle' | 'smg' | 'suppressed_rifle' | 'shotgun';
export const SWAT_PRIMARY_WEAPON_IDS: readonly SwatPrimaryWeaponId[] = [
  'rifle',
  'smg',
  'suppressed_rifle',
  'shotgun',
] as const;

/** 容疑者プライマリ武器 ID（weapons.json と対応） */
export type SuspectPrimaryWeaponId = 'machine_pistol' | 'suspect_smg' | 'suspect_shotgun' | 'suspect_ar';
export const SUSPECT_PRIMARY_WEAPON_IDS: readonly SuspectPrimaryWeaponId[] = [
  'machine_pistol',
  'suspect_smg',
  'suspect_shotgun',
  'suspect_ar',
] as const;

/** SWAT ベスト種別 */
export type SwatVestTier = 'light' | 'standard' | 'heavy';
export const SWAT_VEST_TIERS: readonly SwatVestTier[] = ['light', 'standard', 'heavy'] as const;

/** 容疑者ベスト種別 */
export type SuspectVestTier = 'none' | 'light' | 'standard' | 'heavy';
export const SUSPECT_VEST_TIERS: readonly SuspectVestTier[] = ['none', 'light', 'standard', 'heavy'] as const;

/** SWAT 分隊員 1 名ごとの武器種別 */
export type SquadMemberWeaponId = 'rifle' | 'smg' | 'suppressed_rifle' | 'shotgun' | 'pepperball' | 'shield';
export const SQUAD_MEMBER_WEAPON_IDS: readonly SquadMemberWeaponId[] = [
  'rifle',
  'smg',
  'suppressed_rifle',
  'shotgun',
  'pepperball',
  'shield',
] as const;

/** 容疑者 NPC 仲間の方針 */
export type SuspectAllyPolicy = 'balanced' | 'aggressive' | 'fortify';
export const SUSPECT_ALLY_POLICIES: readonly SuspectAllyPolicy[] = ['balanced', 'aggressive', 'fortify'] as const;

/** SWAT 側交渉カード ID */
export type SwatNegotiationCardId =
  | 'trust'
  | 'comfort_items'
  | 'proof_of_life'
  | 'release_hostage'
  | 'persuade_surrender'
  | 'bug'
  | 'intel'
  | 'ultimatum'
  | 'media_cordon';

/** 容疑者側交渉カード ID */
export type SuspectNegotiationCardId =
  | 'stall'
  | 'supplies'
  | 'comfort_items'
  | 'trade_medkit'
  | 'demand_meds'
  | 'trade_time'
  | 'keep_power'
  | 'sweep'
  | 'probe'
  | 'rally'
  | 'threaten'
  | 'media_appeal';

/** 容疑者モードの補強・罠アンロック状態（FortifyDeps と接続） */
export interface FortifyUnlocks {
  /** 初期解放: ドア施錠 */
  doorLock: boolean;
  /** 窓バリケード（解放レベルは UNLOCK_ROADMAP 参照） */
  windowBarricade: boolean;
  /** ドア・ブービートラップ */
  doorTrap: boolean;
  /** ドアなし開口（アーチ）の完全板バリケード */
  archPlankBarricade: boolean;
  /** 一方通行バリケード（容疑者側のみ通過可、SWAT は破壊/ブリーチ必須） */
  archOneWayBarricade: boolean;
}

/** SWAT 分隊員 1 名分の装備設定 */
export interface SquadMemberLoadout {
  weapon: SquadMemberWeaponId;
  vest: SwatVestTier;
  /** この隊員が携行するフラッシュバン数（squad:gadgets 解放後に個別変更可） */
  flashbangs: number;
  /** この隊員が携行する CS ガス弾数（squad:gadgets 解放後に個別変更可） */
  gas: number;
}

/** SWAT モードのプレイヤー＋分隊ロードアウト */
export interface SwatLoadout {
  primaryWeapon: SwatPrimaryWeaponId;
  vest: SwatVestTier;
  squad: [SquadMemberLoadout, SquadMemberLoadout, SquadMemberLoadout, SquadMemberLoadout];
}

/** 容疑者モードのプレイヤー＋仲間方針ロードアウト */
export interface SuspectLoadout {
  primaryWeapon: SuspectPrimaryWeaponId;
  vest: SuspectVestTier;
  allyPolicy: SuspectAllyPolicy;
}

export interface PlayerLoadouts {
  swat: SwatLoadout;
  suspect: SuspectLoadout;
}

export interface ModeProgress {
  xp: number;
  level: number;
  clears: number;
  attempts: number;
  bestRank: RankGrade | null;
}

export interface ProgressionState {
  version: 1;
  /** サンドボックス設定: true で全要素を即時解放 */
  unlockAll: boolean;
  swat: ModeProgress;
  suspect: ModeProgress;
  loadouts: PlayerLoadouts;
}

export interface UnlockEntry {
  id: string;
  mode: GameMode;
  level: number;
  labelJa: string;
  labelEn: string;
  /** リザルト画面で「何ができるようになったか」を一行で説明する */
  descJa: string;
  descEn: string;
}

export interface SwatUnlocks {
  level: number;
  suspectMode: boolean;
  stages: Record<StageId, boolean>;
  /** Lv.1 のみ ['residence', 'japanese_house']、Lv.2+ は undefined（全モチーフ解放） */
  allowedSmallMotifs: readonly MotifId[] | undefined;
  stealthEntry: boolean;
  weapons: Record<SwatPrimaryWeaponId, boolean>;
  vests: Record<SwatVestTier, boolean>;
  teargas: boolean;
  optiwand: boolean;
  nvg: boolean;
  c2Breach: boolean;
  shieldMember: boolean;
  squadLoadoutCustom: boolean;
  squadGadgetCustom: boolean;
  negotiationCards: Record<SwatNegotiationCardId, boolean>;
  /** オート交渉が「電気を止める」を選ぶようになるか（非告知: UNLOCK_ROADMAP に載せない） */
  autoCutPower: boolean;
}

export interface SuspectUnlocks {
  level: number;
  stages: Record<StageId, boolean>;
  /** Lv.1 のみ ['residence', 'japanese_house']、Lv.2+ は undefined（全モチーフ解放） */
  allowedSmallMotifs: readonly MotifId[] | undefined;
  weapons: Record<SuspectPrimaryWeaponId, boolean>;
  vests: Record<SuspectVestTier, boolean>;
  allyPolicyCustom: boolean;
  fortify: FortifyUnlocks;
  negotiationCards: Record<SuspectNegotiationCardId, boolean>;
}

export interface MissionResultInput {
  mode: GameMode;
  cleared: boolean;
  rank: RankGrade | string;
  score: number;
  stageId?: string;
}

export interface ProgressionReward {
  mode: GameMode;
  xpGained: number;
  prevLevel: number;
  newLevel: number;
  leveledUp: boolean;
  prevXp: number;
  newXp: number;
  nextLevelXp: number | null;
  unlockedItems: UnlockEntry[];
}

export const PROGRESSION_STORAGE_KEY = 'cqb.progression.v1';
export const MAX_PROGRESSION_LEVEL = 12;

/**
 * Lv.1〜Lv.12 に必要な累積 XP。Lv.2 = 100（SWAT 初回クリアで必ず到達）。
 * 1 レベルあたりの解放は 1〜2 個に抑え、後半ほど必要 XP を伸ばす
 * （小マップ A ランク 1 回 ≒ 155 XP → 序盤は 1〜2 回、終盤は 3〜4 回で 1 レベル）。
 */
/**
 * この SWAT レベル以上で、オート交渉が「電気を止める」も選ぶようになる。
 * 初心者が知らずに停電のまま突入しないための猶予で、プレイヤーには告知しない（UNLOCK_ROADMAP に載せない）
 */
export const SWAT_AUTO_CUT_POWER_LEVEL = 3;
export const LEVEL_XP_THRESHOLDS = [0, 100, 280, 500, 760, 1060, 1400, 1780, 2200, 2660, 3160, 3720] as const;

/** Lv.1 の小マップで許可されるモチーフ */
export const LV1_SMALL_MOTIFS: readonly MotifId[] = ['residence', 'japanese_house'] as const;

const RANK_ORDER: Record<RankGrade, number> = { S: 5, A: 4, B: 3, C: 2, D: 1 };
const CLEAR_RANK_BONUS_XP: Record<RankGrade, number> = { S: 80, A: 55, B: 35, C: 20, D: 10 };
const STAGE_CLEAR_BONUS_XP: Record<string, number> = {
  random_small: 0,
  random_house: 30,
  random_embassy: 60,
};

/**
 * 各モード・レベルで新たに解放される項目のマスター一覧（解放レベルの唯一の情報源）。
 * 1 レベルあたり 1〜2 個まで。ゲート判定・UI の「Lv.N で解放」表記はすべて unlockLevel() 経由でここを参照する。
 */
const ue = (
  id: string,
  mode: GameMode,
  level: number,
  labelJa: string,
  labelEn: string,
  descJa: string,
  descEn: string,
): UnlockEntry => ({ id, mode, level, labelJa, labelEn, descJa, descEn });

export const UNLOCK_ROADMAP: readonly UnlockEntry[] = [
  // ── SWAT ──
  ue('mode:suspect', 'swat', 2, '容疑者モード解放', 'Suspect Mode Unlocked',
    'タイトルで「容疑者」を選ぶと、立てこもる側で SWAT を迎え撃てる', 'Pick "Suspect" on the title screen to defend against a SWAT raid'),
  ue('motifs:small_all', 'swat', 2, '小マップ全モチーフ解放', 'All Small Map Motifs',
    '小マップに店舗・事務所など住宅以外の建物も出るようになる', 'Small maps can now generate shops, offices and more'),
  ue('weapon:smg', 'swat', 3, '短機関銃 (SMG)', 'Submachine Gun (SMG)',
    'ブリーフィングで選択可。連射が速く足も速い', 'Selectable in briefing. High fire rate, faster movement'),
  ue('gadget:optiwand', 'swat', 3, 'オプティワンド', 'Optiwand',
    'ドアの下から向こう側を覗ける。ドアに向かって使用', 'Peek under doors before opening them'),
  ue('vest:light', 'swat', 4, '軽量ベスト', 'Light Vest',
    '防御は下がるが移動が速く足音も静か', 'Less protection, but faster and quieter'),
  ue('gadget:teargas', 'swat', 4, 'CS ガス弾', 'CS Tear Gas',
    '投げ込むと容疑者が咳き込み、投降しやすくなる', 'Gas a room to make suspects choke and give up'),
  ue('stage:random_house', 'swat', 5, '中規模マップ解放', 'Medium Map Unlocked',
    '部屋数の多い建物で戦える。クリア XP にボーナス', 'Bigger buildings with more rooms. Bonus clear XP'),
  ue('neg:intel', 'swat', 5, '交渉カード: 情報戦（聞き出す・スローフォン）', 'Negotiation: Intel War (Gather Intel, Throw Phone)',
    '会話の背後から犯人の位置を探り、盗聴器入りの専用電話を渡せる', 'Probe for suspect positions and slip them a bugged phone'),
  ue('weapon:suppressed_rifle', 'swat', 6, '消音カービン', 'Suppressed Carbine',
    '銃声が小さく、撃っても周囲に気付かれにくい', 'Quiet shots that alert fewer suspects'),
  ue('entry:stealth', 'swat', 6, 'ステルス突入モード', 'Stealth Entry Mode',
    '分隊が静かに進入する方針を選べ、「外から警戒」も半開き確認・パイ切り付きになる', 'Order the squad to enter quietly; Open & Hold also peeks and slices the pie'),
  ue('gadget:nvg', 'swat', 7, '暗視装置 Gen3（白色蛍光）', 'Gen 3 Night Vision (White Phosphor)',
    '旧世代の緑 NVG を更新。オートゲートでライトを浴びても白飛びしない（N キー）', 'Replaces the old green NVG; autogating means flashlights no longer white it out (N key)'),
  ue('neg:proof_of_life', 'swat', 7, '交渉カード: 人質の容体確認（生存証明）', 'Negotiation: Hostage Proof of Life',
    '人質を電話口に出させて生存を確認し、拘束部屋を特定しつつ突入直後の処刑を抑止する', 'Verify hostages on the line to locate their rooms and deter early execution threats'),
  ue('breach:c2', 'swat', 8, 'C2 爆破ブリーチング', 'C2 Explosive Breaching',
    '施錠ドアを爆破し、中の容疑者を怯ませて突入', 'Blow locked doors open and stun those behind'),
  ue('neg:ultimatum', 'swat', 8, '交渉カード: 最後通告', 'Negotiation: Ultimatum',
    '強い圧力で投降を迫る。失敗すると相手が身構える', 'Hard pressure to surrender; backfires if it fails'),
  ue('squad:loadout', 'swat', 9, '分隊装備カスタム', 'Squad Loadout',
    'ブリーフィングで隊員ごとの武器とベストを選べる', 'Choose each squad member\'s weapon and vest'),
  ue('squad:shield', 'swat', 9, '盾持ち隊員', 'Shield Member',
    '隊員に防弾盾＋拳銃を持たせ、先頭で弾を受けさせる', 'Give a member a ballistic shield to lead the stack'),
  ue('weapon:shotgun', 'swat', 10, 'ショットガン', 'Tactical Shotgun',
    '近距離で高威力の散弾銃', 'Devastating at close range'),
  ue('neg:media', 'swat', 10, '交渉カード: 報道協定と規制線拡大', 'Negotiation: Press Blackout & Perimeter Pushback',
    '中継ヘリ退避と外周規制で隊員配置の筒抜けを防ぎ、突入時の警戒と待ち伏せを抑える', 'Block live broadcasts of your team to lower breach alert and ambush readiness'),
  ue('vest:heavy', 'swat', 11, '重装ベスト', 'Heavy Vest',
    '最も硬いが動きが重くなる', 'Maximum armor at the cost of speed'),
  ue('squad:gadgets', 'swat', 11, '分隊ガジェット個別カスタム', 'Full Squad Gadget Customization',
    '隊員ごとにフラッシュバンと CS ガスの数を配分できる', 'Set flashbang / gas counts per squad member'),
  ue('stage:random_embassy', 'swat', 12, '大規模マップ解放', 'Large Map Unlocked',
    '大使館規模の巨大な建物。クリア XP に大きなボーナス', 'Embassy-sized buildings. Large clear XP bonus'),

  // ── Suspect ──
  ue('motifs:small_all', 'suspect', 2, '小マップ全モチーフ解放', 'All Small Map Motifs',
    '小マップに店舗・事務所など住宅以外の建物も出るようになる', 'Small maps can now generate shops, offices and more'),
  ue('fortify:window', 'suspect', 2, '窓バリケード', 'Window Barricade',
    '窓の前で F 長押し。板で塞いで外からの視線と射線を遮る', 'Hold F at a window to board it up'),
  ue('weapon:suspect_smg', 'suspect', 3, '密輸 SMG', 'Smuggled SMG',
    'ブリーフィングで選択可。連射が速く中距離も戦える', 'Selectable in briefing. Fast fire, decent range'),
  ue('vest:light', 'suspect', 4, '軽量ベスト', 'Light Vest',
    '機動力を落とさずに少しだけ被弾に強くなる', 'A little protection without slowing you down'),
  ue('neg:keep_power', 'suspect', 4, '交渉カード: 電源を落とすな', "Negotiation: Don't Cut the Power",
    '人質の容体を盾に、突入後もしばらく電気を止めさせない約束を取る。解放後は SWAT も突入と同時に停電させてくる', 'Win a promise that the lights stay on after the breach. From now on SWAT may also cut power as they breach'),
  ue('stage:random_house', 'suspect', 5, '中規模マップ解放', 'Medium Map Unlocked',
    '部屋数の多い建物で籠城できる。クリア XP にボーナス', 'Hold out in bigger buildings. Bonus clear XP'),
  ue('neg:probe', 'suspect', 5, '交渉カード: 情報戦（探りを入れる・盗聴器を調べる）', 'Negotiation: Intel War (Probe, Sweep for Bugs)',
    '突入班の様子を聞き出し、差し入れや電話の盗聴器を壊せる。解放後は SWAT もスローフォンを差し入れてくる', 'Pump them for intel and smash their bugs. From now on SWAT also sends bugged phones'),
  ue('vest:standard', 'suspect', 6, '標準ベスト', 'Standard Vest',
    'しっかり守れるがやや重い', 'Solid protection, slightly heavier'),
  ue('fortify:trap', 'suspect', 6, 'ドア・ブービートラップ', 'Door Booby Trap',
    'ドア前でしゃがみ＋F 長押し。開けた SWAT が爆発に巻き込まれる', 'Crouch + hold F at a door to rig it'),
  ue('weapon:suspect_shotgun', 'suspect', 7, 'ソードオフ・ショットガン', 'Sawed-off Shotgun',
    '室内の待ち伏せで威力を発揮する散弾銃', 'Brutal for close-quarters ambushes'),
  ue('ally:policy', 'suspect', 7, '仲間の方針選択（標準/攻撃/籠城）', 'Ally Policy (Balanced/Aggressive/Fortify)',
    'ブリーフィングで NPC 仲間の動き方を指定できる', 'Choose how your NPC crew behaves'),
  ue('neg:threaten', 'suspect', 8, '交渉カード: 包囲を脅迫', 'Negotiation: Threaten Perimeter',
    '包囲を下がらせて時間を稼ぐ。強気すぎると突入を早める', 'Push the perimeter back; may provoke an early raid'),
  ue('fortify:arch_plank', 'suspect', 9, 'アーチ完全板バリケード', 'Arch Full-Plank Barricade',
    'ドアの無い出入口を板で完全に塞げる（SWAT は壊して進む）', 'Fully board doorless openings'),
  ue('neg:demand_meds', 'suspect', 9, '交渉カード: 人質用の常備薬を要求', 'Negotiation: Demand Hostage Meds',
    '憔悴した人質の容体を理由に、人質を解放せず救急キットと時間を引き出す（位置は漏れる）', 'Cite worn-out hostages to get medical supplies and time without releasing anyone'),
  ue('weapon:suspect_ar', 'suspect', 10, '軍用アサルトライフル', 'Military Assault Rifle',
    '高威力・中長距離向けの小銃', 'High damage at medium-long range'),
  ue('neg:media', 'suspect', 10, '交渉カード: SNS 生配信で世論に訴える', 'Negotiation: Livestream Appeal to Public',
    'スマホ生配信で世論の目を集めて時間を稼ぎ、突入班の強行ブリーチや C2 爆破を慎重化させる', 'Livestream from inside to buy time and make SWAT hesitate on flashbangs and C2'),
  ue('vest:heavy', 'suspect', 11, '重装ベスト', 'Heavy Vest',
    '最も硬いが動きが重くなる', 'Maximum armor at the cost of speed'),
  ue('fortify:arch_oneway', 'suspect', 11, '一方通行バリケード', 'One-Way Barricade',
    '自分と仲間だけ通れるバリケード。SWAT は破壊が必要', 'Your side passes; SWAT must break through'),
  ue('stage:random_embassy', 'suspect', 12, '大規模マップ解放', 'Large Map Unlocked',
    '大使館規模の巨大な建物。クリア XP に大きなボーナス', 'Embassy-sized buildings. Large clear XP bonus'),
];

/** 指定項目の解放レベル（ロードマップに無い ID は初期解放 = 1）。 */
export function unlockLevel(mode: GameMode, id: string): number {
  return UNLOCK_ROADMAP.find((e) => e.mode === mode && e.id === id)?.level ?? 1;
}

export function normalizeRank(rank: string): RankGrade {
  if (rank === 'S' || rank === 'A' || rank === 'B' || rank === 'C' || rank === 'D') return rank;
  return 'D';
}

export function levelForXp(xp: number): number {
  const safe = Number.isFinite(xp) ? Math.max(0, Math.floor(xp)) : 0;
  let lv = 1;
  for (let i = 1; i < LEVEL_XP_THRESHOLDS.length; i++) {
    if (safe >= LEVEL_XP_THRESHOLDS[i]!) lv = i + 1;
  }
  return Math.min(MAX_PROGRESSION_LEVEL, lv);
}

export function xpForNextLevel(level: number): number | null {
  if (level >= MAX_PROGRESSION_LEVEL) return null;
  return LEVEL_XP_THRESHOLDS[Math.max(1, Math.min(MAX_PROGRESSION_LEVEL - 1, level))] ?? null;
}

export function xpProgressInLevel(xp: number): {
  level: number;
  current: number;
  required: number;
  ratio: number;
  isMax: boolean;
} {
  const safe = Number.isFinite(xp) ? Math.max(0, Math.floor(xp)) : 0;
  const level = levelForXp(safe);
  if (level >= MAX_PROGRESSION_LEVEL) {
    return { level, current: 1, required: 1, ratio: 1, isMax: true };
  }
  const floor = LEVEL_XP_THRESHOLDS[level - 1] ?? 0;
  const next = LEVEL_XP_THRESHOLDS[level] ?? floor + 100;
  const required = Math.max(1, next - floor);
  const current = Math.max(0, safe - floor);
  return { level, current, required, ratio: Math.min(1, current / required), isMax: false };
}

export function calculateMissionXp(input: MissionResultInput): number {
  const rank = normalizeRank(input.rank);
  const safeScore = Number.isFinite(input.score) ? input.score : 0;
  if (input.cleared) {
    const base = 100;
    const rankBonus = CLEAR_RANK_BONUS_XP[rank];
    const stageBonus = input.stageId ? (STAGE_CLEAR_BONUS_XP[input.stageId] ?? 0) : 0;
    return base + rankBonus + stageBonus;
  }
  // 失敗時でも少しずつ経験値が入る（詰み防止）
  const participation = 25;
  const progressBonus = safeScore > 0 ? Math.min(20, Math.floor(safeScore / 25)) : 0;
  return participation + progressBonus;
}

export function createDefaultSquadMemberLoadout(): SquadMemberLoadout {
  return { weapon: 'rifle', vest: 'standard', flashbangs: 1, gas: 0 };
}

export function createDefaultSwatLoadout(): SwatLoadout {
  return {
    primaryWeapon: 'rifle',
    vest: 'standard',
    squad: [
      createDefaultSquadMemberLoadout(),
      createDefaultSquadMemberLoadout(),
      createDefaultSquadMemberLoadout(),
      createDefaultSquadMemberLoadout(),
    ],
  };
}

export function createDefaultSuspectLoadout(): SuspectLoadout {
  return {
    primaryWeapon: 'machine_pistol',
    vest: 'none',
    allyPolicy: 'balanced',
  };
}

function createDefaultModeProgress(): ModeProgress {
  return { xp: 0, level: 1, clears: 0, attempts: 0, bestRank: null };
}

export function createDefaultProgression(): ProgressionState {
  return {
    version: 1,
    unlockAll: false,
    swat: createDefaultModeProgress(),
    suspect: createDefaultModeProgress(),
    loadouts: {
      swat: createDefaultSwatLoadout(),
      suspect: createDefaultSuspectLoadout(),
    },
  };
}

function clampInt(v: unknown, lo: number, hi: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(lo, Math.min(hi, Math.floor(v)));
}

function sanitizeModeProgress(raw: unknown): ModeProgress {
  const def = createDefaultModeProgress();
  if (!raw || typeof raw !== 'object') return def;
  const o = raw as Record<string, unknown>;
  const xp = clampInt(o.xp, 0, 1_000_000, 0);
  const level = levelForXp(xp);
  const clears = clampInt(o.clears, 0, 1_000_000, 0);
  const attempts = Math.max(clears, clampInt(o.attempts, 0, 1_000_000, 0));
  const bestRank: RankGrade | null =
    o.bestRank === 'S' || o.bestRank === 'A' || o.bestRank === 'B' || o.bestRank === 'C' || o.bestRank === 'D'
      ? o.bestRank
      : null;
  return { xp, level, clears, attempts, bestRank };
}

function sanitizeSquadMember(raw: unknown): SquadMemberLoadout {
  const def = createDefaultSquadMemberLoadout();
  if (!raw || typeof raw !== 'object') return def;
  const o = raw as Record<string, unknown>;
  const weapon = (SQUAD_MEMBER_WEAPON_IDS as readonly string[]).includes(String(o.weapon))
    ? (o.weapon as SquadMemberWeaponId)
    : def.weapon;
  const vest = (SWAT_VEST_TIERS as readonly string[]).includes(String(o.vest))
    ? (o.vest as SwatVestTier)
    : def.vest;
  const flashbangs = clampInt(o.flashbangs, 0, 4, def.flashbangs);
  const gas = clampInt(o.gas, 0, 4, def.gas);
  return { weapon, vest, flashbangs, gas };
}

function sanitizeSwatLoadout(raw: unknown): SwatLoadout {
  const def = createDefaultSwatLoadout();
  if (!raw || typeof raw !== 'object') return def;
  const o = raw as Record<string, unknown>;
  const primaryWeapon = (SWAT_PRIMARY_WEAPON_IDS as readonly string[]).includes(String(o.primaryWeapon))
    ? (o.primaryWeapon as SwatPrimaryWeaponId)
    : def.primaryWeapon;
  const vest = (SWAT_VEST_TIERS as readonly string[]).includes(String(o.vest))
    ? (o.vest as SwatVestTier)
    : def.vest;
  const rawSquad = Array.isArray(o.squad) ? o.squad : [];
  const squad: SwatLoadout['squad'] = [
    sanitizeSquadMember(rawSquad[0]),
    sanitizeSquadMember(rawSquad[1]),
    sanitizeSquadMember(rawSquad[2]),
    sanitizeSquadMember(rawSquad[3]),
  ];
  return { primaryWeapon, vest, squad };
}

function sanitizeSuspectLoadout(raw: unknown): SuspectLoadout {
  const def = createDefaultSuspectLoadout();
  if (!raw || typeof raw !== 'object') return def;
  const o = raw as Record<string, unknown>;
  const primaryWeapon = (SUSPECT_PRIMARY_WEAPON_IDS as readonly string[]).includes(String(o.primaryWeapon))
    ? (o.primaryWeapon as SuspectPrimaryWeaponId)
    : def.primaryWeapon;
  const vest = (SUSPECT_VEST_TIERS as readonly string[]).includes(String(o.vest))
    ? (o.vest as SuspectVestTier)
    : def.vest;
  const allyPolicy = (SUSPECT_ALLY_POLICIES as readonly string[]).includes(String(o.allyPolicy))
    ? (o.allyPolicy as SuspectAllyPolicy)
    : def.allyPolicy;
  return { primaryWeapon, vest, allyPolicy };
}

function sanitizeProgression(raw: unknown): ProgressionState {
  const def = createDefaultProgression();
  if (!raw || typeof raw !== 'object') return def;
  const o = raw as Record<string, unknown>;
  const loadoutsRaw = o.loadouts && typeof o.loadouts === 'object' ? (o.loadouts as Record<string, unknown>) : {};
  return {
    version: 1,
    unlockAll: typeof o.unlockAll === 'boolean' ? o.unlockAll : false,
    swat: sanitizeModeProgress(o.swat),
    suspect: sanitizeModeProgress(o.suspect),
    loadouts: {
      swat: sanitizeSwatLoadout(loadoutsRaw.swat),
      suspect: sanitizeSuspectLoadout(loadoutsRaw.suspect),
    },
  };
}

export type ProgressionListener = (state: Readonly<ProgressionState>, prev: Readonly<ProgressionState>) => void;

let current: ProgressionState | null = null;
const listeners = new Set<ProgressionListener>();

function hasBrowserStorage(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

function checkUrlUnlockAllFlag(): boolean {
  try {
    if (typeof window === 'undefined' || !window.location) return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('unlockAll') === '1' || params.get('unlockAll') === 'true';
  } catch {
    return false;
  }
}

function loadFromStorage(): ProgressionState {
  const defaults = createDefaultProgression();
  try {
    if (!hasBrowserStorage()) return defaults;
    const raw = window.localStorage.getItem(PROGRESSION_STORAGE_KEY);
    if (!raw) {
      if (checkUrlUnlockAllFlag()) defaults.unlockAll = true;
      return defaults;
    }
    const parsed = sanitizeProgression(JSON.parse(raw));
    if (checkUrlUnlockAllFlag()) parsed.unlockAll = true;
    return parsed;
  } catch {
    return defaults;
  }
}

function saveToStorage(state: ProgressionState): void {
  try {
    if (!hasBrowserStorage()) return;
    window.localStorage.setItem(PROGRESSION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // プライベートモードや容量制限時はメモリ保持のみ
  }
}

function cloneState(s: ProgressionState): ProgressionState {
  return {
    version: 1,
    unlockAll: s.unlockAll,
    swat: { ...s.swat },
    suspect: { ...s.suspect },
    loadouts: {
      swat: {
        primaryWeapon: s.loadouts.swat.primaryWeapon,
        vest: s.loadouts.swat.vest,
        squad: [
          { ...s.loadouts.swat.squad[0] },
          { ...s.loadouts.swat.squad[1] },
          { ...s.loadouts.swat.squad[2] },
          { ...s.loadouts.swat.squad[3] },
        ],
      },
      suspect: { ...s.loadouts.suspect },
    },
  };
}

function commit(next: ProgressionState, prev: ProgressionState): Readonly<ProgressionState> {
  current = next;
  saveToStorage(next);
  for (const fn of listeners) fn(next, prev);
  return next;
}

export function getProgression(): Readonly<ProgressionState> {
  if (!current) current = loadFromStorage();
  return current;
}

export function isUnlockAll(state: Readonly<ProgressionState> = getProgression()): boolean {
  return state.unlockAll;
}

export function setUnlockAll(enabled: boolean): Readonly<ProgressionState> {
  const prev = cloneState(getProgression() as ProgressionState);
  const next = cloneState(prev);
  next.unlockAll = Boolean(enabled);
  return commit(next, prev);
}

export function resetProgression(): Readonly<ProgressionState> {
  const prev = cloneState(getProgression() as ProgressionState);
  const next = createDefaultProgression();
  return commit(next, prev);
}

export function getUnlocksForLevel(mode: GameMode, level: number): UnlockEntry[] {
  return UNLOCK_ROADMAP.filter((u) => u.mode === mode && u.level === level);
}

export function getNextUnlockPreview(
  mode: GameMode,
  state: Readonly<ProgressionState> = getProgression(),
): UnlockEntry[] {
  const effLv = state.unlockAll ? MAX_PROGRESSION_LEVEL : state[mode].level;
  if (effLv >= MAX_PROGRESSION_LEVEL) return [];
  return getUnlocksForLevel(mode, effLv + 1);
}

export function recordMissionResult(input: MissionResultInput): ProgressionReward {
  const prev = cloneState(getProgression() as ProgressionState);
  const next = cloneState(prev);
  const prog = next[input.mode];
  const prevXp = prog.xp;
  const prevLevel = prog.level;
  // 1 回のミッションで上がるのは最大 1 レベル（まとめて大量解放されて混乱しないよう、超過分は切り捨て）
  const rawXp = calculateMissionXp(input);
  const capXp = LEVEL_XP_THRESHOLDS[prevLevel + 1];
  const xpGained = capXp !== undefined ? Math.max(0, Math.min(rawXp, capXp - 1 - prevXp)) : rawXp;
  const rank = normalizeRank(input.rank);

  prog.attempts += 1;
  if (input.cleared) {
    prog.clears += 1;
    if (!prog.bestRank || RANK_ORDER[rank] > RANK_ORDER[prog.bestRank]) {
      prog.bestRank = rank;
    }
  }
  prog.xp = prevXp + xpGained;
  prog.level = levelForXp(prog.xp);

  const unlockedItems: UnlockEntry[] = [];
  if (prog.level > prevLevel) {
    for (let lv = prevLevel + 1; lv <= prog.level; lv++) {
      unlockedItems.push(...getUnlocksForLevel(input.mode, lv));
    }
  }

  commit(next, prev);

  return {
    mode: input.mode,
    xpGained,
    prevLevel,
    newLevel: prog.level,
    leveledUp: prog.level > prevLevel,
    prevXp,
    newXp: prog.xp,
    nextLevelXp: xpForNextLevel(prog.level),
    unlockedItems,
  };
}

export function updateSwatLoadout(patch: Partial<SwatLoadout>): Readonly<ProgressionState> {
  const prev = cloneState(getProgression() as ProgressionState);
  const next = cloneState(prev);
  next.loadouts.swat = sanitizeSwatLoadout({ ...next.loadouts.swat, ...patch });
  return commit(next, prev);
}

export function updateSquadMemberLoadout(
  index: number,
  patch: Partial<SquadMemberLoadout>,
): Readonly<ProgressionState> {
  if (index < 0 || index >= 4 || !Number.isInteger(index)) return getProgression();
  const prev = cloneState(getProgression() as ProgressionState);
  const next = cloneState(prev);
  const merged = { ...next.loadouts.swat.squad[index]!, ...patch };
  next.loadouts.swat.squad[index] = sanitizeSquadMember(merged);
  return commit(next, prev);
}

export function updateSuspectLoadout(patch: Partial<SuspectLoadout>): Readonly<ProgressionState> {
  const prev = cloneState(getProgression() as ProgressionState);
  const next = cloneState(prev);
  next.loadouts.suspect = sanitizeSuspectLoadout({ ...next.loadouts.suspect, ...patch });
  return commit(next, prev);
}

export function isSuspectModeUnlocked(state: Readonly<ProgressionState> = getProgression()): boolean {
  return state.unlockAll || state.swat.level >= unlockLevel('swat', 'mode:suspect');
}

export function getStageUnlockLevel(stageId: string, mode: GameMode = 'swat'): number {
  return unlockLevel(mode, `stage:${stageId}`);
}

export function isStageUnlocked(
  mode: GameMode,
  stageId: string,
  state: Readonly<ProgressionState> = getProgression(),
): boolean {
  if (state.unlockAll) return true;
  return state[mode].level >= getStageUnlockLevel(stageId, mode);
}

export function getAllowedMotifsForStage(
  mode: GameMode,
  stageId: string,
  state: Readonly<ProgressionState> = getProgression(),
): readonly MotifId[] | undefined {
  if (state.unlockAll) return undefined;
  if (stageId === 'random_small' && state[mode].level < unlockLevel(mode, 'motifs:small_all')) {
    return LV1_SMALL_MOTIFS;
  }
  return undefined;
}

export function getSwatUnlocks(state: Readonly<ProgressionState> = getProgression()): SwatUnlocks {
  const lv = state.unlockAll ? MAX_PROGRESSION_LEVEL : state.swat.level;
  const has = (id: string): boolean => lv >= unlockLevel('swat', id);
  return {
    level: lv,
    suspectMode: has('mode:suspect'),
    stages: {
      random_small: true,
      random_house: has('stage:random_house'),
      random_embassy: has('stage:random_embassy'),
    },
    allowedSmallMotifs: has('motifs:small_all') ? undefined : LV1_SMALL_MOTIFS,
    stealthEntry: has('entry:stealth'),
    weapons: {
      rifle: true,
      smg: has('weapon:smg'),
      suppressed_rifle: has('weapon:suppressed_rifle'),
      shotgun: has('weapon:shotgun'),
    },
    vests: {
      standard: true,
      light: has('vest:light'),
      heavy: has('vest:heavy'),
    },
    teargas: has('gadget:teargas'),
    optiwand: has('gadget:optiwand'),
    nvg: has('gadget:nvg'),
    c2Breach: has('breach:c2'),
    shieldMember: has('squad:shield'),
    squadLoadoutCustom: has('squad:loadout'),
    squadGadgetCustom: has('squad:gadgets'),
    negotiationCards: {
      trust: true,
      comfort_items: true,
      proof_of_life: has('neg:proof_of_life'),
      release_hostage: true,
      persuade_surrender: true,
      bug: has('neg:intel'),
      intel: has('neg:intel'),
      ultimatum: has('neg:ultimatum'),
      media_cordon: has('neg:media'),
    },
    autoCutPower: lv >= SWAT_AUTO_CUT_POWER_LEVEL,
  };
}

export function getSuspectUnlocks(state: Readonly<ProgressionState> = getProgression()): SuspectUnlocks {
  const lv = state.unlockAll ? MAX_PROGRESSION_LEVEL : state.suspect.level;
  const has = (id: string): boolean => lv >= unlockLevel('suspect', id);
  return {
    level: lv,
    stages: {
      random_small: true,
      random_house: has('stage:random_house'),
      random_embassy: has('stage:random_embassy'),
    },
    allowedSmallMotifs: has('motifs:small_all') ? undefined : LV1_SMALL_MOTIFS,
    weapons: {
      machine_pistol: true,
      suspect_smg: has('weapon:suspect_smg'),
      suspect_shotgun: has('weapon:suspect_shotgun'),
      suspect_ar: has('weapon:suspect_ar'),
    },
    vests: {
      none: true,
      light: has('vest:light'),
      standard: has('vest:standard'),
      heavy: has('vest:heavy'),
    },
    allyPolicyCustom: has('ally:policy'),
    fortify: {
      doorLock: true,
      windowBarricade: has('fortify:window'),
      doorTrap: has('fortify:trap'),
      archPlankBarricade: has('fortify:arch_plank'),
      archOneWayBarricade: has('fortify:arch_oneway'),
    },
    negotiationCards: {
      stall: true,
      supplies: true,
      comfort_items: true,
      trade_medkit: true,
      demand_meds: has('neg:demand_meds'),
      trade_time: true,
      keep_power: has('neg:keep_power'),
      sweep: has('neg:probe'),
      probe: has('neg:probe'),
      rally: true,
      threaten: has('neg:threaten'),
      media_appeal: has('neg:media'),
    },
  };
}

/** 現在のアンロック状態に合わせて未解放装備を安全な既定値へ丸めた SWAT ロードアウトを返す。 */
export function getEffectiveSwatLoadout(state: Readonly<ProgressionState> = getProgression()): SwatLoadout {
  const u = getSwatUnlocks(state);
  const raw = state.loadouts.swat;
  const primaryWeapon: SwatPrimaryWeaponId = u.weapons[raw.primaryWeapon] ? raw.primaryWeapon : 'rifle';
  const vest: SwatVestTier = u.vests[raw.vest] ? raw.vest : 'standard';

  const squad = raw.squad.map((m): SquadMemberLoadout => {
    if (!u.squadLoadoutCustom) {
      return {
        weapon: 'rifle',
        vest: 'standard',
        flashbangs: 1,
        gas: u.teargas ? 1 : 0,
      };
    }
    let weapon: SquadMemberWeaponId = m.weapon;
    if (weapon === 'shield' && !u.shieldMember) weapon = 'rifle';
    else if (weapon === 'smg' && !u.weapons.smg) weapon = 'rifle';
    else if (weapon === 'suppressed_rifle' && !u.weapons.suppressed_rifle) weapon = 'rifle';
    else if (weapon === 'shotgun' && !u.weapons.shotgun) weapon = 'rifle';

    const mVest: SwatVestTier = u.vests[m.vest] ? m.vest : 'standard';
    const flashbangs = u.squadGadgetCustom ? m.flashbangs : 1;
    const gas = u.squadGadgetCustom ? (u.teargas ? m.gas : 0) : u.teargas ? 1 : 0;
    return { weapon, vest: mVest, flashbangs, gas };
  }) as SwatLoadout['squad'];

  return { primaryWeapon, vest, squad };
}

/** 現在のアンロック状態に合わせて未解放装備を安全な既定値へ丸めた容疑者ロードアウトを返す。 */
export function getEffectiveSuspectLoadout(state: Readonly<ProgressionState> = getProgression()): SuspectLoadout {
  const u = getSuspectUnlocks(state);
  const raw = state.loadouts.suspect;
  const primaryWeapon: SuspectPrimaryWeaponId = u.weapons[raw.primaryWeapon] ? raw.primaryWeapon : 'machine_pistol';
  const vest: SuspectVestTier = u.vests[raw.vest] ? raw.vest : 'none';
  const allyPolicy: SuspectAllyPolicy = u.allyPolicyCustom ? raw.allyPolicy : 'balanced';
  return { primaryWeapon, vest, allyPolicy };
}

export function subscribeProgression(fn: ProgressionListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** テスト用: 内部キャッシュをクリアしてストレージから再読込させる */
export function _resetProgressionCacheForTest(): void {
  current = null;
  listeners.clear();
}

/** 便利なファサードオブジェクト */
export const Progression = {
  get: getProgression,
  isUnlockAll,
  setUnlockAll,
  reset: resetProgression,
  recordMissionResult,
  updateSwatLoadout,
  updateSquadMemberLoadout,
  updateSuspectLoadout,
  getSwatUnlocks,
  getSuspectUnlocks,
  getEffectiveSwatLoadout,
  getEffectiveSuspectLoadout,
  getAllowedMotifsForStage,
  isStageUnlocked,
  getStageUnlockLevel,
  isSuspectModeUnlocked,
  getUnlocksForLevel,
  getNextUnlockPreview,
  subscribe: subscribeProgression,
};
