# 立てこもりの家具配置（`src/world/SiegeDressing.ts`）

行番号は `2a4dfd2` 時点。実測値は、本書の手順を試作して 3 ステージ × 各 100 シード（計 300 マップ）で測ったもの（2026-12-28。試作コードは残していない）。試作に入れていないのは、マットレス、§6.2 の 9（床の確認）、階段口を含めたつながりの確認、`KEEP_ONE`、機内の `sofa`・`chair` の除外。製造後の値は多少変わる。

## 1. 目的と範囲

**目的:** 突入してすぐ「机や棚を倒して射線を作った現場」と分かり、容疑者の一部がその裏で入口へ構えている状態にする。

- **含む:** 盾の配置（両モード・全モチーフ）、元の家具の取り除き、同じ部屋の容疑者を盾の裏へ移すこと、持ち場を守る AI の変更、`map:export` で数えること。
- **含まない:** 盾の見た目（`SceneryBarricade.ts`。別の依頼）、ドアを家具で塞ぐこと、家具を動かす・壊す操作、間取り・部屋・ドア・階段の変更、待機エリアと屋外の盾、大学・客船・ホテル固有の什器の表（各モチーフの依頼で §2.3 に足す）。
- **前提:** `entry-points.md`、`opening-standoff.md`、`survival-and-siege.md`。

用語: **盾** = §2.2 の 8 種の箱 1 個。**陣形** = 盾 1〜4 個のまとまり。数の目安（小 2〜3 など）は**陣形の数**で数える。**持ち場** = 盾の裏の立ち位置。

## 2. データ構造と保存

保存データは無い（毎回シードから作る。`localStorage` のキーは増やさない）。長さは m、角度は度。

### 2.1 型（`src/core/types.ts`）

```ts
export type SiegeFormationKind = 'semicircle' | 'row' | 'stagger' | 'single';
export interface SiegeFormation { kind: SiegeFormationKind; roomId: string; props: number }
export interface SiegeDressingInfo {
  formations: SiegeFormation[];
  target: number;                 // 目標の陣形の数
  entryRoomId: string | null;     // 正面側の 1 か所を置いた部屋。置けなければ null
}
// n = 敵側の単位ベクトル（軸平行）。holdSec = 持ち場を守る最長の秒数
export interface SiegePostDef { crouch: boolean; nx: number; nz: number; holdSec: number }

// 追加（どちらも省略可）
MapData.dressing?: SiegeDressingInfo;
EntityDef.post?: SiegePostDef;
```

`validateMap` はこの 2 つを読まない（検証の後で付けるため）。`GeneratedMapRaw` には足さない。

### 2.2 盾の寸法（`SiegeDressing.ts` の定数 `SHIELDS`。1 か所）

| prop | width | depth | height | 役割 |
|---|---|---|---|---|
| `tipped_table` | 1.6 | 0.45 | 0.94 | 撃つ |
| `tipped_desk` | 1.4 | 0.45 | 0.94 | 撃つ |
| `tipped_low_table` | 1.2 | 0.4 | 0.94 | 撃つ |
| `shoved_sofa` | 1.8 | 0.8 | 0.94 | 撃つ |
| `stacked_chairs` | 1.2 | 0.6 | 0.94 | 撃つ |
| `toppled_shelf` | 1.6 | 0.5 | 1.2 | 隠れる |
| `stacked_boxes` | 1.2 | 0.6 | 1.2 | 隠れる |
| `propped_mattress` | 1.4 | 0.3 | 1.9 | 窓をふさぐ（持ち場にしない） |

**高さを 2 種類にする理由**（既存の関数に箱を通して実測。§7.3）: しゃがみ目線 0.95 から入口を見通せるのは高さ 0.95 以下だけ。一方 `findAlertCover` が裏を選ぶのは 1.2 だけ。1.0〜1.1 はどちらにも合わないので使わない。

**向き:** 箱の `yaw` はローカル +Z が敵側。敵側の単位ベクトル n に対し、n=(0,1)→0、(1,0)→90、(0,-1)→180、(-1,0)→270。人物の `yaw` は規約が逆（正面 = `(-sin, -cos)`）なので、n を向く人は `atan2(-n.x, -n.z)`（度）。

### 2.3 元の家具 → 盾（定数 `SOURCES`）

盾を置けたときだけ、同じ部屋の元の家具を `covers` から取り除く。1 個の家具から盾は 1 個。

| 取り除く prop | 盾 |
|---|---|
| `table` `dining_table` `conf_table` `banquet_table` | `tipped_table` |
| `desk` `exec_desk` `comm_desk` | `tipped_desk` |
| `low_table` `coffee_table` | `tipped_low_table` |
| `sofa` | `shoved_sofa` |
| `shelf` `bookshelf` `metal_rack` `tool_shelf` `file_cabinet` | `toppled_shelf` |
| `chair` | `stacked_chairs` |
| `crates` | `stacked_boxes` |
| `bed`（**取り除かない**。同じ部屋にあることが条件） | `propped_mattress` |

元の家具が足りないときは、何も取り除かずに `stacked_boxes` か `stacked_chairs` を足す（陣形ごとに乱数で 1 種を選ぶ）。

**動かさない:** 上の表に無い prop はすべて。主なもの: `reception_desk` `nurse_station` `teller` `teller_line` `order_counter` `kitchen_counter` `counter` `island` `security_desk` `console_bank` `noc_console` `helm_console` `server_rack` `cooling_unit` `lab_bench` `fume_hood` `bio_tank` `display_case` `pedestal` `gallery_wall` `pallet_rack` `gondola_shelf` `checkout_lane` `freezer_case` `cart_bay` `vault` `safe` `piano` `bar` `pool_table` `forklift` `container` `ship_bunk` `life_raft_box` `hbed` `booth_seat` `chair_row` `waiting_bench` `cubicle_row` `wardrobe` `fridge` `column` `post` `rail` `toilet` `sink` `stall`。未知の prop も動かさない。

