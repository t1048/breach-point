# 突入開始時の膠着（スタンドオフ）

- 作成日: 2026-12-05
- 起点: プレイでの指摘。「開始時点で窓から見える位置にお互いいると、すぐに撃ち合いが始まる。始まった瞬間に撃ち合ったら緊迫感が台無し」

## 問題

- 窓は視線も弾も通す（`WindowDef`。当たり判定は壁側で切っている）。
- SWAT モードの容疑者は、窓越しでも視野と距離に入れば `reactionTime` 秒で `onSpotted` → `CONFRONTATION` → `decisionSec` 後に `ENGAGE` へ進む。
- 容疑者モードの敵 SWAT は、窓越しに銃を向けられると `HOSTILE_AIM_SEC` でプレイヤーを敵対視して `engage` へ移る。仲間の容疑者も窓越しの SWAT に `CONFRONTATION` → `ENGAGE` で撃つ。
- 開始時の様子見や、撃たない取り決めはどこにもなかった。

## 方針

両モードとも、何時間も立てこもった後の場面から始まる（`siege.json` の `startHour`）。窓越しに相手が見えるのは、もう何時間も続いている当たり前のことで、それだけでは誰も撃たない。

1. **膠着（案 1）**: 開始時は膠着状態。膠着中は、**屋内と屋外をまたぐ視線**では新たな交戦（発見から交戦への移行、警告への応答、敵対視）を始めない。次のどれかで膠着が破れ、以後は従来どおり:
   - 誰かが撃つ（`shotFired`。交渉が「発砲」で終わった場合も含む）
   - ドア破り・C2・閃光弾・催涙ガス・ブービートラップの起爆
   - 突入側（SWAT モード: プレイヤーと隊員、容疑者モード: 敵 SWAT）が建物に踏み込む
2. **窓際から身を引く（案 2）**: 膠着中に窓越しに SWAT を見た容疑者や、窓越しに呼びかけられた容疑者は、撃たずに相手を睨んだまま窓から `shyRetreatM` 下がり、`shyHoldSec` 秒は巡回をやめる。6 時間の籠城で「窓際に立てば外の狙撃手に撃たれる」と学んでいる、という振る舞い。
3. **開始位置の保証（案 3）**: 膠着は「突入側は屋外から、容疑者は屋内から始まる」ことを前提に効く。全生成器の開始位置がこの前提を満たすことを E2E テストで保証する（SWAT の待機位置を窓の視線から外す必要は無くなった）。

先に撃つのは自由。膠着の値打ちは、「誰が先に撃ったか」に意味が生まれることにある（SWAT モードなら RoE、容疑者モードなら即突入の口実）。

## 実装

| 役割 | 場所 |
|---|---|
| 膠着の判定と破れる条件 | `src/rules/Standoff.ts`（`Standoff`, `isIndoorPoint`） |
| AI 側の見え方（`StandoffView`）と、身を引く動き（`StandoffShy`） | `src/ai/shared/Standoff.ts` |
| 設定 | `public/data/siege.json` の `standoff`（`enabled`, `shyRetreatM`, `shyHoldSec`）、検証は `DataLoader.validateSiege` |
| SWAT モードの容疑者 | `EnemySuspect.onSpotted` / `onWarned` / `updateBarricaded` |
| 容疑者モードの仲間 | `Accomplice.onSpotted` / `onWarned` / `updateBarricaded` |
| 容疑者モードの敵 SWAT | `SwatHunter.sense`（発見・敵対視の手前で止める） |
| 接続・突入判定・字幕 | `App`（`assaultPositions`、`standoffBroken` イベントで字幕） |

- 屋内判定: `outdoor` でない部屋の XZ 範囲内で、床から −0.3〜+2.9m の高さにある点。どの部屋にも入らない点は屋外。
- SWAT モードの隊員は、容疑者が `ENGAGE` になるまで撃たない（`squad.json` の `hostileStates`）。容疑者が膠着中に交戦へ移らないので、隊員側に追加の判定は要らない。隊員やプレイヤーの窓越しの警告は、容疑者の `onWarned` 側で無視する（`warned` にもならない）。
- 膠着が破れたら `standoffBroken { reason }` を 1 回だけ発行する。

## テスト

- `tests/unit/standoff.test.ts`: 設定の検証、屋内判定、爆発物などで破れること。
- `tests/e2e/standoff.test.ts`: 窓越しの容疑者が撃たずに身を引く、窓越しの警告を無視する、発砲・進入で破れて従来の交戦に戻る、敵 SWAT が窓越しに銃を向けられても敵対視しない、全生成器の開始位置が前提を満たす。
