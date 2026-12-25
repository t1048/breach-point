import type { GameMode } from '../modes/gameMode';

/**
 * 日替わり事件: その日は全員が同じマップ（ステージ・シード・モード）に挑む。
 *
 * サーバーは無く、日付だけから決まる。日付は各自の端末の暦日なので、世界のどこでも 0 時に次の事件へ替わる。
 * 解放レベルに関係なく遊べる（大マップの日もある）。結果はブラウザに保存し、絵文字の文面で共有する。
 */

export const DAILY_STORAGE_KEY = 'cqb.daily.v1';
/** 残しておく日数 */
const MAX_RECORDS = 60;
/** 第 1 回の日付 */
const FIRST_DAY = Date.UTC(2026, 11, 25);
const DAY_MS = 86_400_000;

/** 7 日で一巡する組み合わせ。週に 1 度は大マップ、2 度は容疑者モード */
const ROTATION: readonly { stage: string; mode: GameMode }[] = [
  { stage: 'random_small', mode: 'swat' },
  { stage: 'random_house', mode: 'swat' },
  { stage: 'random_small', mode: 'suspect' },
  { stage: 'random_embassy', mode: 'swat' },
  { stage: 'random_small', mode: 'swat' },
  { stage: 'random_house', mode: 'suspect' },
  { stage: 'random_house', mode: 'swat' },
];

export interface DailyChallenge {
  /** 第何回か（1 から） */
  number: number;
  /** 表示用の日付 */
  month: number;
  day: number;
  stage: string;
  seed: number;
  mode: GameMode;
}

export interface DailyOutcome {
  cleared: boolean;
  rank: string;
  score: number;
  timeSec: number;
  /** 相手側: 生け捕り（投降・拘束）・無力化・残り。容疑者モードでは SWAT が対象で captured は 0 */
  captured: number;
  neutralized: number;
  remaining: number;
  /** 人質・民間人: 無事・死亡 */
  hostagesSafe: number;
  hostagesLost: number;
}

export interface DailyResult extends DailyOutcome {
  /** 何回目の挑戦の結果か */
  attempt: number;
  /** その日のうちに遊んだか（連続記録に数える） */
  onTime: boolean;
}

export interface DailyRecord {
  attempts: number;
  result: DailyResult | null;
}

interface DailyState {
  version: 1;
  records: Record<number, DailyRecord>;
}

/** 端末の暦日から回数を求める */
export function dailyNumber(now: Date = new Date()): number {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(1, Math.round((today - FIRST_DAY) / DAY_MS) + 1);
}

function seedOf(n: number): number {
  let h = (Math.imul(n, 0x9e3779b1) ^ 0xda11c0de) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) % 1_000_000_000;
}

/** n 回目の事件。まだ来ていない回は今日の分にする（共有 URL の番号いじりで先の日を遊べないように） */
export function dailyChallenge(n: number, now: Date = new Date()): DailyChallenge {
  const number = Math.min(Math.max(1, Math.trunc(n)), dailyNumber(now));
  const date = new Date(FIRST_DAY + (number - 1) * DAY_MS);
  const { stage, mode } = ROTATION[(number - 1) % ROTATION.length]!;
  return { number, month: date.getUTCMonth() + 1, day: date.getUTCDate(), stage, seed: seedOf(number), mode };
}

export function todaysChallenge(now: Date = new Date()): DailyChallenge {
  return dailyChallenge(dailyNumber(now), now);
}

// ---------- 記録 ----------

let current: DailyState | null = null;

function count(v: unknown, max = 9999): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : 0;
}

function sanitizeResult(raw: unknown): DailyResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    cleared: r.cleared === true,
    rank: typeof r.rank === 'string' && /^[SABCD]$/.test(r.rank) ? r.rank : 'D',
    score: typeof r.score === 'number' && Number.isFinite(r.score) ? Math.round(r.score) : 0,
    timeSec: count(r.timeSec, 86_400),
    captured: count(r.captured, 99),
    neutralized: count(r.neutralized, 99),
    remaining: count(r.remaining, 99),
    hostagesSafe: count(r.hostagesSafe, 99),
    hostagesLost: count(r.hostagesLost, 99),
    attempt: Math.max(1, count(r.attempt)),
    onTime: r.onTime === true,
  };
}

function sanitize(raw: unknown): DailyState {
  const out: DailyState = { version: 1, records: {} };
  const recs = (raw as { records?: unknown } | null)?.records;
  if (!recs || typeof recs !== 'object') return out;
  for (const [k, v] of Object.entries(recs as Record<string, unknown>)) {
    const n = Number(k);
    if (!Number.isInteger(n) || n < 1 || !v || typeof v !== 'object') continue;
    const r = v as Record<string, unknown>;
    out.records[n] = { attempts: count(r.attempts), result: sanitizeResult(r.result) };
  }
  return prune(out);
}

