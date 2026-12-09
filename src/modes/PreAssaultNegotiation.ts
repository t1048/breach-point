import type { NegotiationHostage, NegotiationSuspect } from '../ai/shared/NegotiationContracts';
import { SuspectState } from '../core/events';
import { t, tRoomName } from '../core/i18n';
import type {
  NegotiationAxis,
  NegotiationCardId,
  NegotiationDeltaPreview,
  NegotiationOutcome,
  NegotiationStat,
  SiegeNegotiationConfig,
  StatDeltaPreview,
  SuspectAlertConfig,
} from '../core/types';
import { negotiationAlertBaseline, type NegotiationAlertInfo } from './swat_mode/SuspectAlert';
import type {
  NegotiationGroup,
  NegotiationLine,
  NegotiationOption,
  NegotiationPlanItem,
  NegotiationRequirement,
  NegotiationScenario,
} from '../ui/NegotiationPhase';
import { unlockLevel, type SuspectNegotiationCardId, type SwatNegotiationCardId } from '../rules/Progression';

const pick = <T>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]!;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * 交渉から操作できる建物の電源（rules/Power.ts の PowerGrid を main が包む）。
 * 交渉で止める・戻すのは外部の供給（utility）。屋内の配電盤のブレーカーは突入後に現地で操作する。
 */
export interface NegotiationPowerCtl {
  /** いま屋内の照明が点いているか（外部・ブレーカーの両方が入っている） */
  isOn(): boolean;
  /** 外部の供給が入っているか */
  utilityOn(): boolean;
  cutUtility(): void;
  restoreUtility(): void;
  /** 配電盤のある部屋（表示用） */
  panelRoom(): string | null;
}

// ======================================================================
// 共通エンジン: 1 枚のカード = 成否ごとの「純粋な差分」＋「実行時の副作用」
// 予測（previewAction）と実行（run）が同じ投影（project）を通るので、表示と結果が必ず一致する。
// ======================================================================

type Polarity = 'good' | 'bad' | 'neutral';
type StatState = Record<NegotiationStat, number>;
type StatMap = Partial<StatState>;
export type NegotiationResult = 'success' | 'fail' | 'compromised' | 'breakdown';

interface CardEffect {
  /** 加算する差分（ターンの自然変動は含めない） */
  d?: StatMap;
  /** 消耗を絶対値に置き換える（差し入れ）。d.fatigue より先に効く */
  fatigueTo?: number;
  /** このカードの後の外部電源（未指定 = 変わらない）。自然上昇（通電 / 停電）の判定に使う */
  utilityAfter?: boolean;
  /** 既定（増減の向き）と違う有利・不利の色 */
  polarity?: Partial<Record<NegotiationStat, Polarity>>;
  /** このカードで電源の約束を取る（このターンの後の SWAT の電源遮断は起きない） */
  powerPromise?: boolean;
  /** 成功したが代償がある（位置の漏洩・回復手段を渡す など）: COMPROMISED と表示 */
  compromise?: boolean;
  /** 実行時の副作用（人質の解放・電源の操作・カウンタなど）。値の更新はエンジンがやる */
  apply?(): void;
  /** 結果の行（副作用と値の更新の後に作る） */
  lines(): NegotiationLine[];
}

interface CardDef {
  id: NegotiationCardId;
  axis: NegotiationAxis;
  icon: string;
  label: string;
  /** 1 行のフレーバー / 意図 */
  desc: string;
  lockedReason?: string;
  chance?(): number | null;
  requires?(): NegotiationRequirement | null;
  badges?(): string[];
  warn?(): string | undefined;
  /** オート交渉はこの手を選ばない（手動では選べる） */
  autoSkip?(): boolean;
  disabledReason(): string | null;
  /** 自分の発言（成否の前に出る） */
  opening(): NegotiationLine[];
  /** 成否ごとの効果（副作用を起こさない純粋関数） */
  resolve(success: boolean): CardEffect;
}

interface EngineHost {
  /** 予測を出す値（表示順） */
  stats: readonly NegotiationStat[];
  get(stat: NegotiationStat): number;
  /** 値を変える（hostages は副作用側で変わるので無視する） */
  add(stat: NegotiationStat, delta: number): void;
  bounds(stat: NegotiationStat): [number, number];
  /** 増減の向きから見た有利・不利（プレイヤー陣営視点） */
  polarity(stat: NegotiationStat, delta: number): Polarity;
  utilityOn(): boolean;
  /**
   * ターンの後の出来事（SWAT の電源遮断・人質の殺害・決裂など）。
   * 予測（real=false）でも実行（real=true）でも同じ判定をし、state と電源を書き換える。実行時だけ副作用を起こし行を返す。
   */
  postTurn(
    state: StatState,
    utility: boolean,
    real: boolean,
    polarity: Partial<Record<NegotiationStat, Polarity>>,
    eff: CardEffect,
  ): { utility: boolean; lines: NegotiationLine[] };
  /** 消耗以外のターンの自然変動（SWAT モードの犯人の準備など） */
  natural?(state: StatState): void;
  isBroken(): boolean;
}

const ALL_STATS: readonly NegotiationStat[] = ['fatigue', 'trust', 'tension', 'patience', 'hostages', 'prepSeconds', 'medkits', 'morale'];

class NegotiationEngine {
  turnsUsed = 0;
  lastResult: NegotiationResult | null = null;

  constructor(
    private readonly h: EngineHost,
    private readonly cfg: SiegeNegotiationConfig,
  ) {}

  /** 1 ターンごとの消耗の自然上昇（このターンの後の電源で決まる） */
  naturalFatigue(utility: boolean): number {
    return utility ? this.cfg.fatiguePerTurn : this.cfg.fatiguePerTurnBlackout;
  }

  private snapshot(): StatState {
    const s = {} as StatState;
    for (const k of ALL_STATS) s[k] = this.h.get(k);
    return s;
  }

  private clampAll(s: StatState): void {
    for (const k of ALL_STATS) {
      const [lo, hi] = this.h.bounds(k);
      s[k] = clamp(s[k], lo, hi);
    }
  }

  /** カードの効果を今の状態に当てた結果（mid = ターン後の出来事の前、final = 自然変動まで込み） */
  private project(eff: CardEffect): { mid: StatState; final: StatState; utilityMid: boolean; polarity: Partial<Record<NegotiationStat, Polarity>> } {
    const s = this.snapshot();
    if (eff.fatigueTo !== undefined) s.fatigue = eff.fatigueTo;
    for (const [k, v] of Object.entries(eff.d ?? {}) as [NegotiationStat, number][]) s[k] += v;
    this.clampAll(s);
    const utilityMid = eff.utilityAfter ?? this.h.utilityOn();
    const mid = { ...s };
    const polarity = { ...(eff.polarity ?? {}) };
    const ev = this.h.postTurn(s, utilityMid, false, polarity, eff);
    this.clampAll(s);
    if (!this.h.isBroken() && !this.wouldBreak(s)) {
      s.fatigue += this.naturalFatigue(ev.utility);
      this.h.natural?.(s);
    }
    this.clampAll(s);
    return { mid, final: s, utilityMid, polarity };
  }

  /** 予測上、このターンで交渉が決裂するか（決裂したら自然変動は起きない） */
  private wouldBreak(s: StatState): boolean {
    return this.h.stats.includes('patience') ? s.patience <= 0 : this.h.stats.includes('tension') && s.tension >= 100;
  }

  preview(card: CardDef): NegotiationDeltaPreview {
    const chance = card.chance?.() ?? null;
    const cur = this.snapshot();
    const ok = this.project(card.resolve(true));
    const ng = chance !== null ? this.project(card.resolve(false)) : null;
    const stats: StatDeltaPreview[] = [];
    for (const k of this.h.stats) {
      const onSuccessDelta = Math.round(ok.final[k] - cur[k]);
      const onFailureDelta = ng ? Math.round(ng.final[k] - cur[k]) : undefined;
      if (onSuccessDelta === 0 && !onFailureDelta) continue;
      const p: StatDeltaPreview = {
        stat: k,
        current: cur[k],
        onSuccessDelta,
        polarity: ok.polarity[k] ?? this.h.polarity(k, onSuccessDelta),
      };
      if (ng && onFailureDelta !== undefined) {
        p.onFailureDelta = onFailureDelta;
        p.failurePolarity = ng.polarity[k] ?? this.h.polarity(k, onFailureDelta);
      }
      stats.push(p);
    }
    return { cardId: card.id, chance, stats };
  }

  run(card: CardDef): NegotiationLine[] {
    const chance = card.chance?.() ?? null;
    const success = chance === null || Math.random() < chance;
    const opening = card.opening();
    const eff = card.resolve(success);
    const before = this.snapshot();
    const proj = this.project(eff);
    eff.apply?.();
    this.turnsUsed++;
    for (const k of ALL_STATS) {
      if (k === 'hostages') continue;
      const d = proj.final[k] - before[k];
      if (d !== 0) this.h.add(k, d);
    }
    const lines = [...opening, ...eff.lines()];
    const ev = this.h.postTurn({ ...proj.mid }, proj.utilityMid, true, {}, eff);
    lines.push(...ev.lines);
    this.lastResult = this.h.isBroken() ? 'breakdown' : !success ? 'fail' : eff.compromise ? 'compromised' : 'success';
    return lines;
  }
}

/** 6 軸の見出し（両モードで同じ順・同じ意味） */
function axisGroups(mode: 'swat' | 'suspect'): NegotiationGroup[] {
  const sw = mode === 'swat';
  return [
    {
      id: 'talk',
      label: t('🗣 対話', '🗣 TALK'),
      hint: sw ? t('まずは話を聞く。信頼の階段はここから登る', 'Start by listening — the trust ladder begins here') : t('まず相手の出方を探り、間を持たせる', 'Probe their approach and keep them talking'),
    },
    {
      id: 'power',
      label: t('💡 電源', '💡 POWER'),
      hint: sw ? t('消耗を早め、電気を取引材料にする', 'Speed up the wear and trade the power') : t('時間をかけ、人質の容体を盾に勝ち取る', 'Win it late, citing the hostages'),
    },
    {
      id: 'supplies',
      label: t('🥪 水・食料', '🥪 FOOD & WATER'),
      hint: t('消耗の回復 ⇔ 居場所の漏洩', 'Fatigue relief ⇔ location leak'),
    },
    { id: 'medical', label: t('⛑ 医療品', '⛑ MEDICAL'), hint: t('唯一の人道的な物資の取引', 'The only humanitarian trade') },
    { id: 'intel', label: t('📡 情報・盗聴', '📡 INTEL & BUGS'), hint: t('相手の様子を探る / 盗聴に備える', 'Probe the other side / guard against bugs') },
    {
      id: 'time',
      label: t('⏳ 時間と準備', '⏳ TIME & PREP'),
      hint: sw ? t('信頼を積むほど、犯人の準備も進む', 'More trust, but they keep fortifying') : t('時間を稼ぐほど補強が進む', 'More time, more fortification'),
    },
    { id: 'pressure', label: t('☠ 心理戦・圧力', '☠ PRESSURE'), hint: t('見返りは大きいが決裂の危険', 'Big payoff, risk of breakdown') },
  ];
}

const toOption = (engine: NegotiationEngine, c: CardDef): NegotiationOption => ({
  id: c.id,
  group: c.axis,
  icon: c.icon,
  get label() {
    return c.label;
  },
  get desc() {
    return c.desc;
  },
  lockedReason: c.lockedReason,
  chance: c.chance,
  requires: c.requires,
  badges: c.badges,
  warn: c.warn,
  autoSkip: c.autoSkip,
  disabledReason: () => c.disabledReason(),
  run: () => engine.run(c),
});

const FATIGUE_COLORS = ['#5cd67d', '#f2c14e', '#ff5555'] as const;

/** 電源の要求の説得力の条件（ターン・室内の消耗・人質） */
export interface PowerGateState {
  turn: number;
  fatigue: number;
  hostages: number;
}
export function powerGateMet(cfg: SiegeNegotiationConfig, s: PowerGateState, requireFatigue = true): boolean {
  const g = cfg.powerGate;
  return s.turn >= g.minTurn && (!requireFatigue || s.fatigue >= g.minFatigue) && s.hostages >= g.minHostages;
}
function powerGateRequirement(cfg: SiegeNegotiationConfig, s: PowerGateState, requireFatigue = true): NegotiationRequirement {
  const g = cfg.powerGate;
  const missing: string[] = [];
  if (s.turn < g.minTurn) missing.push(t(`${g.minTurn} ターン目から`, `from turn ${g.minTurn}`));
  if (requireFatigue && s.fatigue < g.minFatigue) missing.push(t(`消耗不足（${g.minFatigue} 以上必要）`, `fatigue too low (${g.minFatigue}+ needed)`));
  if (s.hostages < g.minHostages) missing.push(t('人質がいない', 'no hostages'));
  const met = missing.length === 0;
  return {
    label: met
      ? requireFatigue
        ? t('室内は限界: 人質の容体を盾にできる', 'Inside is at its limit: the hostages are your argument')
        : t('人質の容体を盾にできる', 'The hostages are your argument')
      : missing.join(' / '),
    met,
    note: t(`説得力が弱い: 成功率 ×${g.penaltyMul}・忍耐 −${g.patiencePenalty}`, `Weak case: odds ×${g.penaltyMul}, patience −${g.patiencePenalty}`),
  };
}

// ======================================================================
// 容疑者モード: 自分（立てこもり犯）が SWAT の交渉人と取引する
// ======================================================================

export interface SuspectNegotiationContext {
  /** 交渉のルール（siege.json の negotiation） */
  cfg: SiegeNegotiationConfig;
  /** 交渉材料になる人質（生存・未解放・未拘束） */
  hostages(): NegotiationHostage[];
  releaseHostage(c: NegotiationHostage): void;
  /** 準備時間（突入までの秒数）を加算 */
  addPrep(sec: number): void;
  /** 交渉決裂: 準備時間を短縮して即突入 */
  breakdown(): void;
  prepSec(): number;
  /** いま持っている救急キットの数（交渉で受け取った分は交渉の結果として突入準備の開始時に渡る） */
  medkitCount(): number;
  /** 救急キットの仕様 */
  medkitSpec(): { holdSec: number; heal: number; tradeCount: number };
  /** 突入班を 1 名下げさせる。成功で true */
  withdrawSwat(): boolean;
  swatCount(): number;
  /** 仲間の容疑者 NPC（士気が上がると投降しにくく、粘り強く戦う） */
  allies(): NegotiationSuspect[];
  /** 現在の消耗（0..100） */
  fatigue(): number;
  setFatigue(v: number): void;
  /** 差し入れの下限値（siege.supplyFatigue） */
  supplyFatigue(): number;
  /** SWAT に電気を止められたときの消耗の増加（siege.powerCutFatigue） */
  powerCutFatigue(): number;
  /** 突入時点の籠城経過時間（siege.startHour）。交渉はこの時間までに終わる */
  siegeHour(): number;
  /** 交渉開始時点の籠城経過時間（siege.negotiationStartHour。未指定なら 1） */
  negotiationStartHour?(): number;
  /** 消耗の段階（表示の色分け用。siege.player.tiers に従う） */
  fatigueTier(): 0 | 1 | 2;
  /** 差し入れに乗じて偵察された（突入時に SWAT がプレイヤーの部屋を知る） */
  markScouted(): void;
  /** 偵察が無効になった（盗聴器・カメラを見つけて壊した） */
  clearScouted?(): void;
  /** 受け渡し・盗聴で SWAT に漏れる容疑者側の部屋 ID（プレイヤーのいる部屋など） */
  leakRoomIds?(): string[];
  /** 「探りを入れる」で聞き出せる SWAT の様子（例: 突入口・方針） */
  swatPlanHint?(): string;
  /** 「探りを入れる」で段階的に聞き出せる SWAT の詳細情報 */
  swatIntel?: {
    stage1(): string;
    stage2(): string;
    stage3(): string;
  };
  /** 「探りを入れる」の到達段階が更新されたとき（HUD / ミニマップ連携用） */
  onProbeStage?(stage: 1 | 2 | 3): void;
  /** 進行度に応じたカード解放マップ（省略時は全解放） */
  unlockedCards?: Partial<Record<SuspectNegotiationCardId, boolean>>;
  /** 建物の電源（未指定なら電源まわりの選択肢・イベントは出ない） */
  power?: NegotiationPowerCtl;
}

