import type { StageEntry } from '../core/types';
import type { RoE } from '../rules/RoE';
import type { ScoreEntry } from '../rules/ScoreBoard';
import type { GameMode } from '../modes/gameMode';
import type { ResultReport } from '../modes/suspect_mode/SuspectMode';
import {
  getStageUnlockLevel,
  isStageUnlocked,
  xpProgressInLevel,
  type ProgressionReward,
} from '../rules/Progression';
import { isEn, t, tRoeLabel, tStageDesc, tStageName, tStageSize } from '../core/i18n';
import type { TextureLibrary } from '../world/Materials';
import { UnlockShowcase } from './UnlockShowcase';
import { buildSeedShareUrl, copyToClipboard, KOFI_URL, type SeedShareInfo } from './shareLinks';
import { createFavoriteButton } from './favoriteButton';
import type { FirstClearMemorial } from '../rules/SeedFavorites';
import { buildDailyShareText, hostageSquares, targetSquares, type DailyChallenge, type DailyRecord } from '../rules/DailyChallenge';
import type { Replay } from '../rules/ReplayRecorder';
import { ReplayScreen } from './ReplayScreen';
import { THEME } from './theme';

/** 色の役割は全画面共通（src/ui/theme.ts）。主ボタン・選択中は黄、モード色はタグのみ */
const ROLE = {
  mode: THEME.modeTag as Record<GameMode, string>,
  reward: THEME.reward,
  bad: THEME.bad,
  good: THEME.good,
} as const;

const STYLE_ID = 'result-screen-style';
const CSS = `
.rs-overlay{position:fixed;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;background:rgba(2,5,10,.8);color:#e9f0f8;font:15px/1.5 'Hiragino Sans','Yu Gothic UI','Segoe UI',system-ui,sans-serif}
.rs-overlay *{box-sizing:border-box}
.rs-panel{width:min(560px,calc(100vw - 32px));max-height:calc(100vh - 40px);display:flex;flex-direction:column;overflow:hidden;background:rgba(10,16,24,.96);border:1px solid rgba(120,160,200,.35);border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,.7)}
.rs-body{flex:1 1 auto;min-height:0;overflow:auto;padding:22px 26px 14px}
.rs-footer{flex:none;display:flex;flex-direction:column;gap:8px;padding:14px 26px 16px;border-top:1px solid rgba(120,160,200,.22);background:rgba(7,11,17,.98)}
.rs-title{font:900 28px/1.15 'Impact','Arial Black','Segoe UI',sans-serif;letter-spacing:.05em;margin-bottom:8px}
.rs-sub{font-size:13px;line-height:1.5;margin-bottom:12px;padding:8px 10px;border-radius:6px}
.rs-summary{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px}
.rs-score{font:bold 20px sans-serif}
.rs-rank{font:900 30px sans-serif;letter-spacing:.04em}
.rs-box{margin-bottom:14px;padding:12px 14px;background:rgba(16,25,36,.9);border:1px solid #2d4159;border-radius:8px}
.rs-box.lvup{border-color:${ROLE.reward}}
.rs-memorial{margin:-12px -14px 10px;padding:9px 14px;border-bottom:1px solid rgba(255,210,77,.35);border-radius:8px 8px 0 0;background:linear-gradient(90deg,rgba(255,210,77,.16),rgba(255,210,77,.03))}
.rs-memorial.solo{margin:0 0 14px;border:1px solid rgba(255,210,77,.5);border-radius:8px}
.rs-memorial b{display:block;font-size:14px;color:${ROLE.reward}}
.rs-memorial span{font-size:12px;color:#f3e6bd}
.rs-daily{margin-bottom:14px;padding:10px 14px;border:1px solid #3c6fa8;border-radius:8px;background:rgba(40,90,150,.16)}
.rs-daily-head{display:flex;justify-content:space-between;gap:10px;font:bold 14px sans-serif;color:#cfe6ff}
.rs-daily-marks{margin:4px 0 8px;font-size:17px;line-height:1.5;letter-spacing:.04em;overflow-wrap:anywhere}
.rs-daily-note{font-size:12px;color:#9fb2c6;margin-top:6px}
.rs-stats{display:grid;grid-template-columns:1fr auto;gap:2px 24px;font-size:14px}
.rs-stats span:nth-child(2n){text-align:right;font-variant-numeric:tabular-nums}
.rs-details{margin-top:12px;border-top:1px solid rgba(120,160,200,.18);padding-top:8px}
.rs-details summary{cursor:pointer;font:bold 13.5px sans-serif;color:#9fb2c6;padding:2px 0}
.rs-details summary:hover{color:#dce6f2}
.rs-entry{display:flex;justify-content:space-between;gap:16px;font-size:13px;padding:1px 0}
.rs-primary{width:100%;display:flex;align-items:center;justify-content:center;gap:10px;padding:13px;border:none;border-radius:10px;cursor:pointer;font:900 18px sans-serif;letter-spacing:.05em;color:${THEME.ctaText};background:${THEME.ctaBg};box-shadow:${THEME.ctaGlow};transition:filter .12s}
.rs-primary:hover{filter:brightness(1.08)}
.rs-primary:focus-visible{outline:2px solid #fff;outline-offset:2px}
.rs-primary .rs-dest{font:bold 13px sans-serif;opacity:.75}
.rs-row{display:flex;gap:8px}
.rs-btn{flex:1;min-width:0;white-space:nowrap;display:flex;align-items:center;justify-content:center;gap:8px;padding:9px 10px;border-radius:8px;cursor:pointer;font:bold 13.5px sans-serif;color:#dce6f2;background:rgba(25,37,52,.9);border:1px solid #3c526b;transition:background .12s,border-color .12s}
.rs-btn:hover{background:#213248;border-color:#7fb4ec}
.rs-btn:focus-visible,.rs-chip:focus-visible,.rs-mini:focus-visible{outline:2px solid #7fb4ec;outline-offset:2px}
.rs-kbd{font:bold 10.5px monospace;letter-spacing:.08em;padding:1px 6px;border-radius:4px;border:1px solid rgba(10,18,26,.4);background:rgba(10,18,26,.16)}
.rs-btn .rs-kbd{border-color:rgba(255,255,255,.2);background:rgba(255,255,255,.06);color:#9fb2c6}
.rs-sizes{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;color:#9fb2c6}
.rs-chip{padding:3px 11px;border-radius:999px;cursor:pointer;font:bold 12px sans-serif;color:#cfe0f0;background:rgba(25,37,52,.9);border:1px solid #3c526b}
.rs-chip:hover{border-color:#7fb4ec}
.rs-chip[aria-pressed="true"]{color:#0a121a;background:${THEME.select};border-color:${THEME.select}}
.rs-chip:disabled{opacity:.5;border-style:dashed;cursor:not-allowed}
.rs-utils{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.rs-mini{padding:4px 9px;border-radius:6px;cursor:pointer;font:12px sans-serif;color:#cfe2f5;background:rgba(25,37,52,.7);border:1px solid #34495f;text-decoration:none}
.rs-mini:hover{border-color:#7fb4ec}
.rs-mini.kofi{margin-left:auto;color:rgba(255,204,202,.88);border-color:rgba(255,118,115,.32);background:rgba(255,94,91,.08)}
.rs-mini.kofi.hi{font-weight:bold;color:#ffe6e5;border-color:rgba(255,118,115,.65);background:rgba(255,94,91,.18)}
@media (max-width:520px){.rs-body{padding:16px 16px 10px}.rs-footer{padding:12px 16px 14px}.rs-title{font-size:22px}.rs-rank{font-size:24px}.rs-score{font-size:16px}.rs-primary{font-size:16px}.rs-btn{font-size:13px;padding:9px 6px}.rs-btn .rs-kbd{display:none}}
`;

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtPts(p: number): string {
  return p > 0 ? `+${p}` : String(p);
}