**必ず残す:**
- `banquet_table`（大使館の目玉）は、マップで最後の 1 個を取り除かない（定数 `KEEP_ONE`）。
- 床から 0.05 より上に `items` が載っている家具は取り除かない（アイテムが浮くため）。

**建物ごとの扱い:**

| 建物 | 扱い |
|---|---|
| 民家（`residence`） | `applyMotifScenes` を通らない（`MotifScenes.ts:1736`）が、同じ表がそのまま当たる。車庫の `car` `suv` は動かさない |
| 機内（`air_force_one`） | 客席は `prop: 'sofa'`（`air_force_one.json:246,301`、`AircraftGenerator.ts:1217-1240`）で床に固定なので、`sofa` と `chair` を動かさない。机・会議卓・棚・箱は表のとおり |
| 貨物船（`cargo_ship`） | `helm_console` `container` `ship_bunk` `life_raft_box` は動かさない。残りは表のとおり |
| スーパー（`supermarket`） | 売場の什器は動かさず、箱と椅子を足す。事務所・休憩室の机と棚は表のとおり |
| 市街地ビル（`downtown`） | 専用生成器。`teller` は動かさない |

### 2.4 設定（`public/data/siege.json` の `dressing`）

```json
"dressing": {
  "enabled": true,
  "formations": {
    "small":  { "min": 2, "max": 3 },
    "medium": { "min": 3, "max": 5 },
    "large":  { "min": 5, "max": 8 }
  },
  "maxStagger": { "small": 0, "medium": 1, "large": 2 },
  "mattressChance": 0.6,
  "postShare": 0.6,
  "postHoldSec": 120
}
```

型は `SiegeDressingConfig`。`SiegeConfig.dressing` に置く（`types.ts:1971-1993`）。検証は §8。
規模は `map.id` から決める: `small` か `compact` を含めば小、`embassy` を含めば大、ほかは中（`Motif.ts:1687` の `scaleLabel` と同じ規則）。

## 3. 公開インターフェース

### 3.1 `src/world/SiegeDressing.ts`（新規）

```ts
export const SIEGE_SHIELD_PROPS: ReadonlySet<string>;   // 8 種
export function applySiegeDressing(map: MapData, cfg: SiegeDressingConfig): MapData;
export function assignSiegePosts(map: MapData, cfg: SiegeDressingConfig): MapData;
```

| 関数 | 前提 | 戻り値・副作用 | 呼び出し元と頻度 |
|---|---|---|---|
| `applySiegeDressing` | `applyEntryStaging` 済み | `covers` と `dressing` だけを差し替えた新しいマップ。引数は書き換えない。`map.dressing` があれば引数をそのまま返す | `DataLoader.ts:3315` の `stage2`。読み込みごとに 1 回。`map:export`（§7.1） |
| `assignSiegePosts` | `applyMissionRoster` 済み | 選んだ容疑者の `x` `z` `yaw` `post` だけを変えた新しいマップ。人数・id・順序は変えない | `App.ts:308` の直後。ミッションごとに 1 回 |

`stage2` は `(map) => applySiegeDressing(applyEntryStaging(map, siege.entry), siege.dressing)` にする。
`assignSiegePosts` を読み込み時に呼ばない理由: 容疑者の人数は `applyMissionRoster`（`MissionRoster.ts:243`）が後から増減し、位置も変えるため。

### 3.2 `src/world/PropClearance.ts`（新規。`MotifScenes.ts` から移す共通部品）

`GeneratedMapRaw` と `MapData` の両方が満たす最小の型で受ける。

```ts
export interface ClearanceMap {
  readonly rooms: readonly RoomDef[];
  readonly doors: readonly DoorDef[];
  readonly walls: readonly BoxDef[];
  readonly stairs?: readonly StairDef[];
  readonly playerSpawn: PlayerSpawn;
  readonly allies: readonly AllyDef[];
  readonly entities: readonly EntityDef[];
}
export interface FloorRect { y: number; rect: Rect }
export const DOOR_CLEAR_MARGIN = 0.45;
export const WALK_CLEAR = 0.4;
export function rectOf(r: RoomDef): Rect;
export function xzOf(b: BoxDef): Rect;
export function sameFloor(a: number, b: number): boolean;
export function subtractIntervals(base: readonly Interval[], cuts: readonly Interval[]): Interval[];
export function onRectBoundary(r: Rect, x: number, z: number): boolean;
export function buildOpeningKeepOuts(map: ClearanceMap): FloorRect[];      // WeakMap<ClearanceMap, …>
export function isToiletId(id: string): boolean;
export function stairKeepRect(st: StairDef): Rect;
export function doorKeepRect(d: DoorDef): Rect;
export function roomOpenings(map: ClearanceMap, rect: Rect, y: number): DoorDef[];
export function blocked(covers: readonly BoxDef[], box: BoxDef, map: ClearanceMap, gap: number, stageRects?: readonly FloorRect[]): boolean;
export function roomReach(room: Rect, blockers: readonly Rect[], doors: readonly DoorDef[]): { connected: boolean; unreached: number };
export function doorsStayConnected(room: Rect, blockers: readonly Rect[], doors: readonly DoorDef[]): boolean;
```

