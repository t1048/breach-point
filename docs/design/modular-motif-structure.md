# モジュラー建物 × モチーフ構造強化 プログラム設計書

- 作成日: 2026-12-05
- 区分: 設計のみ（本書の作成時点では `src/`・`public/` は変更していない）。実装は §7.4 の 3 ステップ（P1 / P2 / P3）に分け、1 ステップ = 1 ワーカーで順に進める。
- 前提文書: [atrium-and-modular-variety.md](./atrium-and-modular-variety.md)（§0 の生成パイプライン・検証制約 V-1〜V-10・共通ルール R-1〜R-10 は本書でも有効）、[motif-visual-overhaul.md](./motif-visual-overhaul.md)（パレット・材質の契約）。
- 計測ハーネス: `tests/unit/helpers/modularMetrics.ts`（指標 M1〜M13）と `tests/unit/modularMetrics.baseline.test.ts`（ベースライン表の出力と不変条件の assert）。§10 の受け入れ表はこのハーネスの値で判定する。

---

## 1. 目的と範囲

**目的**: モチーフ（病院・銀行・クラブハウス等）が「部屋名と材質の着せ替え」にとどまり、同じシードでは住宅とほぼ同じ間取り・階数になっている状態を改める。モチーフごとに階数構成・部屋名の多様さ・目玉家具・専用モジュール・階段と吹き抜けの見通しが変わるようにする。

**含むもの**（ディレクター改善計画の 10 項目）

| ID | 内容 | ステップ |
|---|---|---|
| 1-1 | モチーフ別 `profileWeight`（階数構成の偏り） | P1 |
| 1-2 | `roomNames[role]` を候補配列化し、シード決定論で割り当て（大マップの同名連番を減らす） | P1 |
| 1-3 | メインホールの目玉家具を汎用家具より先に予約配置 | P1 |
| 1-4 | 正面アプローチ（屋外）にモチーフ固有の小道具 | P1 |
| 2-1 | 生成器 JSON のモジュール定義に `allowedMotifs?: MotifId[]` | P2 |
| 2-2 | 病院の「病棟ウイング」モジュール（廊下 + 病室 3〜5、既存の櫛形分割＋中廊下両側分割 2-2b を実装） | P2 |
| 2-3 | クラブハウスのメインホールにミニステージ（歩ける段床 + 小道具） | P2 |
| 3-1 | 階段幅の拡大（house 1.45m、embassy 1.90m、compact は 1.00m 据え置き） | P3 |
| 3-2 | 施設モチーフ・大ホール隣接時の開放階段（腰壁 + 見通し開口） | P3 |
| 3-3 | 2 層吹き抜け室（generator `doubleHeight`）の 2F 側をバルコニー化（腰壁 + 見通し） | P3 |

**含まないもの**: 新しい `ModuleCategory`（V-9。閉じた 10 種のまま）、専用生成器（機内・スーパー・貨物船）の変更、AI の経路探索アルゴリズムの変更、新テクスチャ、新しい npm 依存。両開き 2 列の病棟（中廊下型 2-2b）は P2 で実装必須とするが、M1 の two-sided 目標値はベストエフォート（受け入れブロック対象外）とする。

---

## 2. データ構造と保存

保存（`localStorage`）への変更はない。すべて生成時の決定論的データ。

### 2.1 `src/world/Motif.ts`

```ts
// 変更前: roomNames: Record<RoomRole, string>;
roomNames: Record<RoomRole, string | readonly [string, ...string[]]>; // 配列の先頭 = 従来名（必ず残す。§4 NAME-1）
profileWeight: Record<string, number>;                     // 既存フィールド。値を入れる（現状は全モチーフ {}）

/** 開放階段（3-2）の対象モチーフ。定数の置き場はここ 1 か所 */
export const OPEN_STAIR_MOTIFS: ReadonlySet<MotifId>;      // hospital, embassy, bank, clubhouse, office, datacenter, museum, biolab
/** 部屋名割り当て用の乱数ストリーム XOR（generator の他ストリームと衝突しない値） */
const ROOM_NAME_SEED_XOR = 0x2f6b1c3d;
export function roomNameCandidates(motif: MotifDef, role: RoomRole): readonly string[];
```

`profileWeight` の確定値（ディレクター承認済み。キーは各テンプレートの `storyProfiles[].id` = `flat / two_story / basement / three_level`。未記載キーは 1。本表 1 か所に集約し、実装は `Motif.ts` の各モチーフ定義へ転記する）:

| モチーフ | flat | two_story | basement | three_level | 狙い |
|---|---|---|---|---|---|
| warehouse | 3.0 | 0.35 | 0.6 | 0.25 | 平屋の大空間 |
| diner | 3.0 | 0.5 | 0.5 | 0.2 | 平屋の路面店 |
| bank | 0.6 | 0.8 | 2.2 | 1.6 | 地下金庫 |
| datacenter | 0.5 | 0.6 | 2.4 | 1.4 | 地下機械室 |
| hospital | 0.35 | 1.6 | 0.8 | 2.0 | 2〜3 層 |
| office | 0.35 | 1.8 | 0.6 | 1.8 | 2〜3 層 |
| embassy | 0.4 | 1.5 | 1.0 | 1.8 | 2〜3 層 |
| その他（residence / japanese_house / clubhouse / motel / museum / biolab） | — | — | — | — | `{}` のまま |

注: `house_compact.json` の `three_level` は素の重みが 0 なので、倍率を掛けても 0 のまま（小マップの病院は「2 階建て寄り」までしか偏らない）。これは仕様。

部屋名候補（P1 で入れる最小セット。各配列の先頭は従来名。英訳は §2.4）:

| モチーフ | role | 候補（先頭 = 従来名） |
|---|---|---|
| hospital | work | ナースステーション, 診察室, 検査室, 薬局, 医局, カンファレンス室 |
| hospital | private | 病室, 個室病室, 4床病室, 回復室 |
| hospital | service | 器材庫, リネン庫, 配膳室 |
| hospital | secure | 薬品庫, 麻薬保管庫 |
| embassy | work | 外交会議室, 政務部, 経済部, 広報文化部, 総務部, 査証審査室 |
| embassy | private | 大使執務室, 公使室, 参事官室 |
| embassy | secure | 機密保管庫, 公文書庫 |
| office | work | 執務室, 営業部, 企画部, 開発室, 経理部 |
| office | social | ミーティング, 会議室, 応接室 |
| bank | work | 窓口, 融資相談室, 渉外課, 為替課 |
| bank | service | 後方事務, 現金精査室, 書庫 |
| datacenter / biolab / museum / clubhouse / warehouse / diner / motel / 全モチーフの `circ` | 重複が多い role（M10 のモチーフ別最悪例で特定）に 2〜4 候補 | 実装時に M10 のモチーフ別 `worstName` を出力して上位 role に追加（`circ`（廊下）は現状候補なしのため最悪重複になりやすい。ベースライン compact 最悪は `廊下 / japanese_house`）。先頭は従来名 |

### 2.2 `src/core/types.ts`（P2）