/** 容疑者側の交渉のシナリオ（UI 用 + 共通の結果） */
export type SuspectNegotiationScenario = NegotiationScenario & {
  outcome(): NegotiationOutcome;
  lastResult(): NegotiationResult | null;
};

/**
 * 電源（落とすな / 戻せ）・水食料・救急キット・探り / 盗聴の警戒・時間稼ぎ / 人質と時間・鼓舞 / 脅迫。
 * SWAT 側の「忍耐」が 0 になると交渉決裂で即突入。人質を手放すほど盾が減るトレードオフ。
 */
export function buildSuspectNegotiation(ctx: SuspectNegotiationContext): SuspectNegotiationScenario {
  const cfg = ctx.cfg;
  let patience = 100;
  const MAX_TURNS = 7;
  // 交渉は negotiationStartHour（約 1 時間目）に始まり、MAX_TURNS 手で startHour（約 6 時間目）の突入に至る。
  const openHour = (): number => ctx.negotiationStartHour?.() ?? 1;
  const nowHour = (): number => Math.max(1, Math.round(openHour() + ((ctx.siegeHour() - openHour()) * engine.turnsUsed) / MAX_TURNS));
  let broken = false;
  const power = ctx.power;
  /** 交渉が始まった時点で、すでに電気が止められていた */
  const cutAtStart = !!power && !power.utilityOn();
  /** SWAT が電気を止めたか（交渉中に止めるのは 1 回だけ） */
  let swatCutPower = cutAtStart;
  /** 電源の約束を勝ち取った（もう止めない / 戻した） */
  let powerPromised = false;
  /** SWAT が突入と同時に電気を止めるかのくじ（状態が決まれば結果も決まる） */
  const swatCutRoll = Math.random();
  let stallCount = 0;
  let rallyCount = 0;
  let threatCount = 0;
  const released: string[] = [];
  const gains: string[] = [];
  let suppliesReceived = false;
  let comfortReceived = false;
  let medkitReceived = false;
  let demandMedsReceived = false;
  let medkitsGiven = 0;
  let probeStage: 0 | 1 | 2 | 3 = 0;
  const probeSummary: [string | null, string | null, string | null] = [null, null, null];
  /** SWAT の盗聴（差し入れのカメラ / スローフォン）が仕込まれている */
  let bugPlanted = false;
  let bugDiscovered = false;
  let throwPhoneRolled = false;
  let throwPhoneReceived = false;
  const leaked = new Set<string>();
  /** SNS 生配信の映像から特定された部屋（盗聴器調査 sus_sweep では消せない） */
  const mediaLeaked = new Set<string>();
  let mediaAppealed = false;
  let prepBonus = 0;
  let withdrawn = 0;

  const activeAllies = (): NegotiationSuspect[] =>
    ctx.allies().filter((s) => s.alive && s.state !== SuspectState.SURRENDER && s.state !== SuspectState.ARRESTED);
  const teamMorale = (): number => {
    const a = activeAllies();
    return a.length === 0 ? 0 : a.reduce((sum, s) => sum + s.morale.value, 0) / a.length;
  };
  const shiftMorale = (d: number): void => {
    for (const s of activeAllies()) s.adjustMorale(d);
  };
  const hasAllies = (): boolean => activeAllies().length > 0;
  /**
   * 鏡合わせの進行度: 対抗手段のカードが未解放のうちは、SWAT 側もその手を使わない
   * （「調べる」未解放 → スローフォンを差し入れない / 「電源を落とすな」未解放 → 突入と同時に停電させない）
   */
  const cardUnlocked = (k: SuspectNegotiationCardId): boolean => ctx.unlockedCards?.[k] !== false;
  const leak = (): void => {
    bugPlanted = true;
    ctx.markScouted();
    for (const id of ctx.leakRoomIds?.() ?? []) leaked.add(id);
  };

  let engine!: NegotiationEngine;
  const gateState = (): PowerGateState => ({ turn: engine.turnsUsed + 1, fatigue: ctx.fatigue(), hostages: ctx.hostages().length });
  const keepGateMet = (): boolean => powerGateMet(cfg, gateState(), false);
  const keepGatePenalty = (): number => (keepGateMet() ? 0 : cfg.powerGate.patiencePenalty);
  const backGateMet = (): boolean => powerGateMet(cfg, gateState(), true);
  const backGatePenalty = (): number => (backGateMet() ? 0 : cfg.powerGate.patiencePenalty);
  /** 電源の要求の成功率: 忍耐・室内の消耗で上がり、条件未達なら大きく下がる */
  const powerChance = (met: boolean): number =>
    clamp(0.2 + patience / 160 + (ctx.fatigue() - 50) / 120, 0.1, 0.9) * (met ? 1 : cfg.powerGate.penaltyMul);
  const stallChance = (): number => clamp(patience / 110 - stallCount * 0.15, 0.1, 0.9);
  const rallyChance = (): number => clamp(0.55 + patience / 250, 0.4, 0.9);
  const rallyGain = (): number => [22, 14, 8][rallyCount] ?? 8;
  const threatChance = (): number => clamp(0.42 + Math.min(5, ctx.hostages().length) * 0.06 - threatCount * 0.08, 0.25, 0.75);
  const probeChance = (): number => clamp(0.42 + patience / 200 - probeStage * 0.08, 0.2, 0.92);
  const sweepChance = (): number => 0.7;
  const demandMedsGateMet = (): boolean => ctx.fatigue() >= 55;
  const demandMedsChance = (): number =>
    clamp(0.35 + patience / 220 + (ctx.fatigue() - 50) / 140, 0.25, 0.88) * (demandMedsGateMet() ? 1 : 0.5);
  const mediaAppealChance = (): number =>
    clamp(0.55 + Math.min(4, ctx.hostages().length) * 0.06 + patience / 450, 0.68, 0.92);
  const needHostage = (): string | null => (ctx.hostages().length === 0 ? t('交換できる人質がいない', 'No hostages left to trade') : null);
  const requireHostage = (): string | null => (ctx.hostages().length === 0 ? t('人質がいないと要求が通らない', 'Need hostages for this demand') : null);
  const patienceWarn = (dp: number): string | undefined =>
    patience + dp <= 0 ? t('忍耐が尽きて交渉決裂（即突入）', 'Patience runs out — immediate breach') : undefined;
  const hostageBadges = (): string[] => [t('人質 −1', 'Hostage −1'), ...(hasAllies() ? [t('仲間が動揺', 'Crew shaken')] : [])];

  /** 人質 1 人と引き換え（解放・士気の低下は副作用、差分は呼び出し側） */
  const releaseOne = (): void => {
    const h = ctx.hostages()[0];
    if (!h) return;
    ctx.releaseHostage(h);
    released.push(h.id);
  };
  const tradeLines = (gain: string, theirLine: string): NegotiationLine[] => [
    { text: theirLine, tone: 'them' },
    {
      text: t(`人質 1 名を解放 → ${gain}（残りの人質 ${ctx.hostages().length} 名）`, `Released 1 hostage → ${gain} (${ctx.hostages().length} left)`),
      tone: 'good',
    },
    ...(hasAllies()
      ? [{ text: t('仲間「おい、切り札を手放してどうする……」', 'Crew: "Hey, why are you giving up our leverage...?"'), tone: 'bad' as const }]
      : []),
  ];
  const tradeMorale = (): StatMap => (hasAllies() ? { morale: -10 } : {});

  const lockedBy = (key: SuspectNegotiationCardId, id: string): string | undefined =>
    ctx.unlockedCards?.[key] === false ? t(`容疑者 Lv.${unlockLevel('suspect', id)} で解放`, `Unlocks at Suspect Lv.${unlockLevel('suspect', id)}`) : undefined;

  const prepForecastText = (sec: number): string =>
    sec < 15
      ? t('見込み: 武器改造も未完のまま突入', 'est.: breach before weapon mods')
      : sec < 45
        ? t('見込み: 銃器改造＋初期資材', 'est.: weapon mods + initial kit')
        : sec < 80
          ? t('見込み: 銃器改造＋予備弾・補強強化', 'est.: weapon mods + extra mags & stronger planks')
          : t('見込み: 銃器改造＋予備弾複数・重補強・追加罠', 'est.: weapon mods + multi-mags, heavy planks & extra traps');

  const cards: CardDef[] = [
    // ---- 1. 電源 ----
    {
      id: 'sus_keep_power',
      axis: 'power',
      icon: '🔌',
      label: t('電源を落とすな', "Don't Cut the Power"),
      lockedReason: lockedBy('keep_power', 'neg:keep_power'),
      desc: t('人質の容体を盾に、突入後もしばらく電気を止めさせない約束を取る', 'Use the hostages’ condition to make them promise the lights stay on'),
      requires: () => powerGateRequirement(cfg, gateState(), false),
      chance: () => powerChance(keepGateMet()),
      badges: () => [t(`突入後 ${cfg.powerLockSec} 秒ロック`, `${cfg.powerLockSec}s lock after breach`)],
      warn: () => patienceWarn(-18 - keepGatePenalty()),
      disabledReason: () =>
        !power ? t('電源は操作できない', 'Power cannot be controlled') : !power.utilityOn() ? t('電気はもう止められている', 'Power is already cut') : powerPromised ? t('約束はもう取った', 'Promise already secured') : null,
      opening: () => [
        {
          text: keepGateMet()
            ? t('あなた「電気だけは止めるな。人質はもう何時間もこの暑さで限界だ。止めたら倒れるぞ」', 'You: "Do NOT cut the power. The hostages have been in this heat for hours. Kill the AC and they drop."')
            : t('あなた「電気を止めるなよ。いいな」', 'You: "Don\'t you dare cut the power. Got it?"'),
          tone: 'me',
        },
      ],
      resolve: (ok) => ({
        d: { patience: (ok ? -8 : -18) - keepGatePenalty() },
        powerPromise: ok,
        apply: () => {
          if (!ok) return;
          powerPromised = true;
          gains.push(t('電源の約束', 'Power promise'));
        },
        lines: () =>
          ok
            ? [
                { text: t('交渉人「……わかった。人質のためだ、電気は止めない」', 'Negotiator: "...Understood. For the hostages, the power stays on."'), tone: 'them' },
                { text: t(`約束を取った: 突入から ${cfg.powerLockSec} 秒は SWAT も電源を落とせない`, `Promise secured: SWAT can't cut the power for ${cfg.powerLockSec}s after the breach`), tone: 'good' },
              ]
            : [
                {
                  text: keepGateMet()
                    ? t('交渉人「約束はできない」', 'Negotiator: "I can\'t promise that."')
                    : t('交渉人「人質は元気そうじゃないか。そんな約束はしない」', 'Negotiator: "The hostages sound fine to me. No deal."'),
                  tone: 'them',
                },
                { text: t('拒否された: 忍耐が低下', 'Refused: patience dropped'), tone: 'bad' },
              ],
      }),
    },
    {
      id: 'sus_power_back',
      axis: 'power',
      icon: '💡',
      label: t('電気を戻せ', 'Turn the Power Back On'),
      desc: t('止められた電気を戻させる。人質が憔悴しきっているほど通りやすい', 'Make them restore the power. The more drained the hostages, the better it lands'),
      requires: () => powerGateRequirement(cfg, gateState(), true),
      chance: () => powerChance(backGateMet()),
      badges: () => [t(`戻れば突入後 ${cfg.powerLockSec} 秒ロック`, `${cfg.powerLockSec}s lock after breach`)],
      warn: () => patienceWarn(-18 - backGatePenalty()),
      disabledReason: () =>
        !power ? t('電源は操作できない', 'Power cannot be controlled') : power.utilityOn() ? t('電気は止められていない', 'Power has not been cut') : null,
      opening: () => [
        {
          text: backGateMet()
            ? pick([
                t('あなた「電気を戻せ！ 人質に持病持ちがいる。冷やしておく薬がもう何時間もぬるいままだ」', 'You: "Turn the power back on! A hostage has a condition — their meds have been warm for hours."'),
                t('あなた「何時間も冷房無しだ。人質はもう憔悴しきってる。倒れても知らねえぞ」', 'You: "Hours without AC. The hostages are completely drained. If they collapse, that\'s on you."'),
              ])
            : t('あなた「電気を戻せ。暑くてかなわねえ」', 'You: "Turn the power back on. It\'s boiling in here."'),
          tone: 'me',
        },
      ],
      resolve: (ok) => ({
        d: { patience: (ok ? -8 : -18) - backGatePenalty() },
        utilityAfter: ok ? true : undefined,
        powerPromise: ok,
        apply: () => {
          if (!ok) return;
          power!.restoreUtility();
          swatCutPower = true;
          powerPromised = true;
          gains.push(t('電気の復旧', 'Power restored'));
        },
        lines: () =>
          ok
            ? [
                { text: t('交渉人「……人質のためだ。電気は戻す」', 'Negotiator: "...For the hostages. Power\'s coming back."'), tone: 'them' },
                { text: t(`電気が戻った。突入から ${cfg.powerLockSec} 秒は止められない`, `Power is back. It can't be cut for ${cfg.powerLockSec}s after the breach`), tone: 'good' },
              ]
            : [
                {
                  text: ctx.hostages().length > 0
                    ? t('交渉人「電気は、人質を出してからの話だ」', 'Negotiator: "Power comes after you release someone."')
                    : t('交渉人「人質もいないのに、何を言っている」', 'Negotiator: "You have no hostages. Why would we?"'),
                  tone: 'them',
                },
                { text: t('拒否された: 忍耐が低下', 'Refused: patience dropped'), tone: 'bad' },
              ],
      }),
    },
    // ---- 2. 水・食料 ----
    {
      id: 'sus_supplies',
      axis: 'supplies',
      icon: '💧',
      label: t('水・食料を要求', 'Demand Food & Water'),
      desc: t('室内の消耗を一定量回復する代わりに、受け渡し口から居場所を覗かれる', 'Relieves fatigue inside, but the hand-off lets them peek at where you are'),
      lockedReason: lockedBy('supplies', 'neg:supplies'),
      badges: () => [t(`消耗 −${cfg.supplyFatigueRecover}`, `Fatigue −${cfg.supplyFatigueRecover}`), t('居場所が漏れる', 'Location leaks')],
      disabledReason: () => (suppliesReceived ? t('差し入れはもう受け取った', 'Supplies already received') : null),
      opening: () => [{ text: t('あなた「水と食い物をよこせ。話はそれからだ」', 'You: "Food and water. Then we talk."'), tone: 'me' }],
      resolve: () => ({
        fatigueTo: Math.min(ctx.fatigue(), Math.max(ctx.supplyFatigue(), ctx.fatigue() - cfg.supplyFatigueRecover)),
        d: { patience: 5, ...(hasAllies() ? { morale: 4 } : {}) },
        compromise: true,
        polarity: { fatigue: 'good' },
        apply: () => {
          suppliesReceived = true;
          leak();
          gains.push(t('水・食料', 'Food & Water'));
        },
        lines: () => [
          { text: t('交渉人「……いいだろう。玄関前に置く」', 'Negotiator: "...Fine. We\'ll leave it at the front door."'), tone: 'them' },
          { text: t(`消耗が ${Math.round(ctx.fatigue())} に和らいだ`, `Fatigue eased to ${Math.round(ctx.fatigue())}`), tone: 'good' },
          { text: t('（受け取るとき、外から中を覗かれた気がする……）', '(While you grabbed it, it felt like someone looked inside...)'), tone: 'bad' },
        ],
      }),
    },
    {
      id: 'sus_comfort_items',
      axis: 'supplies',
      icon: '☕',
      label: t('嗜好品（珈琲・煙草）を要求', 'Demand Coffee & Cigarettes'),
      desc: t('ドア下の隙間から差し入れさせ、居場所を悟られず消耗を少し癒やして時間も稼ぐ', 'Slipped through the door gap with no location leak — eases fatigue slightly and buys time'),
      lockedReason: lockedBy('comfort_items', 'neg:comfort_items'),
      badges: () => [t('消耗 −12', 'Fatigue −12'), t('位置漏れなし', 'No location leak')],
      warn: () => patienceWarn(-8),
      disabledReason: () => requireHostage() ?? (comfortReceived ? t('嗜好品はもう受け取った', 'Comfort items already received') : null),
      opening: () => [
        {
          text: t(
            `あなた「もう ${nowHour()} 時間だ。熱い珈琲と煙草を郵便受けかドアの隙間から押し込め。覗いたらただじゃ置かねえぞ」`,
            `You: "It's been ${nowHour()} hours. Slide hot coffee and cigarettes through the slot — and keep your heads back."`,
          ),
          tone: 'me',
        },
      ],
      resolve: () => {
        const cur = ctx.fatigue();
        return {
          fatigueTo: Math.min(cur, Math.max(ctx.supplyFatigue(), cur - 12)),
          d: { patience: -8, prepSeconds: 10, ...(hasAllies() ? { morale: 4 } : {}) },
          apply: () => {
            comfortReceived = true;
            prepBonus += 10;
            gains.push(t('嗜好品（珈琲・煙草）', 'Coffee & Cigarettes'));
          },
          lines: () => [
            { text: t('交渉人「……わかった、ドア下の隙間から小包だけ押し込む。少し落ち着いてくれ」', 'Negotiator: "...Alright, we\'ll slide a small pack under the door. Just take it easy."'), tone: 'them' },
            { text: t(`居場所を覗かれずに一息ついた（消耗 ${Math.round(ctx.fatigue())} / 突入まで ${Math.round(ctx.prepSec())} 秒）`, `Took a breather without exposing your room (fatigue ${Math.round(ctx.fatigue())} / breach in ${Math.round(ctx.prepSec())}s)`), tone: 'good' },
          ],
        };
      },
    },
    // ---- 3. 医療品 ----
    {
      id: 'sus_medkit_trade',
      axis: 'medical',
      icon: '⛑',
      label: t('人質と交換: 救急キット', 'Trade Hostage: Medkit'),
      desc: (() => {
        const m = ctx.medkitSpec();
        return t(`確実に手に入る（H 長押し ${m.holdSec} 秒で HP +${m.heal}）。鎮痛剤で消耗も少し和らぐ`, `Guaranteed (hold H ${m.holdSec}s: +${m.heal} HP). Painkillers ease the fatigue too`);
      })(),
      lockedReason: lockedBy('trade_medkit', 'neg:trade_medkit'),
      badges: hostageBadges,
      disabledReason: () => needHostage() ?? (medkitReceived ? t('救急キットはもう受け取った', 'Medkit already received') : null),
      opening: () => [
        { text: t('あなた「人質を 1 人出す。代わりに救急キットをよこせ」', 'You: "One hostage walks. I want a medkit in return."'), tone: 'me' },
      ],
      resolve: () => {
        const n = ctx.medkitSpec().tradeCount;
        return {
          d: { hostages: -1, medkits: n, fatigue: -cfg.painkillerFatigue, patience: 5, ...tradeMorale() },
          apply: () => {
            medkitReceived = true;
            medkitsGiven += n;
            releaseOne();
            gains.push(t('救急キット', 'Medkit'));
          },
          lines: () => tradeLines(t(`救急キット ×${n}`, `Medkit ×${n}`), t('交渉人「……医療品なら渡そう。人質が先だ」', 'Negotiator: "...Medical supplies we can do. The hostage comes out first."')),
        };
      },
    },
    {
      id: 'sus_demand_meds',
      axis: 'medical',
      icon: '💊',
      label: t('人質用の常備薬を要求', 'Demand Hostage Meds'),
      desc: t('憔悴した人質の持病・頭痛を理由に、人質を解放せず救急キットと手配時間を引き出す（位置は漏れる）', 'Cite worn-out hostages to get medical supplies and time without releasing anyone (leaks location)'),
      lockedReason: lockedBy('demand_meds', 'neg:demand_meds'),
      requires: () => {
        const met = demandMedsGateMet();
        return {
          label: met
            ? t('室内が憔悴（消耗 55+）: 薬の要求に説得力がある', 'Worn out inside (fatigue 55+): strong case for meds')
            : t('消耗不足（55 以上必要）', 'Fatigue too low (55+ needed)'),
          met,
          note: t('説得力が弱い: 成功率 ×0.5', 'Weak case: odds ×0.5'),
        };
      },
      chance: demandMedsChance,
      badges: () => [t('人質消費なし', 'No hostage spent'), t('居場所が漏れる', 'Location leaks')],
      warn: () => patienceWarn(-14),
      disabledReason: () => requireHostage() ?? (demandMedsReceived ? t('常備薬はもう受け取った', 'Hostage meds already received') : null),
      opening: () => [
        {
          text: demandMedsGateMet()
            ? t(
                `あなた「${nowHour()} 時間も閉じ込められて人質が頭痛と動悸を訴えてる。常備薬と鎮痛剤を今すぐ回せ！」`,
                `You: "After ${nowHour()} hours in here a hostage is having chest pains and migraines. Send in meds and painkillers now!"`,
              )
            : t('あなた「人質用の薬と救急品を差し入れろ。手ぶらで待たせる気か」', 'You: "Send in meds and first-aid supplies for the hostages."'),
          tone: 'me',
        },
      ],
      resolve: (ok) => ({
        d: ok ? { medkits: 1, fatigue: -10, prepSeconds: 15, patience: -14 } : { patience: -12 },
        compromise: ok,
        apply: () => {
          if (!ok) return;
          demandMedsReceived = true;
          medkitsGiven += 1;
          prepBonus += 15;
          leak();
          gains.push(t('常備薬・救急キット', 'Hostage Meds & Kit'));
        },
        lines: () =>
          ok
            ? [
                { text: t('交渉人「……医療班に薬を揃えさせる、少し待て。玄関先に置くから人質に飲ませてくれ」', 'Negotiator: "...Medics are putting the kit together, hold on. Leaving it by the door for the hostage."'), tone: 'them' },
                { text: t(`人質を温存したまま救急キット ×1 と準備時間 +15 秒を獲得`, `Secured Medkit ×1 and +15s prep without releasing a hostage`), tone: 'good' },
                { text: t('（薬の袋を回収した際、外から気配を探られた……）', '(While grabbing the medicine bag, they got a read on your location...)'), tone: 'bad' },
              ]
            : [
                { text: t('交渉人「薬が必要なら、その人質を外に出して医師に診せるのが筋だ」', 'Negotiator: "If someone needs meds, let them walk out so our doctors can treat them."'), tone: 'them' },
                { text: t('要求を退けられた: 忍耐が低下（再試行可）', 'Demand rejected: patience dropped (can retry)'), tone: 'bad' },
              ],
      }),
    },
    // ---- 4. 情報・盗聴 ----
    {
      id: 'sus_probe',
      axis: 'talk',
      icon: '🕵',
      get label() {
        return probeStage === 0
          ? t('通話で探りを入れる (1/3)', 'Probe Them on the Call (1/3)')
          : probeStage === 1
            ? t('さらに装備を探る (2/3)', 'Probe Gear & Tactics (2/3)')
            : t('突入口を特定する (3/3)', 'Pinpoint Entry Point (3/3)');
      },
      get desc() {
        return probeStage === 0
          ? t('世間話に混ぜて、突入班の人数・編成・方針を聞き出す', 'Learn the entry team size, squads and entry posture')
          : probeStage === 1
            ? t('無線の気配から防弾盾・閃光弾・ガス・C2 の有無を探る', 'Check for ballistic shields, flashbangs, CS gas and C2')
            : t('包囲の配置から狙っている突入口の方角と場所を絞る', 'Narrow down which entry doors they are staging on');
      },
      lockedReason: lockedBy('probe', 'neg:probe'),
      chance: probeChance,
      warn: () => patienceWarn(-(12 + probeStage * 2)),
      disabledReason: () => (probeStage >= 3 ? t('突入計画はすべて聞き出した', 'All entry intel gathered') : null),
      opening: () => [
        {
          text:
            probeStage === 0
              ? t('あなた「外は何人いるんだ？ どうせ突っ込んでくる気なんだろ」', 'You: "How many of you out there? You\'re planning to rush in, aren\'t you?"')
              : probeStage === 1
                ? t('あなた「盾やガスまで持ち込んでるんだろう？ 本気でやる気か」', 'You: "You brought shields and gas out there, didn\'t you?"')
                : t('あなた「どうせ裏口か正面から回り込むんだろう。見え見えなんだよ」', 'You: "You\'re stacked up by the back or front door, aren\'t you? I can hear you."'),
          tone: 'me',
        },
      ],
      resolve: (ok) => {
        const stageAtRun = probeStage;
        const nextStage = Math.min(3, stageAtRun + 1) as 1 | 2 | 3;
        const buildIntel = (): string => {
          if (nextStage === 1) {
            return ctx.swatIntel
              ? ctx.swatIntel.stage1()
              : t(
                  `突入班 ${ctx.swatCount()} 名${ctx.swatPlanHint ? ` / ${ctx.swatPlanHint()}` : ''}`,
                  `${ctx.swatCount()} on the entry team${ctx.swatPlanHint ? ` / ${ctx.swatPlanHint()}` : ''}`,
                );
          }
          if (nextStage === 2) {
            return ctx.swatIntel
              ? ctx.swatIntel.stage2()
              : t('装備: 閃光弾・CSガス・C2 の携行を確認', 'Gear: flashbangs, CS gas and C2 confirmed');
          }
          return ctx.swatIntel
            ? ctx.swatIntel.stage3()
            : t('突入口の方角を特定（準備中 HUD・地図に表示）', 'Entry point pinpointed (shown on prep HUD & map)');
        };
        return {
          d: { patience: ok ? -(5 + stageAtRun) : -(12 + stageAtRun * 2) },
          apply: () => {
            if (!ok) return;
            probeStage = nextStage;
            probeSummary[nextStage - 1] = buildIntel();
            ctx.onProbeStage?.(nextStage);
            gains.push(t(`SWAT 情報 (${nextStage}/3)`, `SWAT Intel (${nextStage}/3)`));
          },
          lines: () =>
            ok
              ? [
                  {
                    text:
                      nextStage === 1
                        ? t('交渉人「……誰も無茶はしない。私たちは待っている」 — 背後の無線が聞こえた', 'Negotiator: "...No one is rushing anything. We\'re waiting." — You hear radio chatter behind them.')
                        : nextStage === 2
                          ? t('交渉人「安全確保のためだ、必要な装備は揃えている」 — 無線から装備の指示が漏れた', 'Negotiator: "Standard safety procedure — we have what we need." — Gear chatter leaks over the radio.')
                          : t('交渉人「……班ごとに配置は決まっている」 — 周囲の気配から突入口が読めた', 'Negotiator: "...Each team already has its assignment." — You piece together their entry points.'),
                    tone: 'them',
                  },
                  {
                    text: t(`情報 (${nextStage}/3): ${probeSummary[nextStage - 1] ?? ''}`, `Intel (${nextStage}/3): ${probeSummary[nextStage - 1] ?? ''}`),
                    tone: 'good',
                  },
                ]
              : [
                  { text: t('交渉人「それは言えない。話を戻そう」', 'Negotiator: "I can\'t tell you that. Let\'s get back on track."'), tone: 'them' },
                  { text: t('はぐらかされた: 忍耐が低下', 'Deflected: patience dropped'), tone: 'bad' },
                ],
        };
      },
    },
    {
      id: 'sus_sweep',
      axis: 'intel',
      icon: '🔍',
      label: t('差し入れ・電話を調べる', 'Sweep for Bugs'),
      lockedReason: lockedBy('sweep', 'neg:probe'),
      desc: t('差し入れの袋や渡された電話に盗聴器・カメラが無いか探す', 'Search the supply bag and the phone they gave you for bugs and cameras'),
      chance: sweepChance,
      warn: () => patienceWarn(-6),
      disabledReason: () =>
        !suppliesReceived && !demandMedsReceived && !throwPhoneReceived
          ? t('調べる対象（差し入れ・専用電話）がまだ無い', 'Nothing delivered yet to sweep')
          : !bugPlanted
            ? t('届いた物はすべて調査済み', 'Everything received is already clean')
            : null,
      opening: () => [{ text: t('（通話を保留にして、届いた物を分解して調べる）', '(You put them on hold and take apart what they sent in.)'), tone: 'me' }],
      resolve: (ok) => {
        const found = ok && bugPlanted;
        return {
          d: found ? (hasAllies() ? { morale: 8 } : {}) : { patience: -6 },
          apply: () => {
            if (!found) return;
            bugDiscovered = true;
            bugPlanted = false;
            leaked.clear();
            if (mediaLeaked.size === 0) ctx.clearScouted?.();
            gains.push(t('盗聴器を除去', 'Bug removed'));
          },
          lines: () =>
            found
              ? [
                  { text: t('あなた「……ふざけやがって、盗聴器が仕込んであったぞ！」', 'You: "...You snakes. There was a bug in here!"'), tone: 'me' },
                  {
                    text:
                      mediaLeaked.size > 0
                        ? t('盗聴器を壊した（ただし生配信で映った部屋はすでに特定されている）', 'Bug destroyed (though the room shown on livestream remains known)')
                        : t('盗聴器を壊した: SWAT はもうあなたの居場所を知らない', 'Bug destroyed: SWAT no longer knows where you are'),
                    tone: 'good',
                  },
                ]
              : [
                  { text: t('見落とした。電話を保留にされて交渉人は苛立っている（再調査可）', 'You missed it. The negotiator is annoyed at the hold (can sweep again)'), tone: 'bad' },
                ],
        };
      },
    },
    // ---- 5. 時間と準備 ----
    {
      id: 'sus_stall',
      axis: 'talk',
      icon: '⏳',
      label: t('時間稼ぎ', 'Stall for Time'),
      desc: t('車やヘリを要求して引き延ばす。繰り返すほど見抜かれる', 'Demand a car or a chopper to drag it out. Harder to pull off twice'),
      lockedReason: lockedBy('stall', 'neg:stall'),
      chance: stallChance,
      warn: () => patienceWarn(-30),
      disabledReason: () => null,
      opening: () => [
        {
          text: t(
            `あなた「${pick(['逃走用の車を用意しろ。満タンでだ', '弁護士とテレビ局を呼べ', 'ヘリを屋上に回せ、話はそれからだ'])}」`,
            `You: "${pick(['Get me a getaway car, full tank.', 'Bring a lawyer and the press out here.', 'Put a chopper on the roof, then we talk.'])}"`,
          ),
          tone: 'me',
        },
      ],
      resolve: (ok) => ({
        d: ok ? { prepSeconds: 25, patience: -12, ...(hasAllies() ? { morale: 4 } : {}) } : { patience: -30 },
        apply: () => {
          stallCount++;
          if (ok) prepBonus += 25;
        },
        lines: () =>
          ok
            ? [
                { text: t('交渉人「……わかった、手配に時間がかかる。少し待ってくれ」', 'Negotiator: "...Understood, it takes time to arrange. Hold tight."'), tone: 'them' },
                { text: t(`時間稼ぎ成功: 突入まで ${Math.round(ctx.prepSec())} 秒`, `Stalled: ${Math.round(ctx.prepSec())}s until breach`), tone: 'good' },
              ]
            : [
                { text: t('交渉人「時間稼ぎなのはわかっている。いい加減にしろ」', 'Negotiator: "We know you\'re stalling. Cut the games."'), tone: 'them' },
                { text: t('見抜かれた: 忍耐が大きく低下', 'Bluff called: patience dropped sharply'), tone: 'bad' },
              ],
      }),
    },
    {
      id: 'sus_trade_time',
      axis: 'time',
      icon: '⏱',
      label: t('人質と交換: 時間', 'Trade Hostage: Time'),
      desc: t('人質を出す代わりに突入を待たせる。確実だが盾が減る', 'Release a hostage to hold off the breach. Guaranteed, but one shield fewer'),
      lockedReason: lockedBy('trade_time', 'neg:trade_time'),
      badges: hostageBadges,
      disabledReason: needHostage,
      opening: () => [{ text: t('あなた「人質を 1 人出す。その代わり、しばらく待て」', 'You: "One hostage walks. In exchange, you wait."'), tone: 'me' }],
      resolve: () => ({
        d: { hostages: -1, prepSeconds: 40, patience: 15, ...tradeMorale() },
        apply: () => {
          releaseOne();
          prepBonus += 40;
          gains.push(t('準備時間 +40 秒', 'Prep +40s'));
        },
        lines: () => tradeLines(t('準備時間 +40 秒', 'Prep Time +40s'), t('交渉人「誠意は受け取った。こちらも待とう」', 'Negotiator: "Good faith noted. We\'ll hold off for now."')),
      }),
    },
    // ---- 6. 心理戦・圧力 ----
    {
      id: 'sus_rally',
      axis: 'pressure',
      icon: '📣',
      label: t('強気の要求で仲間を鼓舞', 'Rally Crew with Bold Demands'),
      desc: t('通話を仲間に聞かせて奮い立たせる。繰り返すほど効果は薄れる', 'Let your crew hear you stand firm. Diminishing returns'),
      lockedReason: lockedBy('rally', 'neg:rally'),
      chance: rallyChance,
      warn: () => patienceWarn(-20),
      disabledReason: () =>
        !hasAllies() ? t('鼓舞する仲間がいない', 'No active crew to rally') : rallyCount >= 3 ? t('仲間はもう十分に奮い立っている', 'Crew is already fired up') : null,
      opening: () => [
        {
          text: t(
            `あなた「${pick(['俺たちは本気だ。全員で最後までやる', '聞こえたか、お前ら！ 警察は手出しできねえ！'])}」`,
            `You: "${pick(["We're not bluffing. We see this through together!", "Hear that, boys?! The cops can't touch us!"])}"`,
          ),
          tone: 'me',
        },
      ],
      resolve: (ok) => {
        const gain = ok ? rallyGain() : Math.round(rallyGain() / 3);
        return {
          d: { morale: gain, patience: ok ? -10 : -20 },
          apply: () => {
            rallyCount++;
            if (ok) gains.push(t('仲間の士気↑', 'Crew Morale ↑'));
          },
          lines: () =>
            ok
              ? [
                  { text: t('交渉人「……落ち着いてくれ」', 'Negotiator: "...Calm down."'), tone: 'them' },
                  { text: t(`仲間「よし……やってやる！」（士気 ${Math.round(teamMorale())}）`, `Crew: "Alright... let's do this!" (morale ${Math.round(teamMorale())})`), tone: 'good' },
                ]
              : [
                  { text: t('交渉人「虚勢を張っても状況は変わらない」', 'Negotiator: "Bluster won\'t change your situation."'), tone: 'them' },
                  { text: t('空回り: 忍耐が大きく低下', 'Fell flat: patience dropped sharply'), tone: 'bad' },
                ],
        };
      },
    },
    {
      id: 'sus_threaten',
      axis: 'pressure',
      icon: '☠',
      label: t('脅迫して包囲を緩めさせる', 'Threaten to Pull Back Perimeter'),
      desc: t('人質の命を盾に突入班を下げさせる（最大 2 回）。外せば即突入もありうる', 'Use the hostages to force an officer off the team (max 2). Miss, and they may breach now'),
      lockedReason: lockedBy('threaten', 'neg:threaten'),
      chance: threatChance,
      badges: () => [t('突入班 −1', 'Entry team −1'), t(`残り ${Math.max(0, 2 - threatCount)}/2 回`, `${Math.max(0, 2 - threatCount)}/2 left`)],
      warn: () => patienceWarn(-45),
      disabledReason: () =>
        ctx.hostages().length === 0
          ? t('人質がいないと脅せない', 'Need hostages to threaten')
          : threatCount >= 2
            ? t('これ以上は脅しが通じない', 'Threats won\'t work anymore')
            : ctx.swatCount() <= 3
              ? t('これ以上は下げさせられない', 'Cannot pull back any more officers')
              : null,
      opening: () => [{ text: t('あなた「建物の周りの連中を下げろ。さもないと人質がどうなるか分かってるな」', 'You: "Pull your guys off the perimeter, or the hostages pay for it."'), tone: 'me' }],
      resolve: (ok) => ({
        d: { patience: ok ? -25 : -45 },
        apply: () => {
          threatCount++;
          if (ok && ctx.withdrawSwat()) {
            withdrawn++;
            gains.push(t('SWAT −1 名', 'SWAT −1'));
          }
        },
        lines: () =>
          ok
            ? [
                { text: t('交渉人「……落ち着け。一部を下げる」', 'Negotiator: "...Easy. I\'ll pull some back."'), tone: 'them' },
                { text: t(`突入班が 1 名減った（SWAT ${ctx.swatCount()} 名）`, `Entry team reduced (${ctx.swatCount()} SWAT)`), tone: 'good' },
              ]
            : [
                { text: t('交渉人「脅しには屈しない」', 'Negotiator: "We don\'t cave to threats."'), tone: 'them' },
                { text: t('脅迫失敗: 忍耐が激減', 'Threat failed: patience plummeted'), tone: 'bad' },
              ],
      }),
    },
    {
      id: 'sus_media_appeal',
      axis: 'pressure',
      icon: '📱',
      label: t('SNS 生配信で世論に訴える', 'Livestream Appeal to Public'),
      desc: t('スマホ生配信で世論の目を集めて時間を稼ぎ、SWAT の開幕強襲・C2 爆破を慎重化させる（配信室は特定される）', 'Livestream to buy time and make SWAT hesitate on early flashbangs & C2 (permanently reveals stream room)'),
      lockedReason: lockedBy('media_appeal', 'neg:media'),
      chance: mediaAppealChance,
      badges: () => [t('SWAT 強襲・C2 抑止', 'Curbs SWAT rush & C2'), t('配信室が特定される（除去不可）', 'Stream room exposed (permanent)')],
      warn: () => patienceWarn(-28),
      disabledReason: () =>
        ctx.hostages().length === 0
          ? t('人質がいないと世論は動かない', 'Need hostages to sway public scrutiny')
          : mediaAppealed
            ? t('生配信はすでに拡散済み', 'Livestream appeal already broadcast')
            : null,
      opening: () => [
        {
          text: t(
            'あなた「スマホで外に生配信を始めたぞ。『強行突入されたら人質に犠牲になってもらう』ってな。もう何千人も見てるぞ！」',
            'You: "I just went live on my phone — telling everyone outside what happens if you storm in. Thousands are watching!"',
          ),
          tone: 'me',
        },
      ],
      resolve: (ok) => ({
        d: ok ? { prepSeconds: 25, patience: -18 } : { patience: -28 },
        compromise: ok,
        apply: () => {
          if (!ok) return;
          mediaAppealed = true;
          prepBonus += 25;
          ctx.markScouted();
          for (const id of ctx.leakRoomIds?.() ?? []) mediaLeaked.add(id);
          gains.push(t('SNS 生配信（準備 +25 秒・強襲抑止）', 'Livestream (+25s prep, rush deterred)'));
        },
        lines: () =>
          ok
            ? [
                { text: t('交渉人「……待て、配信を止めろ！ 上層部が報道対応に追われている……すぐには踏み込まない、早まるな！」', 'Negotiator: "...Wait, cut the stream! Brass is scrambling with the press... nobody\'s rushing in yet, don\'t do anything rash!"'), tone: 'them' },
                { text: t(`世論の監視で突入が延び（突入まで ${Math.round(ctx.prepSec())} 秒）、SWAT は開幕フラッシュや C2 爆破を控えざるを得なくなった`, `Public scrutiny delayed the raid (${Math.round(ctx.prepSec())}s to breach) and makes SWAT hold back on early flashbangs & C2`), tone: 'good' },
                { text: t('（配信映像に映り込んだ内装から、いま居る部屋が SWAT に特定された……）', '(From the room interior visible on stream, SWAT pinpointed your current room...)'), tone: 'bad' },
              ]
            : [
                { text: t('交渉人「その配信アカウントは即座に凍結させた。小細工で揺さぶれると思うな！」', 'Negotiator: "We had the platform freeze that stream before it spread. Drop the stunts!"'), tone: 'them' },
                { text: t('拡散前に遮断された: 交渉人の忍耐が大きく削れた（再試行可）', 'Stream shut down early: patience dropped sharply (can retry)'), tone: 'bad' },
              ],
      }),
    },
  ];

  engine = new NegotiationEngine(
    {
      stats: ['patience', 'fatigue', 'prepSeconds', 'hostages', 'morale', 'medkits'],
      get: (k) =>
        k === 'patience'
          ? patience
          : k === 'fatigue'
            ? ctx.fatigue()
            : k === 'prepSeconds'
              ? ctx.prepSec()
              : k === 'hostages'
                ? ctx.hostages().length
                : k === 'morale'
                  ? teamMorale()
                  : k === 'medkits'
                    ? ctx.medkitCount() + medkitsGiven
                    : 0,
      add: (k, d) => {
        if (k === 'patience') patience = clamp(patience + d, 0, 100);
        else if (k === 'fatigue') ctx.setFatigue(ctx.fatigue() + d);
        else if (k === 'prepSeconds') ctx.addPrep(d);
        else if (k === 'morale') shiftMorale(d);
        // medkits は交渉の結果で渡し、hostages は releaseHostage の副作用で変わる
      },
      bounds: (k) => (k === 'prepSeconds' || k === 'medkits' || k === 'hostages' ? [0, Infinity] : k === 'morale' && !hasAllies() ? [0, 0] : [0, 100]),
      polarity: (k, d) => {
        if (d === 0) return 'neutral';
        if (k === 'hostages') return 'neutral';
        if (k === 'fatigue') return d < 0 ? 'good' : 'bad';
        return d > 0 ? 'good' : 'bad';
      },
      utilityOn: () => power?.utilityOn() ?? true,
      postTurn: (s, utility, real, pol, eff) => {
        const lines: NegotiationLine[] = [];
        if (s.patience <= 0) {
          if (real && !broken) {
            broken = true;
            ctx.breakdown();
            lines.push({
              text: t('交渉人「……交渉は終わりだ。突入班、配置につけ」 — 交渉決裂。SWAT がまもなく突入する！', 'Negotiator: "...Negotiations are over. Entry team, move in." — Talks broke down. SWAT is breaching soon!'),
              tone: 'bad',
              critical: true,
            });
          }
          return { utility, lines };
        }
        // 忍耐が半分を切ると、交渉人は電気を止めて圧力をかけてくる（約束を取っていれば止めない）
        if (power && !swatCutPower && !powerPromised && !eff.powerPromise && utility && s.patience < 55) {
          s.fatigue += ctx.powerCutFatigue();
          pol.fatigue = 'bad';
          if (real) {
            swatCutPower = true;
            power.cutUtility();
            lines.push(
              { text: t('交渉人「話が進まないなら、こちらにも考えがある」 — 建物の電気が止められた', 'Negotiator: "If we\'re not getting anywhere, we have options too." — The power was cut.'), tone: 'them' },
              {
                text: t(
                  `停電: 冷房が止まった。消耗が早く進む（+${cfg.fatiguePerTurnBlackout}/ターン）。V でライト`,
                  `Blackout: the AC is dead, fatigue climbs faster (+${cfg.fatiguePerTurnBlackout}/turn). V for flashlight`,
                ),
                tone: 'bad',
              },
            );
          }
          utility = false;
        }
        // SWAT もスローフォンを差し入れてくる（盗聴器入り。鏡合わせ）
        if (real && !throwPhoneRolled && cardUnlocked('sweep') && engine.turnsUsed >= cfg.swatThrowPhoneAfterTurn) {
          throwPhoneRolled = true;
          if (Math.random() < cfg.swatThrowPhoneChance) {
            throwPhoneReceived = true;
            lines.push({
              text: t('交渉人「携帯の電池が持たないだろう。玄関前に専用の電話を置く」 — 電話を受け取った', 'Negotiator: "Your battery won\'t last. I\'m leaving a dedicated phone by the door." — You took the phone.'),
              tone: 'them',
            });
            if (bugDiscovered) {
              // 一度盗聴器を見つけているので、届いた電話もすぐに分解して確かめる
              lines.push({ text: t('（今度は最初から分解して調べた。仕込まれていた盗聴器を壊した）', '(This time you took it apart right away and smashed the bug inside.)'), tone: 'good' });
            } else {
              leak();
            }
          }
        }
        return { utility, lines };
      },
      isBroken: () => broken,
    },
    cfg,
  );

  // 最初に打つ手（対話軸）をカード一覧の先頭に出す。傾聴 / 探りを最優先
  const openingRank = (c: CardDef): number => (c.axis !== 'talk' ? 2 : c.id === 'swat_listen' || c.id === 'sus_probe' ? 0 : 1);
  const options = [...cards].sort((a, b) => openingRank(a) - openingRank(b)).map((c) => toOption(engine, c));
  const breachBlackout = (): boolean =>
    !!power && cardUnlocked('keep_power') && power.utilityOn() && !powerPromised && swatCutRoll < cfg.swatBreachCutChance;

  return {
    title: t('立てこもり — SWAT 交渉人との通話', 'Standoff — Call with SWAT Negotiator'),
    subtitle: t(
      `通報から約 ${openHour()} 時間、交渉が始まった。突入は約 ${ctx.siegeHour()} 時間目の見込みで、1 手ごとに時間が進む。通電中でも消耗はじわじわ進む（+${cfg.fatiguePerTurn}/手）。停電中は急速に悪化（+${cfg.fatiguePerTurnBlackout}/手）し、人質の容体が電気を戻させる材料になる。交渉人の忍耐が尽きると即突入。`,
      `Talks open about ${openHour()}h after the call-in, with the breach expected around hour ${ctx.siegeHour()}; every move moves the clock. Fatigue creeps up even with power (+${cfg.fatiguePerTurn}/move), while blackout drains fast (+${cfg.fatiguePerTurnBlackout}/move) — making the hostages' condition your case to restore power. If patience runs out, SWAT breaches.`,
    ),
    intro: [
      {
        text: t(
          `交渉人「通報から ${nowHour()} 時間だ。こっちは落ち着いて話を聞く。まず、いま中で何が起きているか教えてくれ」`,
          `Negotiator: \"It's been about ${nowHour()} hour since the call. I'm here to listen — tell me what's happening in there.\"`,
        ),
        tone: 'them',
      },
      ...(cutAtStart
        ? [
            {
              text: t(
                `籠城の途中で電気を止められ、何時間も冷房無しの蒸し風呂だ。人質が憔悴しきれば「電気を戻せ」が通る`,
                `They cut the power partway through the siege — hours of sweltering heat. Once the hostages are drained enough, "Turn the power back on" will land.`,
              ),
              tone: 'bad' as const,
            },
          ]
        : []),
    ],
    meters: () => {
      const prep = Math.round(ctx.prepSec());
      return [
        {
          stat: 'patience',
          label: t('交渉人の忍耐', 'Negotiator Patience'),
          value: patience,
          max: 100,
          color: patience > 50 ? '#5cd67d' : patience > 25 ? '#f2c14e' : '#ff5555',
          hint: t('0 になると交渉決裂 → 即突入', 'Hits 0 → immediate breach'),
        },
        {
          stat: 'fatigue',
          label: t(`室内の消耗（${nowHour()} 時間目）`, `Fatigue Inside (Hour ${nowHour()})`),
          value: ctx.fatigue(),
          max: 100,
          color: FATIGUE_COLORS[ctx.fatigueTier()],
          text: `${Math.round(ctx.fatigue())}`,
          hint: t(
            `あなた・仲間・人質の憔悴。停電時 +${cfg.fatiguePerTurnBlackout}/ターン（通電中 ${cfg.fatiguePerTurn}）。${cfg.powerGate.minFatigue} 以上で「電気を戻せ」の説得材料になる`,
            `How drained you, your crew and the hostages are. +${cfg.fatiguePerTurnBlackout}/turn in blackout (${cfg.fatiguePerTurn} powered). At ${cfg.powerGate.minFatigue}+ it backs "Turn the Power Back On".`,
          ),
        },
        {
          stat: 'prepSeconds',
          compact: true,
          label: t('突入まで', 'Breach in'),
          value: ctx.prepSec(),
          max: 180,
          color: '#ffd24d',
          text: t(`${prep} 秒`, `${prep}s`),
          hint: t(
            `長いほど仲間が武器改造・予備弾装填・補強材増強・追加トラップを進める（現在 ${prepForecastText(prep)}）`,
            `More time lets your crew mod weapons, load extra mags, reinforce planks & craft traps (${prepForecastText(prep)})`,
          ),
        },
        {
          stat: 'hostages',
          compact: true,
          label: t('人質', 'Hostages'),
          value: ctx.hostages().length,
          max: Math.max(1, ctx.hostages().length + released.length),
          color: '#f2a65a',
          text: t(`${ctx.hostages().length} 名`, `${ctx.hostages().length}`),
          hint: t('交換・脅迫・電源要求の材料（盾にもなる）', 'Leverage for trades, threats and power demands'),
        },
        ...(ctx.allies().length > 0
          ? [
              {
                stat: 'morale' as const,
                compact: true,
                label: t('仲間の士気', 'Crew Morale'),
                value: teamMorale(),
                max: 100,
                color: teamMorale() >= 60 ? '#5cd67d' : teamMorale() >= 35 ? '#f2c14e' : '#ff5555',
                text: `${Math.round(teamMorale())}`,
                hint: t('高いほど投降しにくく粘り強い', 'Higher morale resists surrender'),
              },
            ]
          : []),
        {
          stat: 'medkits',
          compact: true,
          label: t('救急キット', 'Medkits'),
          value: ctx.medkitCount() + medkitsGiven,
          max: 5,
          color: '#8fe38f',
          text: `${ctx.medkitCount() + medkitsGiven}`,
          hint: t('H 長押しで回復', 'Hold H to heal'),
        },
      ];
    },
    turnsLeft: () => (broken ? 0 : MAX_TURNS - engine.turnsUsed),
    turn: () => engine.turnsUsed + 1,
    timeline: { openHour, endHour: () => ctx.siegeHour() },
    maxTurns: MAX_TURNS,
    isOver: () => broken,
    options,
    groups: axisGroups('suspect'),
    previewAction: (id) => {
      const c = cards.find((x) => x.id === id);
      return c ? engine.preview(c) : null;
    },
    lastResult: () => engine.lastResult,
    plan: {
      title: t('籠城プラン', 'HOLDOUT PLAN'),
      items: () => {
        const prep = Math.round(ctx.prepSec());
        const items: NegotiationPlanItem[] = [
          {
            icon: '⏱',
            label: t('突入まで', 'Breach in'),
            value: t(`${prep} 秒（${prepForecastText(prep)}）`, `${prep}s (${prepForecastText(prep)})`),
            tone: 'info',
          },
        ];
        if (power) {
          const room = power.panelRoom();
          items.push(
            power.isOn()
              ? { icon: '💡', label: t('電源', 'Power'), value: t('通電中', 'On'), tone: 'good' }
              : { icon: '🌑', label: t('電源', 'Power'), value: t('停電中（外部から遮断）', 'Off (cut from outside)'), tone: 'bad' },
            powerPromised
              ? { icon: '🔒', label: t('約束', 'Promise'), value: t(`突入から ${cfg.powerLockSec} 秒は SWAT も電源を落とせない`, `SWAT can't cut power for ${cfg.powerLockSec}s after breach`), tone: 'good' }
              : power.utilityOn()
                ? {
                    icon: '⚠',
                    label: t('停電の恐れ', 'Blackout risk'),
                    value: cardUnlocked('keep_power')
                      ? t('約束が無いと、忍耐が半分を切ったときや突入の瞬間に電気を止めてくる', 'Without a promise they may cut it when patience drops below half, or as they breach')
                      : t('忍耐が半分を切ると電気を止めてくる', 'They will cut the power if patience drops below half'),
                    tone: 'warn',
                  }
                : { icon: '🔦', label: t('暗闇', 'Darkness'), value: t('V でライト。SWAT の暗視装置を照らすと目が眩む', 'V: flashlight. Shine it at SWAT NVGs to dazzle them'), tone: 'warn' },
            { icon: '🔌', label: t('配電盤', 'Breaker'), value: room ? t(`${room}（F 長押し）`, `${room} (hold F)`) : t('なし', 'None'), tone: 'info' },
          );
        }
        if (probeSummary[0]) items.push({ icon: '🕵', label: t('SWAT 編成', 'SWAT Team'), value: probeSummary[0], tone: 'good' });
        if (probeSummary[1]) items.push({ icon: '🛡', label: t('SWAT 装備', 'SWAT Gear'), value: probeSummary[1], tone: 'good' });
        if (probeSummary[2]) items.push({ icon: '🎯', label: t('予測突入口', 'Entry Plan'), value: probeSummary[2], tone: 'good' });
        if (mediaAppealed) {
          items.push({
            icon: '📱',
            label: t('世論・報道', 'Public eye'),
            value: t('生配信が拡散中（開幕フラッシュ・C2 を抑止 / 配信室は特定済）', 'Livestream viral (curbs early flashbangs & C2 / stream room exposed)'),
            tone: 'good',
          });
        }
        if (bugPlanted) items.push({ icon: '📡', label: t('偵察', 'Scouted'), value: t('居場所が SWAT に漏れている恐れ', 'Your location may have leaked'), tone: 'bad' });
        else if (bugDiscovered) items.push({ icon: '🔍', label: t('盗聴', 'Bug'), value: t('見つけて壊した', 'Found and destroyed'), tone: 'good' });
        return items;
      },
    },
    finishLabel: t('交渉を打ち切って籠城開始', 'End Call & Start Holdout'),
    summary: () => [
      broken ? t('交渉は決裂した。', 'Negotiations broke down.') : t('交渉は終了した。', 'Negotiations ended.'),
      t(`獲得: ${gains.length > 0 ? gains.join(' / ') : 'なし'}`, `Gained: ${gains.length > 0 ? gains.join(' / ') : 'None'}`),
      t(`解放した人質: ${released.length} 名 / 突入まで ${Math.round(ctx.prepSec())} 秒`, `Hostages released: ${released.length} / Breach in ${Math.round(ctx.prepSec())}s`),
    ],
    outcome: () => ({
      mode: 'suspect',
      broken,
      turnsUsed: engine.turnsUsed,
      fatigue: ctx.fatigue(),
      utilityOn: power?.utilityOn() ?? true,
      powerLockSec: powerPromised ? cfg.powerLockSec : 0,
      breachBlackout: breachBlackout(),
      leakedIntelRoomIds: [...new Set([...leaked, ...mediaLeaked])],
      bug: { planted: bugPlanted, discovered: bugDiscovered, roomId: bugPlanted ? ([...leaked][0] ?? null) : null },
      releasedHostageIds: [...released],
      surrenderedSuspectIds: [],
      executedHostageIds: [],
      suspectMedkits: medkitsGiven,
      prepBonusSec: prepBonus,
      fortifyBonusSlots: 0,
      swatWithdrawn: withdrawn,
      mediaCordon: false,
      mediaAppeal: mediaAppealed,
      hostageIntelRoomIds: [],
      hostageThreatDelaySec: 0,
    }),
  };
}

