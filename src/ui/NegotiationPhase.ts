/** 突入前交渉フェーズの汎用 UI（モード別のシナリオは modes/PreAssaultNegotiation.ts）。 */
import { t } from '../core/i18n';
import type { NegotiationCardId, NegotiationDeltaPreview, NegotiationStat, StatDeltaPreview } from '../core/types';
import { THEME } from './theme';

export interface NegotiationMeter {
  label: string;
  value: number;
  max: number;
  color: string;
  /** 値の表示（省略時は value/max）。数値ロール中は最初の数字だけを差し替える */
  text?: string;
  /** メーターの意味（高い/低いと何が起きるか） */
  hint?: string;
  /** true = 上段の大きなゲージではなく、状況ストリップの小さなチップで出す */
  compact?: boolean;
  /** カードの予測差分（previewAction）を投影する値 */
  stat?: NegotiationStat;
}

/** 選択肢の前提条件（BCSM の段階・電源要求の憔悴ゲートなど）。満たさないと成功率が下がる */
export interface NegotiationRequirement {
  label: string;
  met: boolean;
  /** 満たしていないときの説明（例: 段階不足で成功率が下がる） */
  note?: string;
}

/** 選択肢のまとまり（交渉の 6 軸） */
export interface NegotiationGroup {
  id: string;
  label: string;
  hint?: string;
}

/** 段階表示（行動変化の階段モデル） */
export interface NegotiationLadder {
  title: string;
  steps: { label: string; hint: string }[];
  /** 現在の段階（0 始まり） */
  index: number;
  /** 次の段階までの進み具合 0..1 */
  progress: number;
  note: string;
  /** 予測差分を投影する値（信頼） */
  stat?: NegotiationStat;
  value?: number;
}

export interface NegotiationPlanItem {
  icon: string;
  label: string;
  value: string;
  tone: 'good' | 'bad' | 'info' | 'warn';
}

/** 突入プランの切り替え（交渉のターンを使わない） */
export interface NegotiationPlanToggle {
  /** 表示するキー（例: B） */
  key: string;
  /** KeyboardEvent.code（例: KeyB） */
  code: string;
  label: string;
  /** ON にしたときに起きること */
  effects(): { gain: string[]; cost: string[] };
  on(): boolean;
  set(v: boolean): void;
  disabledReason(): string | null;
}

/** 突入プラン欄: 交渉の結果が突入にどう効くかをまとめて見せる */
export interface NegotiationPlan {
  title: string;
  items(): NegotiationPlanItem[];
  toggles?: NegotiationPlanToggle[];
}

/**
 * 交渉カード。カードには名前・1 行の意図・条件バッジ・成功率だけを出し、
 * 数値の増減はホバー / フォーカスした瞬間に上部のメーターへ直接投影する（previewAction）。
 */
export interface NegotiationOption {
  id: NegotiationCardId;
  label: string;
  /** NegotiationScenario.groups の id（選択肢をまとめて表示する） */
  group?: string;
  /** 前提条件（満たさないと成功率が下がる。選択は可能） */
  requires?(): NegotiationRequirement | null;
  /** 一言アイコン（絵文字） */
  icon?: string;
  /** 1 行のフレーバー / 意図 */
  desc: string;
  /** 条件・代償のバッジ（例: 人質 −1） */
  badges?(): string[];
  /** 危険な結果の警告（交渉決裂など）。オート交渉はこの手を避ける */
  warn?(): string | undefined;
  /** オート交渉はこの手を選ばない（手動では選べる。電気を止める等の戦略的な判断） */
  autoSkip?(): boolean;
  /** 成功率 0〜1（null / 未定義 = 必ず成功） */
  chance?(): number | null;
  /** 選択不可の理由（null = 選択可） */
  disabledReason(): string | null;
  /** 進行度によるロック理由（指定時はグレーアウト + 🔒 表示し選択不可・オート交渉スキップ） */
  lockedReason?: string;
  /** 実行して交渉ログに出す結果を返す */
  run(): NegotiationLine[];
}

export interface NegotiationLine {
  text: string;
  tone: 'me' | 'them' | 'good' | 'bad' | 'info';
  /** 決裂・人質殺害など見込みに無い重大結果（オート交渉の結果ポップアップに原文を出す） */
  critical?: boolean;
}

export interface NegotiationScenario {
  title: string;
  subtitle: string;
  intro: NegotiationLine[];
  meters(): NegotiationMeter[];
  /** 残りターン */
  turnsLeft(): number;
  /** いまのターン（1 始まり） */
  turn?(): number;
  /**
   * ストーリーライン表示用の時間軸（籠城経過時間）。交渉は openHour に始まり、
   * maxTurns 手で endHour の突入に至る。未指定ならタイムライン非表示
   */
  timeline?: { openHour(): number; endHour(): number };
  /** 交渉回数の上限（残り回数の表示用） */
  maxTurns: number;
  /** 選択肢のまとまり（表示順）。未指定なら 1 つの一覧 */
  groups?: NegotiationGroup[];
  /** 段階表示（SWAT モードの BCSM） */
  ladder?(): NegotiationLadder;
  /** 突入プラン欄 */
  plan?: NegotiationPlan;
  /** 交渉が強制終了したか（決裂など） */
  isOver(): boolean;
  options: NegotiationOption[];
  /** カードの予測差分（ターンの自然変動込み）。UI はこれを投影するだけで計算しない */
  previewAction?(id: NegotiationCardId): NegotiationDeltaPreview | null;
  /** 直前のカードの結果（成否バナー・着地音） */
  lastResult?(): 'success' | 'fail' | 'compromised' | 'breakdown' | null;
  /** 終了ボタンの文言 */
  finishLabel: string;
  /** 結果サマリ（終了画面に表示） */
  summary(): string[];
}

/** 数値ロールの効果音（Web Audio のシンセ。未指定なら無音） */
export interface NegotiationSfx {
  tick(stepIndex: number, isPositive: boolean): void;
  resolve(result: 'success' | 'fail' | 'breakdown'): void;
}

const TONE_COLOR: Record<NegotiationLine['tone'], string> = {
  me: '#9fd8ff',
  them: '#ffd2a6',
  good: '#8fe38f',
  bad: '#ff7b7b',
  info: '#c7d6e6',
};

const PLAN_TONE: Record<NegotiationPlanItem['tone'], string> = {
  good: '#8ff0a8',
  bad: '#ff9a9a',
  warn: '#ffd24d',
  info: '#c7d6e6',
};

const STYLE_ID = 'negotiation-phase-style';
/** オート交渉で進める手数（全ターンは使わず「交渉した感」だけ出す） */
const AUTO_ROUNDS = 3;

/**
 * オート交渉の 1 手を選ぶ（選べる手が無ければ −1）。
 * 決裂リスクのある手（warn）と autoSkip の手は避け、成功しやすく有利な変化が多い手ほど選ばれやすい。
 */
export function pickAutoOption(scenario: NegotiationScenario, used: ReadonlySet<number>, rand: () => number = Math.random): number {
  const all: { i: number; w: number; c: number }[] = [];
  scenario.options.forEach((opt, i) => {
    if (opt.lockedReason || opt.disabledReason() !== null) return;
    if (opt.warn?.()) return; // 決裂リスクのある手は避ける
    if (opt.autoSkip?.()) return;
    const c = opt.chance?.() ?? 1;
    const pv = scenario.previewAction?.(opt.id);
    const goods = pv ? pv.stats.filter((s) => s.onSuccessDelta !== 0 && s.polarity === 'good').length : 1;
    // 成功しやすく有利な変化が多い手ほど選ばれやすい。同じ手の連打は避ける
    const w = c * c * (1 + 0.25 * goods) * (used.has(i) ? 0.3 : 1);
    all.push({ i, w, c });
  });
  // 分の悪い賭け（成功率 35% 未満）は他に手が無いときだけ
  const sane = all.filter((x) => x.c >= 0.35);
  const cands = sane.length > 0 ? sane : all;
  if (cands.length === 0) return -1;
  let r = rand() * cands.reduce((a, b) => a + b.w, 0);
  for (const c of cands) {
    r -= c.w;
    if (r <= 0) return c.i;
  }
  return cands[cands.length - 1]!.i;
}