切り出しの決まり（出力を変えないため）:
1. 本体は `MotifScenes.ts:380-515`、`1117-1119`、`1324-1466` を**そのまま移す**。判定の順序・定数・許容差を変えない。どれも乱数を使わない関数なので、乱数の列は変わらない。
2. モジュール変数 `activeStageRects`（409 行）は `MotifScenes.ts` に残し、`blocked` の呼び出し 2 か所（536・1042 行）で第 5 引数に渡す。省略時は空。
3. `ATRIUM_DOOR_CLEAR_MARGIN`（29 行）は、`MotifScenes.ts` で `export const ATRIUM_DOOR_CLEAR_MARGIN = DOOR_CLEAR_MARGIN` として残す。`hasBackingWall`（556 行）はテストが `MotifScenes` から読むので移さない。
4. `PROP_PASS_GAP` と `makesTightWallSlot` は `generator/Placement.ts:12,20` のまま読み込む。
5. `buildOpeningKeepOuts` のキャッシュは引数の**同一性**がキー。`applySiegeDressing` は 1 回の呼び出しの間、同じ `map` を渡し続ける。

### 3.3 `src/ai/shared/SiegePost.ts`（新規。段 2）

両モードの共通部品（`StandoffShy` と同じ位置づけ）。

```ts
export class SiegePost {
  constructor(at: { x: number; z: number }, def: SiegePostDef);
  readonly crouch: boolean;
  get holding(): boolean;
  /** 持ち場にいる間だけ時間を進める。0.6m より離れたか、holdSec を過ぎたら release する */
  tick(body: HumanoidBody, dt: number): void;
  /** 音・入口が盾の正面側か（n との内積 > 0） */
  covers(x: number, z: number): boolean;
  face(body: HumanoidBody): void;
  release(): void;                       // 1 度外れたら戻らない
}
```

## 4. 不変条件・性質

| ID | 性質 | 確認 |
|---|---|---|
| P1 | **決定性:** 同じ `map` と `cfg` なら、両関数の出力は同じ。`Math.random` と時刻を使わない | C1 |
| P2 | **間取り不変:** `rooms` `doors` `walls` `windows` `floors` `stairs` `items` `vehicles` `entryPoints` `allies` `playerSpawn` は入力と同じ参照。`applySiegeDressing` は `entities` も変えない | C2 |
| P3 | **既存出力の不変:** 部品の切り出しで `generateMap` の出力が変わらない | C3 |
| P4 | **扉の前が空く:** 盾は `doorKeepRect`・連絡口・階段の保護矩形に重ならない | C4 |
| P5 | **通れる:** 盾を置いた部屋で、置く前につながっていた扉・連絡口・階段口は、置いた後も幅 0.8 以上の道でつながる。人が入れない袋小路を増やさない | C4 |
| P6 | **隙間は 2 択:** 盾の 4 辺と部屋の内壁の隙間は、0.5 以下か 0.9 以上。盾と別の家具・盾の間は 0.9 以上 | C4 |
| P7 | **裏に立てる:** `propped_mattress` 以外の盾は、裏面から 0.45 の点に半径 0.32 で立て、部屋の扉から歩いて行ける | C4 |
| P8 | **人に重ならない:** 盾は、元の人物と `applyMissionRoster` 後の人物のどちらからも 0.45 以上離れる | C5 |
| P9 | **寸法と向き:** 盾の寸法は §2.2 のとおり（廊下だけ幅を縮める）。`yaw` は 0・90・180・270 のどれか | C2 |
| P10 | **数の上限:** 陣形の数は `target` 以下。`target` は設定の範囲内 | C6 |
| P11 | **目玉を消さない:** §2.3 の動かさない prop の数は変わらず、`banquet_table` は 1 個以上残る（元が 1 個以上のとき） | C7 |
| P12 | **持ち場:** 移した容疑者は元と同じ部屋・同じ階にいて、1 つの持ち場に 1 人。人数・id・順序・`profile`・`hp` は変わらない | C8 |
| P13 | **冪等:** `applySiegeDressing` を 2 回かけても 1 回と同じ | C1 |

**保証しないこと:**
- 陣形の数が目安の下限に届くこと（実測: 小・中は 200/200、大は 94/100。最小は 2）。
- 正面側の 1 か所（実測は 300/300 で置けたが、間取りしだいで `entryRoomId: null` になり得る）。
- 盾の裏に容疑者がいること。同じ部屋の中だけで移すため、盾のある部屋に容疑者が 1 人もいないマップが残る（実測: 小 16/100、中 6/100、大 4/100）。
- 生成器や編成が元から家具に重ねて置いた人物を直すこと（実測: 300 マップで 90 人前後。盾の有無で増えない。§12）。

## 5. 境界条件の表