```ts
export interface ArchitecturalModuleDef {
  // ...既存
  /** このモジュールを選出してよいモチーフ。省略 = 全モチーフ。DataLoader が検証 */
  allowedMotifs?: readonly MotifId[];
  /** subRooms の分割様式。省略 = 'comb'（既存の櫛形）。'double_loaded' は 2-2b（P2 必須実装） */
  subRoomLayout?: 'comb' | 'double_loaded';
}
```

### 2.3 生成器 JSON（P2 / P3）

- `house.json`・`embassy.json`（任意で `house_compact.json`）に病棟モジュール `bed_ward` を追加（§3.2）。
- `house.json` の `stairCore.flightWidth` 1.05 → **1.45**、`embassy.json` 1.40 → **1.90**（P3。ディレクター確定値）。`house_compact.json` は **1.00** のまま。
- モジュール総数は追加後も 32 件以下（現状 compact 17 / house 22 / embassy 23）。

### 2.4 英訳（`src/core/i18n.ts`）

部屋名は日本語のまま `RoomDef.name` に入り、英語表示は `tRoomName()` が `ROOM_NAME_EN` 表で引く（`Minimap.ts:522`・`CommandMenu.ts:848`）。**生成時に `t(ja, en)` で名前を作らない**（`buildReconciledSummary` の正規表現や MotifScenes が日本語名で照合しているため）。新しい部屋名・ホール名はすべて `ROOM_NAME_EN` に追加する。

---

## 3. 公開インターフェース（変更点）

### 3.1 P1

| 関数 | 変更 | 呼び出し元・頻度 |
|---|---|---|
| `roomNameCandidates(motif, role)`（新規, Motif.ts） | 文字列なら `[s]`、配列ならそのまま返す | `dressWithMotif`・テスト。生成時 1 回/室 |
| `dressWithMotif(map, seed, motifId?)` | 役割ごとに室を `map.rooms` 順でまとめ、`rng = new Rng((normalizeSeed(seed) ^ ROOM_NAME_SEED_XOR) >>> 0)` で**先頭以外の候補をシャッフル**し、i 番目の室に `i === 0 ? cand[0] : rest[(i-1) % rest.length]` を割り当てる（rest が空なら cand[0]）。役割の走査順は `RoomRole` の固定列。屋上テラスの上書き・同名連番付けは従来どおり | `generator/index.ts:402`。生成時 1 回 |
| `withMotifBias(tpl, motif)` | 既存のまま（`profileWeight` の値が入るだけ）。`Motif.ts:196` の「階数プロファイルは変えない」コメントを削除・更新 | `ModularGenerator.ts:1602` |
| `applyMotifScenes(map)`（MotifScenes.ts） | (a) ホール決定直後に `placeHallSignature(...)` を追加（§3.1.1）。(b) 正面アプローチ用 `placeApproachProps(...)` を追加（§3.1.2）。既存の乱数ストリーム `seed ^ 0x51e11e` を使ってよい（消費順は変わる。§4 DET-2） | `generator/index.ts:402` |
| `buildReconciledSummary`（generator/index.ts） | 部屋名の正規表現を候補名も拾う形に更新（例 `/病室/` は候補「個室病室」「4床病室」も含むので不変、`/ナースステーション/` は `/ナースステーション|診察室|検査室/` 等）。**ゾーン名の文言は籠城終盤の前提を崩さない**（§4 INV-W） | `reconcileBriefingSummary` |

#### 3.1.1 目玉家具の予約（1-3）

`applyMotifScenes` の `const hall = pickHall(...)` の直後、`placeColumns` より前に実行する（列柱が壁際の候補位置を先に塞ぐのを防ぐ）。

| モチーフ | 予約する prop（記載したものをすべて順に予約する） | 失敗時 |
|---|---|---|
| clubhouse | `piano`(1.45×0.7×1.28, wall) と `bar`(2.3×0.7×1.05, wall) の**両方**を順に予約（二者択一ではない。M4 は両方を要求） | 各 prop を幅 0.8 倍に縮めて 1 回再試行 → 従来どおり他室へ（`placeFallback`） |
| bank | `teller_line`（n = 4→2 の順、既存ループをここへ移動） | 既存の `teller` を他室へ |
| diner | `order_counter`（レジ兼注文台）と `booth_seat` × 2 の**両方**を順に予約 | 既存 `placeFallback` |
| hospital | `reception_desk`（受付）→ 既存 `nurse_station` | 既存のまま |

- 既存の `pool_table`（クラブハウス）・`placeRowsInRooms`（各モチーフの列家具）・`ROOM_PROPS` ループは**予約の後**に回す。
- 予約に使う `limit` は既存表の値（piano 1・bar 1・teller_line 1・order_counter 1・reception_desk 1）。ホールに置けた場合、従来の他室配置ループは上限に達しているので二重配置にならない。

#### 3.1.2 正面アプローチ小道具（1-4）

- 対象室: `r.outdoor && roleOf(r.id) === 'approach'`（`front_approach`）。現行の `ROOM_PROPS` ループは屋外室を大半のモチーフで飛ばすため、専用関数で扱う。
- 表 `APPROACH_PROPS: Partial<Record<MotifId, Spec[]>>`（MotifScenes.ts 内 1 か所）。テンプレート `site.approachFurniture` 由来（`car / suv / patrol_car / planter / bench / barrier`）は M13 のモチーフ固有集計から除外されるため、重複しない prop を選ぶ:
  - hospital = 救急車止めの `bollard`×2・`waiting_bench`
  - bank = `atm_kiosk`（外壁背付け）・`bollard`×2
  - clubhouse = `valet_stand`×2・`sign_board`（`planter` はテンプレート共通のため使わない）
  - diner = 屋外 `table`×2・`sign_board`
  - datacenter = `generator_unit`・`bollard`×2
  - warehouse = `pallet`・`drums`
  - office = `bollard`×2・`waiting_bench`
  - embassy = `flagpole`（細柱例外）・`bollard`×2
  - museum = `pedestal`×2・`waiting_bench`
  - motel = `vending_machine`（外壁背付け）・`ice_machine`（外壁背付け）・`bollard`
  - 新規 prop は `Scenery.ts`（`SCENERY_PROPS` とビルダー）に簡易ビルダーを足す（無くても箱描画で壊れない。R-7）。
- 配置は `pushProp`→`blocked` を通す（スポーン 1.7m・味方 0.9m・扉 keep・階段 keep を既に守る）。
- 追加の禁止帯: **突入レーン** = プレイヤースポーンからアプローチ室境界上の**すべての屋外扉**（正面扉を含む全 `DoorDef`）までの各線分 ±1.25m。ハーネス M13 の `assaultLaneViolations === 0` で縛る。
- 高さ上限: 原則 1.2m 以下。ただし、(1) 幅・奥行 ≤ 0.2m の細い柱（`flagpole` 等）、および (2) 建物外壁に背付け（`place: 'wall'` かつ建物外壁面）する自販機・ATM 類（`vending_machine` / `ice_machine` / `atm_kiosk`、高さ ≤ 2.0m）は例外とする。

### 3.2 P2

