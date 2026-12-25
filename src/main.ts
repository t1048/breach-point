/**
 * 起動処理: タイトル画面と共有リソースだけを最初に読み込む。
 * ゲーム本体（App）と DataLoader（マップ生成器を含む）は動的 import の別チャンクで、
 * タイトル表示と並行して裏で先読みする（低スペック端末での初回の JS 解析・評価を軽くする）。
 */
import type { MotifId, StageEntry } from './core/types';
import { isTouchOnlyDevice } from './core/device';
import type { App } from './App';
import { acquireSharedAudio, acquireSharedRenderer, disposeSharedResources } from './core/sharedResources';
import { normalizeSeed, randomSeed } from './core/seed';
import { dailyChallenge, type DailyChallenge } from './rules/DailyChallenge';
import { LV1_SMALL_MOTIFS, getAllowedMotifsForStage, isStageUnlocked, isSuspectModeUnlocked } from './rules/Progression';
import { TitleScreen } from './ui/TitleScreen';
import { parseGameMode, type GameMode } from './modes/gameMode';

type AppModule = typeof import('./App');
type DataLoaderModule = typeof import('./core/DataLoader');

let appModulePromise: Promise<AppModule> | null = null;
let dataLoaderPromise: Promise<DataLoaderModule> | null = null;

/** ゲーム本体のチャンク（一度読めば以後は再利用。失敗したら次回やり直す） */
function loadAppModule(): Promise<AppModule> {
  if (!appModulePromise) {
    appModulePromise = import('./App').catch((err: unknown) => {
      appModulePromise = null;
      throw err;
    });
  }
  return appModulePromise;
}

function loadDataLoader(): Promise<DataLoaderModule> {
  if (!dataLoaderPromise) {
    dataLoaderPromise = import('./core/DataLoader').catch((err: unknown) => {
      dataLoaderPromise = null;
      throw err;
    });
  }
  return dataLoaderPromise;
}

let app: App | null = null;
let title: TitleScreen | null = null;
let errorEl: HTMLElement | null = null;
let startToken = 0;
let currentMapId: string | null = null;
/** ブリーフィングで選んだ突入口（同じモード・ステージ・シードのあいだだけ有効） */
let currentEntry: { key: string; id: string } | null = null;
let currentMode: GameMode = 'swat';
let stagesPromise: Promise<StageEntry[]> | null = null;

function ensureStages(): Promise<StageEntry[]> {
  if (!stagesPromise) {
    stagesPromise = loadDataLoader()
      .then((m) => m.DataLoader.loadStages())
      .catch((err: unknown) => {
      stagesPromise = null;
      throw err;
    });
  }
  return stagesPromise;
}

function showError(err: unknown): void {
  errorEl?.remove();
  errorEl = document.createElement('pre');
  errorEl.style.cssText =
    'position:fixed;inset:0 auto auto 0;margin:0;padding:12px;background:#400;color:#fff;font:14px monospace;white-space:pre-wrap;z-index:30';
  errorEl.textContent = err instanceof Error ? err.message : String(err);
  document.body.appendChild(errorEl);
}

/** URL の mode を現在のモードに合わせる（再読み込みしてもタイトルで同じモードが選ばれている） */
function syncModeToUrl(mode: GameMode): void {
  const url = new URL(window.location.href);
  if (mode === 'suspect') url.searchParams.set('mode', 'suspect');
  else url.searchParams.delete('mode');
  for (const k of ['daily', 'stage', 'seed', 'motif']) url.searchParams.delete(k); // 別のマップを始めたので共有 URL の指定は外す
  url.searchParams.delete('waves'); // 廃止した増援ウェーブのパラメータ
  window.history.replaceState(null, '', url);
}

/**
 * タイトル画面。モードとマップの広さを選んで「出動」した時点で初めてマップを生成する。
 * ゲーム中のアプリは破棄してから表示する（WebGL レンダラは共有）。
 */