/** 画面右上の現在スコアと直近の加減点ログ。 */
export class ScoreHud {
  private readonly el = document.createElement('div');
  private readonly logEl = document.createElement('div');
  private readonly scoreEl = document.createElement('div');
  private readonly lines: HTMLElement[] = [];
  private disposed = false;

  constructor(parent: HTMLElement, private readonly roe: RoE, private readonly maxLines = 4) {
    this.el.style.cssText =
      'width:100%;padding:6px 10px;background:rgba(10,16,24,.72);border:1px solid rgba(110,145,180,.35);border-radius:5px;box-sizing:border-box;color:#fff;font:13px sans-serif;text-align:right;pointer-events:none;text-shadow:0 0 3px #000';
    this.scoreEl.style.cssText = 'font:bold 18px sans-serif';
    this.el.append(this.scoreEl, this.logEl);
    parent.appendChild(this.el);
    this.refresh();
    roe.onEntry = (e) => this.push(e);
  }

  private refresh(): void {
    this.scoreEl.textContent = `SCORE ${this.roe.board.total}`;
  }

  private push(e: ScoreEntry): void {
    if (this.disposed) return;
    const line = document.createElement('div');
    line.textContent = `${tRoeLabel(e.kind, e.label)} ${fmtPts(e.points)}`;
    line.style.color = e.points < 0 ? '#ff6b6b' : '#8fe38f';
    this.logEl.prepend(line);
    this.lines.unshift(line);
    while (this.lines.length > this.maxLines) this.lines.pop()?.remove();
    this.refresh();
  }