| 関数・箇所 | 変更 |
|---|---|
| `validateModularTemplate`（DataLoader.ts） | `allowedMotifs` の検証（§8 の表）。V-6（entry・stair_core・非 1F 一般室の存在）を **`allowedMotifs` を持たないモジュールだけで**再判定する |
| `withMotifBias(tpl, motif)` | `allowedMotifs` を持ち、かつ `motif.id` を含まないモジュールは **`weight: 0` かつ `allowedLevels: []`** にした複製を返す（要素数は不変 = `motif.test.ts:92` の契約維持）。`allowedLevels: []` にする理由: `GraphPlanner.pickDef` は正重み候補が無いと重み 0 を含めて `rng.pick` する（`GraphPlanner.ts:280-283`、手順 4 の `cands` 空時フォールバック `:317`）ため、重み 0 だけでは混入を防げない。`levelAllowed` は全手順で使われているので、空配列で確実に除外できる |
| `buildSafeMinimalModularLayout`（ModularGenerator.ts） | 冒頭で `tpl = { ...tpl, modules: tpl.modules.filter((m) => !m.allowedMotifs) }` とし、最小構成からモチーフ専用モジュールを外す。既存モジュールに `allowedMotifs` は無いので**最小構成の出力は変更前と同一**（verifyFallbackFeasibility の結果も同一） |
| `SpatialSolver.ts`（2-2b 必須） | `subRoomLayout === 'double_loaded'` のとき、ハブを中央帯にして他サブ室を両側 2 列に交互配分する `doubleLoadedSplits` を先に試し、不成立なら既存 `combSplits` に落とす。乱数は既存の `rng.shuffle` 呼び出し回数を変えないよう、`doubleLoadedSplits` は `combSplits` が並べた `others` 順を再利用して乱数を使わない（M1 two-sided 閾値はベストエフォート・受け入れブロック対象外） |
| `applyMotifScenes` | 病棟の家具（下記）と、クラブハウスのステージ（下記）を追加。`stageRects` を保持し、`blocked()` が床面付近の箱とステージ（+0.3m）の重なりを拒否するようにする |
| `WorldBuilder.ts` | `buildFloorSlabs` で、高さ ≤ 0.5m かつ底面が室の `floorY` と一致する床箱（ステージ段床）は全面 `topMat` で描き、`roomUnderSlab` による地下天井マテリアル適用・天井底面プレーン生成を行わない（地下室付きクラブハウスでの側面マテリアル誤適用を防ぐ） |
| `Scenery.ts` | 新規 prop `mic_stand`・`speaker`（2-3）、必要なら 1-4 の新規 prop |

**病棟モジュール `bed_ward`**（house.json / embassy.json。compact は任意）:

```jsonc
{ "id": "bed_ward", "name": "病棟", "category": "wing_private", "allowedLevels": [0, 1],
  "minCount": 0, "maxCount": 2 /* embassy は 3 */, "weight": 2.0 /* embassy 2.4 */,
  "width": { "min": 13, "max": 16 } /* embassy 14〜18 */, "depth": { "min": 7.5, "max": 9 } /* embassy 9〜11 */,
  "exteriorRequirement": "interior_ok", "roofStyle": "stackable", "doubleHeightChance": 0,
  "private": false, "spawnWeight": 2, "furniture": [], "allowedMotifs": ["hospital"],
  "subRoomLayout": "double_loaded",
  "subRooms": [
    { "id": "corridor", "name": "病棟廊下", "shareWeight": 0.34, "minSide": 2.25, "private": false, "connectStyle": "arch", "spawnWeight": 0.4, "furniture": [] },
    { "id": "bed_a", "name": "病室", "shareWeight": 0.165, "minSide": 3.25, "private": true, "connectStyle": "door", "spawnWeight": 1.6, "furniture": [] },
    { "id": "bed_b", ... }, { "id": "bed_c", ... }, { "id": "bed_d", ... }   // house は最大 4 室（5×3.25=16.25 > 16 のため）。embassy は最大 5 室（subRooms 上限 6 = 廊下 + 5）
  ] }
```

- 室 ID と `roleOf`: 廊下 `bed_ward_1F_0_corridor` は `corridor` を含むので circ（`roleOf` は circ 判定が private 判定より先）。病室 `bed_ward_1F_0_bed_a` は `bed` で private。分割が不成立で 1 室のまま残った場合も `bed_ward` の `bed` で private（大部屋の病室になる）。`Motif.ts` の正規表現は変えない（R-10）。
- 病室サブ室を `private: true` にすると、外部辺は非 private の廊下ハブにしか付かない（`SpatialSolver.ts:856-860`）ので、「病棟の入口 → 廊下 → 各病室」の動線になる。
- 寸法根拠:
  - 櫛形分割（`SpatialSolver.ts:1615-1680`）でハブ奥行 = `clamp(Dp × 0.34, hubMin, Dp − 3.25)`。Dp = 8 なら廊下 2.75m・病室奥行 5.25m、L = 13 で病室 4 室 × 3.25m。house は幅上限 16m のため 5 室（16.25m）は収まらないので最大 4 室とする。
  - 両側中廊下分割（2-2b）は両側病室＋中廊下で奥行 ≥ `3.25 × 2 + 2.25 = 8.75m` を要し、さらに中央ハブがモジュールの短辺にしか接しないため tree-edge 接続（`SpatialSolver.ts:881-883`）が不成立になりやすい。そのため embassy の `bed_ward` 奥行は **9〜11m** とし、house（7.5〜9m）での不成立時は `combSplits` にフォールバックする。
- 病院の袋小路廊下置換（注記）: `hospital` に限り、`SpatialSolver.pickCorridorReplacement` で優先プールが空のとき `bed_ward` が選ばれ、分割なしの細長い単室「病室」になる場合がある。これは許容とする（必要なら `subRooms` を持つモジュールを置換候補から除外してもよい）。
- MotifScenes の病棟家具: `bed_ward` を含む private 室に `hbed`・`curtain`・`ivstand`、廊下に `bench`・`medcab`。病院のときだけ `limit` を `hbed 14 / curtain 14 / ivstand 10` に上げる。
- 一般化: 同じ仕組みで `vault_suite`（bank, basement_utility: 金庫前室ハブ + 金庫 + 貸金庫室）、`server_hall`（datacenter, study_office: コールドアイル ハブ + ラック室）を足せる。P2 では任意（受け入れ必須ではない）。

**クラブハウスのミニステージ（2-3）**: `applyMotifScenes` で目玉家具予約の直後に `placeStage(hall)`。