| # | 入力 | 期待動作 |
|---|---|---|
| B1 | `cfg.enabled === false` | 両関数とも引数をそのまま返す（`dressing` も付けない） |
| B2 | `map.dressing` が既にある | `applySiegeDressing` は引数をそのまま返す |
| B3 | `map.seed` が無い | `1` として扱う（`applyEntryStaging` の 782 行と同じ） |
| B4 | `entryPoints` が無い（`generateMap` を直接使うテスト） | `playerSpawn` に近い外周ドアを正面とみなす（§6.1 の手順 2） |
| B5 | 玄関ドアが無い（機内・貨物船。`front.doorId` なし。実測 6/300） | 同上 |
| B6 | 屋内へ通じるドアが 1 つも無い | 正面側と拠点を飛ばす。`formations: []`、`entryRoomId: null` で返す。例外は投げない |
| B7 | 最初の部屋が狭くて置けない（実測は §6.3） | 次に近い部屋で試す。4 部屋先まで |
| B8 | 目標の数に届かない | 置けた数で終える。再試行や間取りの作り直しはしない |
| B9 | 幅 3.0 未満の廊下 | `single` を中央に置くと両側が 0.5〜0.9 になるので P6 で落ちる。壁に寄せた `stagger` だけが残る |
| B10 | 幅 2.4 未満の廊下 | `stagger` も置かない |
| B11 | 上下階が XZ で重なる部屋 | 高さの差 0.6 未満だけを同じ階として比べる（`sameFloor`）。別の階の家具・人・ドアは無視 |
| B12 | 部屋の中に手すり・腰壁・吹き抜けがある | 床から 0.3〜1.6 の帯にかかる `walls` を、内壁から 0.2 より内側にある分だけ障害物に数え、0.9 離す。床の無い所に置かない（§6.2 の 9） |
| B13 | 屋上階段 `roof_access_stair` がある（実測 26〜29%） | ほかの階段と同じく `stairKeepRect` と階段の足元を避ける。屋上（`outdoor`）には置かない |
| B14 | 部屋の矩形が重なる・入れ子 | 点がどの部屋かは、同じ階で最も小さい部屋とする |
| B15 | 元の家具が 0 個の部屋 | 箱か椅子を足す |
| B16 | 容疑者 0 人、または盾のある部屋に容疑者がいない | `assignSiegePosts` は誰も移さない |
| B17 | 同じ部屋の容疑者が持ち場より多い | 近い組から割り当て、余った人は動かさない |
| B18 | 持ち場の近く 0.7 以内に別の人がいる | その持ち場は使わない |
| B19 | 人質と同じ部屋の容疑者 | 移してよい。人質は動かさない |
| B20 | `postShare` が 0 | 誰も移さない。1 なら条件に合う全員 |
| B21 | 選んだ突入口が裏口・屋上 | 盾は正面向きのまま。背後からの音で持ち場を離れる（§7.4） |

## 6. 配置の手順と、時間・予算

乱数は `new Rng((normalizeSeed(map.seed ?? 1) ^ 0x51e6e) >>> 0)`。持ち場は別の列 `^ 0x9057a`。既存の列（`0x3e7a7`・`0x2f00f`・`0x51e11e`）と重ねない。

### 6.1 準備

1. **人物:** `people = [...map.entities, ...applyMissionRoster(map).entities]`。後者は部屋と人物だけから決まり乱数を使わないので、`App.ts:308` の結果と一致する（`covers` を見ないため、盾を足しても変わらない）。
2. **正面ドア F:** `entryPoints[0].doorId` のドア。無ければ、片側だけが屋内のドアのうち `playerSpawn` に水平距離で最も近いもの（高さの差は 0.01 倍で足して同点を分ける）。
3. **開口の一覧:** ドア（中心から法線方向 ±0.35・0.6・0.9 の点で両側の部屋を決める）、連絡口（`buildOpeningKeepOuts` の矩形の中心）、階段（足元の両端から 0.4 先の点の部屋どうし）。
4. **幅優先探索:** F の屋内側の部屋を 0 歩とし、開口をたどって各部屋の歩数 `hop` と、最初に入ってくる開口 `via` を決める。屋外の部屋は通らない。
5. **敵の向き:** 部屋の `via` がある辺から部屋の内側へ向かう軸平行の向きを v とし、n = −v。`via` が階段なら、階段の向きに沿った軸で同じように決める。
6. **使わない部屋:** `outdoor`、id が `stair` を含むか `core` で始まる、`isToiletId` に当たる、短辺 1.9 未満、探索で届かなかった部屋。
7. **内壁の矩形:** 部屋の矩形は壁の中心線なので（壁厚 0.2〜0.26）、`inner = inset(rectOf(room), 0.12)` を使う。

### 6.2 盾 1 個の検査（すべて満たすときだけ置く。順番どおり）

`cov` = いまの `covers` から、この盾の元の家具を除いたもの。中心は 0.05 刻みに丸める。

1. 箱が `inner` に収まる。
2. `makesTightWallSlot(inner, r)` が false、かつ 4 辺の隙間がどれも 0.5 より大きく 0.9 未満でない。**既存の関数は長さ 0.8 未満の家具を見逃す**（`SLOT_MIN_RUN`。`Placement.ts:14-25`）ので、後半の条件が要る。試作では、これが無いと幅 3m 以下の通路の中央の箱で扉の分断が 300 マップ中 9 組起き、足すと 0 になった。
3. 部屋の中の手すり・腰壁（B12）から 0.9 以上。
4. `blocked(cov, box, map, PROP_PASS_GAP)` が false（家具・ドア・連絡口・階段・開始位置）。
5. `people` の全員から、箱の**矩形**までの距離が 0.45 以上（`blocked` は中心間の距離しか見ず、幅 1.8 の盾では足りない）。
6. `items` から 0.3 以上。
7. 持ち場の点 `中心 − n × (depth/2 + 0.45)` が `inner` の内側 0.3 にあり、`cov`・自分・部屋の中の壁から 0.32 以上（マットレスは除く）。
8. `roomReach` を、障害物 = 同じ階の `cov` + 部屋の中の壁 + 階段の足元、で呼ぶ。`connected` が悪化せず、`unreached` が**何も取り除く前**の値より増えない。各開口の内側 1m 以内に立てる点が残る。階段口は、足元の点を `x` `z` に入れた仮の `DoorDef` として開口に加える（`roomReach` は `x` `z` だけを使う）。持ち場の点も届く側にある。
9. 箱の四隅と持ち場の下に、上面が部屋の床と同じ高さ（±0.1）の `floors` がある。`floors` が空のマップでは省く。

どれかに落ちたら、次の元の家具、次に足す箱・椅子、で試す。

### 6.3 置く順番

`target = rng.int(min, max)`。陣形が `target` に届いたら終わる。1 つの部屋に陣形は 1 つ。