// ======================================================================
// SWAT モード: 自分（隊長＝交渉人）が立てこもり犯と交渉する
// ======================================================================

export interface SwatNegotiationContext {
  /** 交渉のルール（siege.json の negotiation） */
  cfg: SiegeNegotiationConfig;
  suspects(): NegotiationSuspect[];
  hostages(): NegotiationHostage[];
  releaseHostage(c: NegotiationHostage): void;
  /** 人質が殺害された（交渉失敗） */
  executeHostage(c: NegotiationHostage): void;
  roomName(s: NegotiationSuspect): string;
  /** 容疑者のいる部屋 ID（差し入れ・聞き出しで得た位置情報。未指定なら位置は残らない） */
  roomIdOf?(s: NegotiationSuspect): string | null;
  /** 人質のいる部屋 ID（生存証明で得た位置情報。未指定なら部屋特定なし） */
  hostageRoomIdOf?(c: NegotiationHostage): string | null;
  /** 人質のいる部屋の表示名（生存証明のログ表示用。省略時は部屋 ID から変換） */
  hostageRoomName?(c: NegotiationHostage): string;
  /** 警戒度の設定（指定時は「突入時の警戒度予測」を表示し、結果を onOutcome で通知する） */
  alertCfg?: SuspectAlertConfig;
  /** 交渉の状態が変わるたびに呼ばれる（突入時の警戒度ベースラインと緊張など） */
  onOutcome?(info: NegotiationAlertInfo, baseline: number): void;
  /** 犯人の消耗（0..100） */
  fatigue(): number;
  setFatigue(v: number): void;
  supplyFatigue(): number;
  /** 電気を止めたときの消耗の増加（siege.powerCutFatigue） */
  powerCutFatigue(): number;
  siegeHour(): number;
  negotiationStartHour?(): number;
  /** 消耗の段階（表示の色分け用） */
  fatigueTier(): 0 | 1 | 2;
  /** 進行度に応じたカード解放マップ（省略時は全解放） */
  unlockedCards?: Partial<Record<SwatNegotiationCardId, boolean>>;
  /** オート交渉が「電気を止める」を選んでよいか（省略時は選ばない。main は Progression の autoCutPower を渡す） */
  autoCutPower?: boolean;
  /** 建物の電源（未指定なら電源まわりの選択肢は出ない） */
  power?: NegotiationPowerCtl & {
    /** 突入と同時に停電させるか（突入プランの切替） */
    breachBlackout(): boolean;
    setBreachBlackout(v: boolean): void;
  };
  /** スローフォンの盗聴器。plant は仕掛けた部屋名を返す */
  bug?: { plant(s: NegotiationSuspect): string; planted(): boolean };
}