| 項目 | 値・規則 |
|---|---|
| 条件 | motif = clubhouse、ホールの短辺 ≥ 6.0m かつ面積 ≥ 40m²、ホールの floorY が 0 付近 |
| 表現 | `map.floors` に床箱（`kind: floor` = 歩行支持面）。高さ **STAGE_H = 0.36m**（`Walk.ts` の `STEP_HEIGHT = 0.45` 未満で AI・プレイヤーともに乗り上げ可能: `SquadRoute.ts:24`＋`probeGround`。`carveAtrium` は上階床から 0.35m 以内しか触らないため無影響: `MotifScenes.ts:915`）。奥行 2.0〜2.5m、幅 3.5〜5.0m かつ壁長の 60% 以下、背面は扉の無い壁に接する |
| 段 | 正面または側面に 2 段（上面 0.12 / 0.24、各奥行 0.3、幅 1.2）の床箱。段なしでも乗れるが見た目の手掛かりとして置く |
| 禁止・重複防止 | `applyMotifScenes` 内に `stageRects` を持ち、`blocked()` は `y ≈ floorY` の箱が `stageRect (+0.3m)` と重なれば拒否する（後続の `ROOM_PROPS`・`placeFallback`・filler がステージに埋まるのを防ぐ）。扉 keep（`doorKeepRect`）・`buildOpeningKeepOuts`・`stairKeepRect` と非重複。人物判定は `blocked()` の中心距離チェックに頼らず、**ステージ矩形 +0.4m の点包含**で `playerSpawn / allies / entities` を別途検査し、含まれる場合はステージを置かない |
| 小道具 | ステージ上（`y = floorY + STAGE_H`）に置く専用 push 関数を使い（既存の `pushProp` は `y = room.floorY` 固定のため不可）、`piano`（予約済みならステージ上へ置き直さない。予約に失敗していればここで試す）・`mic_stand`(0.3×0.3×1.5)・`speaker`(0.6×0.5×1.1)×2 を置く。客席側に `table`×2〜3（center） |
| 材質・描画・ミニマップ | 床箱の `material` は `wood`（`dressWithMotif` と `retile(hall)` はいずれも `placeStage` より先に走るため上書きされない）。`WorldBuilder.buildFloorSlabs` で高さ ≤ 0.5m・底面 = 室 `floorY` の床箱は全面 `topMat`・ceiling-under なしとする。ミニマップは `floors` 箱を描画しない仕様のためステージはミニマップに出ない（受容済み） |

### 3.3 P3

| 関数・箇所 | 変更 |
|---|---|
| `validateModularTemplate` | `stairCore.flightWidth` の上限 2 → **2.4** |
| `house.json`・`embassy.json` | `stairCore.flightWidth` を §2.3 の確定値（1.45 / 1.90）へ。必要なら `stairs` モジュールの `width/depth` 範囲を新しい `outerW/outerD` が収まるよう広げる（`computeStairCoreGeometry` の結果で確認） |
| `computeStairCoreGeometry`（GraphPlanner.ts） | 式は変更不要（`flightWidth` から `outerW` を出す）。幅拡大で `outerW` が `snap` 境界を越えることを確認するだけ |
| `compileLayout`（ModularGenerator.ts）: 共通制約 | **フォールバック除外（MF-2）**: `opts.fallback || opts.bare` のときは 3-2・3-3 の開口追加を行わない（`verifyFallbackFeasibility` は `motifId: 'residence'` で検証しているため）。**出力先（N4）**: 3-2・3-3 で追加する開口は壁生成用の `ops` のみに追加し、`layout.openings`・`meta.openings`・`WindowDef` には入れない（扉・アーチ扱い・実窓扱い・部屋グラフ変質を防ぐ）。**家具 keep-out（S1）**: 追加した各開口について `grid.addKeepOut(openingStrip(op, w/2 + minMargin, -keepOutDepth, keepOutDepth), fy(lv))` を登録する |
| `compileLayout`: 開放階段 3-2 | 壁生成（`:472-483`）の前に、各階 lv の階段コア室 c について、同階の屋内・非コア・カテゴリ ∈ `{corridor, living_hub, entry}` の室 o と共有辺 sh を持つものを列挙する（このカテゴリ絞り込みは「施設モチーフ」「隣室 ≥ 40m²」の**両分岐に適用**する。なお `pickHall`（`MotifScenes.ts:637`）はカテゴリ非依存のため対象外カテゴリのホールはスキップされうる）。`ctx.motifId ∈ OPEN_STAIR_MOTIFS` または `o` の面積 ≥ 40m² のとき、候補区間は **`coreEdgeIntervals(core.rect, core.doorBlocked.filter(b => b.level === lv).map(b => b.rect), sh, depth)`（`SpatialSolver.ts:401`、`depth` は SpatialSolver が扉候補に使う値と同じ）の結果と共有辺 `sh` の積**に限る（これで段・穴・仕切り・踊り場口に面する壁区間を除外し、段途中から隣室へ転落するのを防ぐ: §4 NAV-1b）。その上で既存開口（扉・アーチ・窓）から `door.margin + t/2 + OPENING_SIDE_PAD` 以上離れた最長の空き区間を取り、幅 = `min(区間長 − 2·(t + 0.3), 4.0)`、**1.6m 未満なら置かない**（ハーネス M5 の 1.5m 判定と 0.1m サンプリング境界の安全マージン）。中心は区間中央（乱数を使わない）。`Opening` に `window: { sill: tpl.parapetHeight, height: clear − parapetHeight − 0.25 }` を付けて `ops` に足す（`buildWalls` が腰壁片と垂れ壁片に分ける: `Layout.ts:346-360`） |
| `compileLayout`: 吹き抜けバルコニー 3-3 | `lv = 1` の壁生成前に、`voidRects` の各 v と 2F 屋内室 o の共有辺 sh について、`[sh.lo + t + 0.3, sh.hi − t − 0.3]` から既存の `lv = 1` 開口を `door.margin + t/2 + OPENING_SIDE_PAD` の余白付きで除いた区間ごとに、残る壁片が `MIN_WALL_PIECE` 以上かつ開口幅が **1.0m 以上**のものだけ、同じ `window`（`sill = parapetHeight`）付き `Opening` を `ops` に足す。外周側の辺は従来どおり全高壁 |
| `MotifScenes.ts` | `hasBackingWall`（`:475-490`）で高さ **1.5m 未満**の壁片（腰壁）を背面壁と見なさない（背の高い壁付け家具が開口を塞ぐのを防ぐ: S1）。手すりの見た目が要る場合は `WindowDef` を使わず、`carveAtrium` と同じ cover `prop: 'rail'`（`MotifScenes.ts:965`）を使う（`WindowDef` に `rail` を足す案は、WorldBuilder のガラス・Fortify のバリケード・SWAT 窓戦術・Decals・BreakerPanel が実窓扱いするため不採用: S2）。任意で、開放階段が吹き抜けホールに面するとき `carveOneAtrium` の候補順でそのホールを優先してもよい |

**腰壁開口の視認・アーチ・ミニマップ挙動（N2）**:
- 視認（`hasLineOfSight`、`Flashbang.ts:52`）は 3D 線分 vs 箱判定のため、AI・プレイヤーともに腰壁開口越しに室内窓と同じく視線が通る。
- `archOpenings.ts:98` は `max.y > floor + 0.3` の箱を壁と数えるため、腰壁（1.05m）を誤ってアーチ扱いせず、Fortify やミニマップのアーチ表示は壊れない。
- ミニマップは腰壁を通常の壁として描画する（受容済み）。

---

## 4. 不変条件・性質