  dispose(): void {
    this.disposed = true;
    this.el.remove();
    this.lines.length = 0;
  }
}

export interface ResultScreenOptions {
  /** 「次の現場」の広さチップに並べるステージ */
  stages?: readonly StageEntry[];
  currentStageId?: string;
  seedShareInfo?: SeedShareInfo;
  /** タイトル画面へ戻る */
  onBackToTitle?: () => void;
  /** 指定した広さで新しいランダムマップへ進む（指定時は「次の現場へ」を表示） */
  onNextMap?: (stageId: string) => void;
  /** 現在のゲームモード（色・ステージ解放判定に使用） */
  mode?: GameMode;
  /** 解放演出で武器 3D モデルを描くためのテクスチャ（未指定ならカード表示で代用） */
  textures?: TextureLibrary;
  /** 解放演出の SE（first=true で「デデーン」、以降は短い「デン」） */
  playUnlockSound?: (first: boolean) => void;
  /** XP バーが伸びるときの「ピロッ」（ratio=現レベル内の進み 0..1、levelUp=レベル到達の瞬間） */
  playXpTick?: (ratio: number, levelUp: boolean) => void;
}

export interface ResultExtras {
  /** 「リプレイを見る」で再生する記録 */
  replay?: { data: Replay; title: string; verdict: string };
  /** 日替わり事件として遊んだときの記録 */
  daily?: { challenge: DailyChallenge; record: Readonly<DailyRecord>; streak: number };
}

/** XP カウントアップ開始までの待ち（リザルトを一瞬見せてから伸ばす） */
const XP_ANIM_DELAY_MS = 600;
/** カウントアップ時間（獲得 XP に応じて伸ばす） */
const XP_ANIM_MIN_MS = 900;
const XP_ANIM_MAX_MS = 2600;
/** 1 レベル越えるごとの追加時間 */
const XP_ANIM_PER_LEVEL_MS = 500;
/** ピロッ音の最短間隔 */
const XP_TICK_INTERVAL_MS = 55;
/** 伸び切ってから解放演出を出すまでの余韻 */
const SHOWCASE_DELAY_MS = 700;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function kbd(...keys: string[]): HTMLElement[] {
  return keys.map((k) => el('span', 'rs-kbd', k));
}

/**
 * ミッション終了時のリザルト画面。
 * 上部（結果・報酬・統計・内訳）はパネル内スクロール、下部の操作バーは常に表示する。
 * Enter = 主ボタン（クリア時は次の現場、失敗時はリトライ） / N = 次の現場 / R = リトライ。
 */
export class ResultScreen {
  private el: HTMLElement | null = null;
  private readonly cleanups: (() => void)[] = [];
  private disposed = false;
  private showcase: UnlockShowcase | null = null;
  private replayScreen: ReplayScreen | null = null;
  /** Enter で実行する主アクション */
  private primaryAction: () => void = () => this.retry();
  private primaryBtn: HTMLButtonElement | null = null;
  /** 「次の現場」で生成する広さ */
  private nextStageId: string | null = null;
  /** XP カウントアップ中なら即座に最終値へ飛ばす関数（キー入力・クリックでスキップ） */
  private skipXpAnim: (() => void) | null = null;
  private xpRaf = 0;
  /** XP が伸び切って解放演出の待ち中なら、それを即座に開く関数 */
  private openPendingShowcase: (() => void) | null = null;
  private readonly timers: number[] = [];

  constructor(
    private readonly parent: HTMLElement,
    private readonly roe: RoE | null,
    private readonly onRetry: () => void,
    private readonly options?: ResultScreenOptions,
  ) {}

  private listen(target: EventTarget, type: string, fn: (e: Event) => void): void {
    target.addEventListener(type, fn);
    this.cleanups.push(() => target.removeEventListener(type, fn));
  }