**① 正面側の 1 か所（最優先）**
- 部屋の順: `hop` の小さい順（0〜4）、同じなら面積の広い順。`hop` 0〜1 が「最初の部屋かホール」。
- 1 部屋ごとに、`row` を 3 個 → 2 個 → 1 個、次に距離 2〜3 の 1 個、最後に `single` を試す。1 つ置けたら終わり、`entryRoomId` に書く。
- 実測の歩数: 小は 0 歩 97・1 歩 3。中は 0 歩 87・1 歩 12・2 歩 1。大は 0 歩 90・1 歩 1・2 歩 1・3 歩 7・4 歩 1（2 歩以上はほぼ貨物船の狭い通路）。

**② 拠点の半円**
- 点数 = 人質 1.5 × 人数 + 容疑者 2 × 人数 + 0.4 × `hop` + min(2, 面積/20)。人数は `applyMissionRoster` 後。上位 4 部屋を順に試し、短辺 4.5 以上で置けた最初の部屋に決める。

**③ 容疑者のいる部屋の 1 つ**
- 容疑者の多い順に `single`。上限は小 1・中 2・大 3。廊下より先に置くのは、盾の裏の容疑者を増やすため。

**④ 廊下の互い違い**
- `hop` の小さい順。上限は `maxStagger`。

**⑤ 残り**
- 容疑者の多い順（同数は `hop` の順）に、使っていない部屋へ `single`。

**⑥ マットレス（陣形に数えない）**
- `rng.chance(mattressChance)` のとき、マップで 1 個まで。②の部屋、次に③の部屋から、`bed` があり、室内用でない窓のある部屋を探す。窓の中心の前、内壁に接して置き、n は外向き。検査は 7 を除いてすべて。`bed` のある部屋が無ければ置かない。

### 6.4 陣形ごとの座標

o = `via` の位置、v = 内向き、n = −v、t = v に直交する軸（v が X なら Z、v が Z なら X）。

| 陣形 | 盾の中心 | 試す順 | 成立 |
|---|---|---|---|
| `row`（ホールの列、k 個） | `o + v·d + t·(s + (i − (k−1)/2)·2.65)`。隙間は 0.85 以上空き、6.2 の検査で 0.9 以上に絞られる。向き n | d は 3〜6 を 0.5 刻みで 4 に近い順。s は 0、±0.6、±1.2、±1.8、±2.6、±3.4 | k 個全部 |
| `semicircle`（半円、4 個） | 中心 A = v 方向に部屋の奥行の f、t 方向に部屋の中心 + u。前 2 個: `A + n·R ± t·1.3`（向き n）。脇 2 個: `A ± t·(R+0.6)`（向き ±t） | R は 2.4・2・1.6、f は 0.7・0.6・0.8・0.5、u は 0・±0.8・±1.6 | 3 個以上 |
| `stagger`（廊下、2〜3 個） | 長い軸に 2.4 間隔。左右の内壁へ交互に、隙間 0.02 で寄せる。幅 = min(1.2, 短辺 − 1.24)。`stacked_boxes` か、同じ部屋の元の家具。向きは長い軸で `via` の側 | 始点 1.8〜3.8 を 0.4 刻み、左右の始まり 2 通り | 2 個以上 |
| `single` | 部屋を 0.4 格子で調べ、o から 2.2 以上。`\|距離 − 4\| + 0〜0.3 の乱数` の小さい順に 160 点まで。向き n | 同左 | 1 個 |

`stagger` は短辺 2.4〜4.0、長辺 6 以上の部屋だけ。

### 6.5 持ち場の割り当て（`assignSiegePosts`）

1. 持ち場の一覧を `covers` から作る（`SIEGE_SHIELD_PROPS` のうちマットレス以外。n は `yaw` から）。突入口の適用で人や `allies` が動いても影響しない。
2. 上限 = `ceil(容疑者の人数 × postShare)`。
3. 部屋と階が同じ（容疑者, 持ち場）の組を全部作り、距離の短い順に並べる。同点は容疑者の id、盾の並び順。
4. 上から、どちらも未使用で、持ち場の 0.7 以内にほかの人（移した人は移した後の位置）がいない組を採る。上限で終わる。
5. 採った容疑者: `x` `z` = 持ち場、`yaw` = n を向く角度、`post = { crouch: 盾の高さ < 1.0, nx, nz, holdSec: cfg.postHoldSec }`。高さ 1.2 の盾では立って構える。

盾のある部屋にいる容疑者は、実測で小 35%、中 42%、大 53%。これが移せる人数の上限になる。

### 6.6 時間

- 試す回数は上の表で上限が決まる（構造で有限）。毎フレームの処理は無い。
- 読み込み時の追加は、試作の実測で中央値 10〜21 ms、最大 171 ms（開発機の Node）。端末での所要時間は保証しない。
- 段 2 の AI は、容疑者 1 人につき毎フレーム定数回の計算だけを足す。

## 7. 既存コードとの接続

### 7.1 変更するファイル

| ファイル | 変更 | 段 |
|---|---|---|
| `src/world/PropClearance.ts`（新規） | §3.2 | 1 |
| `src/world/MotifScenes.ts` | 移した関数を読み込みに変える | 1 |
| `src/world/SiegeDressing.ts`（新規） | 段 1 は `applySiegeDressing`、段 2 で `assignSiegePosts` を足す | 1・2 |
| `src/core/types.ts` | §2.1、`SiegeDressingConfig` | 1（`post` は 2） |
| `src/core/DataLoader.ts` | 既定値 2013 行付近、検証 2141 行付近、`stage2` 3315 行 | 1 |
| `public/data/siege.json` | §2.4 | 1 |
| `tools/map-review/export.ts` `types.ts` | 下記 | 1 |
| `src/App.ts` | 308 行の直後に `map = assignSiegePosts(map, siegeCfg.dressing)` | 2 |
| `src/ai/shared/SiegePost.ts`（新規）、`EnemySuspect.ts`、`Accomplice.ts` | §7.4 | 2 |
| `AGENTS.md` | Layout と Quirks に 1 行ずつ | 2 |