| ID | 性質 | 縛る検査（§9） |
|---|---|---|
| DET-1 | 同じ (テンプレート, シード, モチーフ) から同じマップ。`Math.random`・時刻を使わない。新しい乱数は既存ストリームから派生した**専用ストリーム**（`ROOM_NAME_SEED_XOR` 等）か、乱数を使わない決定規則で取る | T-DET |
| DET-2 | 同一版内の決定性を保証。P1 の順序変更や P3 の keep-out 追加により下流の乱数消費順は変わりうる（§12 R1 で受容済み） | T-DET |
| FB-1 | フォールバック契約: `verifyFallbackFeasibility` は元テンプレートで、重み > 0 の全プロファイルについて成立し続ける。`buildSafeMinimalModularLayout` はモチーフ専用モジュールを使わない。3-2・3-3 の開口追加は `opts.fallback || opts.bare` のとき行わない | 既存 DataLoader 系テスト, T-FB |
| FB-2 | `profileWeight` は 0 < 倍率 ≤ 5。素の重み 0 のプロファイルを有効化しない（積なので自動的に成立）。全モチーフで重み > 0 のプロファイルが 1 つ以上残る | T-PW |
| CAP-1 | モジュール定義数 ≤ 32（V-1）、計画モジュール数 ≤ `MAX_PLANNED_MODULES = 32`（`GraphPlanner.ts:33`） | DataLoader |
| CAT-1 | `ModuleCategory` は閉じた 10 種（V-9）。病棟は `wing_private`、ステージはモジュールではなく MotifScenes の床箱 | DataLoader |
| MOT-1 | `allowedMotifs` を持つモジュールは、許可外モチーフのマップに 1 室も出ない | ハーネス M7 `violations === 0`（ベースラインで既に assert） |
| MOT-2 | `allowedMotifs` を持つモジュールは `minCount === 0`、category ∉ {entry, stair_core}、`fallbackModuleId` ではない | DataLoader |
| PAL-1 | パレット・材質の規則（motif-visual-overhaul.md §3.1）を変えない。新しい床箱・prop は既存テクスチャ名だけを使う | レビュー |
| NAV-1 | 階段コア境界と 2 層吹き抜けの 2F 側境界に、扉・アーチ以外で階床基準の膝高（0.3〜0.9m）まで抜けた区間が無い（転落・すり抜け防止） | ハーネス `stairs.unguardedLength === 0`・`doubleHeight.unguardedLength === 0`（ベースラインで既に assert） |
| NAV-1b | コア境界のうち室内側 0.6m 帯が flight の平面と交わる区間では、その位置の段上面 `h(s)` に対して `[h+0.3, h+0.9]` を壁が覆う（段途中から隣室への転落・すり抜け防止） | ハーネス `stairs.flightSideUnguardedLength === 0`（ベースラインで既に assert） |
| NAV-2 | ステージ上面は `STEP_HEIGHT` 未満（0.36m）。ステージは扉・開口・階段の保護矩形、スポーン、人物（矩形 +0.4m 点包含）と重ならない | T-STAGE |
| NAV-3 | MotifScenes は生成済みの壁・扉・スポーンを動かさない（S-1）。追加するのは covers / floors だけ | レビュー |
| NAME-1 | 部屋名候補の先頭は従来名。**`dressWithMotif` の出力において**、役割が 1 室でもあれば従来名が必ず 1 回は出る（後続の `applyMotifScenes` がホールやトイレを改名するため最終マップでは消える場合があり、`buildReconciledSummary` の正規表現はそれも許容する） | T-NAME |
| NAME-2 | すべての部屋名候補・新ホール名に `ROOM_NAME_EN` の英訳がある（`tRoomName(name) !== name`） | T-NAME（既存 `dinerDatacenterMotifs.test.ts:127` 等を配列対応に直す） |
| INV-W | 新しい部屋名・要約文・家具の文言は「通報から約 1 時間・包囲済み・交渉の直前」の前提（AGENTS.md）と矛盾しない（例:「受付開始」「開店準備中」のような序盤・平常時を思わせる語を使わない） | レビュー |

---

## 5. 境界条件の表

| 入力 | 期待動作 |
|---|---|
| `roomNames[role]` が文字列 | 従来と同じ（候補 1 個） |
| 候補配列が空 | DataLoader 対象外（コード定数）なので**型で禁止**: `readonly [string, ...string[]]` を使う |
| 役割の室数 > 候補数 | 候補を巡回して割り当て、残る重複は従来の連番付け（`名前2`）で区別 |
| `profileWeight` に存在しないプロファイル ID | 無視（`?? 1`） |
| `allowedMotifs: []` | DataLoader で拒否（1 件以上必須） |
| `allowedMotifs` に未知 ID・専用モチーフ（air_force_one / supermarket / cargo_ship）・重複 | DataLoader で拒否 |
| モチーフ専用モジュールしか非 1F 一般室が無い階がある | DataLoader で拒否（V-6 を汎用モジュールだけで再判定） |
| 病棟の分割が全候補で不成立 | 1 室の `bed_ward`（private 役割の大部屋）として残る。生成は失敗しない |
| ホールが小さい・扉が多くステージが置けない | ステージなし（M3 の分母には入る）。生成は失敗しない |
| 開放階段の空き区間 < 1.6m | 開口なし（従来の全高壁） |
| 吹き抜け v と 2F 室の共有辺が `2(t + 0.3) + 1.0` 未満、または残る壁片 < `MIN_WALL_PIECE` | 開口なし |
| `flightWidth` 拡大で最小構成が不成立 | DataLoader が `FallbackInfeasibleError` を出す → P3 の停止条件（§12） |

---

## 6. 時間・予算の意味論

- 生成 1 回あたりの追加計算は、室数を n として部屋名割り当て O(n)、開口探索 O(n²)（既存の窓口探索と同オーダー）、ステージ探索は定数回の候補試行。実測時間の上限は保証しない。
- ハーネスは 12 シード × 全サイズ × ステージ表のモチーフ（計 360 枚）で約 6 秒（本書作成時の実測）。受け入れ判定は `seeds: 24`（約 12 秒）で行うことを推奨する（12 シードでは割合指標の標本誤差が ±15% 程度ある）。

---

## 7. 既存コードとの接続

### 7.1 変更しないもの

`GraphPlanner` の選出手順・乱数消費、`SpatialSolver` の配置スコア（2-2b を除く）、`carveOneAtrium` のアルゴリズム、`storyProfiles` の素の重み、扉寸法、`fallbackModuleId`、AI の経路探索（`SquadRoute.ts`）、`Walk.ts` の定数。

### 7.2 既存テストへの影響（期待値変更の有無）

| テスト | 影響 | 対応 |
|---|---|---|
| `dinerDatacenterMotifs.test.ts:127-128`、`motelMuseumBiolabMotifs.test.ts:154` | `Object.values(roomNames)` が配列を含むようになる | P1 で `flat()` して各候補を `tRoomName` に通す形へ直す（期待の意味は不変） |
| `motif.test.ts:76-94` | `withMotifBias` の要素数・寸法不変は維持 | 変更なし。P2 で「許可外モジュールの重み 0・階 空」を足す |
| `scenery.test.ts`（代表プロップ・手すり・ホール名） | 1-1 で一部モチーフの 2 階率が下がる（warehouse / diner）。手すりの存在検査が特定モチーフに依存していれば影響 | P1 で該当シード範囲・モチーフを確認し、必要なら探索範囲を広げる（期待の意味は変えない） |
| `stairRealism.test.ts`・`squadStairs.test.ts`・`playerStairSide.test.ts` | 3-1 で階段幅が変わる | P3 で実行し、幅に依存する期待値だけ根拠付きで更新 |
| `archOpenings.test.ts`・`wallSlabCoplanar.test.ts`・`doorOpeningCollision.test.ts` | 3-2 / 3-3 で壁片が増える | P3 で実行。腰壁片・垂れ壁片が既存の壁片規則（同一平面・扉の当たり）を満たすことを確認 |
| `modularMetrics.baseline.test.ts` | 値は変わるが assert は健全性と不変条件のみ | 変更不要。各ステップで改善の閾値テストを別ファイル（§9）で追加 |