function showTitle(): void {
  ++startToken; // 進行中の生成は破棄
  app?.destroy();
  app = null;
  errorEl?.remove();
  errorEl = null;
  if (title) return;
  const shared = acquireSharedRenderer(document.body);
  title = new TitleScreen(document.body, {
    renderer: shared.renderer,
    environment: shared.environment,
    audio: acquireSharedAudio(),
    loadStages: ensureStages,
    initialMode: currentMode,
    initialStageId: currentMapId,
    onStart: (mode, stageId) => {
      syncModeToUrl(mode);
      start(stageId, randomSeed(), mode);
    },
    onStartSeed: (mode, stageId, seed, motif) => {
      syncModeToUrl(mode);
      start(stageId, seed, mode, motif);
    },
    onStartDaily: startDaily,
  });
}

function closeTitle(): void {
  title?.dispose();
  title = null;
}

/** 1 回のミッションを同じ内容で作り直すのに要るもの（リトライ・突入口の選び直しで使う） */
interface RunSpec {
  stageId: string;
  seed: number;
  mode: GameMode;
  /** 解放前で建物の候補を絞ったときの候補。これが違うと同じシードでも別の建物になる */
  motifs?: readonly MotifId[];
  daily?: DailyChallenge;
}

let lastRun: RunSpec | null = null;

/** 新しいマップで始める。seed 省略時は新しいシード */
function start(stageId?: string, seed?: number, mode?: GameMode, motif?: string): void {
  if (mode !== undefined) currentMode = mode;
  // 通常起動（シード未指定）時は未解放モードを SWAT へ丸める
  if (seed === undefined && currentMode === 'suspect' && !isSuspectModeUnlocked()) currentMode = 'swat';
  const runMode = currentMode;
  launch(async () => {
    const stages = await ensureStages();
    const firstStage = stages[0];
    if (!firstStage) throw new Error('ステージ一覧が空です');
    const requestedId = stageId ?? currentMapId ?? firstStage.id;
    // 存在しない ID（廃止した固定ステージの URL など）は先頭ステージにフォールバック
    let stage = stages.find((s) => s.id === requestedId) ?? firstStage;
    if (seed === undefined && !isStageUnlocked(runMode, stage.id)) stage = firstStage;
    if (stage.id !== requestedId) console.warn(`[data] ステージ "${requestedId}" は使えないため "${stage.id}" を使用します`);
    if (seed === undefined) {
      return { stageId: stage.id, seed: randomSeed(), mode: runMode, motifs: getAllowedMotifsForStage(runMode, stage.id) };
    }
    const useSeed = normalizeSeed(seed);
    const { poolForMotif } = await loadDataLoader();
    return { stageId: stage.id, seed: useSeed, mode: runMode, motifs: poolForMotif(stage, useSeed, motif, LV1_SMALL_MOTIFS) };
  });
}

function startDaily(daily: DailyChallenge): void {
  currentMode = daily.mode;
  launch(async () => ({ stageId: daily.stage, seed: daily.seed, mode: daily.mode, daily }));
}

/** 直前のミッションを同じマップ・同じ条件で最初から */
function restart(): void {
  const run = lastRun;
  if (run) launch(async () => run);
  else start();
}