const CSS = `
.ngp-root{position:fixed;inset:0;z-index:15;display:none;align-items:center;justify-content:center;padding:2vh 2vw;box-sizing:border-box;background:rgba(6,10,16,.92);color:#e6eef8;font:16px/1.55 sans-serif}
.ngp-card{width:100%;max-width:1360px;max-height:96vh;display:flex;flex-direction:column;overflow:hidden;background:#111822;border:1px solid #3a5170;border-radius:10px;padding:20px 26px;box-sizing:border-box;box-shadow:0 14px 40px rgba(0,0,0,.7)}
.ngp-badge{font:bold 13px monospace;letter-spacing:.16em;color:#f2c14e;margin-bottom:2px}
.ngp-title{font:bold 26px sans-serif;color:#f4f8fc}
.ngp-sub{font:14px/1.6 sans-serif;color:#a9bed2;margin:4px 0 12px}
.ngp-tl{flex:none;display:flex;align-items:flex-start;margin:2px 0 14px;padding:10px 14px 8px;background:#0e1620;border:1px solid #2a3b50;border-radius:8px}
.ngp-tl-node{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;position:relative;text-align:center}
.ngp-tl-node::before{content:'';position:absolute;top:8px;left:-50%;width:100%;height:3px;background:#243447}
.ngp-tl-node::after{content:'';position:absolute;top:8px;left:-50%;width:0;height:3px;background:#7ce2f0;transition:width .7s ease}
.ngp-tl-node:first-child::before,.ngp-tl-node:first-child::after{display:none}
.ngp-tl-node.reached::after{width:100%}
.ngp-tl-dot{width:19px;height:19px;border-radius:50%;background:#1c2938;border:2px solid #34506a;box-sizing:border-box;position:relative;z-index:1;transition:background .4s,border-color .4s,transform .4s}
.ngp-tl-node.reached .ngp-tl-dot{background:#2b6b78;border-color:#7ce2f0}
.ngp-tl-node.cur .ngp-tl-dot{background:#7ce2f0;transform:scale(1.25);animation:ngp-tl-pulse 1.4s ease-out infinite}
.ngp-tl-node.breach.reached .ngp-tl-dot{background:#ff6b6b;border-color:#ff9a9a;animation:ngp-tl-pulse-r 1.2s ease-out infinite}
.ngp-tl-label{margin-top:5px;font:bold 12px/1.25 sans-serif;color:#6f8399;transition:color .4s}
.ngp-tl-sub{font:11px/1.2 sans-serif;color:#566b80}
.ngp-tl-node.reached .ngp-tl-label{color:#cfe8ee}
.ngp-tl-node.cur .ngp-tl-label{color:#7ce2f0}
.ngp-tl-node.breach.reached .ngp-tl-label{color:#ff9a9a}
@keyframes ngp-tl-pulse{0%{box-shadow:0 0 0 0 rgba(124,226,240,.7)}100%{box-shadow:0 0 0 12px rgba(124,226,240,0)}}
@keyframes ngp-tl-pulse-r{0%{box-shadow:0 0 0 0 rgba(255,107,107,.7)}100%{box-shadow:0 0 0 12px rgba(255,107,107,0)}}
@media (prefers-reduced-motion:reduce){.ngp-tl-node::after,.ngp-tl-dot{transition:none}.ngp-tl-node.cur .ngp-tl-dot,.ngp-tl-node.breach.reached .ngp-tl-dot{animation:none}}
.ngp-tabs{flex:none;display:flex;flex-wrap:wrap;gap:6px}
.ngp-tab{padding:7px 14px;font:bold 14px sans-serif;color:#a9bed2;background:#16202c;border:1px solid #2d4159;border-radius:999px;cursor:pointer}
.ngp-tab:hover{background:#1d2b3b}
.ngp-tab.on{color:#0a121a;background:#7ce2f0;border-color:#7ce2f0}
.ngp-detail{flex:none;min-height:64px;margin-top:auto;padding:10px 14px;background:#0e1620;border:1px solid #2a3b50;border-radius:8px;display:flex;flex-direction:column;gap:6px}
.ngp-detail-name{font:bold 15px sans-serif;color:#f4f8fc}
.ngp-detail-hint{font-size:13px;color:#8399b0}
.ngp-marks{display:inline-flex;gap:3px;margin-left:auto}
.ngp-mark{font:bold 11px sans-serif;color:#ffc27a}
.ngp-mark.danger{color:#ff6b6b}
.ngp-log:not(.expanded){max-height:9.5em;overflow:hidden}
.ngp-logtitle{display:flex;justify-content:space-between;align-items:center}
.ngp-logtoggle{font:12px sans-serif;color:#9fc3e8;background:transparent;border:1px solid #3a5170;border-radius:5px;padding:1px 8px;cursor:pointer}
.ngp-toggle:not(.on):not(:hover):not(:focus-visible) .ngp-row{display:none}
.ngp-top{flex:none;display:flex;flex-wrap:wrap;gap:10px;margin-bottom:8px}
.ngp-meters{display:contents}
.ngp-meter{flex:1 1 220px;background:#16202c;border:1px solid #2d4159;border-radius:8px;padding:9px 13px}
.ngp-meter-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.ngp-meter-label{font:bold 14px sans-serif;color:#b8cbe0}
.ngp-meter-val{font:bold 21px sans-serif}
.ngp-meter-fill{height:100%;border-radius:5px;transition:width .3s}
.ngp-meter-hint{font-size:12px;color:#8399b0;margin-top:4px;line-height:1.4}
.ngp-ladder{flex:2 1 420px;background:#16202c;border:1px solid #2d4159;border-radius:8px;padding:9px 13px}
.ngp-ladder-steps{display:flex;align-items:flex-end;gap:4px;margin-top:6px}
.ngp-step{flex:1;border-radius:5px 5px 2px 2px;padding:4px 4px;text-align:center;font:bold 12px/1.25 sans-serif;color:#6f8399;background:#1c2938;border:1px solid #2b3d52;position:relative;overflow:hidden}
.ngp-step-fill{position:absolute;left:0;bottom:0;height:3px;background:#7ce2f0;transition:width .3s}
.ngp-step.done{color:#0a121a;background:#5fb8c4;border-color:#7ce2f0}
.ngp-step.cur{color:#eaffff;background:#244a58;border-color:#7ce2f0;box-shadow:0 0 0 1px #7ce2f0 inset}
.ngp-ladder-note{font-size:12px;color:#8399b0;margin-top:5px;line-height:1.4}
.ngp-strip{flex:none;display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.ngp-stat{display:flex;align-items:center;gap:6px;background:#141d28;border:1px solid #283a4f;border-radius:999px;padding:3px 11px;font:13px sans-serif;color:#a9bed2;cursor:help}
.ngp-stat b{font:bold 14px sans-serif}
.ngp-pips{display:inline-flex;gap:3px}
.ngp-pip{width:8px;height:8px;border-radius:50%;background:#7ce2f0}
.ngp-pip.used{background:#2a3a4c}
.ngp-body{flex:1 1 auto;min-height:0;overflow:hidden;display:flex;flex-wrap:nowrap;gap:16px;align-items:stretch}
.ngp-options{flex:3 1 560px;min-width:0;max-height:100%;overflow:auto;padding-right:6px;display:flex;flex-direction:column;gap:10px}
.ngp-group-head{display:flex;align-items:baseline;gap:10px;margin:2px 0 -2px;padding-bottom:3px;border-bottom:1px solid #263649}
.ngp-group-label{font:bold 14px sans-serif;letter-spacing:.06em;color:#f2c14e}
.ngp-group-hint{font-size:12px;color:#7d92a8}
.ngp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:8px}
.ngp-side{flex:2 1 340px;min-width:0;max-height:100%;min-height:0;display:flex;flex-direction:column;gap:8px}
.ngp-side-title{font:bold 14px sans-serif;color:#8fa6bf;letter-spacing:.08em}
.ngp-plan{background:#141f2b;border:1px solid #3a5170;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:6px}
.ngp-plan-item{display:flex;gap:8px;align-items:baseline;font:14px/1.45 sans-serif}
.ngp-plan-icon{flex:none;width:20px;text-align:center}
.ngp-plan-label{flex:none;color:#8fa6bf;min-width:5.5em}
.ngp-plan-val{flex:1;font-weight:bold}
.ngp-toggle{display:flex;flex-direction:column;gap:5px;text-align:left;padding:8px 10px;border-radius:7px;background:#1a2736;border:2px solid #3d5672;color:#e6eef8;cursor:pointer;font:14px/1.45 sans-serif}
.ngp-toggle:not(:disabled):hover,.ngp-toggle:not(:disabled):focus-visible{border-color:#7fb4ec;outline:none}
.ngp-toggle.on{border-color:#8fd3ff;background:#1d3550}
.ngp-toggle:disabled{color:#6d7d8f;cursor:default;background:#121a24;border-color:#223143}
.ngp-toggle-head{display:flex;align-items:center;gap:8px;font-weight:bold}
.ngp-switch{flex:none;width:34px;height:18px;border-radius:9px;background:#2a3646;position:relative;transition:background .15s}
.ngp-switch::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#9fb2c6;transition:left .15s,background .15s}
.ngp-toggle.on .ngp-switch{background:#3b87b8}
.ngp-toggle.on .ngp-switch::after{left:18px;background:#eaf4ff}
.ngp-log{flex:1 1 120px;min-height:120px;overflow:auto;background:#0b1118;border:1px solid #2a3c52;border-radius:8px;padding:10px 12px;font:14px/1.6 sans-serif}
.ngp-opt{text-align:left;padding:10px 12px;border-radius:8px;font:14px/1.5 sans-serif;color:#e6eef8;background:#192534;border:2px solid #3d5672;cursor:pointer;display:flex;flex-direction:column;gap:6px;transition:background .12s,border-color .12s,transform .12s}
.ngp-opt:not(:disabled):hover,.ngp-opt:not(:disabled):focus-visible{background:#213248;border-color:#7fb4ec;outline:none;transform:translateY(-1px)}
.ngp-opt:disabled{color:#6d7d8f;background:#121a24;border-color:#223143;cursor:default}
.ngp-opt.ngp-locked{opacity:.58;filter:grayscale(.45);border-style:dashed;border-color:#3a4a5e}
.ngp-locked-reason{font:bold 12px sans-serif;color:#f2c14e;background:rgba(242,193,78,.1);border:1px solid rgba(242,193,78,.35);border-radius:5px;padding:3px 7px;display:inline-flex;align-items:center;gap:5px;align-self:flex-start}
.ngp-opt.gated:not(:disabled){border-style:dashed;border-color:#8a6a3a}
.ngp-opt-head{display:flex;align-items:center;gap:8px}
.ngp-opt-label{flex:1;font:bold 16px/1.3 sans-serif}
.ngp-chance{flex:none;font:bold 12px sans-serif;padding:2px 8px;border-radius:999px;white-space:nowrap}
.ngp-req{font:bold 12px sans-serif;padding:2px 8px;border-radius:5px;align-self:flex-start}
.ngp-req.met{color:#9fe7f0;background:rgba(124,226,240,.1);border:1px solid rgba(124,226,240,.35)}
.ngp-req.unmet{color:#ffc27a;background:rgba(255,170,80,.12);border:1px solid rgba(255,170,80,.5)}
.ngp-reason{font:bold 13px sans-serif;color:#c58a5a}
.ngp-footer{flex:none;margin-top:14px;padding-top:12px;border-top:1px solid #263649;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.ngp-help{font-size:13px;color:#8399b0}
.ngp-finish{padding:13px 30px;font:bold 18px sans-serif;color:${THEME.ctaText};background:${THEME.ctaBg};box-shadow:${THEME.ctaGlow};border:none;border-radius:8px;cursor:pointer}
.ngp-finish:hover{filter:brightness(1.08)}
.ngp-actions{display:flex;gap:10px;flex-wrap:wrap}
.ngp-auto{padding:13px 22px;font:bold 18px sans-serif;color:#e6eef8;background:#2a4562;border:2px solid #5d8dbd;border-radius:8px;cursor:pointer}
.ngp-auto:hover{background:#34587d}
.ngp-actions.ngp-coached{position:relative}
.ngp-auto.ngp-coach{animation:ngp-pulse 1.4s ease-in-out infinite;border-color:#8fd3ff}
.ngp-tip{position:absolute;right:0;bottom:calc(100% + 14px);width:min(420px,86vw);background:#1d3550;border:2px solid #8fd3ff;border-radius:10px;padding:14px 16px;font:15px/1.6 sans-serif;color:#eaf4ff;box-shadow:0 10px 30px rgba(0,0,0,.6);animation:ngp-rise .3s ease-out}
.ngp-tip::after{content:'';position:absolute;bottom:-10px;left:60px;border:9px solid transparent;border-top-color:#8fd3ff;border-bottom:0}
.ngp-tip-title{font:bold 16px sans-serif;color:#8fd3ff;margin-bottom:4px}
.ngp-tip b{color:#ffe28a}
.ngp-tip-close{margin-top:8px;padding:4px 12px;font:13px sans-serif;color:#cfe3f6;background:transparent;border:1px solid #5d8dbd;border-radius:6px;cursor:pointer}
@keyframes ngp-pulse{0%,100%{box-shadow:0 0 0 0 rgba(143,211,255,.7)}50%{box-shadow:0 0 0 10px rgba(143,211,255,0)}}
.ngp-pop{position:fixed;inset:0;z-index:16;display:flex;align-items:center;justify-content:center;background:rgba(4,7,12,.7);animation:ngp-fade .18s ease-out}
.ngp-pop-card{width:min(560px,92vw);max-height:90vh;overflow:auto;background:#121b26;border:1px solid #4b6a8e;border-radius:12px;padding:22px 26px;box-shadow:0 18px 50px rgba(0,0,0,.75);animation:ngp-rise .25s ease-out}
.ngp-pop-title{font:bold 24px sans-serif;color:#f4f8fc;margin-bottom:4px}
.ngp-pop-sub{font:14px sans-serif;color:#9fb2c6;margin-bottom:14px}
.ngp-pop-sec{font:bold 13px sans-serif;letter-spacing:.08em;margin:12px 0 6px}
.ngp-pop-item{font:15px/1.5 sans-serif;padding:7px 10px;border-radius:6px;margin-bottom:5px;opacity:0;animation:ngp-in .3s ease-out forwards}
.ngp-pop-good{background:rgba(92,214,125,.13);color:#9af2b2;border-left:3px solid #5cd67d}
.ngp-pop-bad{background:rgba(255,110,110,.12);color:#ffaaaa;border-left:3px solid #ff6e6e}
.ngp-pop-none{font:14px sans-serif;color:#7d8fa3;margin-bottom:5px}
.ngp-pop-go{margin-top:16px;width:100%;padding:14px;font:bold 19px sans-serif;color:${THEME.ctaText};background:${THEME.ctaBg};box-shadow:${THEME.ctaGlow};border:none;border-radius:8px;cursor:pointer}
.ngp-pop-go:hover{filter:brightness(1.08)}
@keyframes ngp-fade{from{opacity:0}to{opacity:1}}
@keyframes ngp-rise{from{transform:translateY(16px) scale(.97);opacity:0}to{transform:none;opacity:1}}
@keyframes ngp-in{from{transform:translateX(-8px);opacity:0}to{transform:none;opacity:1}}
@media (max-width:900px),(max-height:560px){.ngp-card{overflow:auto}.ngp-body{flex:none;flex-wrap:wrap;overflow:visible}.ngp-options,.ngp-side{max-height:none;overflow:visible}.ngp-log{max-height:40vh}}
@media (max-width:640px){.ngp-card{padding:14px}.ngp-title{font-size:21px}.ngp-grid{grid-template-columns:1fr}.ngp-step{font-size:10px}}
.ngp-meter-track{position:relative;height:9px;margin-top:5px;background:rgba(255,255,255,.1);border-radius:5px;overflow:hidden}
.ngp-desc{font-size:12.5px;line-height:1.45;color:#9db1c6}
.ngp-badges{display:flex;flex-wrap:wrap;gap:4px}
.ngp-badge-c{font:bold 11.5px/1.3 sans-serif;padding:2px 7px;border-radius:5px;white-space:nowrap;color:#cfe3f6;background:rgba(124,170,220,.12);border:1px solid rgba(124,170,220,.4)}
.ngp-badge-c.cost{color:#ffc27a;background:rgba(255,170,80,.1);border-color:rgba(255,170,80,.45)}
.ngp-badge-c.warn{color:#ffd24d;background:rgba(255,200,60,.12);border-color:rgba(255,200,60,.55)}
.ngp-delta{display:inline-flex;align-items:baseline;gap:5px;margin-left:6px;font:bold 15px monospace;animation:ngp-in .14s ease-out}
.ngp-delta-ok{padding:0 5px;border-radius:4px;background:rgba(255,255,255,.06)}
.ngp-delta-ng{font:bold 11px sans-serif;padding:1px 5px;border-radius:4px;border:1px dashed currentColor;opacity:.85}
.ngp-stat .ngp-delta{font-size:13px;margin-left:2px}
.ngp-ghost{position:absolute;top:0;bottom:0;border-radius:3px;pointer-events:none;animation:ngp-blink .9s ease-in-out infinite}
.ngp-ghost.up{background:repeating-linear-gradient(45deg,var(--gc) 0 4px,transparent 4px 7px);opacity:.85}
.ngp-ghost.down{background:var(--gc);opacity:.6;mix-blend-mode:screen}
.ngp-ghost.fail{animation:none;background:none;border:1px dashed var(--gc);opacity:.8}
@keyframes ngp-blink{0%,100%{opacity:.35}50%{opacity:.95}}
.ngp-meter-val,.ngp-stat b{display:inline-block;transition:transform .12s,text-shadow .12s}
.ngp-rolling{transform:scale(1.12);text-shadow:0 0 10px currentColor}
.ngp-landed{animation:ngp-land .28s ease-out}
@keyframes ngp-land{0%{transform:scale(1.2);filter:brightness(2)}100%{transform:none;filter:none}}
.ngp-root.ngp-busy .ngp-opt,.ngp-root.ngp-busy .ngp-finish,.ngp-root.ngp-busy .ngp-auto{pointer-events:none;opacity:.55}
.ngp-card{position:relative}
.ngp-banner{position:absolute;left:50%;top:52%;transform:translateX(-50%);z-index:3;padding:6px 26px;border-radius:8px;font:bold 26px monospace;letter-spacing:.22em;pointer-events:none;border:2px solid currentColor;background:rgba(8,12,18,.88);box-shadow:0 0 24px currentColor;animation:ngp-stamp .22s ease-out}
.ngp-banner.out{transition:opacity .35s;opacity:0}
@keyframes ngp-stamp{from{transform:translateX(-50%) scale(1.6);opacity:0}to{transform:translateX(-50%) scale(1);opacity:1}}
.ngp-row{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
.ngp-chip{font:bold 12px/1.3 sans-serif;padding:2px 7px;border-radius:5px;white-space:nowrap}
.ngp-gain{background:rgba(92,214,125,.16);color:#8ff0a8;border:1px solid rgba(92,214,125,.45)}
.ngp-cost{background:rgba(255,110,110,.14);color:#ff9a9a;border:1px solid rgba(255,110,110,.45)}
.ngp-skip{font:12px sans-serif;color:#8399b0;text-align:center;letter-spacing:.06em}
`;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** 有利・不利・トレードオフの色（プレイヤー陣営視点） */
const POLARITY_COLOR: Record<StatDeltaPreview['polarity'], string> = {
  good: '#4ade80',
  bad: '#f87171',
  neutral: '#38bdf8',
};
/** 失敗時の不利はアンバーで控えめに */
const FAIL_COLOR: Record<StatDeltaPreview['polarity'], string> = {
  good: '#4ade80',
  bad: '#fbbf24',
  neutral: '#38bdf8',
};
const BANNER: Record<'success' | 'fail' | 'compromised' | 'breakdown', { text: string; color: string }> = {
  success: { text: 'ACCEPTED', color: '#4ade80' },
  fail: { text: 'REJECTED', color: '#f87171' },
  compromised: { text: 'COMPROMISED', color: '#fbbf24' },
  breakdown: { text: 'BREAKDOWN', color: '#ff4d4d' },
};
const signed = (d: number): string => (d > 0 ? `+${d}` : `${d}`);
const easeOutCubic = (x: number): number => 1 - Math.pow(1 - x, 3);
/** 表示文の最初の数字だけを差し替える（「45 秒」「2 名」「72 / 100」など） */
const withNumber = (text: string, v: number): string => (/-?\d+/.test(text) ? text.replace(/-?\d+/, String(v)) : String(v));
/** ロールの効果音の間隔（ms） */
const TICK_MS = 48;

