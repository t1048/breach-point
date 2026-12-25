import { SETTINGS_STORAGE_KEY } from '../core/Settings';
import { resetFirstRun } from '../ui/firstRun';
import { resetDaily } from './DailyChallenge';
import { resetProgression } from './Progression';
import { resetFavorites } from './SeedFavorites';

/** このゲームが localStorage に使うキーの接頭辞 */
const KEY_PREFIX = 'cqb.';

/**
 * 設定（言語・感度など）以外のセーブデータをすべて消す。
 * 進行度（XP・解放・ロードアウト）、お気に入りシード・初クリア記念、日替わり事件の記録、初回チュートリアルの既読が対象。
 * メモリ上の状態を既定値に戻して購読者へ通知したうえで、`cqb.` で始まるキーを設定キー以外すべて削除する
 * （今後キーが増えても対象から漏れないよう接頭辞で走査する）。
 */
export function resetSaveData(): void {
  resetProgression();
  resetDaily();
  resetFavorites();
  resetFirstRun();
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const ls = window.localStorage;
    const doomed: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k !== null && k.startsWith(KEY_PREFIX) && k !== SETTINGS_STORAGE_KEY) doomed.push(k);
    }
    for (const k of doomed) ls.removeItem(k);
  } catch {
    // ストレージ不可（プライベートモード等）はメモリ上のリセットのみ
  }
}