function launch(prepare: () => Promise<RunSpec>): void {
  app?.destroy();
  app = null;
  errorEl?.remove();
  errorEl = null;
  const token = ++startToken;
  void (async () => {
    try {
      const run = await prepare();
      const stages = await ensureStages();
      const stage = stages.find((s) => s.id === run.stageId);
      if (!stage) throw new Error(`ステージ "${run.stageId}" がありません`);
      const [{ DataLoader }, { App: AppClass }] = await Promise.all([loadDataLoader(), loadAppModule()]);
      if (token !== startToken) return; // 再 start された場合は破棄
      const data = await DataLoader.loadAll(stage, run.seed, run.motifs);
      if (token !== startToken) return; // 再 start された場合は破棄
      lastRun = run;
      currentMapId = stage.id;
      const entryKey = `${run.mode}:${stage.id}:${run.seed}`;
      console.info('[data] loaded', data.map.id, `seed=${run.seed}`, `weapons=${data.weapons.length}`, `profiles=${data.aiProfiles.length}`, `allies=${data.map.allies.length}`, `stairs=${data.map.stairs.length}`, `floors=${data.map.floors.length}`);
      closeTitle(); // 共有レンダラをゲームへ明け渡す
      app = new AppClass(
        document.body,
        data.map,
        data.player,
        data.doors,
        data.weapons,
        data.aiProfiles,
        data.roe,
        data.perception,
        stages,
        data.squad,
        data.suspectAlert,
        data.swatAimSettle,
        data.siege,
        (nextStageId) => start(nextStageId, undefined, run.mode),
        restart,
        (nextSeed) => start(stage.id, nextSeed ?? randomSeed(), run.mode),
        run.mode,
        () => showTitle(),
        {
          id: currentEntry?.key === entryKey ? currentEntry.id : null,
          // 突入口を選び直したら同じマップでミッションを作り直す（隊員の配置を確実に入れ替える）
          onSelect: (id) => {
            currentEntry = { key: entryKey, id };
            restart();
          },
        },
        { daily: run.daily, limitedPool: run.motifs !== undefined },
      );
    } catch (err: unknown) {
      console.error(err);
      if (token === startToken) {
        title?.cancelLoading();
        showError(err);
      }
    }
  })();
}

// 共有 URL（?stage=random_house&seed=12345&mode=suspect、日替わり事件は ?daily=3）はタイトルを飛ばしてそのマップを直接生成する。
// タッチだけの端末では遊べないので、タイトルで案内を出す。
// それ以外はタイトル画面から始め、モードと広さが決まるまでマップは生成しない。
{
  const params = new URLSearchParams(window.location.search);
  const qStage = params.get('stage') ?? undefined;
  const qSeedRaw = params.get('seed');
  const qSeed = qSeedRaw !== null && /^\d+$/.test(qSeedRaw) ? Number(qSeedRaw) : undefined;
  currentMode = parseGameMode(params.get('mode'));
  if (qStage !== undefined) currentMapId = qStage;
  const qDaily = Number(params.get('daily') ?? NaN);
  const touchOnly = isTouchOnlyDevice();
  if (!touchOnly && Number.isInteger(qDaily) && qDaily > 0) startDaily(dailyChallenge(qDaily));
  else if (!touchOnly && qSeed !== undefined) start(qStage, qSeed, currentMode, params.get('motif') ?? undefined);
  else {
    showTitle();
    // タイトルを操作している間にゲーム本体を裏で読み込んでおく（出動時の待ちを無くす）
    const preload = (): void => void loadAppModule().catch(() => undefined);
    if ('requestIdleCallback' in window) window.requestIdleCallback(preload, { timeout: 1500 });
    else setTimeout(preload, 300);
  }
}

// リトライ・ステージ切替検証用: コンソールから `__cqbRetry()` / `__cqbRetry('random_small')` / `__cqbRetry('random_house', 12345)` で destroy→再生成。HMR 時は破棄のみ。
(window as unknown as { __cqbRetry: (mapId?: string, seed?: number, mode?: GameMode) => void }).__cqbRetry = (
  mapId?: string,
  seed?: number,
  mode?: GameMode,
) => {
  closeTitle();
  if (mapId === undefined && seed === undefined && mode === undefined) restart();
  else start(mapId, seed, mode);
};
(window as unknown as { __cqbTitle: () => void }).__cqbTitle = () => showTitle();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    ++startToken;
    errorEl?.remove();
    errorEl = null;
    closeTitle();
    app?.destroy();
    app = null;
    disposeSharedResources();
    delete (window as unknown as { __cqbDebug?: unknown }).__cqbDebug;
  });
}