/** メーターの DOM（予測の投影・数値ロール用） */
interface MeterRef {
  stat: NegotiationStat;
  kind: 'bar' | 'chip' | 'ladder';
  value: number;
  max: number;
  text: string;
  /** 数値の表示 */
  val: HTMLElement;
  /** 差分タグを差し込む場所 */
  tagHost: HTMLElement;
  track?: HTMLElement;
  fill?: HTMLElement;
  color: string;
}

interface RollItem {
  ref: MeterRef;
  from: number;
  to: number;
  dur: number;
  shown: number;
}

/**
 * 突入前の交渉画面。クリックで選択、Enter で交渉を終えて突入（開始）。
 * 交渉は電話越しの想定で、ゲーム内の時間は進まない。
 *
 * - 上段: 主ゲージ（忍耐 / 緊張・消耗）＋ 段階（BCSM の階段）。状況ストリップに小さなチップ
 * - カードは「名前・1 行の意図・条件バッジ・成功率」だけ。ホバー / フォーカスで上段の実メーターへ
 *   予測差分（▲+12 / ▼−25）とゴーストバーを投影する（シナリオの previewAction の値をそのまま出す）
 * - 決定後は成否バナーを出し、各数値とバーをスロット風にロールさせて着地音で締める（クリック / Space / Enter でスキップ）
 */