**`map:export` は今のままでは盾を数えられない。** `export.ts` は `generateMap` → `validateMap` の結果をそのまま調べ、`stage2` を通らない。`validateMap` の後に `applyEntryStaging` と `applySiegeDressing` をかけ、`siege.json` は `validateSiege` で読む。待機エリアが加わるので、敷地の大きさなどの統計値は今と変わる。

### 7.2 既存機能への影響

| 機能 | 根拠 | 影響と扱い |
|---|---|---|
| 屋上階段 | `EntryStaging.ts:583,695` が重なる家具を消してから階段を足す | 盾はその後に置くので消されない。階段は `map.stairs` にあり、保護矩形で避ける |
| 待機エリアの車両・隊員の位置 | `EntryStaging.ts:805` が `covers` を障害物に使う | 先に終わっている。盾は屋内だけなので重ならない |
| 配電盤 | `BreakerPanel.ts:140-147` が、壁の手前 0.8 から高さ `MOUNT_Y` で当たりを調べる | 棚を取り除いたり 1.9 のマットレスを置いたりすると位置が変わり得る。実測は 300 マップで 4 件移動、消失 0 件。シードで決まるので許容する。0.94〜1.2 の盾の手前 0.9 は P6 で空く |
| ドアの罠 | `DoorTraps.ts:216`（`rig`）はドアだけを見る。爆風は `hasLineOfSight`（71 行） | 設置は不変。盾の裏の人は爆風を受けにくくなる（意図どおり） |
| 窓の補強 | `WindowBarricadeGroup.ts:169-184`、`Fortify.ts:34` の `WINDOW_REACH` 1.7 | 0.94〜1.2 の盾は手が届く。マットレスの前からも 1.7 以内。塞ぐ窓は 1 つまで |
| アーチの補強 | `archOpenings.ts:98,194` は壁と `rail` だけを見る | 検出は不変。連絡口の前後 1.25 は保護される |
| 人質の位置 | `applyMissionRoster` 後の位置も避ける（P8） | 動かさない |
| 編成 | `MissionRoster.ts:84`（`freeSpots`）は家具を見ない | 6.1 の 1 で先に求めて避けるので、盾の中に人が増えない |
| ミニマップ・ブリーフィング | `Minimap.ts:446-452` が `covers` を描く | 盾も家具と同じ色で出る。変更しない。盾の位置から拠点を推測できる点は許容する |
| リプレイ | `App.ts:490` が `App` 内の `map` を渡し、`ReplayScreen.ts:298` が同じ描画を使う | 変更なしで盾が写る |
| 静的バッチ | `WorldBuilder.ts:265-288`、`184` | 盾は `buildScenery` の部品として 1 つにまとまる。部品の材質は既存のものを使うこと（新しい材質は描画の回数を増やす） |
| 部品が未登録のとき | `Scenery.ts:1554-1557` が null を返し、`WorldBuilder.ts:270` が木の箱で描く | 部品の依頼より先に取り込んでも動く |
| 床のデカール | `Decals.ts` は床と壁だけ | 影響なし |
| 日替わり事件 | `DailyChallenge.ts` のシードの式は不変 | 間取りは同じ。家具だけ公開の前後で変わる |

既存テスト: `loadStageMap` を呼ぶテストは無く、`generateMap` を直接使うので、段 1 で期待値は変わらない見込み（この依頼では実行していない）。

### 7.3 AI が盾を選ぶ条件（実測）

幅 1.6・厚み 0.5 の盾を、入口から 3・4.5・6m に置いて既存の関数を呼んだ結果。

| 関数 | 条件（行） | 高さ 0.94 | 1.0〜1.1 | 1.2 |
|---|---|---|---|---|
| `findAmbushSpot`（`Ambush.ts:191`） | 高さ 0.5〜1.35 の `cover`（201）。しゃがみ目線 0.95 から入口が見える（232-234） | 真裏から見える | 見えず候補から外れる | 同左 |
| `findCover`（`SwatModeCombat.ts:1411`、`SuspectModeCombat.ts:1304`） | 高さ 1.5 未満でしゃがむ（1446）。胸 0.85 が相手から見えない（1458） | 4.5m 以上で隠れる。3m では隠れない | 隠れる | 隠れる |
| `findAlertCover`（`SwatModeCombat.ts:229`） | 高さ 1.1 の点が見えない（259-274） | 選ばない | 選ばない | 真裏を選ぶ |
| 視覚（`perception.json` の `eyeHeight` 1.55） | 姿勢に関係なく 1.55 から見る | 盾越しに見える | 見える | 見える |
| 発砲（`SwatModeCombat.ts:1249`） | 銃口は常に 1.25 | 盾越しに撃てる | 撃てる | 撃てる |

- **計画の「高さ 0.9〜1.2 なら、そのまま遮蔽として使う」は一部しか成り立たない。** `findAmbushSpot` は 0.94 でも真裏を最高点にせず、3 つの距離すべてで横の位置や部屋の隅を選んだ（外から見えない点に +4、横にずれた点に +1.5）。物音がすると、盾の裏の容疑者は隅へ歩いて離れる。
- しゃがんだ体の高さは 1.15（`HumanoidBody.ts:22`）なので、0.94 の盾から約 0.2 出る。撃ち返せる的が残る。

### 7.4 持ち場を守る AI の変更（段 2。必要）