### 7.3 ファイル持ち分

| ステップ | 変更してよいファイル | 読むだけ |
|---|---|---|
| P1 | `src/world/Motif.ts`, `src/world/MotifScenes.ts`, `src/world/Scenery.ts`, `src/core/i18n.ts`, `src/world/generator/index.ts`（要約文の正規表現のみ）, `tests/unit/*`（新規 `modularMotifP1.test.ts` と §7.2 の既存修正） | `generator/*`（index.ts 以外）, `DataLoader.ts`, `types.ts`, JSON |
| P2 | `src/core/types.ts`, `src/core/DataLoader.ts`, `src/world/Motif.ts`（`withMotifBias` のみ）, `src/world/generator/ModularGenerator.ts`（`buildSafeMinimalModularLayout` 冒頭のみ）, `src/world/generator/SpatialSolver.ts`（2-2b）, `src/world/MotifScenes.ts`, `src/world/WorldBuilder.ts`（ステージ床箱の全面 topMat・ceiling-under 抑止のみ）, `src/world/Scenery.ts`, `src/core/i18n.ts`, `public/data/generators/house.json`, `embassy.json`, （任意）`house_compact.json`, `tests/unit/*` | `GraphPlanner.ts`, `Walk.ts` |
| P3 | `src/core/DataLoader.ts`（flightWidth 上限のみ）, `src/world/generator/ModularGenerator.ts`（`compileLayout` の開口追加・keep-out）, `src/world/generator/GraphPlanner.ts`（必要時のみ）, `src/world/Motif.ts`（`OPEN_STAIR_MOTIFS` を P1 で未定義なら追加）, `src/world/MotifScenes.ts`（`hasBackingWall` 高さ 1.5m 下限、手すり cover `prop:'rail'`、任意の吹き抜け候補順）, `public/data/generators/house.json`, `embassy.json`, `tests/unit/*` | `SquadRoute.ts`, `Walk.ts`, `WorldBuilder.ts`, `types.ts` |

### 7.4 実装ステップ（1 ステップ = 1 ワーカー、順に実施）

```mermaid
flowchart LR
  P1["P1 モチーフ表現（1-1〜1-4）"] --> P2["P2 専用モジュール・病棟・ステージ（2-1〜2-3）"] --> P3["P3 階段幅・開放階段・バルコニー（3-1〜3-3）"]
```

- **P1**: §3.1 を実装。完了条件 = `npx tsc --noEmit`・`npm test`・`npm run test:e2e` が通り、§10 の P1 行の閾値を `tests/unit/modularMotifP1.test.ts`（ハーネスを使う。seeds 24）で assert。
- **P2**: §3.2 を実装（2-2b 含む。two-sided 閾値はベストエフォート）。完了条件 = 同上 + `modularMotifP2.test.ts`。DataLoader の拒否ケース（§8）を単体テストで縛る。
- **P3**: §3.3 を実装。完了条件 = 同上 + `modularMotifP3.test.ts`。階段幅変更で `verifyFallbackFeasibility` が通ることを既存の全テンプレート読み込みテストで確認し、fallback compile の walls が P3 前後で同一であることを `T-FB` で縛る。

各ステップの差分は別ワーカーが 1 回レビューする（§11 のチェックリストを使う）。ステップ間でファイル持ち分は重なるが、順次実施なので競合しない。

---

## 8. エラー処理・安全側の既定（DataLoader 検証規則, P2/P3）

| 規則 | 失敗時 |
|---|---|
| `allowedMotifs` は省略可。指定時は配列・要素 1〜16・重複なし・各要素が `MOTIF_IDS` に含まれ、専用モチーフ（`air_force_one`/`supermarket`/`cargo_ship`）でない | `DataError`（`modules[i].allowedMotifs`） |
| `allowedMotifs` 指定時: `minCount === 0`、`category` ∉ {`entry`, `stair_core`}、`id !== fallbackModuleId` | `DataError` |
| V-6 を `allowedMotifs` なしのモジュールだけで判定（1F の屋内 entry、多層プロファイルの全階 stair_core、非 1F 階の一般屋内室） | `DataError` |
| `subRoomLayout` は `'comb' | 'double_loaded'`。`double_loaded` は `subRooms.length >= 3` | `DataError` |
| `stairCore.flightWidth` は 0.95〜2.4 | `DataError` |
| 専用モチーフ ID の集合は `Motif.ts` の `DEDICATED_MOTIF_IDS` と同じでなければならない（DataLoader は Motif.ts を import せず、`types.ts` に置いた定数を両方が参照する形にするのが望ましい。移す場合は P2 が担当） | 単体テストで一致を確認 |

実行時の安全側既定: ステージ・アプローチ小道具・目玉家具・開放階段・バルコニーは「置けなければ置かない」。生成を失敗させる経路は追加しない（DataLoader の静的検証を除く）。

---

## 9. テスト設計（性質 → 検査 → ミューテーションテスト）

| 性質 ID | 検査（ファイル / 名前） | それを壊す変更（ミューテーション） |
|---|---|---|
| DET-1 | `modularMetrics.baseline.test.ts` / is deterministic（同じシード列で表が一致）+ 各ステップのテストで 2 回生成して `JSON.stringify` 一致 | 部屋名割り当てで `Math.random()` を使う → 不一致で落ちる |
| FB-1 | 既存の全テンプレート検証テスト + P2 `T-FB`: `buildSafeMinimalModularLayout` の出力が `allowedMotifs` 付きモジュール追加前後で同一 + P3 `T-FB`: fallback compile の `walls` が P3 前後で同一（`opts.fallback || opts.bare` で 3-2/3-3 開口を入れない） | 最小構成のフィルタを外す / fallback compile 時の開口除外を外す |
| FB-2 / T-PW | P1: 全モチーフ × 全テンプレートで `withMotifBias(tpl, m).storyProfiles` の重み > 0 が 1 件以上、素の重み 0 は 0 のまま、かつ重みから計算した解析確率が M12 の各行目標以上であることを assert | 倍率に 0 や負を入れる / 目標を下回る倍率にする |
| MOT-1 | ハーネス M7 `violations === 0`（P2 で病棟追加後、病院以外のサンプルで 0） | `withMotifBias` の `allowedLevels: []` を外す（手順 4 のフォールバックで混入しうる。決定的に再現するには非 1F 一般室が満杯になる小さな合成テンプレートで検査） |
| MOT-2 | P2 DataLoader 単体: `minCount: 1` + `allowedMotifs` を拒否 | 検証の条件を削る |
| NAV-1 | ハーネス `unguardedLength === 0`（ベースラインで既に assert） | バルコニー開口の `window` を外し素通しにする → 膝帯が抜けて落ちる |
| NAV-1b | ハーネス `stairs.flightSideUnguardedLength === 0`（ベースラインで既に assert） | 3-2 の `coreEdgeIntervals` / `doorBlocked` 除外を外す → 段側面の膝帯が抜けて落ちる |
| NAV-2 / T-STAGE | P2: クラブハウスのステージ床箱の上面 − ホール床 ∈ [0.30, 0.40]、扉 keep・スポーン・人物（矩形 +0.4m 点包含）と非重複、床面 cover が `stageRect (+0.3m)` と非重複、ホールの扉どうしが `doorsStayConnected` 相当で繋がる | STAGE_H を 0.5 にする / keep 判定・`stageRects` 拒否を外す |
| NAME-1 / T-NAME | P1: `dressWithMotif` 出力で役割に 1 室以上あるとき従来名が出る、候補全件に英訳 | 候補シャッフルで先頭も混ぜる |
| 1-3 | P1: ハーネス M4 の閾値（§10） | 予約関数の呼び出しを ROOM_PROPS ループの後に戻す |
| 3-2 / 3-3 | P3: ハーネス M5 facility-open・M11 の閾値 | 開口追加の条件を常に偽にする |