export class NegotiationPhase {
  private readonly root = el('div', 'ngp-root');
  private readonly cardEl = el('div', 'ngp-card');
  private readonly logEl = el('div', 'ngp-log');
  private readonly detailEl = el('div', 'ngp-detail');
  private activeTab: string | null = null;
  private logExpanded = false;
  private readonly tlEl = el('div', 'ngp-tl');
  private tlNodes: HTMLElement[] = [];
  private tlReached = -1;
  private tlTimers: number[] = [];
  private readonly topEl = el('div', 'ngp-top');
  private readonly stripEl = el('div', 'ngp-strip');
  private readonly optionsEl = el('div', 'ngp-options');
  private readonly planEl = el('div', 'ngp-plan');
  private readonly finishBtn = el('button', 'ngp-finish');
  private readonly autoBtn = el('button', 'ngp-auto', t('⚡ オート交渉 (A)', '⚡ Auto-Negotiate (A)'));
  private readonly actionsEl = el('div', 'ngp-actions');
  private popup: HTMLElement | null = null;
  private tip: HTMLElement | null = null;
  private banner: HTMLElement | null = null;
  private bannerTimer = 0;
  private onTipDone: (() => void) | null = null;
  private lastLines: NegotiationLine[] = [];
  private visible = false;
  private disposed = false;
  private readonly meterRefs = new Map<NegotiationStat, MeterRef>();
  private readonly previewEls: HTMLElement[] = [];
  /** 数値ロール中（入力ロック） */
  private roll: { items: RollItem[]; start: number; raf: number; lastTick: number; step: number; positive: boolean; result: 'success' | 'fail' | 'breakdown' } | null = null;
  /** オート交渉中は演出なし */
  private instant = false;