変更なしだと、開始時は立ち姿で（`BARRICADED` の `enter` が `setPose('stand')`。`EnemySuspect.ts:185`、`Accomplice.ts:141`）、巡回の間隔 4〜22 秒で持ち場を離れる（`patrolChance` 0.25〜0.85）。

`SiegePost` は `def.post` があるときだけ作る。`StateMachine` は**コンストラクタの中で最初の `enter` を呼ぶ**ので、`fsm` を作る前に代入する。秒数は `def.post.holdSec` で届くので、`CombatContext` は変えない。

| 場所 | 変更 |
|---|---|
| `BARRICADED` の `enter`（両方） | `post.holding` かつ `crouch` なら `setPose('crouch')`、ほかは今のまま |
| `updateBarricaded`（`EnemySuspect.ts:887`、`Accomplice.ts:635`） | 窓越しに身を引く処理の後（SWAT モードは `tryAlertShield` の後）に、`holding` なら `tick`・`face` して戻る。巡回と `updateAlertHide` はしない |
| `tryBeginAmbush`（`EnemySuspect.ts:969`） | 確率の抽選（993）と入口の決定（1022 付近）は今のまま。`holding` で、入口が `covers()` の側なら、`findAmbushSpot` の代わりに持ち場を使う（`x` `z` は持ち場、`crouch` は `post.crouch`、`aim` は入口の高さ 1.1、`doorwayId`、`score: 0`） |
| `onHeardNoise`（`EnemySuspect.ts:1392`、`Accomplice.ts:835`） | `holding` で音が `covers()` の側なら、調査・増援の移動と `findAlertCover` を始めず、`ALERT` で音の方を向く。背後なら `release()` して今の処理へ進む |
| 持ち場を外れる条件 | 0.6 より離れた、`holdSec` を過ぎた、背後の音、閃光、催涙ガスの退避、`BARRICADED`・`ALERT` 以外への遷移、人質の盾の開始 |

外れた後は今の AI と同じ。`ai_profiles.json` の数値と `findAmbushSpot`・`findCover` は変えない。

**容疑者モード:** 仲間は `applyMissionRoster` 後の同じ `entities` から作るので、持ち場も同じ。プレイヤーは `prepareSuspectMode`（`SuspectMode.ts:43-67`）が容疑者から 1 人を選んで入れ替わるため、盾の裏から始まることがある。位置はそのまま使い、向きは今の式（突入口の方向）のまま、姿勢は立ち。`post` は使わない。

## 8. エラー処理・安全側の既定

`validateSiege` に `readDressing` を足す。`dressing` が無い、またはキーが欠けているときは `DEFAULT_SIEGE.dressing`（§2.4 と同じ値）で補う。

| キー | 範囲 | 不正なとき |
|---|---|---|
| `enabled` | 真偽値 | `DataError` |
| `formations.<規模>.min` / `max` | 0〜12 の整数、`min <= max` | `DataError` |
| `maxStagger.<規模>` | 0〜6 の整数 | `DataError` |
| `mattressChance` `postShare` | 0〜1 | `DataError` |
| `postHoldSec` | 0〜600 | `DataError` |

- 配置で置けないことはエラーにしない（B6・B8）。`console` への出力もしない。
- 3 つの規模は `small` `medium` `large` の固定キー。規模を決められない `map.id` は `medium`。
- 既存の不具合（範囲外）: `DataLoader.ts:2141` の `entry.vehicleGap.max` は、`vgo` でなく `go`（交渉の `powerGate`）を読むため、JSON の値が効かず常に既定値になる。今は既定値と同じ 2.4 なので害は無い。同じ変数名の取り違えに注意する。

## 9. 確認の設計（新しいテストは書かない。`npm run map:export` で数える項目）

`export.ts` が次を計算し、`MapReviewStats` に数を、`issues` に違反を出す。最後の行に合計を表示する。

| ID | 性質 | 数え方・違反コード | これを破る変更の例 |
|---|---|---|---|
| C1 | P1・P13 | 同じ入力で 2 回作り、`covers` と `dressing` の JSON が一致。もう一度かけても一致。`SIEGE_NONDETERMINISTIC`（error） | `Math.random` を使う、`map.dressing` の確認を外す |
| C2 | P2・P9 | §4 の各フィールドの参照が同じ。盾の寸法と `yaw`。`SIEGE_LAYOUT_CHANGED`（error） | 部屋の配列を作り直す、45 度に置く |
| C3 | P3 | 切り出しの前後で `--seeds` に同じ値を渡し、`generateMap` の出力の JSON を比べる（手順は下） | `blocked` の順序や許容差を変える |
| C4 | P4〜P7 | 盾ごとに 6.2 の 1〜4・7 を、完成したマップでもう一度調べる。盾のある部屋で、半径 0.4 の点が開口どうしを結べるかを、盾を入れる前と比べる。`SIEGE_BLOCKS_PATH`（error） | 4 辺の隙間の条件を外す（試作では 9 組） |
| C5 | P8 | 盾と、`applyMissionRoster` 後の人物の距離 0.45 未満。`SIEGE_OVERLAPS_PERSON`（error） | 6.1 の 1 で元の人物だけを使う |
| C6 | P10 | `siegeFormationCount` `siegePropCount` を統計に足す。2 未満は `SIEGE_FEW`（warning）、`entryRoomId` が null は `SIEGE_NO_ENTRY`（warning） | ①の部屋の候補を 0 歩だけにする |
| C7 | P11 | §2.3 の動かさない prop の数を前後で比べる。`SIEGE_FIXED_REMOVED`（error） | 機内の `sofa` を表に入れる |
| C8 | P12 | 段 2 で `siegePostCount`（移した人数）を統計に足す。部屋・階・人数・id を前後で比べる。`SIEGE_POST_INVALID`（error） | 隣の部屋の盾へ移す |