function prune(s: DailyState): DailyState {
  const old = Object.keys(s.records).map(Number).sort((a, b) => b - a).slice(MAX_RECORDS);
  for (const n of old) delete s.records[n];
  return s;
}

function state(): DailyState {
  if (current) return current;
  try {
    const raw = window.localStorage.getItem(DAILY_STORAGE_KEY);
    current = sanitize(raw ? JSON.parse(raw) : null);
  } catch {
    current = { version: 1, records: {} };
  }
  return current;
}

function save(): void {
  try {
    window.localStorage.setItem(DAILY_STORAGE_KEY, JSON.stringify(prune(state())));
  } catch {
    // プライベートモードや容量制限時はメモリ保持のみ
  }
}

export function dailyRecord(n: number): Readonly<DailyRecord> {
  return state().records[n] ?? { attempts: 0, result: null };
}

/** 突入した時点で 1 回と数える（途中でやめても数に入る） */
export function recordDailyStart(n: number): void {
  const r = dailyRecord(n);
  state().records[n] = { attempts: r.attempts + 1, result: r.result };
  save();
}

/** 結果を残す。最初にクリアした回が公式記録で、以後は上書きしない。未クリアの間は最新の挑戦を残す */
export function recordDailyResult(n: number, outcome: DailyOutcome, now: Date = new Date()): Readonly<DailyRecord> {
  const prev = dailyRecord(n);
  const attempts = Math.max(1, prev.attempts);
  const result = prev.result?.cleared
    ? prev.result
    : { ...outcome, attempt: attempts, onTime: dailyNumber(now) === n };
  const next = { attempts, result: sanitizeResult(result) };
  state().records[n] = next;
  save();
  return next;
}

/** 当日中にクリアした日が、今日（まだなら昨日）まで何日続いているか */
export function dailyStreak(now: Date = new Date()): number {
  const ok = (n: number): boolean => {
    const r = dailyRecord(n).result;
    return r !== null && r.cleared && r.onTime;
  };
  let n = dailyNumber(now);
  if (!ok(n)) n--;
  let days = 0;
  while (n >= 1 && ok(n)) {
    days++;
    n--;
  }
  return days;
}

export function resetDaily(): void {
  current = { version: 1, records: {} };
  save();
}

/** テスト用: 内部キャッシュをクリアしてストレージから再読込させる */
export function _resetDailyCacheForTest(): void {
  current = null;
}

// ---------- 共有 ----------

const squares = (parts: [string, number][]): string => parts.map(([c, n]) => c.repeat(n)).join('');

/** 相手側の結果の並び（🟦 確保・🟥 無力化・⬛ 残り） */
export function targetSquares(r: DailyOutcome): string {
  return squares([['🟦', r.captured], ['🟥', r.neutralized], ['⬛', r.remaining]]);
}
/** 人質の結果の並び（🟩 無事・💔 死亡） */
export function hostageSquares(r: DailyOutcome): string {
  return squares([['🟩', r.hostagesSafe], ['💔', r.hostagesLost]]);
}

export function buildDailyUrl(n: number): string {
  const base =
    typeof window !== 'undefined' && window.location
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://t1048.github.io/breach-point/';
  return `${base}?daily=${n}`;
}

/** SNS に貼る文面。間取りや施設の種類は伏せる（これから遊ぶ人のため） */
export function buildDailyShareText(c: DailyChallenge, r: DailyResult, en: boolean, streak = 0): string {
  const time = `${Math.floor(r.timeSec / 60)}:${String(r.timeSec % 60).padStart(2, '0')}`;
  const size = { random_small: ['小', 'S'], random_house: ['中', 'M'], random_embassy: ['大', 'L'] }[c.stage] ?? ['', ''];
  const suspect = c.mode === 'suspect';
  const head = en
    ? `BREACH POINT Daily #${c.number} (${c.month}/${c.day}) ${suspect ? '🔫 Suspect' : '🛡 SWAT'} ${size[1]}`
    : `BREACH POINT 日替わり事件 #${c.number}（${c.month}/${c.day}）${suspect ? '🔫 容疑者' : '🛡 SWAT'}・${size[0]}`;
  const verdict = r.cleared ? `✅ RANK ${r.rank}` : en ? '❌ Failed' : '❌ 失敗';
  const nth = en ? ` (try ${r.attempt})` : `（${r.attempt}回目）`;
  const lines = [head, `${verdict} ⏱ ${time}${nth}`];
  const targets = targetSquares(r);
  if (targets) lines.push(`${suspect ? '👮' : '🔫'} ${targets}`);
  const hostages = hostageSquares(r);
  if (hostages) lines.push(`🙋 ${hostages}`);
  if (streak >= 2) lines.push(en ? `🔥 ${streak}-day streak` : `🔥 ${streak}日連続`);
  lines.push(buildDailyUrl(c.number));
  return lines.join('\n');
}