  constructor(
    parent: HTMLElement,
    private readonly scenario: NegotiationScenario,
    private readonly onFinish: () => void,
    private readonly sfx?: NegotiationSfx,
  ) {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    const card = this.cardEl;
    const body = el('div', 'ngp-body');
    const side = el('div', 'ngp-side');
    if (scenario.plan) side.append(el('div', 'ngp-side-title', scenario.plan.title), this.planEl);
    const logHead = el('div', 'ngp-side-title ngp-logtitle');
    logHead.append(el('span', '', t('通話ログ', 'CALL LOG')));
    const logToggle = el('button', 'ngp-logtoggle', t('全履歴を表示', 'Show all'));
    logToggle.type = 'button';
    logToggle.addEventListener('click', () => {
      this.logExpanded = !this.logExpanded;
      this.logEl.classList.toggle('expanded', this.logExpanded);
      logToggle.textContent = this.logExpanded ? t('直近のみ', 'Recent only') : t('全履歴を表示', 'Show all');
      this.logEl.scrollTop = this.logEl.scrollHeight;
    });
    logHead.append(logToggle);
    side.append(logHead, this.logEl);
    body.append(this.optionsEl, side);

    const footer = el('div', 'ngp-footer');
    footer.appendChild(
      el(
        'div',
        'ngp-help',
        t(
          'クリックで選択 ・ カードに乗せると上のメーターに増減の予測が出る（点線 = 失敗したとき）',
          'Click to choose · Hover a card to project its effect onto the meters (dashed = on fail)',
        ),
      ),
    );
    this.finishBtn.type = 'button';
    this.finishBtn.addEventListener('click', this.finish);
    this.autoBtn.type = 'button';
    this.autoBtn.title = t('交渉をおまかせで数手進め、結果だけ見てすぐ突入する', 'Automatically run a few turns and jump straight into the breach');
    this.autoBtn.addEventListener('click', this.auto);
    this.actionsEl.append(this.autoBtn, this.finishBtn);
    footer.appendChild(this.actionsEl);

    card.append(
      el('div', 'ngp-badge', t('NEGOTIATION — 突入前交渉', 'NEGOTIATION — PRE-ASSAULT')),
      el('div', 'ngp-title', scenario.title),
      el('div', 'ngp-sub', scenario.subtitle),
      this.tlEl,
      this.topEl,
      this.stripEl,
      body,
      footer,
    );
    this.root.appendChild(card);
    // ロール中のクリックは即座に最終値へ（カードのクリックより先に拾う）
    this.root.addEventListener('pointerdown', this.onSkipPointer, true);
    parent.appendChild(this.root);
    for (const l of scenario.intro) this.pushLine(l);
    this.buildTimeline();
    this.render();
  }

  show(): void {
    if (this.disposed || this.visible) return;
    this.visible = true;
    this.root.style.display = 'flex';
    this.restartTimeline();
    window.addEventListener('keydown', this.onKey);
    (this.tip ? this.autoBtn : this.finishBtn).focus();
  }

  hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.root.style.display = 'none';
    window.removeEventListener('keydown', this.onKey);
    this.snapRoll();
  }

  /**
   * 初回向けの吹き出し: 「交渉はオートで OK」とオート交渉ボタンを指し示す。
   * オート交渉・突入・閉じるのいずれかで消え、onDone が 1 回だけ呼ばれる。
   */
  showFirstTimeTip(onDone: () => void): void {
    if (this.disposed || this.tip) return;
    this.onTipDone = onDone;
    const tip = el('div', 'ngp-tip');
    const body = el('div', '');
    body.innerHTML = t(
      '交渉は <b>⚡ オート交渉 (A)</b> におまかせで大丈夫。良さそうな手を自動で選び、結果を見てそのまま突入できます。<br>慣れてきたら、カードに乗せて <b>上のメーターの予測</b> を見ながら自分で選んでみてください。',
      'You can let <b>⚡ Auto-Negotiate (A)</b> handle this for now. It picks sensible moves and lets you breach right away.<br>Once you are comfortable, hover a card and watch <b>the projection on the meters</b> to choose yourself.',
    );
    const close = el('button', 'ngp-tip-close', t('閉じる', 'Close'));
    close.type = 'button';
    close.addEventListener('click', () => this.dismissTip());
    tip.append(el('div', 'ngp-tip-title', t('💡 はじめての方へ', '💡 First-Time Tip')), body, close);
    this.actionsEl.classList.add('ngp-coached');
    this.actionsEl.appendChild(tip);
    this.autoBtn.classList.add('ngp-coach');
    this.tip = tip;
    if (this.visible) this.autoBtn.focus();
  }

  private dismissTip(): void {
    if (!this.tip) return;
    this.tip.remove();
    this.tip = null;
    this.autoBtn.classList.remove('ngp-coach');
    this.actionsEl.classList.remove('ngp-coached');
    const done = this.onTipDone;
    this.onTipDone = null;
    done?.();
  }

  private pushLine(l: NegotiationLine): void {
    const line = document.createElement('div');
    line.textContent = l.text;
    line.style.color = TONE_COLOR[l.tone];
    if (l.tone === 'good' || l.tone === 'bad') line.style.fontWeight = 'bold';
    this.logEl.appendChild(line);
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  private get over(): boolean {
    return this.scenario.isOver() || this.scenario.turnsLeft() <= 0;
  }

  /** メーターに出ている値（ロールの起点） */
  private statValues(): Map<NegotiationStat, number> {
    const out = new Map<NegotiationStat, number>();
    for (const m of this.scenario.meters()) if (m.stat) out.set(m.stat, m.value);
    const ladder = this.scenario.ladder?.();
    if (ladder?.stat && ladder.value !== undefined) out.set(ladder.stat, ladder.value);
    return out;
  }

  private choose(i: number): void {
    if (this.roll) return;
    const opt = this.scenario.options[i];
    if (!opt || opt.lockedReason || this.over || opt.disabledReason() !== null) return;
    const preview = this.scenario.previewAction?.(opt.id) ?? null;
    const before = this.statValues();
    const sep = document.createElement('div');
    sep.style.cssText = 'border-top:1px dashed #2a3c52;margin:8px 0';
    this.logEl.appendChild(sep);
    this.lastLines = opt.run();
    for (const l of this.lastLines) this.pushLine(l);
    if (this.over) {
      const sep2 = document.createElement('div');
      sep2.style.cssText = 'border-top:1px solid #4a5a70;margin:10px 0 6px';
      this.logEl.appendChild(sep2);
      for (const s of this.scenario.summary()) this.pushLine({ text: s, tone: 'info' });
    }
    this.render();
    if (!this.instant) this.startRoll(before, preview);
  }

  // ---------------------------------------------------------------- 予測の投影

  private showPreview(id: NegotiationCardId): void {
    if (this.roll || this.over) return;
    this.clearPreview();
    const pv = this.scenario.previewAction?.(id);
    if (!pv) return;
    for (const sd of pv.stats) {
      const ref = this.meterRefs.get(sd.stat);
      if (!ref) continue;
      this.projectDelta(ref, sd);
    }
  }

  private projectDelta(ref: MeterRef, sd: StatDeltaPreview): void {
    const tag = el('span', 'ngp-delta');
    if (sd.onSuccessDelta !== 0) {
      const ok = el('span', 'ngp-delta-ok', `${sd.onSuccessDelta > 0 ? '▲' : '▼'}${signed(sd.onSuccessDelta)}`);
      ok.style.color = POLARITY_COLOR[sd.polarity];
      tag.appendChild(ok);
    }
    if (sd.onFailureDelta !== undefined && sd.onFailureDelta !== sd.onSuccessDelta) {
      const ng = el('span', 'ngp-delta-ng', t(`失敗時 ${signed(sd.onFailureDelta)}`, `on fail ${signed(sd.onFailureDelta)}`));
      ng.style.color = FAIL_COLOR[sd.failurePolarity ?? 'bad'];
      tag.appendChild(ng);
    }
    if (tag.childElementCount === 0) return;
    ref.tagHost.appendChild(tag);
    this.previewEls.push(tag);
    if (!ref.track) return;
    const pct = (v: number): number => Math.max(0, Math.min(100, (v / ref.max) * 100));
    const ghost = (to: number, cls: string, color: string): void => {
      const a = pct(ref.value);
      const b = pct(to);
      if (Math.abs(b - a) < 0.2) return;
      const g = el('div', `ngp-ghost ${cls}${b > a ? ' up' : ' down'}`);
      g.style.left = `${Math.min(a, b)}%`;
      g.style.width = `${Math.abs(b - a)}%`;
      g.style.setProperty('--gc', color);
      ref.track!.appendChild(g);
      this.previewEls.push(g);
    };
    if (sd.onSuccessDelta !== 0) ghost(ref.value + sd.onSuccessDelta, '', POLARITY_COLOR[sd.polarity]);
    if (sd.onFailureDelta !== undefined && sd.onFailureDelta !== sd.onSuccessDelta && sd.onFailureDelta !== 0) {
      ghost(ref.value + sd.onFailureDelta, 'fail', FAIL_COLOR[sd.failurePolarity ?? 'bad']);
    }
  }

  private clearPreview(): void {
    for (const e of this.previewEls) e.remove();
    this.previewEls.length = 0;
  }

  // ---------------------------------------------------------------- 数値ロール

  private startRoll(before: Map<NegotiationStat, number>, preview: NegotiationDeltaPreview | null): void {
    const raw = this.scenario.lastResult?.() ?? 'success';
    this.showBanner(raw);
    const result: 'success' | 'fail' | 'breakdown' = raw === 'fail' ? 'fail' : raw === 'breakdown' ? 'breakdown' : 'success';
    const after = this.statValues();
    const items: RollItem[] = [];
    let score = 0;
    for (const [stat, to] of after) {
      const from = before.get(stat);
      const ref = this.meterRefs.get(stat);
      if (from === undefined || !ref || Math.round(from) === Math.round(to)) continue;
      const rel = Math.min(1, Math.abs(to - from) / Math.max(1, ref.max * 0.4));
      items.push({ ref, from, to, dur: 400 + 300 * rel, shown: Math.round(from) });
      const sd = preview?.stats.find((x) => x.stat === stat);
      const pol = raw === 'fail' ? sd?.failurePolarity : sd?.polarity;
      score += pol === 'good' ? 1 : pol === 'bad' ? -1 : 0;
      this.paint(ref, from);
      ref.val.classList.add('ngp-rolling');
    }
    if (items.length === 0) {
      this.sfx?.resolve(result);
      return;
    }
    this.root.classList.add('ngp-busy');
    const positive = score >= 0 && raw !== 'fail' && raw !== 'breakdown';
    const start = performance.now();
    this.roll = { items, start, raf: 0, lastTick: start - TICK_MS, step: 0, positive, result };
    const frame = (now: number): void => {
      const r = this.roll;
      if (!r) return;
      let done = true;
      let moved = false;
      for (const it of r.items) {
        const p = Math.min(1, (now - r.start) / it.dur);
        if (p < 1) done = false;
        const v = it.from + (it.to - it.from) * easeOutCubic(p);
        const shown = Math.round(v);
        if (shown !== it.shown) moved = true;
        it.shown = shown;
        this.paint(it.ref, v);
      }
      if (moved && now - r.lastTick >= TICK_MS) {
        r.lastTick = now;
        this.sfx?.tick(r.step++, r.positive);
      }
      if (done) this.landRoll();
      else r.raf = requestAnimationFrame(frame);
    };
    this.roll.raf = requestAnimationFrame(frame);
  }

  /** ロールの途中の値を描く（数字・バーの幅を同期させる） */
  private paint(ref: MeterRef, v: number): void {
    ref.val.textContent = withNumber(ref.text, Math.round(v));
    if (ref.fill) ref.fill.style.width = `${Math.max(0, Math.min(100, (v / ref.max) * 100))}%`;
  }

  private landRoll(): void {
    const r = this.roll;
    if (!r) return;
    cancelAnimationFrame(r.raf);
    this.roll = null;
    for (const it of r.items) {
      this.paint(it.ref, it.to);
      it.ref.val.classList.remove('ngp-rolling');
      it.ref.val.classList.remove('ngp-landed');
      void it.ref.val.offsetWidth;
      it.ref.val.classList.add('ngp-landed');
    }
    this.root.classList.remove('ngp-busy');
    this.sfx?.resolve(r.result);
    this.hideBannerSoon();
  }

  /** ロールを即座に最終値へ（クリック / Space / Enter） */
  private snapRoll(): void {
    if (this.roll) this.landRoll();
  }

  private onSkipPointer = (e: PointerEvent): void => {
    if (!this.roll) return;
    e.preventDefault();
    e.stopPropagation();
    this.snapRoll();
  };

  private showBanner(result: 'success' | 'fail' | 'compromised' | 'breakdown'): void {
    this.banner?.remove();
    window.clearTimeout(this.bannerTimer);
    const b = BANNER[result];
    const ban = el('div', 'ngp-banner', b.text);
    ban.style.color = b.color;
    this.cardEl.appendChild(ban);
    this.banner = ban;
  }

  private hideBannerSoon(): void {
    const ban = this.banner;
    if (!ban) return;
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      ban.classList.add('out');
      this.bannerTimer = window.setTimeout(() => {
        ban.remove();
        if (this.banner === ban) this.banner = null;
      }, 380);
    }, 700);
  }

  // ---------------------------------------------------------------- 描画

  private toggle(tg: NegotiationPlanToggle): void {
    if (tg.disabledReason() !== null) return;
    tg.set(!tg.on());
    this.pushLine({
      text: tg.on() ? t(`突入プラン: ${tg.label} を ON`, `Breach plan: ${tg.label} ON`) : t(`突入プラン: ${tg.label} を OFF`, `Breach plan: ${tg.label} OFF`),
      tone: 'info',
    });
    this.render();
  }

  /** ストーリーライン: 通報 → 現場到着 → 交渉開始(N 時間) → 交渉ごとに 1 時間経過 → 突入 */
  private buildTimeline(): void {
    const sc = this.scenario;
    if (sc.timeline === undefined) {
      this.tlEl.style.display = 'none';
      return;
    }
    // 通報 → 現場到着(約 30 分) → 交渉開始(openHour) → 1 手ごとに時間が進む → 突入(endHour)。
    // 交渉は通報の約 1 時間後に始まり、最後の手で突入の約 6 時間目に至る。
    const open = sc.timeline.openHour();
    const end = sc.timeline.endHour();
    const fmt = (h: number): string => {
      const min = Math.round((h * 60) / 5) * 5;
      const hh = Math.floor(min / 60);
      const mm = min % 60;
      return mm === 0 ? t(`${hh} 時間`, `${hh}h`) : hh === 0 ? t(`${mm} 分`, `${mm}m`) : t(`${hh} 時間 ${mm} 分`, `${hh}h ${mm}m`);
    };
    const defs: { label: string; sub: string; breach?: boolean }[] = [
      { label: t('通報', 'Call-in'), sub: t('立てこもり発生', 'Barricade reported') },
      { label: t('現場到着', 'On Scene'), sub: t('通報から約 30 分・包囲', '~30 min · perimeter') },
      { label: t('交渉開始', 'Talks Open'), sub: t(`通報から ${fmt(open)}`, `${fmt(open)} in`) },
    ];
    // 交渉の手 i を打った後の時間。最後の手は突入ノードに合流する
    for (let i = 1; i < sc.maxTurns; i++) {
      const h = open + ((end - open) * i) / sc.maxTurns;
      defs.push({ label: t(`${fmt(h)}経過`, fmt(h)), sub: t(`交渉 ${i} 手後`, `After move ${i}`) });
    }
    defs.push({ label: t('突入', 'BREACH'), sub: t(`約 ${fmt(end)}後`, `~${fmt(end)} in`), breach: true });
    this.tlNodes = defs.map((d) => {
      const n = el('div', `ngp-tl-node${d.breach ? ' breach' : ''}`);
      n.append(el('div', 'ngp-tl-dot'), el('div', 'ngp-tl-label', d.label), el('div', 'ngp-tl-sub', d.sub));
      this.tlEl.appendChild(n);
      return n;
    });
  }

  /** 表示のたびに通報から左→右へ流れ直す（コンストラクタ時点では非表示で見えないため） */
  private restartTimeline(): void {
    if (this.tlNodes.length === 0) return;
    for (const id of this.tlTimers) window.clearTimeout(id);
    this.tlTimers = [];
    this.tlReached = -1;
    for (const n of this.tlNodes) n.classList.remove('reached', 'cur');
    // 初期状態を一度描画してから点灯させる（transition を効かせる）
    window.setTimeout(() => this.advanceTimeline(), 60);
  }

  /** 到達済みノードを target まで 1 つずつ点灯させる（instant 時は即時） */
  private advanceTimeline(): void {
    if (this.tlNodes.length === 0 || !this.visible) return;
    const max = this.scenario.maxTurns;
    const used = max - this.scenario.turnsLeft();
    // 「交渉開始」ノード(2) + 打った手の数。交渉が終わったら突入ノードまで進む
    const target = this.over ? this.tlNodes.length - 1 : Math.min(2 + used, this.tlNodes.length - 2);
    const step = (): void => {
      if (this.disposed) return;
      this.tlReached++;
      this.tlNodes.forEach((n, i) => {
        n.classList.toggle('reached', i <= this.tlReached);
        n.classList.toggle('cur', i === this.tlReached && i < this.tlNodes.length - 1);
      });
      if (this.tlReached < target) this.tlTimers.push(window.setTimeout(step, this.instant ? 0 : this.tlReached < 2 ? 650 : 450));
    };
    if (this.tlReached >= target) return;
    // 既に走っているアニメがあれば続きから（target は常に増加方向）
    for (const id of this.tlTimers) clearTimeout(id);
    this.tlTimers = [];
    step();
  }

  private renderTop(): void {
    this.topEl.textContent = '';
    this.stripEl.textContent = '';
    this.meterRefs.clear();
    this.previewEls.length = 0;
    let barCount = 0;
    for (const m of this.scenario.meters()) {
      const text = m.text ?? `${Math.round(m.value)} / ${m.max}`;
      if (m.compact || ++barCount > 3) {
        const chip = el('span', 'ngp-stat');
        chip.title = m.hint ?? '';
        const v = el('b', '', text);
        v.style.color = m.color;
        chip.append(el('span', '', m.label), v);
        this.stripEl.appendChild(chip);
        if (m.stat) this.meterRefs.set(m.stat, { stat: m.stat, kind: 'chip', value: m.value, max: m.max, text, val: v, tagHost: chip, color: m.color });
        continue;
      }
      const box = el('div', 'ngp-meter');
      const head = el('div', 'ngp-meter-head');
      const valWrap = el('span', '');
      const val = el('span', 'ngp-meter-val', text);
      val.style.color = m.color;
      valWrap.appendChild(val);
      head.append(el('span', 'ngp-meter-label', m.label), valWrap);
      const track = el('div', 'ngp-meter-track');
      const fill = el('div', 'ngp-meter-fill');
      fill.style.background = m.color;
      fill.style.width = `${Math.max(0, Math.min(100, (m.value / m.max) * 100))}%`;
      track.appendChild(fill);
      box.append(head, track);
      if (m.hint) box.title = m.hint;
      this.topEl.appendChild(box);
      if (m.stat) this.meterRefs.set(m.stat, { stat: m.stat, kind: 'bar', value: m.value, max: m.max, text, val, tagHost: valWrap, track, fill, color: m.color });
    }
    const ladder = this.scenario.ladder?.();
    if (ladder) {
      const box = el('div', 'ngp-ladder');
      const head = el('div', 'ngp-meter-head');
      const cur = ladder.steps[ladder.index];
      const labelWrap = el('span', 'ngp-meter-label');
      const trustVal = el('b', '', ladder.value !== undefined ? String(Math.round(ladder.value)) : '');
      trustVal.style.color = '#7ce2f0';
      labelWrap.append(ladder.title.replace(/\d+/, '').replace(/\s+—/, ' —'), ' ');
      const val = el('span', 'ngp-meter-val', cur?.label ?? '');
      val.style.color = '#7ce2f0';
      const tagHost = el('span', '');
      tagHost.append(trustVal);
      labelWrap.append(tagHost);
      head.append(labelWrap, val);
      const steps = el('div', 'ngp-ladder-steps');
      ladder.steps.forEach((s, i) => {
        const st = el('div', `ngp-step${i < ladder.index ? ' done' : i === ladder.index ? ' cur' : ''}`, s.label);
        st.title = s.hint;
        // 階段らしく段ごとに高さを上げる
        st.style.paddingTop = `${4 + i * 4}px`;
        if (i === ladder.index + 1) {
          const f = el('div', 'ngp-step-fill');
          f.style.width = `${Math.round(ladder.progress * 100)}%`;
          st.appendChild(f);
        }
        steps.appendChild(st);
      });
      box.append(head, steps, el('div', 'ngp-ladder-note', ladder.note));
      this.topEl.appendChild(box);
      if (ladder.stat && ladder.value !== undefined) {
        this.meterRefs.set(ladder.stat, { stat: ladder.stat, kind: 'ladder', value: ladder.value, max: 100, text: String(Math.round(ladder.value)), val: trustVal, tagHost, color: '#7ce2f0' });
      }
    }
    // 残り回数はピップで
    const turns = this.scenario.turnsLeft();
    const max = this.scenario.maxTurns;
    const chip = el('span', 'ngp-stat');
    chip.title = t('1 回選ぶごとに 1 減り、室内の消耗が進む（突入プランの切替は回数を使わない）', 'Each action uses a turn and wears everyone down (breach-plan toggles are free)');
    const pips = el('span', 'ngp-pips');
    for (let i = 0; i < max; i++) pips.appendChild(el('span', `ngp-pip${i < turns ? '' : ' used'}`));
    const turnNo = this.scenario.turn?.();
    chip.append(
      el('span', '', turnNo !== undefined && !this.over ? t(`${turnNo} ターン目 ・ 残り`, `Turn ${turnNo} · left`) : t('残り交渉回数', 'Turns')),
      pips,
      el('b', '', `${turns}/${max}`),
    );
    this.stripEl.appendChild(chip);
  }

  private renderPlan(): void {
    const plan = this.scenario.plan;
    if (!plan) return;
    this.planEl.textContent = '';
    for (const it of plan.items()) {
      const row = el('div', 'ngp-plan-item');
      const v = el('span', 'ngp-plan-val', it.value);
      v.style.color = PLAN_TONE[it.tone];
      row.append(el('span', 'ngp-plan-icon', it.icon), el('span', 'ngp-plan-label', it.label), v);
      this.planEl.appendChild(row);
    }
    for (const tg of plan.toggles ?? []) {
      const reason = tg.disabledReason();
      const btn = el('button', `ngp-toggle${tg.on() && reason === null ? ' on' : ''}`);
      btn.type = 'button';
      btn.disabled = reason !== null;
      const head = el('div', 'ngp-toggle-head');
      head.append(el('span', 'ngp-switch'), el('span', '', `${tg.label} (${tg.key})`));
      btn.appendChild(head);
      if (reason !== null) {
        btn.appendChild(el('div', 'ngp-reason', `× ${reason}`));
      } else {
        const fx = tg.effects();
        const row = el('div', 'ngp-row');
        for (const g of fx.gain) row.appendChild(el('span', 'ngp-chip ngp-gain', `▲ ${g}`));
        for (const c of fx.cost) row.appendChild(el('span', 'ngp-chip ngp-cost', `▼ ${c}`));
        btn.appendChild(row);
      }
      btn.addEventListener('click', () => this.toggle(tg));
      this.planEl.appendChild(btn);
    }
  }

  private renderOption(opt: NegotiationOption, i: number): HTMLButtonElement {
    const locked = Boolean(opt.lockedReason);
    const reason = locked ? null : this.over ? t('交渉は終了した', 'Negotiation ended') : opt.disabledReason();
    const req = opt.requires?.() ?? null;
    const btn = el('button', `ngp-opt${locked ? ' ngp-locked' : req && !req.met ? ' gated' : ''}`);
    btn.type = 'button';
    btn.disabled = locked || reason !== null;

    const head = el('div', 'ngp-opt-head');
    head.append(el('span', 'ngp-opt-label', `${locked ? '🔒 ' : ''}${opt.icon ? opt.icon + ' ' : ''}${opt.label}`));
    if (locked) {
      head.appendChild(el('span', 'ngp-locked-reason', opt.lockedReason!));
      btn.appendChild(head);
      btn.title = opt.lockedReason ?? '';
      return btn;
    }
    const chance = opt.chance?.() ?? null;
    if (chance !== null) {
      const pill = el('span', 'ngp-chance', t(`成功率 ${Math.round(chance * 100)}%`, `${Math.round(chance * 100)}%`));
      const pc = chance >= 0.65 ? '#5cd67d' : chance >= 0.4 ? '#f2c14e' : '#ff6b6b';
      pill.style.cssText = `color:${pc};background:${pc}22;border:1px solid ${pc}88`;
      head.appendChild(pill);
    }
    // 条件・代償・警告は文言ではなく小アイコンだけ。詳細は下の詳細パネルへ
    if (reason === null) {
      const marks = el('span', 'ngp-marks');
      if (req && !req.met) marks.appendChild(el('span', 'ngp-mark', '⚠'));
      if (opt.warn?.()) marks.appendChild(el('span', 'ngp-mark danger', '☠'));
      if ((opt.badges?.() ?? []).length > 0) marks.appendChild(el('span', 'ngp-mark', '▼'));
      if (marks.childElementCount > 0) head.appendChild(marks);
    }
    btn.appendChild(head);
    if (reason !== null) btn.appendChild(el('div', 'ngp-reason', `× ${reason}`));
    btn.title = opt.desc;
    btn.addEventListener('click', () => this.choose(i));
    if (reason === null) {
      btn.addEventListener('mouseenter', () => { this.showPreview(opt.id); this.showDetail(opt); });
      btn.addEventListener('focus', () => { this.showPreview(opt.id); this.showDetail(opt); });
      btn.addEventListener('mouseleave', () => { this.clearPreview(); this.showDetail(null); });
      btn.addEventListener('blur', () => { this.clearPreview(); this.showDetail(null); });
    }
    return btn;
  }

  /** 選択中（ホバー / フォーカス）のカードの詳細。無ければ軸の説明を出す */
  private showDetail(opt: NegotiationOption | null): void {
    const d = this.detailEl;
    d.textContent = '';
    if (!opt) {
      const g = (this.scenario.groups ?? []).find((x) => x.id === this.activeTab);
      d.appendChild(el('div', 'ngp-detail-hint', g?.hint ?? t('カードに乗せると詳細と効果の予測が出る', 'Hover a card for details and projected effects')));
      return;
    }
    d.appendChild(el('div', 'ngp-detail-name', `${opt.icon ? opt.icon + ' ' : ''}${opt.label}`));
    d.appendChild(el('div', 'ngp-desc', opt.desc));
    const badges = el('div', 'ngp-badges');
    const req = opt.requires?.() ?? null;
    if (req) badges.appendChild(el('span', `ngp-req ${req.met ? 'met' : 'unmet'}`, req.met ? `✓ ${req.label}` : `⚠ ${req.label}${req.note ? ' — ' + req.note : ''}`));
    for (const b of opt.badges?.() ?? []) badges.appendChild(el('span', 'ngp-badge-c cost', b));
    const warn = opt.warn?.();
    if (warn) badges.appendChild(el('span', 'ngp-badge-c warn', `⚠ ${warn}`));
    if (badges.childElementCount > 0) d.appendChild(badges);
  }

  private render(): void {
    this.renderTop();
    this.advanceTimeline();
    this.renderPlan();
    this.optionsEl.textContent = '';
    const groups = this.scenario.groups ?? [];
    const opts = this.scenario.options;
    const idxOf = (g: NegotiationGroup): number[] => opts.flatMap((o, i) => (o.group === g.id ? [i] : []));
    const known = new Set(groups.map((g) => g.id));
    const others = opts.flatMap((o, i) => (o.group && known.has(o.group) ? [] : [i]));
    const tabs: { id: string; label: string; idx: number[] }[] = groups.map((g) => ({ id: g.id, label: g.label, idx: idxOf(g) })).filter((x) => x.idx.length > 0);
    if (others.length > 0) tabs.push({ id: '__other', label: t('その他', 'Other'), idx: others });
    if (tabs.length === 0) return;
    if (!tabs.some((x) => x.id === this.activeTab)) this.activeTab = tabs[0]!.id;
    const tabBar = el('div', 'ngp-tabs');
    for (const tb of tabs) {
      const b = el('button', `ngp-tab${tb.id === this.activeTab ? ' on' : ''}`, tb.label);
      b.type = 'button';
      b.tabIndex = -1;
      b.addEventListener('click', () => {
        this.activeTab = tb.id;
        this.render();
      });
      tabBar.appendChild(b);
    }
    this.optionsEl.appendChild(tabBar);
    const grid = el('div', 'ngp-grid');
    const cur = tabs.find((x) => x.id === this.activeTab)!;
    for (const i of cur.idx) grid.appendChild(this.renderOption(opts[i]!, i));
    this.optionsEl.append(grid, this.detailEl);
    this.showDetail(null);
    this.finishBtn.textContent = `${this.scenario.finishLabel} (Enter)`;
  }

  // ---------------------------------------------------------------- オート交渉

  /**
   * オート交渉: 決裂の危険がない選択肢から成功率重視でランダムに数手選び、
   * 結果の行（得たもの / 失ったもの）をポップアップで見せてそのまま突入できるようにする。
   */
  private auto = (): void => {
    if (this.disposed || !this.visible || this.popup) return;
    this.snapRoll();
    this.dismissTip();
    this.clearPreview();
    const good: string[] = [];
    const bad: string[] = [];
    const rounds = Math.min(AUTO_ROUNDS, this.scenario.turnsLeft());
    const used = new Set<number>();
    this.instant = true;
    try {
      for (let r = 0; r < rounds; r++) {
        if (this.over) break;
        const pick = this.pickAuto(used);
        if (pick < 0) break;
        const opt = this.scenario.options[pick]!;
        const before = this.logEl.childElementCount;
        this.choose(pick);
        if (this.logEl.childElementCount === before) break;
        used.add(pick);
        const name = `${opt.icon ? opt.icon + ' ' : ''}${opt.label}`;
        const colon = t('：', ': ');
        for (const l of this.lastLines) {
          if (l.tone === 'good') good.push(`${name}${colon}${l.text}`);
          else if (l.tone === 'bad') bad.push(l.critical ? l.text : `${name}${colon}${l.text}`);
        }
      }
    } finally {
      this.instant = false;
    }
    this.showPopup(good, bad);
  };

  private pickAuto(used: ReadonlySet<number>): number {
    return pickAutoOption(this.scenario, used);
  }

  private showPopup(good: string[], bad: string[]): void {
    const pop = el('div', 'ngp-pop');
    const card = el('div', 'ngp-pop-card');
    card.append(el('div', 'ngp-pop-title', t('📞 交渉結果', '📞 Negotiation Results')), el('div', 'ngp-pop-sub', t('おまかせで交渉を進めた。', 'Auto-negotiation completed.')));
    let delay = 0;
    const section = (title: string, color: string, items: string[], cls: string, none: string): void => {
      const h = el('div', 'ngp-pop-sec', title);
      h.style.color = color;
      card.appendChild(h);
      if (items.length === 0) card.appendChild(el('div', 'ngp-pop-none', none));
      for (const item of items) {
        const it = el('div', `ngp-pop-item ${cls}`, item);
        it.style.animationDelay = `${(delay += 0.12)}s`;
        card.appendChild(it);
      }
    };
    section(t('▲ 得たもの', '▲ Gained'), '#8ff0a8', good, 'ngp-pop-good', t('特になし', 'None'));
    section(t('▼ デメリット', '▼ Drawbacks'), '#ff9a9a', bad, 'ngp-pop-bad', t('特になし', 'None'));
    const plan = this.scenario.plan;
    if (plan) {
      const items = plan.items().map((it) => `${it.icon} ${it.label}: ${it.value}`);
      section(`📋 ${plan.title}`, '#8fd3ff', items, 'ngp-pop-good', t('特になし', 'None'));
    }
    const go = el('button', 'ngp-pop-go', `${this.scenario.finishLabel} (Enter)`);
    go.type = 'button';
    go.addEventListener('click', this.finish);
    card.appendChild(go);
    pop.appendChild(card);
    this.root.appendChild(pop);
    this.popup = pop;
    go.focus();
  }

  private finish = (): void => {
    if (this.disposed || !this.visible) return;
    this.snapRoll();
    this.popup?.remove();
    this.popup = null;
    this.dismissTip();
    this.hide();
    this.onFinish();
  };

  private onKey = (e: KeyboardEvent): void => {
    if (this.disposed || !this.visible || e.repeat) return;
    if (this.roll) {
      // 演出中: Space / Enter / クリックで最終値までスキップ（Enter で突入にはならない）
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        this.snapRoll();
      }
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyA' && !this.popup) {
      e.preventDefault();
      this.auto();
    } else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault();
      this.finish();
    } else if (!this.popup) {
      const tg = this.scenario.plan?.toggles?.find((x) => x.code === e.code);
      if (tg) {
        e.preventDefault();
        this.toggle(tg);
      }
    }
  };

  dispose(): void {
    if (this.disposed) return;
    this.hide();
    this.disposed = true;
    window.clearTimeout(this.bannerTimer);
    for (const id of this.tlTimers) window.clearTimeout(id);
    this.finishBtn.removeEventListener('click', this.finish);
    this.autoBtn.removeEventListener('click', this.auto);
    this.root.removeEventListener('pointerdown', this.onSkipPointer, true);
    this.root.remove();
  }
}