export type SwatNegotiationScenario = NegotiationScenario & {
  outcome(): NegotiationOutcome;
  lastResult(): NegotiationResult | null;
};

/**
 * 行動変化の階段モデル（FBI の BCSM）の 5 段階。信頼の値で段階が決まる。
 * 要求には必要な段階があり、段階を飛ばした要求は成功率が大きく下がる。
 */
export const BCSM_STEPS: readonly { at: number; ja: string; en: string; hintJa: string; hintEn: string }[] = [
  { at: 0, ja: '傾聴', en: 'Listening', hintJa: '相手の話を遮らずに聞く', hintEn: 'Let them talk without interrupting' },
  { at: 15, ja: '共感', en: 'Empathy', hintJa: '気持ちを言葉にして返す。内部の様子を聞ける', hintEn: 'Label their feelings. Interior intel opens up' },
  { at: 35, ja: '信頼関係', en: 'Rapport', hintJa: '人質の解放を頼める', hintEn: 'You can ask for hostage releases' },
  { at: 55, ja: '影響', en: 'Influence', hintJa: '投降という選択肢を示せる', hintEn: 'You can present surrender as an option' },
  { at: 75, ja: '行動変化', en: 'Behavior Change', hintJa: '投降・解放に応じやすい', hintEn: 'Ready to surrender or release' },
];
export const bcsmStage = (trust: number): number => {
  let i = 0;
  for (let k = 0; k < BCSM_STEPS.length; k++) if (trust >= BCSM_STEPS[k]!.at) i = k;
  return i;
};
/** 段階を飛ばした要求の成功率の倍率 */
export const BCSM_SKIP_MUL = 0.4;
/** 傾聴を繰り返したときの信頼の上がり幅 */
const LISTEN_GAINS = [14, 11, 8, 6] as const;