C3 の手順: 切り出しの前のコミットで `npm run map:export -- --random 0 --seeds 1,2,…,30 --out <一時フォルダ A>`、後で B に出し、各 `map` を比べる。`map:export` に `stage2` を足す変更は、この比較の後のコミットに分ける。

## 10. 受け入れ基準と未確認

| ID | 基準 | 方法 |
|---|---|---|
| A1 | `npx tsc --noEmit` と `npm run build` が終了 0 | 両段 |
| A2 | C3 の差が 0 件 | 段 1 |
| A3 | `npm run map:export -- --random 30` で `SIEGE_*` の error が 0 件、生成の失敗と `ISOLATED_ROOM` が増えない | 両段 |
| A4 | 同じ出力で、陣形 2 か所以上が全マップ、`SIEGE_NO_ENTRY` が 1% 以下、目安の下限に届くマップが小・中 98% 以上、大 90% 以上 | 段 1 |
| A5 | 盾の裏に 1 人以上いるマップが、小 75% 以上、中 85% 以上、大 90% 以上 | 段 2 |
| A6 | 開発ビルドで民家・銀行・スーパー・機内の画面を撮り、盾が浮かず、扉をふさがず、入口に裏を向けていない | 両段。実装者が撮り PL が見る |
| A7 | 開始から 60 秒（`window.__cqbStep`）で、持ち場の容疑者が物音なしなら動かない | 段 2 |

**人の目が要るもの（未確認）:** 立てこもって見えるか、難しすぎないか、隊員が実際のプレイで詰まらないか。試作の通行の確認は、部屋ごとの格子の計算であり、隊員 AI を動かしたものではない。マットレスと持ち場の AI は試作していない。

## 11. 審査チェックリスト

**設計**
- [ ] §2.2 の高さ 2 種が、§7.3 の実測と合っている。
- [ ] 保証できない項目が §4 の「保証しないこと」に分けてある。
- [ ] §6.2 の検査が P4〜P8 をすべて含む。

**段 1 の実装**
- [ ] 切り出した関数の本体が元と同じで、`activeStageRects` を 2 か所で渡している。
- [ ] 乱数の種が既存と別で、`Math.random` が無い。
- [ ] 部屋の矩形でなく、0.12 内側の矩形で隙間を測っている。
- [ ] 人物との距離を、箱の矩形までで測り、編成後の人物も使っている。
- [ ] 元の家具は、盾を置けたときだけ取り除いている。機内の `sofa` と `chair` を残している。
- [ ] B1〜B15 のとおり動く。A1〜A4 の出力がある。

**段 2 の実装**
- [ ] `assignSiegePosts` が `applyMissionRoster` の後にある。
- [ ] `post` を `fsm` より前に代入している。
- [ ] `post` の無い容疑者の動きが今と同じ（分岐がすべて `holding` の中）。
- [ ] 持ち場を外れる条件が 7 つともある。待ち伏せの確率の抽選を残している。
- [ ] B16〜B21 のとおり動く。A1・A3・A5・A7 の結果がある。

## 12. 製造の順序・リスク・未決事項

### 製造の順序

| 段 | 目的 | 変更ファイル | 完了の基準 |
|---|---|---|---|
| 1 配置 | 盾を置き、数えられるようにする | `PropClearance.ts`（新）、`SiegeDressing.ts`（新）、`MotifScenes.ts`、`types.ts`、`DataLoader.ts`、`siege.json`、`tools/map-review/export.ts`・`types.ts`（8 個） | A1〜A4、A6 |
| 2 容疑者の位置 | 盾の裏で構え、持ち場を守る | `SiegeDressing.ts`、`SiegePost.ts`（新）、`types.ts`、`App.ts`、`EnemySuspect.ts`、`Accomplice.ts`、`tools/map-review/export.ts`・`types.ts`、`AGENTS.md`（9 個） | A1、A3、A5〜A7 |

段 1 のコミットは 3 つに分ける: ①切り出しだけ（ここで C3）、②配置と設定、③`map:export`。

### リスク

| リスク | 対応 |
|---|---|
| 持ち場を守ることで難しくなる | 待ち伏せの確率は変えない。`postShare` と `postHoldSec` を JSON で下げられる |
| 大学・客船・ホテルの登録と `types.ts`・`MotifScenes.ts` が衝突する | 登録の依頼を先に取り込み、段 1 はその後の `develop` から始める |
| 部品の見た目が §2.2 の寸法と合わない | `Builder` は `def` の寸法に合わせて作る決まり。A6 で見る |
| 盾の裏が正面からしか守れない | 意図どおり（裏口・屋上からの突入が有利になる） |

### 未決事項（暫定の値で書いてある）

| # | 質問 | 暫定 |
|---|---|---|
| Q1 | 盾の高さを、撃つ用 0.94 と隠れる用 1.2 の 2 種類に限ってよいか | よい |
| Q2 | 持ち場を最長 120 秒守らせる AI の変更（§7.4）を段 2 に入れてよいか。入れないと数秒〜20 秒ほどで離れる | 入れる |
| Q3 | 盾の裏に誰もいないマップ（小で 16%）を許すか。隣の部屋から 1 人移せば減る | 許す（同じ部屋だけ） |
| Q4 | `map:export` を、待機エリアと盾をかけた後のマップを調べるように変えてよいか。統計の値が今と変わる | よい |
| Q5 | 編成が元から家具の中に人を置く不具合（300 マップで 90 人前後）と、`vehicleGap.max` の読み違いを、別の依頼で直すか | 別の依頼 |