---

## 10. 受け入れ基準と未確認

### 10.1 受け入れ指標表（ハーネス `computeMetrics` の値。判定は seeds = 24 を推奨）

ベースラインは本書作成時に 12 シード（360 枚）で実測した値。ディレクターの 180 枚計測と定義が異なる指標は「定義」欄に明記する。

| 指示 | 指標（ハーネス） | 定義 | ベースライン（12 シード） | 目標（確定） | ステップ |
|---|---|---|---|---|---|
| 1-1 階数の偏り | M8 `floorVariance` | 同じシードで residence と階層集合が異なる割合（profileWeight を入れるモチーフの合計） | 0/324（0%） | ≥ 25% | P1 |
| 1-1 | M12 `profileMix` | warehouse・diner の平屋率（compact + house 行内合算） | compact 25% / house 17%（合算 21%） | ≥ 55%（行内合算）＋ `T-PW` 解析確率 ≥ 55% | P1 |
| 1-1 | M12 | bank・datacenter の地下あり率（house + embassy 行内合算） | house 33% / embassy 58%（合算 46%） | ≥ 50%（行内合算）＋ `T-PW` 解析確率 ≥ 50% | P1 |
| 1-1 | M12 | hospital・office・embassy の 2F あり率（house + embassy 行内合算） | house 83% / embassy 58%（合算 71%） | ≥ 70%（行内合算）＋ `T-PW` 解析確率 ≥ 70% | P1 |
| 1-2 部屋名 | M10 `duplicateNames` | 1 枚内の同一基底名の最大数（residence 除く）の平均 / 最悪 | compact 3.45/5（廊下/japanese_house）、house 5.36/10（機械室/biolab）、embassy 8.58/12（外交会議室/embassy） | embassy 平均 ≤ 5.0・最悪 ≤ 8、house 平均 ≤ 4.0 | P1 |
| 1-2 | M2 `hospitalLargeRoles` | 大病院の work / private 室数平均 | 8.83 / 1.25 | 参考値（P2 の病棟で private ≥ 4.0） | P2 |
| 1-3 目玉家具 | M4 `signature` | clubhouse: piano と bar がともにホール内（compact + house） | 0/24（piano 1・bar 0） | ≥ 18/24 | P1 |
| 1-3 | M4 | bank: teller 系がホール内（house + embassy） | 18/24 | ≥ 22/24 | P1 |
| 1-3 | M4 | diner: booth と order_counter がホール内（compact + house） | 9/24 | ≥ 18/24 | P1 |
| 1-3 | M4 | hospital: 受付系がホール内（全サイズ） | 21/36 | ≥ 30/36 | P1 |
| 1-4 アプローチ | M13 `approach` | 施設モチーフのアプローチにあるモチーフ固有小道具の平均個数 | 0.00（全サイズ） | ≥ 1.5 | P1 |
| 1-4 | M13 `minSpawnDist` | アプローチの小道具とスポーンの最小距離 | 3.37 m | ≥ 1.7 m（`blocked` の規則） | P1 |
| 1-4 | M13 `assaultLaneViolations` | スポーン→アプローチ境界の屋外扉 ±1.25m 帯と交わる小道具数 | 0 | 0（常時） | 全 |
| 2-1 専用モジュール | M7 `motifModules` | allowedMotifs 付き定義数 / それを含む枚数 / 違反 | 0 / 0 / 0 | house・embassy で定義 ≥ 1、病院サンプルの ≥ 50% に出現、違反 0 | P2 |
| 2-1 | M9 `jaccardVsResidence` | 同シード residence とのモジュール集合 Jaccard（病院） | house 0.69、embassy 0.75 | ≤ 0.65（参考値） | P2 |
| 2-2 病棟 | M1 `hospitalWard.bySize` | `mapsWithWard3 / maps`（病室 3 室以上と接続する廊下を 1 本以上持つ病院マップの割合、house + embassy 合算） | 0/24（0%；compact 0/12, house 0/12, embassy 0/12。廊下別 0/172） | ≥ 50%（house + embassy 合算） | P2 |
| 2-2b（P2 必須・閾値ベストエフォート） | M1 `twoSided` | 両側に病室がある廊下（2-2b を P2 で実装。閾値は受け入れブロック対象外） | 2/172（1.2%） | ベストエフォート目標: ward3 の内数 ≥ 30%（非ブロック） | P2 |
| 2-3 ステージ | M3 `clubhouseStage` | クラブハウスの適格ホール（短辺 ≥ 6m・面積 ≥ 40m²・1F）のうちステージがある枚数 | 0/36（適格ホール 13/36: compact 1 / house 4 / embassy 8） | ≥ 0.8 × 適格ホール数（`eligibleMaps` の 80% 以上） | P2 |
| 3-1 階段幅 | M5 `meanWidth` | 階段幅の平均 | compact 1.00、house 1.05、embassy 1.40 | house 1.45（範囲 1.35〜1.6）、embassy 1.90（範囲 1.8〜2.2）、compact 1.00 | P3 |
| 3-2 開放階段 | M5 `facilityOpenCores` | 施設モチーフの階段コア（階ごと）のうち、隣室との共有辺に扉・アーチ以外の目線高開口 ≥ 1.5m（辺 0.6m 以内の高さ ≥ 1.3m cover も遮蔽扱い） | 0%（house 0/168、embassy 0/384） | ≥ 30%（house・embassy） | P3 |
| 3-2 | M5 `doorConnectedCores` | 扉で接続するコアの割合 | compact 45%、house 40%、embassy 61% | 参考値（変更しない） | — |
| 3-2 | M6 `stairAtrium` | 吹き抜けホールに接するコアのうち、目線高で開いているもの | 0/5（分母 5/360 枚） | 参考値（標本極小のため非ブロック） | P3 |
| 3-3 バルコニー | M11 `doubleHeight` | 2 層吹き抜け室のうち 2F 隣室側に目線高開口 ≥ 1.0m があるもの / 開口長比（cover 遮蔽込み） | 0/107、0% | ≥ 90%、≥ 50% | P3 |
| 生成健全性 | GEN `fallbackRate` / `avgAttemptsUsed` | サイズ別の `meta.usedFallback` 率 / 平均 `attemptsUsed` | compact 0.0% / 1.81、house 1.4% / 10.83、embassy 0.0% / 4.32 | ベースライン +1pt 以内 / +20% 以内 | 全 |
| 安全 | M5・M11 `unguardedLength` | 階床基準の膝高まで抜けた区間の長さ（NAV-1） | 0 m | 0 m（常時） | 全 |
| 安全 | M5 `flightSideUnguardedLength` | flight 側面境界で段上面 `h(s)` の膝帯が壁で覆われていない長さ（NAV-1b） | 0 m | 0 m（常時） | 全 |
| 安全 | M7 `violations` | 許可外モチーフへの専用モジュール混入 | 0 | 0（常時） | 全 |