/**
 * 電気を止める / 電気と人質の取引・差し入れ・医療品と人質・聞き出す / スローフォン・傾聴 / 解放要求・投降説得 / 最後通告。
 * 犯人側の「緊張」が 100 に達すると人質が 1 名殺害され、交渉は決裂する。
 */
export function buildSwatNegotiation(ctx: SwatNegotiationContext): SwatNegotiationScenario {
  const cfg = ctx.cfg;
  let tension = 45;
  let trust = 10;
  const MAX_TURNS = 7;
  // 交渉は negotiationStartHour（約 1 時間目）に始まり、MAX_TURNS 手で startHour（約 6 時間目）の突入に至る。
  const openHour = (): number => ctx.negotiationStartHour?.() ?? 1;
  const nowHour = (): number => Math.max(1, Math.round(openHour() + ((ctx.siegeHour() - openHour()) * engine.turnsUsed) / MAX_TURNS));
  let broken = false;
  let ultimatums = 0;
  let listens = 0;
  let bugTried = false;
  let bugRoom = '';
  let bugRoomId: string | null = null;
  let bugDiscovered = false;
  let suppliesSent = false;
  let comfortSent = false;
  let medicalDone = false;
  let proofOfLifeDone = false;
  let proofRoomNames: string[] = [];
  let intelDone = false;
  let intelRooms: string[] = [];
  let mediaCordonActive = false;
  /** 電気と人質の取引で「もう止めない」と約束した */
  let powerPromised = false;
  /** 犯人側の籠城の準備（秒）。交渉が長引くほど進む */
  let suspectPrep = 0;
  let suspectMedkits = 0;
  let hostageThreatDelaySec = 0;
  const leaked = new Set<string>();
  const hostageIntelRooms = new Set<string>();
  const released: string[] = [];
  const surrendered: string[] = [];
  const executed: string[] = [];
  const results: string[] = [];
  const power = ctx.power;
  const stage = (): number => bcsmStage(trust);
  const stageName = (i: number): string => {
    const st = BCSM_STEPS[i]!;
    return t(st.ja, st.en);
  };
  const gate = (need: number, base: number): number => (stage() >= need ? base : base * BCSM_SKIP_MUL);
  const requireStage = (need: number) => (): NegotiationRequirement => ({
    label: t(`段階「${stageName(need)}」から`, `From "${stageName(need)}"`),
    met: stage() >= need,
    note: t(`まだ早い: 成功率 ×${BCSM_SKIP_MUL}`, `Too early: odds ×${BCSM_SKIP_MUL}`),
  });
  const alertInfo = (): NegotiationAlertInfo => ({ tension, trust, ultimatums, broken });
  const alertForecast = (): number => (ctx.alertCfg ? negotiationAlertBaseline(ctx.alertCfg, alertInfo()) : 0);
  const notifyOutcome = (): void => ctx.onOutcome?.(alertInfo(), alertForecast());
  notifyOutcome();

  const active = (): NegotiationSuspect[] =>
    ctx.suspects().filter((s) => s.alive && s.state !== SuspectState.SURRENDER && s.state !== SuspectState.ARRESTED);
  const tensionWarn = (dt: number): string | undefined =>
    tension + dt >= 100
      ? ctx.hostages().length > 0
        ? t('緊張が限界を超えて人質が殺害される！', 'Tension maxes out — a hostage will be executed!')
        : t('緊張が限界を超えて交渉決裂', 'Tension maxes out — talks break down')
      : undefined;
  const releaseOne = (): void => {
    const h = ctx.hostages()[0];
    if (!h) return;
    ctx.releaseHostage(h);
    released.push(h.id);
  };
  const noHostage = (): string | null => (ctx.hostages().length === 0 ? t('解放を求める人質がいない', 'No hostages to release') : null);
  const lockedBy = (key: SwatNegotiationCardId, id: string): string | undefined =>
    ctx.unlockedCards?.[key] === false ? t(`SWAT Lv.${unlockLevel('swat', id)} で解放`, `Unlocks at SWAT Lv.${unlockLevel('swat', id)}`) : undefined;

  const releaseChance = (): number => gate(2, clamp(0.25 + trust / 100 - tension / 220, 0.08, 0.92));
  /** 電気と人質の取引: 室内の消耗が高いほど成立しやすい */
  const powerTradeChance = (): number => gate(1, clamp(0.35 + trust / 150 - tension / 300 + (ctx.fatigue() - 50) / 100, 0.1, 0.92));
  /** 医療品と人質: 共感以上かつ緊張が低ければ確定、そうでなくても高確率（失敗時は再試行可） */
  const medicalChance = (): number | null =>
    stage() >= 1 && tension < 65 ? null : clamp(0.75 + trust / 200 - tension / 350, 0.5, 0.9);
  const proofOfLifeChance = (): number => gate(1, clamp(0.50 + trust / 180 - tension / 280, 0.20, 0.92));
  const persuadeTarget = (): NegotiationSuspect | undefined => [...active()].sort((a, b) => a.morale.value - b.morale.value)[0];
  const persuadeChance = (target: NegotiationSuspect): number => gate(3, clamp(0.12 + trust / 140 + (60 - target.morale.value) / 200, 0.05, 0.8));
  const intelChance = (): number => gate(1, clamp(0.45 + trust / 200 - tension / 300, 0.15, 0.95));
  const bugChance = (): number => gate(1, clamp(0.55 + trust / 200 - tension / 250, 0.15, 0.9));
  const listenChance = (): number => clamp(1.05 - tension / 220 - listens * 0.15, 0.15, 0.9);
  const listenFailTension = (): number => 14 + listens * 4;
  const listenFailTrust = (): number => -(6 + listens * 3);
  const listenGain = (): number => LISTEN_GAINS[Math.min(listens, LISTEN_GAINS.length - 1)]!;
  const roomsOf = (list: NegotiationSuspect[]): string[] => list.flatMap((s) => (ctx.roomIdOf ? [ctx.roomIdOf(s)] : [])).filter((x): x is string => !!x);

  const cards: CardDef[] = [
    // ---- 1. 電源 ----
    {
      id: 'swat_cut_power',
      axis: 'power',
      icon: '🔌',
      label: t('電気を止める', 'Cut the Power'),
      desc: t('冷房を止めて室内の消耗を早める。止めた電気は人質と取引できる', 'Kill the AC to speed up the wear inside. The power becomes a chip to trade'),
      badges: () => [t('暗いまま突入すると犯人はライトで待つ', 'Dark until breach: they wait with lights')],
      warn: () => tensionWarn(12),
      // 電気を止めるのは見返り（取引）とリスク（暗闇の突入）を承知で選ぶ判断なので、慣れるまではオート交渉に任せない
      autoSkip: () => ctx.autoCutPower !== true,
      disabledReason: () =>
        !power ? t('電源は操作できない', 'Power cannot be controlled') : !power.utilityOn() ? t('電気はもう止めてある', 'Power is already cut') : powerPromised ? t('止めないと約束した', 'You promised to keep it on') : null,
      opening: () => [{ text: t('あなた（無線）「電力会社へ。建物の電気を止めてくれ」', 'You (radio): "Utility, kill the power to the building."'), tone: 'me' }],
      resolve: () => ({
        d: { fatigue: ctx.powerCutFatigue(), tension: 12, trust: -8 },
        utilityAfter: false,
        apply: () => {
          power!.cutUtility();
          results.push(t('電気を止めた', 'Power cut'));
        },
        lines: () => [
          { text: t('犯人「おい、電気が消えたぞ！ 何しやがった！」', 'Suspect: "Hey, the lights went out! What did you do?!"'), tone: 'them' },
          { text: t(`停電: 室内の消耗が早く進む（+${cfg.fatiguePerTurnBlackout}/ターン）`, `Blackout: fatigue inside climbs faster (+${cfg.fatiguePerTurnBlackout}/turn)`), tone: 'info' },
        ],
      }),
    },
    {
      id: 'swat_power_trade',
      axis: 'power',
      requires: requireStage(1),
      icon: '💡',
      label: t('電気の復旧と人質の取引', 'Trade Power for a Hostage'),
      desc: t('止めた電気を見返りに 1 人出させる。室内が消耗しているほど通る', 'Offer the power back for one hostage. The more drained they are, the better'),
      chance: powerTradeChance,
      badges: () => [t(`成功で突入後 ${cfg.powerLockSec} 秒は電源を落とせない`, `On success: no power cut for ${cfg.powerLockSec}s after breach`)],
      warn: () => tensionWarn(10),
      disabledReason: () =>
        !power ? t('電源は操作できない', 'Power cannot be controlled') : power.utilityOn() ? t('先に電気を止める必要がある', 'Cut the power first') : noHostage(),
      opening: () => [{ text: t('あなた「電気を戻してほしいなら、まず 1 人出してくれ。それが条件だ」', 'You: "You want the power back? Send one person out first."'), tone: 'me' }],
      resolve: (ok) => ({
        d: ok ? { hostages: -1, tension: -10, trust: 5 } : { tension: 10 },
        utilityAfter: ok ? true : undefined,
        polarity: ok ? { hostages: 'good' } : undefined,
        apply: () => {
          if (!ok) return;
          releaseOne();
          power!.restoreUtility();
          powerPromised = true;
          power!.setBreachBlackout(false);
          results.push(t('電気と引き換えに人質 1 名を解放', '1 hostage released for power'));
        },
        lines: () =>
          ok
            ? [
                { text: t('犯人「……わかった。1 人出す。電気を戻せ」', 'Suspect: "...Fine. One walks. Turn the power on."'), tone: 'them' },
                {
                  text: t(`人質 1 名が退避し、電気が戻った（約束: 突入から ${cfg.powerLockSec} 秒は落とせない）`, `1 hostage out, power restored (promise: no cut for ${cfg.powerLockSec}s after breach)`),
                  tone: 'good',
                },
              ]
            : [
                { text: t('犯人「足元を見やがって……」', 'Suspect: "Don\'t you dare squeeze me..."'), tone: 'them' },
                { text: t('取引は拒否された', 'Trade refused'), tone: 'bad' },
              ],
      }),
    },
    // ---- 2. 水・食料 ----
    {
      id: 'swat_supplies',
      axis: 'supplies',
      icon: '🥪',
      label: t('水・食料を差し入れ', 'Send Food & Water'),
      desc: t('信頼を大きく築き、受け取りで 1 部屋の気配を掴む。ただし犯人の消耗は一定量回復する', 'Build trust and spot a pickup room — though their fatigue eases somewhat'),
      lockedReason: lockedBy('trust', 'neg:trust'),
      badges: () => [t(`相手消耗 −${cfg.supplyFatigueRecover}`, `Enemy fatigue −${cfg.supplyFatigueRecover}`), t('受け取りで 1 部屋の位置情報', 'Door pickup reveals a room')],
      disabledReason: () => (suppliesSent ? t('差し入れはもう渡した', 'Supplies already sent') : null),
      opening: () => [{ text: t('あなた「食料と水を玄関前に置く。誰も傷つけないでくれ」', 'You: "Leaving food and water by the front door. Don\'t hurt anyone."'), tone: 'me' }],
      resolve: () => ({
        fatigueTo: Math.min(ctx.fatigue(), Math.max(ctx.supplyFatigue(), ctx.fatigue() - cfg.supplyFatigueRecover)),
        d: { tension: -15, trust: 20 },
        polarity: { fatigue: 'bad' },
        compromise: true,
        apply: () => {
          suppliesSent = true;
          for (const s of active()) s.adjustMorale(4);
          const holder = active()[0];
          if (holder) for (const id of roomsOf([holder])) leaked.add(id);
          results.push(t('差し入れ', 'Supplies sent'));
        },
        lines: () => {
          const holder = active()[0];
          return [
            { text: t('犯人「……わかった。変な真似はするなよ」', 'Suspect: "...Alright. Don\'t try anything funny."'), tone: 'them' },
            ...(holder
              ? [
                  {
                    text: t(`受け取りの気配: ${tRoomName(ctx.roomName(holder))}へ運び込んだ（突入時ミニマップに表示）`, `Pickup spotted: carried into ${tRoomName(ctx.roomName(holder))} (shown on the minimap at breach)`),
                    tone: 'good' as const,
                  },
                ]
              : []),
            { text: t(`犯人は休息と食事で消耗を回復した（消耗 ${Math.round(ctx.fatigue())}）`, `They rested and ate — fatigue eased to ${Math.round(ctx.fatigue())}`), tone: 'bad' },
          ];
        },
      }),
    },
    {
      id: 'swat_comfort_items',
      axis: 'supplies',
      icon: '☕',
      label: t('嗜好品（珈琲・煙草）を差し入れ', 'Send Coffee & Cigarettes'),
      desc: t('消耗をほとんど回復させずに緊張を和らげ信頼を積む。一服の隙に犯人の補強準備が進む', 'Ease tension and build trust with minimal fatigue relief — gives them time to fortify'),
      lockedReason: lockedBy('comfort_items', 'neg:comfort_items'),
      badges: () => [t('相手消耗 −6', 'Enemy fatigue −6'), t('犯人の準備 +15 秒', 'Suspect prep +15s')],
      autoSkip: () => true,
      disabledReason: () => (comfortSent ? t('嗜好品はもう差し入れた', 'Comfort items already sent') : null),
      opening: () => [
        {
          text: t(
            `あなた「${nowHour()} 時間だ、一服したい頃だろう。熱い珈琲と煙草だけ玄関先に置かせる。少し頭を冷やそう」`,
            `You: "It's been ${nowHour()} hours — you could probably use a smoke. Leaving hot coffee and cigarettes by the door. Let's cool off."`,
          ),
          tone: 'me',
        },
      ],
      resolve: () => {
        const cur = ctx.fatigue();
        return {
          fatigueTo: Math.min(cur, Math.max(ctx.supplyFatigue(), cur - 6)),
          d: { tension: -12, trust: 8, prepSeconds: 15 },
          polarity: { fatigue: 'bad' },
          compromise: true,
          apply: () => {
            comfortSent = true;
            results.push(t('嗜好品を差し入れ', 'Comfort items sent'));
          },
          lines: () => [
            { text: t('犯人「……気が利くじゃねえか。だが妙な真似はするなよ、見張りは立ててある」', 'Suspect: "...Thoughtful of you. Don\'t try anything cute though — we\'ve got eyes on the door."'), tone: 'them' },
            { text: t('犯人の苛立ちは和らいだが、一服の隙に室内の防衛準備が進んだ', 'Their edge eased, though they used the break to shore up interior defenses'), tone: 'info' },
          ],
        };
      },
    },
    // ---- 3. 医療品 ----
    {
      id: 'swat_medical_trade',
      axis: 'medical',
      icon: '⛑',
      label: t('医療品と引き換えに人質解放', 'Medical Supplies for a Hostage'),
      desc: t('共感以上かつ緊張が低ければ確定、失敗しても再試行可。犯人に回復手段を与える', 'Guaranteed at Empathy+ & low tension; retryable on fail. Gives them a medkit'),
      chance: medicalChance,
      badges: () => [t('犯人に救急キット +1', 'Suspects get a medkit')],
      warn: () => tensionWarn(8),
      disabledReason: () => noHostage() ?? (medicalDone ? t('医療品はもう渡した', 'Already sent medical supplies') : null),
      opening: () => [{ text: t('あなた「医療品を渡す。怪我人がいるなら手当てしてくれ。その代わり 1 人出してほしい」', 'You: "I\'ll send in medical supplies. Treat anyone hurt — and send one person out."'), tone: 'me' }],
      resolve: (ok) => ({
        d: ok ? { hostages: -1, medkits: 1, fatigue: -cfg.painkillerFatigue, tension: -5 } : { tension: 8 },
        polarity: ok ? { hostages: 'good', medkits: 'bad', fatigue: 'bad' } : undefined,
        compromise: ok,
        apply: () => {
          if (!ok) return;
          medicalDone = true;
          releaseOne();
          suspectMedkits++;
          results.push(t('医療品と引き換えに人質 1 名を解放', '1 hostage released for medical supplies'));
        },
        lines: () =>
          ok
            ? [
                { text: t('犯人「……薬は助かる。1 人だけだ」', 'Suspect: "...The meds help. Just one."'), tone: 'them' },
                { text: t(`人質 1 名が退避した（残り ${ctx.hostages().length} 名）。犯人は救急キットを手にした`, `1 hostage out (${ctx.hostages().length} left). The suspects now have a medkit`), tone: 'good' },
              ]
            : [
                { text: t('犯人「薬で釣ろうってのか」', 'Suspect: "Trying to bribe me with pills?"'), tone: 'them' },
                { text: t('取引は拒否された（再試行可）', 'Deal refused (can retry)'), tone: 'bad' },
              ],
      }),
    },
    {
      id: 'swat_proof_of_life',
      axis: 'medical',
      requires: requireStage(1),
      icon: '🩺',
      label: t('人質の容体確認（生存証明）', 'Demand Hostage Proof of Life'),
      desc: t('人質を電話口に出させて生存を確認し、拘束部屋を特定しつつ突入直後の人質処刑を抑止する', 'Put hostages on the line to confirm survival, locate up to 2 rooms and deter early executions'),
      lockedReason: lockedBy('proof_of_life', 'neg:proof_of_life'),
      chance: proofOfLifeChance,
      badges: () => [t('人質部屋を特定（最大 2）', 'Locates up to 2 hostage rooms'), t('初動の処刑抑止 35 秒', 'Deters execution 35s')],
      warn: () => tensionWarn(12),
      disabledReason: () =>
        ctx.hostages().length === 0
          ? t('確認できる人質がいない', 'No hostages to verify')
          : proofOfLifeDone
            ? t('人質の容体は確認済み', 'Hostage condition already verified')
            : null,
      opening: () => [
        {
          text: t(
            `あなた「もう ${nowHour()} 時間だ。人質の体調を確認させてくれ。医療班が電話口で本人の声を聞く必要がある」`,
            `You: "It's been ${nowHour()} hours. Put a hostage on the line — our medics need to hear their voice directly."`,
          ),
          tone: 'me',
        },
      ],
      resolve: (ok) => ({
        d: ok ? { tension: -6, trust: 6 } : { tension: 12, trust: -5 },
        apply: () => {
          if (!ok) return;
          proofOfLifeDone = true;
          hostageThreatDelaySec = 35;
          const uniqueIds: string[] = [];
          const names: string[] = [];
          for (const h of ctx.hostages()) {
            const rid = ctx.hostageRoomIdOf?.(h) ?? null;
            if (rid && !uniqueIds.includes(rid)) {
              uniqueIds.push(rid);
              names.push(ctx.hostageRoomName ? tRoomName(ctx.hostageRoomName(h)) : tRoomName(rid));
              if (uniqueIds.length >= 2) break;
            }
          }
          for (const rid of uniqueIds) hostageIntelRooms.add(rid);
          proofRoomNames = names;
          results.push(t('人質の生存証明を確認', 'Hostage proof of life verified'));
        },
        lines: () => {
          if (!ok) {
            return [
              { text: t('犯人「勝手な指図をするな！ 人質に電話なんか触れさせるか！」', 'Suspect: "Don\'t give me orders! Nobody\'s touching the phone!"'), tone: 'them' },
              { text: t('容体確認を拒否された（再試行可）', 'Proof of life refused (can retry)'), tone: 'bad' },
            ];
          }
          const loc =
            proofRoomNames.length > 0
              ? t(`拘束部屋（${proofRoomNames.join('、')}）を特定・突入時ミニマップに表示`, `located ${proofRoomNames.join(', ')} on breach minimap`)
              : t('人質の無事を声で確認', 'confirmed hostage survival by voice');
          return [
            { text: t('人質「……私は大丈夫です、まだ息はできます……」 — 電話口で人質本人の声を確認した', 'Hostage: "...I\'m okay, I can still breathe..." — You verified the hostage\'s voice on the line.'), tone: 'them' },
            { text: t(`生存証明を確認: ${loc}。突入後 35 秒間は人質処刑の脅迫を抑止`, `Proof of life confirmed: ${loc}; hostage execution threats deterred for 35s`), tone: 'good' },
          ];
        },
      }),
    },
    // ---- 4. 情報・盗聴 ----
    {
      id: 'swat_intel',
      axis: 'talk',
      requires: requireStage(1),
      icon: '🕵',
      label: t('内部の様子を聞き出す', 'Gather Interior Intel'),
      desc: t('会話の背後の声から、抵抗中の総人数と一部の部屋（1〜2 部屋）の気配を探る', 'Overhear how many resist and pinpoint 1–2 rooms'),
      lockedReason: lockedBy('intel', 'neg:intel'),
      chance: intelChance,
      badges: () => [t('総人数＋最大 2 部屋', 'Count + 1–2 rooms')],
      warn: () => tensionWarn(10),
      disabledReason: () => (intelDone ? t('もう聞き出した', 'Already gathered') : null),
      opening: () => [{ text: t('あなた「みんな無事か？ そっちには何人いるんだ？」', 'You: "Is everyone okay in there? How many of you are there?"'), tone: 'me' }],
      resolve: (ok) => ({
        d: ok ? { tension: 5 } : { tension: 10, trust: -5 },
        apply: () => {
          intelDone = true;
          if (!ok) return;
          const list = active();
          const uniqueIds = [...new Set(roomsOf(list))];
          const count = uniqueIds.length >= 3 ? 2 : uniqueIds.length > 0 ? 1 : 0;
          const freshPool = uniqueIds.filter((id) => !leaked.has(id) && id !== bugRoomId);
          const picked: string[] = [];
          while (picked.length < count && freshPool.length > 0) {
            const idx = Math.floor(Math.random() * freshPool.length);
            picked.push(freshPool.splice(idx, 1)[0]!);
          }
          if (picked.length < count) {
            const restPool = uniqueIds.filter((id) => !picked.includes(id));
            while (picked.length < count && restPool.length > 0) {
              const idx = Math.floor(Math.random() * restPool.length);
              picked.push(restPool.splice(idx, 1)[0]!);
            }
          }
          for (const id of picked) leaked.add(id);
          const nameById = new Map<string, string>();
          for (const s of list) {
            const rid = ctx.roomIdOf?.(s);
            if (rid && !nameById.has(rid)) nameById.set(rid, tRoomName(ctx.roomName(s)));
          }
          intelRooms = picked.map((id) => nameById.get(id) ?? id);
          results.push(t('内部情報を入手', 'Interior intel gathered'));
        },
        lines: () => {
          if (!ok)
            return [
              { text: t('犯人「何を探ってやがる」', 'Suspect: "What are you fishing for?"'), tone: 'them' },
              { text: t('情報は得られなかった', 'No intel gained'), tone: 'bad' },
            ];
          const list = active();
          const loc =
            intelRooms.length > 0
              ? t(`${intelRooms.join('、')}を特定（突入時ミニマップに表示・他は未確認）`, `located ${intelRooms.join(', ')} (on minimap at breach; rest unknown)`)
              : t('部屋の特定なし', 'no rooms pinpointed');
          return [
            { text: t('犯人「余計な詮索はするな……おい、窓から離れろ！」 — 背後の声を聞き取った', 'Suspect: "Stop snooping... Hey, get away from the window!" — Background voices overheard.'), tone: 'them' },
            {
              text: t(`情報: 抵抗を続ける犯人 ${list.length} 名 — ${loc}`, `Intel: ${list.length} active suspect(s) — ${loc}`),
              tone: 'good',
            },
          ];
        },
      }),
    },
    {
      id: 'swat_bug',
      axis: 'intel',
      requires: requireStage(1),
      icon: '📞',
      label: t('スローフォン（盗聴器）を投入', 'Deliver a Bugged Throw Phone'),
      lockedReason: lockedBy('bug', 'neg:intel'),
      desc: t('専用電話に仕込んだ盗聴器で、突入中もその部屋の犯人をミニマップに映す', 'The bug in the phone keeps suspects in that room on your minimap during the breach'),
      chance: bugChance,
      warn: () => tensionWarn(20),
      disabledReason: () =>
        !ctx.bug ? t('盗聴器は使えない', 'No bug available') : bugTried ? t('スローフォンはもう渡した', 'Throw phone already delivered') : active().length === 0 ? t('電話を受け取る犯人がいない', 'No suspect to receive it') : null,
      opening: () => [{ text: t('あなた「携帯の電池が心配だろう。玄関前に専用の電話を置く。これで話そう」', 'You: "Your battery won\'t last. I\'m leaving a dedicated phone by the door."'), tone: 'me' }],
      resolve: (ok) => ({
        d: ok ? { trust: 5 } : { tension: 20, trust: -15 },
        apply: () => {
          bugTried = true;
          const holder = active()[0];
          if (!holder) return;
          if (ok) {
            bugRoom = ctx.bug!.plant(holder);
            bugRoomId = ctx.roomIdOf?.(holder) ?? null;
            results.push(t(`盗聴器を設置（${bugRoom}）`, `Bug planted (${bugRoom})`));
          } else {
            bugDiscovered = true;
          }
        },
        lines: () =>
          ok
            ? [
                { text: t('犯人「……鳴ったら出てやる」', 'Suspect: "...I\'ll pick up when it rings."'), tone: 'them' },
                { text: t(`盗聴器が作動: ${bugRoom}の会話が聞こえる`, `Bug live: you can hear ${bugRoom}`), tone: 'good' },
              ]
            : [
                { text: t('犯人「なんだこれは……盗聴器じゃねえか！ ふざけやがって！」', 'Suspect: "What\'s this... a bug?! You think I\'m stupid?!"'), tone: 'them' },
                { text: t('盗聴器が見つかった: 信頼が大きく低下', 'Bug discovered: trust took a big hit'), tone: 'bad' },
              ],
      }),
    },
    // ---- 5. 時間と準備 ----
    {
      id: 'swat_listen',
      axis: 'talk',
      icon: '👂',
      label: t('傾聴・共感（アクティブリスニング）', 'Active Listening'),
      desc: t('気持ちを言葉にして返す。繰り返すほど見透かされやすく、失敗の反動も重くなる', 'Reflect their feelings back. Harder to land repeatedly, with steeper backlash on fail'),
      lockedReason: undefined,
      chance: listenChance,
      warn: () => tensionWarn(listenFailTension()),
      disabledReason: () => null,
      opening: () => [
        {
          text: t(
            `あなた「${pick(['……ずいぶん追い詰められているように聞こえる', '誰もあんたの話を聞いてこなかったんだな', 'こうなるまでに、何があったのか聞かせてくれ'])}」`,
            `You: "${pick(["Sounds like you're feeling cornered.", "Seems like nobody's been listening to you.", 'Tell me what happened that led to this.'])}"`,
          ),
          tone: 'me',
        },
      ],
      resolve: (ok) => {
        const before = stage();
        const gain = listenGain();
        const failT = listenFailTension();
        const failTr = listenFailTrust();
        return {
          d: ok ? { tension: -8, trust: gain } : { tension: failT, trust: failTr },
          apply: () => {
            listens++;
          },
          lines: () =>
            ok
              ? [
                  { text: t(`犯人「${pick(['……ああ、そうだよ。誰も聞きやしねえ', 'あんたに何がわかる……いや、少しはわかるのか'])}」`, `Suspect: "${pick(['...Yeah. Nobody ever listens.', 'What do you know... well, maybe you get it.'])}"`), tone: 'them' },
                  ...(stage() > before ? [{ text: t(`段階が「${stageName(stage())}」に上がった`, `Stairway advanced to "${stageName(stage())}"`), tone: 'good' as const }] : []),
                ]
              : [
                  { text: t('犯人「同じことばっかり並べやがって！ 話聞くフリして時間稼ぎか！」', 'Suspect: "Same empty lines over and over! Are you just stalling me?!"'), tone: 'them' },
                  { text: t('見透かされた: 緊張が大きく上昇し、信頼が低下', 'Seen through: tension spiked and trust dropped'), tone: 'bad' },
                ],
        };
      },
    },
    {
      id: 'swat_release',
      axis: 'time',
      requires: requireStage(2),
      icon: '🧍',
      label: t('人質の解放を要求', 'Demand Hostage Release'),
      desc: t('積んだ信頼を使って 1 人出させる。信頼が高く緊張が低いほど通る', 'Spend the trust you built to get one out. High trust, low tension'),
      lockedReason: lockedBy('release_hostage', 'neg:release_hostage'),
      chance: releaseChance,
      badges: () => [t('信頼を使う', 'Spends trust')],
      warn: () => tensionWarn(15),
      disabledReason: noHostage,
      opening: () => [{ text: t('あなた「誠意を見せてくれ。せめて 1 人、人質を解放してほしい」', 'You: "Show us good faith. Let at least one hostage walk out."'), tone: 'me' }],
      resolve: (ok) => ({
        d: ok ? { hostages: -1, tension: 5, trust: -10 } : { tension: 15, trust: -5 },
        polarity: ok ? { hostages: 'good' } : undefined,
        apply: () => {
          if (!ok) return;
          releaseOne();
          results.push(t('人質 1 名を解放', '1 hostage released'));
        },
        lines: () =>
          ok
            ? [
                { text: t('犯人「……1 人だけだ。出ていけ」', 'Suspect: "...Just one. Get out of here."'), tone: 'them' },
                { text: t(`人質 1 名が建物から退避した（残り ${ctx.hostages().length} 名）`, `1 hostage evacuated (${ctx.hostages().length} remaining)`), tone: 'good' },
              ]
            : [
                { text: t('犯人「調子に乗るな。人質は渡さねえ」', 'Suspect: "Don\'t push your luck. Nobody\'s leaving."'), tone: 'them' },
                { text: t('要求は拒否された', 'Demand refused'), tone: 'bad' },
              ],
      }),
    },
    // ---- 6. 心理戦・圧力 ----
    {
      id: 'swat_persuade',
      axis: 'pressure',
      requires: requireStage(3),
      icon: '🏳',
      label: t('投降を説得', 'Persuade to Surrender'),
      desc: t('最も弱気な犯人がその場で投降する（最大 2 名）。外すと緊張が急上昇する', 'The shakiest suspect gives up on the spot (max 2). Missing spikes tension'),
      lockedReason: lockedBy('persuade_surrender', 'neg:persuade_surrender'),
      chance: () => {
        const target = persuadeTarget();
        return target ? persuadeChance(target) : 0;
      },
      badges: () => [t(`残り ${Math.max(0, 2 - surrendered.length)}/2 名`, `${Math.max(0, 2 - surrendered.length)}/2 left`)],
      warn: () => tensionWarn(25),
      disabledReason: () =>
        active().length === 0
          ? t('説得できる犯人がいない', 'No active suspects left')
          : surrendered.length >= 2
            ? t('これ以上は通話で投降させられない', 'Cannot persuade any more over the phone')
            : null,
      opening: () => [{ text: t('あなた「今ならまだやり直せる。武器を置いて出てきてくれ」', 'You: "It\'s not too late. Drop your weapon and come out."'), tone: 'me' }],
      resolve: (ok) => ({
        d: ok ? { tension: 10 } : { tension: 25, trust: -15 },
        apply: () => {
          if (!ok) return;
          const target = persuadeTarget();
          if (target?.forceSurrender()) {
            surrendered.push(target.id);
            results.push(t('犯人 1 名が投降', '1 suspect surrendered'));
          }
        },
        lines: () =>
          ok
            ? [
                { text: t('犯人の一人「……もう嫌だ。俺は降りる」', 'A suspect: "...I can\'t do this anymore. I\'m out."'), tone: 'them' },
                { text: t('犯人 1 名が投降した（突入後に拘束）', '1 suspect surrendered (cuff after breach)'), tone: 'good' },
              ]
            : [
                { text: t('犯人「説教は聞き飽きた！ 投降させる気か！」', 'Suspect: "Save the lecture! Trying to trick me into giving up?!"'), tone: 'them' },
                { text: t('説得失敗: 緊張が急上昇し、信頼が失われた', 'Persuasion failed: tension spiked and trust fell'), tone: 'bad' },
              ],
      }),
    },
    {
      id: 'swat_ultimatum',
      axis: 'pressure',
      icon: '⚡',
      label: t('最後通告（威圧）', 'Ultimatum (Intimidate)'),
      desc: t('全犯人を動揺させ投降しやすくする。人質に危害が及ぶ危険が跳ね上がる', 'Rattle them all toward surrender — but the risk to hostages spikes'),
      lockedReason: lockedBy('ultimatum', 'neg:ultimatum'),
      badges: () => [t('犯人の士気 −15', 'Suspect morale −15')],
      warn: () => tensionWarn(30),
      autoSkip: () => true,
      disabledReason: () => null,
      opening: () => [{ text: t('あなた「建物は完全に包囲した。10 分以内に出てこなければ突入する」', 'You: "The building is surrounded. Come out in 10 minutes or we breach."'), tone: 'me' }],
      resolve: () => ({
        d: { tension: 30, trust: -10 },
        apply: () => {
          for (const s of active()) s.adjustMorale(-15);
          ultimatums++;
          results.push(t('最後通告で犯人の士気低下', 'Ultimatum lowered suspect morale'));
        },
        lines: () => [{ text: t('犯人「脅しやがって……！」 — 動揺が伝わってくる', 'Suspect: "Don\'t threaten me...!" — You hear panic in their voice.'), tone: 'them' }],
      }),
    },
    {
      id: 'swat_media_cordon',
      axis: 'pressure',
      icon: '📺',
      label: t('報道協定と規制線拡大', 'Press Blackout & Perimeter Pushback'),
      desc: t('報道ヘリ退避と外周規制で隊員配置の生中継を遮蔽する。中継が消えて犯人は疑心暗鬼になる', 'Clear press choppers and livestreamers so suspects cannot watch your team — makes them edgy'),
      lockedReason: lockedBy('media_cordon', 'neg:media'),
      badges: () => [t('突入時の警戒・待ち伏せ軽減', 'Lowers breach alert & ambush')],
      warn: () => tensionWarn(8),
      autoSkip: () => true,
      disabledReason: () => (mediaCordonActive ? t('報道規制はすでに実施した', 'Media cordon already in place') : null),
      opening: () => [
        {
          text: t(
            'あなた（無線）「広報班へ。記者クラブと報道協定を発動、上空ヘリの退避と外周規制線の拡大を実施しろ」',
            'You (radio): "Public affairs, invoke the press blackout pact — clear news choppers and push back perimeter livestreamers."',
          ),
          tone: 'me',
        },
      ],
      resolve: () => ({
        d: { tension: 8, trust: -4 },
        apply: () => {
          mediaCordonActive = true;
          results.push(t('報道協定・規制線拡大を実施', 'Media cordon established'));
        },
        lines: () => [
          { text: t('犯人「……おい、スマホの現場中継が急にスタジオに切り替わったぞ。外で何を企んでやがる！」', 'Suspect: "...Hey, the live news feed on my phone just cut back to the studio. What are you pulling out there?!"'), tone: 'them' },
          { text: t('外部中継を遮蔽: 突入時の警戒度・未偵察反応遅れ・待ち伏せ強化を軽減', 'Live feeds blocked: reduces breach alert, unscouted reaction delay and ambush readiness'), tone: 'good' },
        ],
      }),
    },
  ];

  const engine = new NegotiationEngine(
    {
      stats: ['tension', 'trust', 'fatigue', 'hostages', 'prepSeconds', 'medkits'],
      get: (k) =>
        k === 'tension'
          ? tension
          : k === 'trust'
            ? trust
            : k === 'fatigue'
              ? ctx.fatigue()
              : k === 'hostages'
                ? ctx.hostages().length
                : k === 'prepSeconds'
                  ? suspectPrep
                  : k === 'medkits'
                    ? suspectMedkits
                    : 0,
      add: (k, d) => {
        if (k === 'tension') tension = clamp(tension + d, 0, 100);
        else if (k === 'trust') trust = clamp(trust + d, 0, 100);
        else if (k === 'fatigue') ctx.setFatigue(ctx.fatigue() + d);
        else if (k === 'prepSeconds') suspectPrep = Math.max(0, suspectPrep + d);
        // hostages / medkits は副作用で変わる
      },
      bounds: (k) => (k === 'hostages' || k === 'prepSeconds' || k === 'medkits' ? [0, Infinity] : k === 'morale' ? [0, 0] : [0, 100]),
      polarity: (k, d) => {
        if (d === 0) return 'neutral';
        if (k === 'tension' || k === 'prepSeconds' || k === 'medkits') return d > 0 ? 'bad' : 'good';
        if (k === 'fatigue') return d > 0 ? 'good' : 'bad';
        if (k === 'hostages') return d < 0 ? 'good' : 'neutral';
        return d > 0 ? 'good' : 'bad';
      },
      utilityOn: () => power?.utilityOn() ?? true,
      postTurn: (s, utility, real, pol) => {
        const lines: NegotiationLine[] = [];
        if (s.tension >= 100) {
          const h = ctx.hostages()[0];
          if (s.hostages > 0) {
            s.hostages -= 1;
            pol.hostages = 'bad';
          }
          if (real && !broken) {
            broken = true;
            if (h) {
              ctx.executeHostage(h);
              executed.push(h.id);
              results.push(t('人質 1 名が殺害された', '1 hostage executed'));
              lines.push(
                { text: t('犯人「もう我慢ならねえ！」 — 銃声が響いた', 'Suspect: "I\'ve had enough!" — A gunshot rings out.'), tone: 'them' },
                { text: t('交渉決裂: 人質 1 名が殺害された。直ちに突入せよ', 'Talks broke down: a hostage was executed. Breach now!'), tone: 'bad', critical: true },
              );
            } else {
              lines.push({ text: t('交渉決裂: 犯人が通話を切った', 'Talks broke down: the suspect hung up.'), tone: 'bad', critical: true });
            }
          }
        }
        if (real) notifyOutcome();
        return { utility, lines };
      },
      natural: (s) => {
        s.prepSeconds += cfg.suspectPrepPerTurn;
      },
      isBroken: () => broken,
    },
    cfg,
  );
  // 最初に打つ手（対話軸）をカード一覧の先頭に出す。傾聴 / 探りを最優先
  const openingRank = (c: CardDef): number => (c.axis !== 'talk' ? 2 : c.id === 'swat_listen' || c.id === 'sus_probe' ? 0 : 1);
  const options = [...cards].sort((a, b) => openingRank(a) - openingRank(b)).map((c) => toOption(engine, c));

  return {
    title: t('突入前交渉 — 立てこもり犯との通話', 'Pre-Assault Negotiation — Call with Suspects'),
    subtitle: t(
      `通報から約 ${openHour()} 時間、交渉が始まった。突入は約 ${ctx.siegeHour()} 時間目の見込みで、1 手ごとに時間が進む。通電中でも消耗はじわじわ進み（+${cfg.fatiguePerTurn}/手）、停電すると急速に悪化（+${cfg.fatiguePerTurnBlackout}/手）。長引くほど犯人の準備（罠・窓封鎖・補強ドア・銃器改造）が進む。`,
      `Talks open about ${openHour()}h after the call-in, with the breach expected around hour ${ctx.siegeHour()}; every move moves the clock. Fatigue creeps up even with power (+${cfg.fatiguePerTurn}/move); a blackout drains it fast (+${cfg.fatiguePerTurnBlackout}/move). Longer talks let them rig traps, board windows, reinforce doors and mod weapons.`,
    ),
    intro: [
      {
        text: t(`犯人「……交渉人か。通報されて ${nowHour()} 時間もたってねえ。話すことなんかねえよ」`, `Suspect: \"...A negotiator. It's barely been ${nowHour()} hour since they called it in. I've got nothing to say.\"`),
        tone: 'them',
      },
    ],
    meters: () => [
      {
        stat: 'tension',
        label: t('犯人の緊張', 'Suspect Tension'),
        value: tension,
        max: 100,
        color: tension < 50 ? '#5cd67d' : tension < 80 ? '#f2c14e' : '#ff5555',
        hint: t('100 で人質が殺害され交渉決裂', 'At 100: a hostage is executed & talks break down'),
      },
      {
        stat: 'fatigue',
        label: t(`室内の消耗（${nowHour()} 時間目）`, `Fatigue Inside (Hour ${nowHour()})`),
        value: ctx.fatigue(),
        max: 100,
        color: FATIGUE_COLORS[ctx.fatigueTier()],
        text: `${Math.round(ctx.fatigue())}`,
        hint: t(
          `高いほど犯人の反応が鈍く狙いが粗い。停電で +${cfg.fatiguePerTurnBlackout}/ターン（通電中 ${cfg.fatiguePerTurn}）、差し入れで回復`,
          `Higher = slower reactions, worse aim. Blackout adds +${cfg.fatiguePerTurnBlackout}/turn (${cfg.fatiguePerTurn} powered); food eases it`,
        ),
      },
      ...(ctx.alertCfg
        ? [
            {
              compact: true,
              label: t('突入時の警戒度予測', 'Forecast Alert at Breach'),
              value: alertForecast(),
              max: 100,
              color: alertForecast() < 30 ? '#5cd67d' : alertForecast() < 50 ? '#f2c14e' : '#ff7a45',
              text: `${alertForecast()}`,
              hint: t('突入時点の警戒度の下限。高いと待ち伏せ・人質盾・脅迫が起こりやすい', 'Alert floor at breach. High = ambushes, shields and threats'),
            },
          ]
        : []),
      {
        stat: 'hostages',
        compact: true,
        label: t('人質', 'Hostages'),
        value: ctx.hostages().length,
        max: Math.max(1, ctx.hostages().length),
        color: '#f2a65a',
        text: t(`${ctx.hostages().length} 名`, `${ctx.hostages().length}`),
        hint: t('救出できれば加点', 'Bonus points for each hostage rescued'),
      },
      {
        stat: 'prepSeconds',
        compact: true,
        label: t('犯人の準備', 'Suspect Prep'),
        value: suspectPrep,
        max: 180,
        color: '#ffb36b',
        text: t(`${Math.round(suspectPrep)} 秒`, `${Math.round(suspectPrep)}s`),
        hint: t(
          `長引くほど進む。罠・施錠（${cfg.prepSecPerTrap}s毎）・窓封鎖（${cfg.prepSecPerWindow}s毎）・補強ドア（${cfg.prepSecPerReinforce}s〜）・即応装填（${cfg.prepAmmoAtSec}s）・銃器改造（${cfg.prepWeaponModAtSec}s）・救急資材（${cfg.prepSupplyAtSec}s）が段階強化される`,
          `Grows as talks drag on: adds traps/locks (${cfg.prepSecPerTrap}s), boarded windows (${cfg.prepSecPerWindow}s), reinforced doors (${cfg.prepSecPerReinforce}s+), prepped mags (${cfg.prepAmmoAtSec}s), weapon mods (${cfg.prepWeaponModAtSec}s) & first-aid (${cfg.prepSupplyAtSec}s)`,
        ),
      },
      {
        stat: 'medkits',
        compact: true,
        label: t('犯人の救急キット', 'Suspect Medkits'),
        value: suspectMedkits,
        max: 3,
        color: '#ff9a9a',
        text: `${suspectMedkits}`,
        hint: t('負傷した犯人が使って立ち直る', 'Wounded suspects use them to recover'),
      },
    ],
    ladder: () => {
      const i = stage();
      const cur = BCSM_STEPS[i]!;
      const next = BCSM_STEPS[i + 1];
      return {
        stat: 'trust',
        value: trust,
        title: t(`信頼 ${Math.round(trust)} — 行動変化の階段`, `Trust ${Math.round(trust)} — Behavioral Change Stairway`),
        steps: BCSM_STEPS.map((st) => ({ label: t(st.ja, st.en), hint: t(st.hintJa, st.hintEn) })),
        index: i,
        progress: next ? clamp((trust - cur.at) / (next.at - cur.at), 0, 1) : 1,
        note: next
          ? t(
              `いま: ${t(cur.hintJa, cur.hintEn)}。次の「${t(next.ja, next.en)}」まで信頼あと ${Math.ceil(next.at - trust)}。段階を飛ばした要求は成功率 ×${BCSM_SKIP_MUL}`,
              `Now: ${cur.hintEn}. ${Math.ceil(next.at - trust)} more trust to "${next.en}". Skipping steps: odds ×${BCSM_SKIP_MUL}`,
            )
          : t(cur.hintJa, cur.hintEn),
      };
    },
    turnsLeft: () => (broken ? 0 : MAX_TURNS - engine.turnsUsed),
    turn: () => engine.turnsUsed + 1,
    timeline: { openHour, endHour: () => ctx.siegeHour() },
    maxTurns: MAX_TURNS,
    isOver: () => broken,
    options,
    groups: axisGroups('swat'),
    previewAction: (id) => {
      const c = cards.find((x) => x.id === id);
      return c ? engine.preview(c) : null;
    },
    lastResult: () => engine.lastResult,
    plan: {
      title: t('突入プラン', 'BREACH PLAN'),
      items: () => {
        const items: NegotiationPlanItem[] = [];
        if (power) {
          const room = power.panelRoom();
          items.push(
            !power.utilityOn()
              ? { icon: '🌑', label: t('電源', 'Power'), value: t('停電中 — 犯人は暗闇に慣れ、ライトを点けて待つ', 'Off — they adapt and wait with lights on'), tone: 'warn' }
              : powerPromised
                ? { icon: '🔒', label: t('約束', 'Promise'), value: t(`突入から ${cfg.powerLockSec} 秒は電源を落とせない`, `No power cut for ${cfg.powerLockSec}s after breach`), tone: 'info' }
                : power.breachBlackout()
                  ? { icon: '🌑', label: t('電源', 'Power'), value: t('突入と同時に停電 — 不意を突く', 'Cut at breach — catches them off guard'), tone: 'good' }
                  : { icon: '💡', label: t('電源', 'Power'), value: t('通電したまま突入', 'Breach with lights on'), tone: 'info' },
          );
          if (room) items.push({ icon: '🔌', label: t('配電盤', 'Breaker'), value: t(`${room}（犯人も操作できる）`, `${room} (suspects can use it too)`), tone: 'info' });
        }
        if (leaked.size > 0) items.push({ icon: '📍', label: t('位置情報', 'Located'), value: t(`${leaked.size} 部屋（突入時ミニマップに表示）`, `${leaked.size} room(s), shown at breach`), tone: 'good' });
        if (proofOfLifeDone) {
          items.push({
            icon: '🩺',
            label: t('生存証明', 'Proof of life'),
            value:
              hostageIntelRooms.size > 0
                ? t(`人質 ${hostageIntelRooms.size} 部屋を特定・初動処刑抑止 35 秒`, `${hostageIntelRooms.size} hostage room(s) located · execution deterred 35s`)
                : t('確認済み・初動処刑抑止 35 秒', 'Verified · execution deterred 35s'),
            tone: 'good',
          });
        }
        if (mediaCordonActive) {
          items.push({
            icon: '📺',
            label: t('報道規制', 'Media cordon'),
            value: t('中継遮蔽中（突入時の警戒・未偵察反応・待伏を軽減）', 'Live feeds blocked (reduces alert, reaction delay & ambush)'),
            tone: 'good',
          });
        }
        if (ctx.bug) {
          items.push(
            ctx.bug.planted()
              ? { icon: '📞', label: t('盗聴器', 'Bug'), value: t(`${bugRoom}を傍受中`, `Listening in ${bugRoom}`), tone: 'good' }
              : bugTried
                ? { icon: '📞', label: t('盗聴器', 'Bug'), value: t('見つかって壊された', 'Found and destroyed'), tone: 'bad' }
                : { icon: '📞', label: t('盗聴器', 'Bug'), value: t('なし', 'None'), tone: 'info' },
          );
        }
        const traps = Math.floor(suspectPrep / cfg.prepSecPerTrap);
        const locks = Math.floor(suspectPrep / cfg.prepSecPerLock);
        const windows = Math.min(3, Math.floor(suspectPrep / cfg.prepSecPerWindow));
        const reinforce = Math.min(2, Math.floor(suspectPrep / cfg.prepSecPerReinforce));
        const ambushPct = Math.round(Math.min(cfg.prepAmbushMaxAdd, suspectPrep * cfg.prepAmbushPerSec) * 100);
        if (suspectPrep > 0) {
          const parts: string[] = [];
          if (traps > 0) parts.push(t(`罠 +${traps}`, `Traps +${traps}`));
          if (locks > 0) {
            parts.push(
              reinforce > 0
                ? t(`施錠 +${locks}(補強${reinforce})`, `Locks +${locks} (${reinforce} reinf.)`)
                : t(`施錠 +${locks}`, `Locks +${locks}`),
            );
          } else if (reinforce > 0) {
            parts.push(t(`補強ドア +${reinforce}`, `Reinf. doors +${reinforce}`));
          }
          if (windows > 0) parts.push(t(`窓封鎖 +${windows}`, `Boarded windows +${windows}`));
          if (ambushPct > 0) parts.push(t(`待伏 +${ambushPct}%`, `Ambush +${ambushPct}%`));
          if (suspectPrep >= cfg.prepWeaponModAtSec) parts.push(t('銃器改造済', 'Weapons modded'));
          else if (suspectPrep >= cfg.prepAmmoAtSec) parts.push(t('即応装填', 'Mags prepped'));
          if (suspectPrep >= cfg.prepSupplyAtSec) parts.push(t('救急資材+1', 'First-aid +1'));
          if (parts.length > 0) items.push({ icon: '💣', label: t('犯人の準備', 'Their prep'), value: parts.join(' / '), tone: 'bad' });
        }
        if (ctx.alertCfg) {
          const f = alertForecast();
          items.push({ icon: '👁', label: t('警戒度', 'Alert'), value: t(`突入時 ${f} から`, `Starts at ${f}`), tone: f < 30 ? 'good' : f < 50 ? 'warn' : 'bad' });
        }
        return items;
      },
      toggles: power
        ? [
            {
              key: 'B',
              code: 'KeyB',
              label: t('突入と同時に停電', 'Cut Power at Breach'),
              effects: () => ({
                gain: [t('暗闇で突入（N: 暗視装置）', 'Breach in the dark (N: night vision)'), t('犯人はライト無しで不意を突かれる', 'Suspects caught without lights')],
                cost: [t('停電で異変に気付く（警戒度 +8）', 'They sense it coming (Alert +8)')],
              }),
              on: () => power.breachBlackout(),
              set: (v) => power.setBreachBlackout(v),
              disabledReason: () =>
                !power.utilityOn() ? t('電気はすでに止めてある', 'Power is already cut') : powerPromised ? t('止めないと約束した', 'You promised to keep it on') : null,
            },
          ]
        : undefined,
    },
    finishLabel: t('交渉を終えて突入開始', 'End Call & Begin Breach'),
    summary: () => [
      broken ? t('交渉は決裂した。', 'Negotiations broke down.') : t('交渉は終了した。', 'Negotiations ended.'),
      t(`結果: ${results.length > 0 ? results.join(' / ') : '特になし'}`, `Outcome: ${results.length > 0 ? results.join(' / ') : 'None'}`),
      ...(ctx.alertCfg ? [t(`突入時の容疑者の警戒度: ${alertForecast()}`, `Suspect alert at breach: ${alertForecast()}`)] : []),
    ],
    outcome: () => ({
      mode: 'swat',
      broken,
      turnsUsed: engine.turnsUsed,
      fatigue: ctx.fatigue(),
      utilityOn: power?.utilityOn() ?? true,
      powerLockSec: powerPromised ? cfg.powerLockSec : 0,
      breachBlackout: !!power && power.utilityOn() && !powerPromised && power.breachBlackout(),
      leakedIntelRoomIds: [...leaked],
      bug: { planted: !!ctx.bug?.planted(), discovered: bugDiscovered, roomId: bugRoomId },
      releasedHostageIds: [...released],
      surrenderedSuspectIds: [...surrendered],
      executedHostageIds: [...executed],
      suspectMedkits,
      prepBonusSec: suspectPrep,
      fortifyBonusSlots: Math.floor(suspectPrep / cfg.prepSecPerTrap),
      swatWithdrawn: 0,
      mediaCordon: mediaCordonActive,
      mediaAppeal: false,
      hostageIntelRoomIds: [...hostageIntelRooms],
      hostageThreatDelaySec,
    }),
  };
}