  /**
   * report 指定時（容疑者モード）は RoE スコアの代わりにその内容を表示する。reward 指定時は XP・レベルアップ・新規解放を表示。
   * memorial 指定時は「初クリア記念にこのマップを保存した」旨を表示する。
   */
  show(failed = false, report?: ResultReport, reward?: ProgressionReward, memorial?: FirstClearMemorial | null, extras: ResultExtras = {}): void {
    if (this.el || this.disposed) return;
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    const mode = this.options?.mode ?? 'swat';
    const b = this.roe?.board;

    const overlay = el('div', 'rs-overlay');
    const panel = el('div', 'rs-panel');
    const body = el('div', 'rs-body');
    const footer = el('div', 'rs-footer');
    panel.append(body, footer);
    overlay.appendChild(panel);

    // ---- 結果 ----
    const title = el('div', 'rs-title', report ? report.title : failed ? 'MISSION FAILED' : 'MISSION COMPLETE');
    title.style.color = failed ? ROLE.bad : '#f4f8fc';
    body.appendChild(title);

    const subText = report
      ? report.subtitle
      : failed
        ? t(
            '隊長が行動不能になりました。遮蔽物・リーン・隊員の先行突入を活用してください。',
            'Team Leader incapacitated. Use cover, leaning, and let your squad lead entries.',
          )
        : undefined;
    if (subText) {
      const good = report?.subtitleGood === true;
      const sub = el('div', 'rs-sub', subText);
      sub.style.cssText = good
        ? 'color:#c8f4d0;background:rgba(30,110,60,.28);border:1px solid #3a8a55'
        : 'color:#ffc4c4;background:rgba(140,30,30,.28);border:1px solid #8a3c3c';
      body.appendChild(sub);
    }

    const summary = el('div', 'rs-summary');
    const score = el(
      'div',
      'rs-score',
      report
        ? report.scoreText
        : b && b.maxPossibleScore > 0
          ? t(`総合スコア ${b.total} / ${b.maxPossibleScore}`, `Total Score ${b.total} / ${b.maxPossibleScore}`)
          : t(`総合スコア ${b?.total ?? 0}`, `Total Score ${b?.total ?? 0}`),
    );
    const rank = el('div', 'rs-rank', report ? report.rankText : failed ? 'FAILED' : `RANK ${b?.rank ?? 'D'}`);
    rank.style.color = failed ? ROLE.bad : ROLE.reward;
    summary.append(score, rank);
    body.appendChild(summary);

    if (extras.daily) body.appendChild(this.buildDailyBox(extras.daily));

    // ---- 報酬（初クリア記念は XP ボックスの上端に一体化） ----
    let startXpAnim: ((focusTarget: HTMLElement) => void) | null = null;
    if (reward) {
      const prog = this.buildProgressionBox(reward, memorial ?? null);
      body.appendChild(prog.box);
      startXpAnim = prog.start;
    } else if (memorial) {
      const m = this.buildMemorial(memorial);
      m.classList.add('solo');
      body.appendChild(m);
    }

    // ---- 統計 ----
    const stats: [string, string][] =
      report?.stats ??
      (this.roe && b
        ? [
            [t('クリアタイム', 'Clear Time'), fmtTime(this.roe.elapsed)],
            [t('逮捕', 'Arrests'), String(b.count('arrest'))],
            [t('証拠回収', 'Evidence Collected'), String(b.count('evidence'))],
            [t('無力化(正当防衛)', 'Neutralized (Authorized)'), String(b.count('neutralize'))],
            [t('民間人保護', 'Civilians Secured'), String(b.count('civilianSecured'))],
            [t('RoE違反', 'RoE Violations'), String(b.violations)],
          ]
        : []);
    const statGrid = el('div', 'rs-stats');
    for (const [k, v] of stats) statGrid.append(el('span', undefined, k), el('span', undefined, v));
    body.appendChild(statGrid);

    // ---- 評価内訳（折りたたみ） ----
    const entries: { time: number; label: string; points: number; targetId?: string; kind?: string }[] = report?.entries ?? b?.entries ?? [];
    const details = el('details', 'rs-details');
    const minus = entries.filter((e) => e.points < 0).length;
    const sum = el('summary');
    sum.textContent =
      minus > 0
        ? t(`評価内訳（${entries.length} 件・減点 ${minus}）`, `Score Breakdown (${entries.length}, ${minus} penalties)`)
        : t(`評価内訳（${entries.length} 件）`, `Score Breakdown (${entries.length})`);
    details.appendChild(sum);
    if (entries.length === 0) details.appendChild(el('div', 'rs-entry', t('(なし)', '(None)')));
    for (const e of entries) {
      const row = el('div', 'rs-entry');
      row.style.color = e.points < 0 ? ROLE.bad : ROLE.good;
      const lbl = e.kind ? tRoeLabel(e.kind, e.label) : e.label;
      row.append(
        el('span', undefined, e.targetId ? `[${fmtTime(e.time)}] ${lbl} (${e.targetId})` : `[${fmtTime(e.time)}] ${lbl}`),
        el('span', undefined, fmtPts(e.points)),
      );
      details.appendChild(row);
    }
    body.appendChild(details);

    // ---- 操作バー（常に表示） ----
    const onNextMap = this.options?.onNextMap;
    const stages = (this.options?.stages ?? []).filter(() => Boolean(onNextMap));
    const currentId = this.options?.currentStageId;
    const unlockedStages = stages.filter((s) => isStageUnlocked(mode, s.id));
    this.nextStageId =
      (currentId && unlockedStages.some((s) => s.id === currentId) ? currentId : unlockedStages[0]?.id) ?? currentId ?? null;
    const sizeLabel = (id: string | null): string => {
      const st = stages.find((s) => s.id === id);
      return st ? (st.size ? tStageSize(st.id, st.size) : tStageName(st.id, st.name)) : '';
    };
    const goNext = (): void => {
      if (this.disposed || !onNextMap) return;
      const id = this.nextStageId ?? currentId;
      if (id) onNextMap(id);
    };
    const destEls: HTMLElement[] = [];
    const destText = (): string => (stages.length > 1 ? t(`（${sizeLabel(this.nextStageId)}）`, `(${sizeLabel(this.nextStageId)})`) : '');

    const mkBtn = (cls: string, label: string, keys: string[], onClick: () => void, action: string, withDest = false): HTMLButtonElement => {
      const btn = el('button', cls);
      btn.type = 'button';
      btn.dataset.action = action;
      btn.append(el('span', undefined, label));
      if (withDest) {
        const d = el('span', 'rs-dest', destText());
        destEls.push(d);
        btn.appendChild(d);
      }
      btn.append(...kbd(...keys));
      this.listen(btn, 'click', () => {
        if (!this.disposed) onClick();
      });
      return btn;
    };

    let primary: HTMLButtonElement;
    const row = el('div', 'rs-row');
    if (onNextMap && !failed) {
      this.primaryAction = goNext;
      primary = mkBtn('rs-primary', t('▶ 次の現場へ', '▶ Next Scene'), ['ENTER', 'N'], goNext, 'next-map', true);
      row.appendChild(mkBtn('rs-btn', t('同じ現場をリトライ', 'Retry Same Map'), ['R'], this.retry, 'retry'));
    } else {
      this.primaryAction = this.retry;
      primary = mkBtn('rs-primary', t('リトライ', 'Retry'), ['ENTER', 'R'], this.retry, 'retry');
      if (onNextMap) row.appendChild(mkBtn('rs-btn', t('▶ 別の現場へ', '▶ Another Scene'), ['N'], goNext, 'next-map', true));
    }
    footer.appendChild(primary);
    const onBackToTitle = this.options?.onBackToTitle;
    if (onBackToTitle) row.appendChild(mkBtn('rs-btn', t('タイトルへ', 'Title'), [], onBackToTitle, 'title'));
    if (row.childElementCount > 0) footer.appendChild(row);

    // 広さチップ: 押しても開始せず、「次の現場」の行き先だけを変える
    if (stages.length > 1) {
      const sizes = el('div', 'rs-sizes');
      sizes.appendChild(el('span', undefined, t('次の現場の広さ', 'Next map size')));
      const chips: HTMLButtonElement[] = [];
      const sync = (): void => {
        for (const c of chips) c.setAttribute('aria-pressed', c.dataset.stageId === this.nextStageId ? 'true' : 'false');
        for (const d of destEls) d.textContent = destText();
      };
      for (const st of stages) {
        const locked = !isStageUnlocked(mode, st.id);
        const label = sizeLabel(st.id);
        const chip = el('button', 'rs-chip', locked ? `🔒 ${label} Lv.${getStageUnlockLevel(st.id, mode)}` : label);
        chip.type = 'button';
        chip.dataset.stageId = st.id;
        chip.disabled = locked;
        chip.title = locked
          ? t(`${mode === 'suspect' ? '容疑者' : 'SWAT'} Lv.${getStageUnlockLevel(st.id, mode)} で解放`, `Unlocks at ${mode === 'suspect' ? 'Suspect' : 'SWAT'} Lv.${getStageUnlockLevel(st.id, mode)}`)
          : tStageDesc(st.id, st.description ?? st.name);
        if (!locked) {
          this.listen(chip, 'click', () => {
            if (this.disposed) return;
            this.nextStageId = st.id;
            sync();
          });
        }
        chips.push(chip);
        sizes.appendChild(chip);
      }
      sync();
      footer.appendChild(sizes);
    }

    // シード・お気に入り・Ko-fi
    const utils = el('div', 'rs-utils');
    const seedInfo = this.options?.seedShareInfo;
    const replay = extras.replay;
    if (replay && replay.data.durationSec > 1) {
      const btn = el('button', 'rs-mini', t('🎬 リプレイを見る', '🎬 Watch replay'));
      btn.type = 'button';
      btn.dataset.action = 'replay';
      btn.style.cssText = 'font-weight:bold;border-color:#7fb4ec';
      this.listen(btn, 'click', () => {
        if (this.disposed || this.replayScreen) return;
        this.skipXpAnim?.();
        this.replayScreen = new ReplayScreen(this.parent, replay.data, {
          title: replay.title,
          seed: seedInfo?.seed,
          verdict: replay.verdict,
          failed,
          onClose: () => {
            this.replayScreen = null;
            btn.focus();
            this.openPendingShowcase?.();
          },
        });
      });
      utils.appendChild(btn);
    }
    if (seedInfo) {
      const defaultLabel = t(`📋 シード #${seedInfo.seed}`, `📋 Seed #${seedInfo.seed}`);
      const copyBtn = el('button', 'rs-mini', defaultLabel);
      copyBtn.type = 'button';
      copyBtn.title = t('このマップの共有URLをコピー', 'Copy a share URL for this map');
      let timer: ReturnType<typeof setTimeout> | null = null;
      this.listen(copyBtn, 'click', () => {
        if (this.disposed) return;
        void copyToClipboard(buildSeedShareUrl(seedInfo)).then((ok) => {
          if (!ok || this.disposed) return;
          copyBtn.textContent = t('✓ URLをコピーしました', '✓ URL Copied');
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            if (!this.disposed) copyBtn.textContent = defaultLabel;
          }, 2200);
        });
      });
      this.cleanups.push(() => {
        if (timer) clearTimeout(timer);
      });
      const fav = createFavoriteButton(seedInfo, { className: 'rs-mini', compact: true });
      this.cleanups.push(() => fav.dispose());
      utils.append(copyBtn, fav.el);
    }
    const highRank =
      !failed &&
      ((!report && b != null && (b.rank === 'S' || b.rank === 'A')) || (report?.subtitleGood === true && /S|A/.test(report.rankText)));
    const kofi = el('a', highRank ? 'rs-mini kofi hi' : 'rs-mini kofi');
    kofi.href = KOFI_URL;
    kofi.target = '_blank';
    kofi.rel = 'noopener noreferrer';
    kofi.textContent = highRank ? t('☕ お見事！Ko-fi で応援', '☕ Great run! Support on Ko-fi') : t('☕ Ko-fi で応援', '☕ Support on Ko-fi');
    utils.appendChild(kofi);
    footer.appendChild(utils);

    this.parent.appendChild(overlay);
    this.el = overlay;
    this.primaryBtn = primary;
    window.addEventListener('keydown', this.onKey);
    primary.focus();

    // リザルト表示 → XP がピロピロと伸びる → 伸び切ってから新規解放の「NEW UNLOCK!」演出
    startXpAnim?.(primary);
  }

  private buildDailyBox(d: NonNullable<ResultExtras['daily']>): HTMLElement {
    const { challenge: c, record, streak } = d;
    const box = el('div', 'rs-daily');
    box.dataset.role = 'daily';
    const head = el('div', 'rs-daily-head', t(`📅 日替わり事件 #${c.number}（${c.month}/${c.day}）`, `📅 Daily Incident #${c.number} (${c.month}/${c.day})`));
    if (streak >= 2) head.append(el('span', undefined, t(`🔥 ${streak}日連続`, `🔥 ${streak}-day streak`)));
    box.appendChild(head);
    const r = record.result;
    if (!r) return box;
    const marks = el('div', 'rs-daily-marks');
    marks.append(el('div', undefined, `${c.mode === 'suspect' ? '👮' : '🔫'} ${targetSquares(r)}`), el('div', undefined, `🙋 ${hostageSquares(r)}`));
    const label = t('📋 結果をコピー', '📋 Copy result');
    const btn = el('button', 'rs-mini', label);
    btn.type = 'button';
    btn.dataset.action = 'share-daily';
    this.listen(btn, 'click', () => {
      void copyToClipboard(buildDailyShareText(c, r, isEn(), streak)).then((ok) => {
        if (!ok || this.disposed) return;
        btn.textContent = t('✓ コピーしました', '✓ Copied');
        this.timers.push(window.setTimeout(() => (btn.textContent = label), 2200));
      });
    });
    box.append(marks, btn);
    // 最初にクリアした回が公式記録。遊び直しの結果と取り違えないように断る
    if (r.cleared && r.attempt < record.attempts) {
      box.appendChild(el('div', 'rs-daily-note', t(`公式記録は最初にクリアした ${r.attempt} 回目（RANK ${r.rank}）です`, `Your official result is your first clear: try ${r.attempt} (RANK ${r.rank})`)));
    }
    return box;
  }

  private buildMemorial(m: FirstClearMemorial): HTMLElement {
    const box = el('div', 'rs-memorial');
    box.dataset.role = 'first-clear-memorial';
    box.append(
      el(
        'b',
        undefined,
        m.mode === 'suspect' ? t('🏅 容疑者モード 初クリア！', '🏅 First Suspect Mode Clear!') : t('🏅 SWAT モード 初クリア！', '🏅 First SWAT Mode Clear!'),
      ),
      el(
        'span',
        undefined,
        t(
          `記念にこのマップ（SEED ${m.seed}）を保存しました。タイトル画面の「★ お気に入りマップ」からいつでも遊べます。`,
          `This map (SEED ${m.seed}) was saved as a keepsake. Replay it anytime from "★ Favorite Maps" on the title screen.`,
        ),
      ),
    );
    return box;
  }

  private buildProgressionBox(
    reward: ProgressionReward,
    memorial: FirstClearMemorial | null,
  ): { box: HTMLElement; start: (focusTarget: HTMLElement) => void } {
    // 枠の金は報酬が確定したとき（初クリア記念あり / レベル到達）だけ
    const box = el('div', memorial ? 'rs-box lvup' : 'rs-box');
    box.style.transition = 'border-color .3s,box-shadow .3s';
    const accent = ROLE.mode[reward.mode];
    if (memorial) box.appendChild(this.buildMemorial(memorial));

    const head = el('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px';
    const lvWrap = el('div');
    lvWrap.style.cssText = 'display:flex;align-items:center;gap:8px';
    const modeTag = el('span', undefined, reward.mode === 'suspect' ? 'SUSPECT' : 'SWAT');
    modeTag.style.cssText = `font:bold 11px monospace;letter-spacing:.1em;padding:2px 6px;border-radius:3px;color:#0a121a;background:${accent}`;
    const lvText = el('span');
    lvText.style.cssText = 'font:bold 16px sans-serif;color:#f4f8fc;transition:transform .15s';
    const badge = el('span', undefined, '★ LEVEL UP!');
    badge.style.cssText = `display:none;font:bold 12px monospace;padding:2px 8px;border-radius:999px;background:${ROLE.reward};color:#0a121a;letter-spacing:.06em`;
    lvWrap.append(modeTag, lvText, badge);
    const xpGain = el('span');
    xpGain.style.cssText = `font:bold 15px monospace;color:${ROLE.good}`;
    head.append(lvWrap, xpGain);
    box.appendChild(head);

    const track = el('div');
    track.style.cssText = 'height:8px;background:rgba(255,255,255,.1);border-radius:4px;overflow:hidden';
    const fill = el('div');
    fill.style.cssText = `height:100%;width:0%;background:${THEME.xpBar};border-radius:4px`;
    track.appendChild(fill);
    box.appendChild(track);

    const sub = el('div');
    sub.style.cssText = 'margin-top:4px;font:12px monospace;color:#9bb2c9';
    box.appendChild(sub);

    let unlockBox: HTMLElement | null = null;
    if (reward.unlockedItems.length > 0) {
      unlockBox = el('div');
      unlockBox.style.cssText = 'display:none;margin-top:10px;flex-direction:column;gap:5px';
      const uTitle = el('div', undefined, t('🔓 新規解放', '🔓 NEW UNLOCKS'));
      uTitle.style.cssText = `font:bold 12px sans-serif;color:${ROLE.reward};letter-spacing:.05em`;
      unlockBox.appendChild(uTitle);
      for (const item of reward.unlockedItems) {
        const r = el('div');
        r.style.cssText = `padding:5px 9px;border-radius:5px;background:rgba(255,210,77,.08);border-left:3px solid ${ROLE.reward}`;
        const name = el('div', undefined, `✦ ${isEn() ? item.labelEn : item.labelJa}`);
        name.style.cssText = 'font:bold 13px sans-serif;color:#fff2bd';
        const desc = el('div', undefined, isEn() ? item.descEn : item.descJa);
        desc.style.cssText = 'font-size:12px;color:#e8dcb0;opacity:.9;line-height:1.4';
        r.append(name, desc);
        unlockBox.appendChild(r);
      }
      box.appendChild(unlockBox);
    }

    /** 表示中の XP 値でバー・レベル・テキストを描き直す */
    let shownLevel = xpProgressInLevel(reward.prevXp).level;
    const render = (xp: number): void => {
      const p = xpProgressInLevel(xp);
      fill.style.width = `${Math.round(p.ratio * 100)}%`;
      lvText.textContent = p.level > reward.prevLevel ? `Lv.${reward.prevLevel} → Lv.${p.level}` : `Lv.${p.level}`;
      xpGain.textContent = `+${Math.max(0, Math.round(xp - reward.prevXp))} XP`;
      sub.textContent = p.isMax
        ? t(`総 XP: ${xp} — MAX LEVEL`, `Total XP: ${xp} — MAX LEVEL`)
        : t(`次のレベルまで ${p.current} / ${p.required} XP (総 ${xp})`, `Next level: ${p.current} / ${p.required} XP (Total ${xp})`);
    };
    const markLevelUp = (): void => {
      box.classList.add('lvup');
      box.style.boxShadow = '0 0 14px rgba(255,210,77,.3)';
      badge.style.display = '';
    };
    render(reward.prevXp);

    const start = (focusTarget: HTMLElement): void => {
      const gained = Math.max(0, reward.newXp - reward.prevXp);
      let finished = false;
      const finish = (): void => {
        if (finished || this.disposed) return;
        finished = true;
        this.skipXpAnim = null;
        if (this.xpRaf) cancelAnimationFrame(this.xpRaf);
        this.xpRaf = 0;
        render(reward.newXp);
        if (reward.leveledUp) markLevelUp();
        if (unlockBox) unlockBox.style.display = 'flex';
        if (reward.unlockedItems.length === 0) return;
        // 伸び切ったのを見せてから解放演出へ
        const open = (): void => {
          if (this.replayScreen) return; // リプレイを閉じたときに開く
          this.openPendingShowcase = null;
          clearTimeout(timer);
          if (this.disposed || this.showcase) return;
          this.showcase = new UnlockShowcase(this.parent, reward.unlockedItems, this.options?.textures, () => {
            this.showcase = null;
            if (!this.disposed) focusTarget.focus();
          }, this.options?.playUnlockSound);
        };
        const timer = window.setTimeout(open, SHOWCASE_DELAY_MS);
        this.timers.push(timer);
        this.openPendingShowcase = open;
      };
      if (gained <= 0) {
        finish();
        return;
      }
      this.skipXpAnim = finish;
      const levelsCrossed = Math.max(0, reward.newLevel - reward.prevLevel);
      const duration = Math.min(XP_ANIM_MAX_MS, Math.max(XP_ANIM_MIN_MS, gained * 6) + levelsCrossed * XP_ANIM_PER_LEVEL_MS);
      const tick = this.options?.playXpTick;
      this.timers.push(
        window.setTimeout(() => {
          if (finished || this.disposed) return;
          const t0 = performance.now();
          let lastTick = -Infinity;
          let lastXp = reward.prevXp;
          const step = (now: number): void => {
            if (finished || this.disposed) return;
            const k = Math.min(1, (now - t0) / duration);
            const eased = 1 - Math.pow(1 - k, 2); // 終盤ほどゆっくり
            const xp = Math.round(reward.prevXp + gained * eased);
            if (xp !== lastXp) {
              const p = xpProgressInLevel(xp);
              if (p.level > shownLevel) {
                shownLevel = p.level;
                markLevelUp();
                lvText.style.transform = 'scale(1.25)';
                this.timers.push(window.setTimeout(() => (lvText.style.transform = ''), 160));
                tick?.(1, true);
                lastTick = now;
              } else if (now - lastTick >= XP_TICK_INTERVAL_MS) {
                tick?.(p.ratio, false);
                lastTick = now;
              }
              render(xp);
              lastXp = xp;
            }
            if (k >= 1) finish();
            else this.xpRaf = requestAnimationFrame(step);
          };
          this.xpRaf = requestAnimationFrame(step);
        }, XP_ANIM_DELAY_MS),
      );
      this.listen(box, 'click', () => this.skipXpAnim?.());
    };

    return { box, start };
  }

  private retry = (): void => {
    if (!this.disposed) this.onRetry();
  };

  private onKey = (e: KeyboardEvent): void => {
    if (this.disposed || e.repeat || this.showcase) return;
    const isAction = e.code === 'KeyR' || e.code === 'KeyN' || e.code === 'Enter' || e.code === 'NumpadEnter';
    // XP カウントアップ中・解放演出待ちは 1 回目の入力でスキップ（解放演出を見逃して即リトライ / 次へ進まないように）
    if (isAction && (this.skipXpAnim || this.openPendingShowcase)) {
      e.preventDefault();
      if (this.skipXpAnim) this.skipXpAnim();
      else this.openPendingShowcase?.();
      return;
    }
    if (e.code === 'KeyR') {
      e.preventDefault();
      this.retry();
    } else if (e.code === 'KeyN' && this.options?.onNextMap) {
      e.preventDefault();
      const id = this.nextStageId ?? this.options.currentStageId;
      if (id) this.options.onNextMap(id);
    } else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      // 主ボタン以外のボタン（チップ・タイトル等）にフォーカスがある Enter はそのボタンのクリックに任せる
      if (e.target instanceof HTMLButtonElement && e.target !== this.primaryBtn) return;
      if (e.target instanceof HTMLElement && e.target.tagName === 'SUMMARY') return;
      e.preventDefault();
      this.primaryAction();
    }
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.showcase?.dispose();
    this.showcase = null;
    this.replayScreen?.dispose();
    this.replayScreen = null;
    this.skipXpAnim = null;
    this.openPendingShowcase = null;
    if (this.xpRaf) cancelAnimationFrame(this.xpRaf);
    this.xpRaf = 0;
    for (const id of this.timers) clearTimeout(id);
    this.timers.length = 0;
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups.length = 0;
    window.removeEventListener('keydown', this.onKey);
    this.el?.remove();
    this.el = null;
    this.primaryBtn = null;
  }
}