注:
- M12 の解析期待率（§2.1 の確定倍率から算出）: warehouse flat（compact 82% / house 66%）、diner flat（80% / 64%）、bank basement（house 63% / embassy 72%）、datacenter basement（69% / 76%）、hospital 2F（82% / 82%）、office 2F（85% / 85%）、embassy 2F（77% / 78%）。単セル n=24 では標準誤差が約 9〜10% あり標本ぶれで落ちうるため、ハーネスでは行内合算で判定し、併せて `T-PW` で解析確率を assert する。
- ディレクター計測との差: M6 は「接している」を共有辺で判定したため 5/11（ディレクターの「重なり 0」と定義が違う）。M9 は集合 Jaccard で 0.69〜0.85（ディレクターの 0.59〜0.68 は重複込み等の別定義と推定）。M1 は `bySize.mapsWithWard3 / maps` でマップ単位を判定する（廊下単位の `ward3/corridors` も参考表示）。
- 目標値は本表 1 か所に集約する。実装後に標本を増やして達成不能と分かった場合は、値を変える前にディレクターへ確認する。

### 10.2 自動テストで確認できない範囲（未確認として残す）

- 見た目: ステージ・新規 prop・開放階段の腰壁・バルコニーの見栄え、手すり cover（`prop: 'rail'` を入れた場合）。
- AI の実挙動: ステージ上の容疑者・隊員の移動、開放階段越しの視認・射撃が戦術として面白いか。経路が通ることは格子判定上の性質（STEP_HEIGHT 未満）でしか縛れない。
- 部屋名候補の自然さ（日英）。

---

## 11. 設計レビューチェックリスト

- [ ] §4 の各性質に §9 の検査が対応している。
- [ ] 新しい乱数はすべて派生ストリームか、乱数なしの決定規則（DET-1）。`Math.random` を新規に使っていない。
- [ ] `buildSafeMinimalModularLayout` がモチーフ専用モジュールを除外し、`opts.fallback || opts.bare` で 3-2/3-3 開口を入れず、fallback compile の出力が変わらない（FB-1 / T-FB）。
- [ ] `withMotifBias` の出力要素数が入力と同じで、寸法・家具は不変（`motif.test.ts`）。
- [ ] DataLoader の §8 の規則がすべて実装され、拒否ケースの単体テストがある。
- [ ] モジュール数 ≤ 32、カテゴリは 10 種のまま。
- [ ] 部屋名候補の先頭が従来名（`dressWithMotif` 出力で NAME-1 成立）、全候補に英訳、要約文の正規表現が候補名を拾う。
- [ ] ステージ高 0.36m、`floors` に入れ covers ではない（`stageRects` で後続家具を拒否、人物は矩形 +0.4m 点包含で検査、`WorldBuilder.buildFloorSlabs` で全面 topMat・ceiling-under なし）。
- [ ] 開放階段・バルコニーは `ops` のみに `Opening.window`（腰壁片 = `parapetHeight`）で入れ、`WindowDef`・`layout.openings` には出さない。`coreEdgeIntervals` / `doorBlocked` で flight 側面を除外し（NAV-1 / NAV-1b）、開口 keep-out と `hasBackingWall`（高さ ≥ 1.5m）で家具による視線遮蔽を防ぐ。
- [ ] 文言が「ゲームの前提」（AGENTS.md）と矛盾しない（INV-W）。
- [ ] §7.2 の既存テスト修正は期待の意味を変えていない。

---

## 12. リスクと決定済み事項

| リスク | 内容 | 対策 |
|---|---|---|
| R1 同シードの間取り変化 | 1-1 と 2-1 で同じシードでも階数・選出が変わる。共有 URL（`?seed=`）の間取りが更新前と変わる | 仕様として受容済み（AGENTS.md の決定性は同一版内の決定性）。リリースノートで告知する |
| R2 既存テストのシード依存 | 2 階建て・手すり等を特定シード範囲で探すテストが、warehouse / diner の平屋化で見つからなくなる可能性 | P1 で該当テストを実行し、探索範囲・モチーフ指定を広げる（期待の意味は維持） |
| R3 階段幅拡大と最小構成・リトライ増加 | 3-1 で階段コアが大きくなり、`maxFootprint`・面積比で最小構成が不成立、または `RetryGeneration` 増加でフォールバック率が悪化する可能性 | P3 の最初に JSON だけ変えて全テンプレート検証テストとハーネス `[GEN]`（fallbackRate / avgAttemptsUsed）を回す。不成立・基準超過なら幅を下限（1.35 / 1.8）に下げて再試行し、それでも不成立なら停止してエスカレーション |
| R4 ステージと WorldBuilder・ミニマップ | 高さ 0.36m の `floors` 箱が地下室付きマップで `roomUnderSlab` に一致し、側面に地下天井マテリアルが適用される。またミニマップは `floors` を描画しない | P2 で `WorldBuilder.buildFloorSlabs` を修正（高さ ≤ 0.5m・底面 = 室 `floorY` は全面 `topMat`・ceiling-under なし）。ミニマップ非表示は仕様として受容 |
| R5 開放階段と AI の視認 | 腰壁越しに容疑者・隊員の視線が通るようになり、難度が変わる | 仕様（狙いどおり）。AI 設定の調整は本書の範囲外 |
| R6 病棟の出現率・2-2b 成立率 | 櫛形分割の受理条件や 2-2b の奥行要件（≥ 8.75m）で不成立が多いと、1 室の大部屋病室や片側廊下になる | M1（`mapsWithWard3`）で測る。embassy の `bed_ward` 奥行を 9〜11m とし、house の 2-2b 不成立時は櫛形分割へフォールバック（two-sided 閾値はベストエフォート） |

**ディレクター確認済み事項（すべてクローズ）**

1. **1-1 `profileWeight` 倍率**: §2.1 表の提案値で確定。
2. **3-1 階段幅**: `house` 1.45m / `embassy` 1.90m / `house_compact` 1.00m（据え置き）で確定。
3. **2-2b（中廊下型・両側病室）**: P2 で必須実装。M1 two-sided 閾値はベストエフォート（受け入れブロック対象外）。
4. **3-2 開放階段の適用条件**: 施設モチーフ（`OPEN_STAIR_MOTIFS`）は常時対象 ＋ 全モチーフで隣室面積 ≥ 40m² を対象（両分岐とも `{corridor, living_hub, entry}` カテゴリ絞り込みを維持）。
5. **共有 URL（`?seed=`）の間取り変化（R1）**: 受容済み。リリースノートで告知する。
