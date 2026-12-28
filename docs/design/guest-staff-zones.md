# プログラム設計書: 客用／従業員用に分かれた建物（客船・豪華客船・ホテル）

- 対象 WP: `guest-staff-zones`（区分 C: 設計書・第 2 版／設計審査所見 1〜13 反映済み）
- 前提計画: ユーザー承認済み計画（2026-12-28）「3. 客船」「4. ホテル」「出現のしかた」
- 参照設計書:
  - [new-facilities-motel-museum-biolab-supermarket-cargo-ship.md](./new-facilities-motel-museum-biolab-supermarket-cargo-ship.md)（貨物船・スーパーマーケットの専用生成器と過去の立ち往生対策）
  - [entry-points.md](./entry-points.md)（待機エリア・車両・裏口・屋上降下）
  - [opening-standoff.md](./opening-standoff.md)（突入開始時の膠着）

---

## 1. 目的と範囲

### 目的
客用エリア（絨毯・木目・暖色の灯り・広い射線）と従業員用エリア（鋼板または打ち放しコンクリートとタイル・配管・警告表示・白く暗い灯り・狭く入り組んだ近距離戦）を明確に分離しつつ、「関係者以外立入禁止」の境界扉と従業員階段で接続した 3 種類の専用建物（客船 `ferry`・豪華客船 `cruise_liner`・ホテル `hotel`）を実装するための設計を定める。また、3 船（貨物船・客船・豪華客船）で共通利用する海面の見た目描画を設計する。

### 含むもの
- 客用／従業員用の区割り・専用階段室共通部品 `src/world/generator/ZonedLayout.ts`
- 客船・豪華客船の生成器 `src/world/generator/PassengerShipGenerator.ts`（`type: 'passenger_ship'`、テンプレート `public/data/generators/ferry.json` / `cruise_liner.json`）
- ホテルの生成器 `src/world/generator/HotelGenerator.ts`（`type: 'hotel'`、テンプレート `public/data/generators/hotel.json`）
- 部屋ゾーン（`guest` / `staff`）に応じた床・壁・天井・照明色の切替（`WorldBuilder.ts`・`Motif.ts`・`Decals.ts`）
- 境界扉の「関係者以外立入禁止」プレート描画（`DoorDef.restricted`・`Door.ts`）
- 新規 prop 5 種（機関・配管棚・ビュッフェ台・ゲーム台・劇場座席列）の `Scenery.ts` 登録と既存 prop の流用
- 3 船共通の海面描画（`SiegePerimeter.ts` の「海の矩形」による一括除外・`subtractRects` アスファルト切り欠き、および客船・豪華客船の岸壁縁封鎖）
- `stages.json` への `late: true` 追加・ブリーフィング文・日英翻訳

### 含まないもの（範囲外・別 WP）
- 立てこもり家具（`SiegeDressing.ts`・`SceneryBarricade.ts`）の配置（別設計書 `docs/design/siege-dressing.md`）
- 大学モチーフ（モジュラー生成側。別タスク 2B）
- 貨物船 `CargoShipGenerator.ts` の間取り・部屋・床スラブ出力の変更（海面は `SiegePerimeter.ts` 側のみで描画し、貨物船の生成出力は一切変えない）
- ドアを家具で塞ぐ機能、家具を動かす・壊す操作
- 新規ユニットテスト／E2E／ブラウザテストの作成（ディレクター方針。公開前の一括回帰テストは別依頼）

---

## 2. データ構造と保存

### 2.1 型拡張（`src/core/types.ts`）

すべての追加フィールドは **省略可能（optional）** とし、既存マップ・既存テンプレート・既存セーブデータへの破壊的変更を起こさない。

| 型 | 追加フィールド | 型・単位 | 既定値（省略時） | 用途 |
|---|---|---|---|---|
| `RoomDef` | `zone?` | `'guest' \| 'staff'` | `undefined` | 客用／従業員用の識別。`WorldBuilder` の壁・天井・照明色切替と `Decals` の警告表示判定に使う |
| `DoorDef` | `restricted?` | `boolean` | `false` | `true` のとき「関係者以外立入禁止」扉。`Door.ts` が扉板両面にプレートを描く |
| `DRoom`（`DedicatedCommon.ts`） | `zone?` | `'guest' \| 'staff'` | `undefined` | 生成器内部から `toRoomDefs` 経由で `RoomDef.zone` へ写す |
| `DOpening`（`DedicatedCommon.ts`） | `restricted?` | `boolean` | `false` | `openingsToDoors` 経由で `DoorDef.restricted` へ写す |
| `MotifId` | `'ferry'`, `'cruise_liner'`, `'hotel'` | 文字列リテラル | — | `MOTIF_IDS` および `DEDICATED_MOTIF_IDS` に追加（`LATE_MOTIF_IDS` はモジュラー用なので入れない） |
| `MotifAtmosphere`（`Motif.ts`） | `staffLights?` | `readonly number[]`（0xRRGGBB） | `undefined`（`roomLights` を使用） | `zone === 'staff'` の部屋の点光源・拡散板の色 |
| `MotifAtmosphere`（`Motif.ts`） | `staffIntensity?` | `number`（無次元光量） | `roomIntensity * 0.7` | `zone === 'staff'` の部屋の照明強度（白く暗い灯り） |
| `MotifDef`（`Motif.ts`） | `guestWallTex?` | `TextureName` | `interiorTex` | `zone === 'guest'` の部屋に面する内壁材 |
| `MotifDef`（`Motif.ts`） | `staffWallTex?` | `TextureName` | `interiorTex` | `zone === 'staff'` の部屋に面する内壁材 |
| `MotifDef`（`Motif.ts`） | `staffCeilingTex?` | `TextureName` | `ceilingTex` | `zone === 'staff'` の部屋の天井材・直上スラブ下面材 |
| `MotifDef`（`Motif.ts`） | `restrictedSign?` | `'CREW ONLY' \| 'STAFF ONLY'` | `'STAFF ONLY'` | `Door.ts` の立入禁止プレート文言（船 = `CREW ONLY`、ホテル = `STAFF ONLY`） |

### 2.2 定数の置き場（単一箇所）

| 定数名 | 置き場 | 値 | 役割 |
|---|---|---|---|
| `SHIP_MOTIF_IDS` | `src/core/types.ts` | `new Set<MotifId>(['cargo_ship', 'ferry', 'cruise_liner'])` | 海面描画・`NO_ROOF_MOTIFS`・`CREW ONLY` 判定の単一正本 |
| `ZONED_MOTIF_IDS` | `src/core/types.ts` | `new Set<MotifId>(['ferry', 'cruise_liner', 'hotel'])` | 部屋ごとの壁面塗り分け（`buildRoomAwareWalls` + `buildFloorSlabs`）を使う専用モチーフの集合 |
| `NO_ROOF_MOTIFS` | `src/world/EntryStaging.ts` | `new Set<string>(['air_force_one', ...SHIP_MOTIF_IDS])` | ヘリ屋上降下を無効化するモチーフ（`hotel` は含めない） |

### 2.3 生成テンプレート型（`src/core/types.ts`）

#### `PassengerShipGeneratorTemplate`（`type: 'passenger_ship'`）
`ferry.json`（中・2〜3 層）と `cruise_liner.json`（大・3 層＋吹き抜け大広間）の両方を 1 つの生成器で扱う。

```ts
export interface ZonedRoomDef extends DedicatedRoomDef {
  zone: 'guest' | 'staff';
  /** 省略時はゾーン既定の床材（guest: carpet / wood, staff: metal / tile） */
  floorMaterial?: string;
}

export interface PassengerShipGeneratorTemplate {
  type: 'passenger_ship';
  id: 'ferry' | 'cruise_liner';
  motif: 'ferry' | 'cruise_liner';
  name: string;
  summaries: string[];
  wallThickness: number;        // 0.2
  slabThickness: number;        // 0.2
  ceilingHeight: number;        // 2.8
  snap: ModularSnap;            // 0.25
  maxAttempts: number;          // 40
  stairs: {
    steps: number;              // 15 (H = 15 * 0.2 = 3.0m)
    rise: number;               // 0.2
    run: number;                // 0.27 (Fl = 4.05m)
    width: number;              // 1.15（従業員階段・左舷外階段）
    guestWidth: number;         // 1.5（ferry）/ 1.8（cruise_liner）
    gangwayWidth: number;       // 1.5（客用）/ 1.4（従業員用）
    landing: number;            // 1.85（階段室両端の踊り場。4.05 + 1.85*2 = 7.75m）
    railHeight: number;         // 1.05
  };
  hull: {
    beam: NumRange;             // ferry: 13.5..15.0, cruise_liner: 18.5..21.0
    foreDeckLength: NumRange;   // ferry / cruise_liner: 6.5..7.5（下限 6.5m: 左舷外階段 4.05m + 踊り場 2.45m）
    promenadeWidth: NumRange;   // ferry: 1.75..1.75, cruise_liner: 1.75..2.0（下限 1.75m: 階段幅 1.15 + 0.6）
    guestLength: NumRange;      // ferry: 13.25..14.5, cruise_liner: 中央客用帯 11.5..13.0（アトリウム 9.0m 別）
    staffLength: NumRange;      // ferry: 10.25..11.25, cruise_liner: 10.5..12.0（階段室 7.75m + 前室 >= 2.5m）
  };
  /** true で 1〜2 層貫通の吹き抜け大広間を生成（cruise_liner のみ true） */
  atrium: boolean;
  /** 3 層目の生成確率（ferry: 0.5、cruise_liner: 1.0） */
  thirdDeckChance: number;
  corridorWidth: { guest: number; staff: number }; // ferry: 2.4 / 2.1, cruise_liner: 2.5 / 2.1（下の「段 2 の実装で決めたこと」）
  names: {
    pier: string;
    foreDeck: string;
    atrium: string;
    atriumFoyer: string;
    atriumGallery: string;
    guestCorridor: string;
    staffCorridor: string;
    staffVestibule: string;
    staffLanding: string;
    guestStair: string;
    staffStair: string;
    promenadeStarboard: string;
    promenadePort: string;
  };
  decks: {
    deck1Guest: { count: NumRange; defs: ZonedRoomDef[] };
    deck1Staff: { count: NumRange; defs: ZonedRoomDef[] };
    deck2Guest: { count: NumRange; defs: ZonedRoomDef[] };
    deck2Staff: { count: NumRange; defs: ZonedRoomDef[] };
    deck3Guest: { count: NumRange; defs: ZonedRoomDef[] };
    deck3Staff: { count: NumRange; defs: ZonedRoomDef[] };
  };
  pier: { depth: number; bollards: NumRange };
  window: { width: number; height: number; sill: number; spacing: number };
  site: DedicatedSiteDef;
  door: DedicatedDoorDef;
  furnitureGap: number;         // 0.9（Placement.PROP_PASS_GAP 準拠）
  wallClearance: number;        // 0.9
  entities: ModularEntitiesDef;
}
```

#### `HotelGeneratorTemplate`（`type: 'hotel'`）
※ 所見 7 に従い、`guestRoomDepth` はテンプレート入力から外し、2・3 層の客室奥行は `(D - Sd - guestCorridorWidth)` を前後 2 列に計算配分する（`Rg = snap((D - Sd - 2.4) / 2, 0.25)`, `Fg = D - Sd - 2.4 - Rg`）。

```ts
export interface HotelGeneratorTemplate {
  type: 'hotel';
  id: 'hotel';
  motif: 'hotel';
  name: string;
  summaries: string[];
  wallThickness: number;        // 0.2
  slabThickness: number;        // 0.24
  ceilingHeight: number;        // 2.96（H = 3.2m = 16 * 0.2）
  snap: ModularSnap;            // 0.25
  maxAttempts: number;          // 40
  stairs: {
    steps: number;              // 16
    rise: number;               // 0.2
    run: number;                // 0.27 (Fl = 4.32m)
    guestWidth: number;         // 1.6（2列 + 0.55m 隙 = 3.75m <= Fg）
    staffWidth: number;         // 1.15（2列 + 0.45m 隙 = 2.75m <= Sd - 1.75）
    landing: number;            // 1.84（4.32 + 1.84*2 = 8.0m）
    railHeight: number;         // 1.05
  };
  building: {
    width: NumRange;            // 24.0..28.0
    depth: NumRange;            // 18.5..21.0
    staffBandDepth: NumRange;   // 裏側従業員帯の奥行 Sd = 6.25..7.0（従業員通路 1.75m を含む）
    guestCorridorWidth: number; // 2.4
    staffCorridorWidth: number; // 2.1（下の「ホテルの通路の幅」）
    serviceLinkWidth: number;   // 1.8（2・3 層で従業員通路と客室廊下を結ぶ連絡通路）
    frontPorticoDepth: number;  // 正面アプローチ 4.5
    rearYardDepth: number;      // 裏手搬入ヤード 5.5
    stairHallDepth: number;     // 1 層の階段ホールの奥行 2.0
  };
  names: {
    frontApproach: string;
    rearYard: string;
    lobby: string;
    guestCorridor: string;
    staffCorridor: string;
    serviceLink: string;
    stairHall: string;
    guestStair: string;
    staffStair: string;
  };
  floors: {
    f1Guest: { count: NumRange; defs: ZonedRoomDef[] };
    f1Staff: { count: NumRange; defs: ZonedRoomDef[] };
    upperGuest: { roomsPerSide: NumRange; defs: ZonedRoomDef[] };
    upperStaff: { count: NumRange; defs: ZonedRoomDef[] };
  };
  window: { width: number; height: number; sill: number; spacing: number };
  site: DedicatedSiteDef;
  door: DedicatedDoorDef & { entranceWidth: number; dockWidth: number };
  furnitureGap: number;         // 0.9
  wallClearance: number;        // 0.9
  entities: ModularEntitiesDef;
}
```

### 2.4 保存と互換性
- `localStorage` の新規キーは追加しない。
- お気に入りシード（`cqb.favorites.v1`）・共有 URL（`?seed=...&motif=ferry` 等）は既存の `MotifId` 保存・解釈をそのまま利用する。
- 旧セーブ・既存 JSON に `RoomDef.zone` / `DoorDef.restricted` が無い場合は `undefined` / `false` として従来どおり動作する。

---

## 2.5 各建物・各層の平面図・割り付け表・検算結果

### 既存マップの屋内面積実測値（基準）
現行生成器で各 30 シード（`seed = s * 1009`, `s = 1..30`）を実生成して計測した値（`outdoor: false` の部屋 `width × depth` 合計）。

| テンプレート | 規模 | 層数 | 屋内面積 最小〜最大 (m²) | 中央値 / 平均 (m²) | 屋内室数（平均） | 敷地平均 W×D (m) |
|---|---|---|---|---|---|---|
| `house` | 中 | 1〜3 | 477.6 〜 1291.1 | 847.8 / 876.6 | 10〜29 (19.3) | 39.2 × 41.4 |
| `supermarket` | 中 | 1 | 527.4 〜 775.8 | 622.8 / 627.6 | 8〜10 (8.9) | 39.8 × 41.6 |
| `downtown` | 中/大 | 3 | 701.4 〜 846.0 | 775.5 / 776.2 | 23〜29 (25.3) | 31.3 × 29.9 |
| `embassy` | 大 | 1〜3 | 1054.4 〜 2351.5 | 1710.3 / 1755.7 | 15〜40 (28.3) | 54.1 × 55.7 |
| `cargo_ship` | 大 | 3 | 356.8 〜 500.4 | 424.6 / 425.4 | 14〜18 (15.2) | 38.7 × 39.6 |

### 階段室・外階段・吹き抜けの共通ルール（所見 1〜5 反映）
- **専用階段室（所見 1・2）**: 階段を廊下から完全に分離し、廊下に面した独立の階段室とする。階段室内では 1→2 層（往路）と 2→3 層（復路）の 2 本を左右に並べ、2 本目を逆向きに上る（1 本目の上端踊り場から 2 本目が始まる）。
  - 階段室の必要寸法（部屋の境界線どうし）: 幅 `>= laneW * 2 + 0.4m`、長さ `>= flightL + landing * 2`（踊り場各 `>= 1.8m`）。
  - 船の階段（`Fl = 4.05m`, 踊り場 `1.85m × 2`）: 長さ **`7.75m`**。従業員階段室幅 `>= 2.75m`（`1.15×2 + 0.45`）、客船客用階段室幅 `>= 3.5m`（`1.5×2 + 0.5`）。
  - ホテルの階段（`Fl = 4.32m`, 踊り場 `1.84m × 2`）: 長さ **`8.0m`**。従業員階段室幅 `>= 2.75m`、客用階段室幅 `>= 3.75m`（`1.6×2 + 0.55`）。
  - 豪華客船の客用のみ例外: 1→2 層はアトリウム穴内部の **大階段 `ST-G1`**（幅 `1.8m`, `Fl = 4.05m`, `+x` 方向へ上り 2 層後方回廊に着く）、2→3 層は 2〜3 層専用の **単列階段室 `ST-G2`**（`7.75m × 2.25m`, 幅 `1.8m`）。
- **外階段とタラップ（所見 3・4）**:
  - 船の外階段は **左舷（海側 `-Z`）の 1 本のみ**（前部甲板 `x ∈ [X1 - 4.05, X1]`）。前部甲板長 `X1 >= 6.5m` により前方に `>= 2.45m` の踊り場を確保。右舷（`+Z`）は客用タラップ専用とし、右舷側廊へは 2 層の屋内扉から出る。両舷側廊幅は `>= 1.75m`（`1.15 + 0.6`）。
  - 船尾側の従業員タラップ（`+Z`）の先には、奥行 `2.0m`（`>= 1.8m`）の **屋外踊り場（くぼみ）** と、その奥から従業員通路まで通る幅 `2.5〜4.25m`（`>= 2.4m`）の **従業員前室** を設ける。

※ 正準座標の規約:
- **船（`ferry`・`cruise_liner`）**: 船首 `x = 0` → 船尾 `x = X2`、船幅 `z ∈ [-hb, +hb]`、**岸壁は `+Z` 側（`z >= hb`, `y = 0`）**、**海は岸壁縁より `-Z` 側（`z < hb` の船体外）**。
- **ホテル（`hotel`）**: 正面幅 `x ∈ [0, W]`、**正面アプローチ（客用突入口）は `+Z` 側（`z = D`）**、**裏手搬入ヤード（従業員突入口）は `-Z` 側（`z = 0`）**。
- 凡例: `[G]` = 客用、`[S]` = 従業員用、`[O]` = 屋外、`[R]` = 立入禁止扉、`===` = 扉なし開口、`ST-G` / `ST-S` = 専用階段室（2 列折り返し）。

---

#### 建物 1: 客船（`ferry.json` / 中・2〜3 層）

パラメータ範囲: `beam = 13.5..15.0m`（`hb = 6.75..7.5m`）、`pw = 1.75m`（`hs = 5.0..5.75m`）、`X1 = 6.5..7.5m`、`Lg = 13.25..14.5m`、`Ls = 10.25..11.25m`、`Xm = X1 + Lg`、`X2 = Xm + Ls`、`xStG0 = Xm - 7.75`、`xStS1 = Xm + 7.75`、`zSt1 = -hs + 3.5`、`zCG1 = zSt1 + 2.4`、`zCS1 = zSt1 + 1.8`。階高 `H = 3.0m`（`y1=3.0, y2=6.0, y3=9.0`）。

**1 層（甲板階 `y1 = 3.0m`）**
```text
                         -Z (海側 / 左舷)
  x=0       X1        xStG0          Xm           xStS1       X2
  +---------+---------+--------------+------------+-----------+  z = -hb
  | 外階段→ |         | [G] ST-G     | [S] ST-S   | [S] 厨房  |
  | (左舷1本)| [G]     | (7.75 x 5.25)| (7.75x5.25)|           |
  |         | 乗船    +------d-------+-----d------+----d------+  z = zSt1
  | [O]     | ロビー  ===[G] 客用廊下|[R] [S] 従業員通路(1.8m)|
  | 前部    | (全幅)  +---d------d---+--d-----d---+----d------+  z = zCS1 / zCG1
  | 乗船甲板|         | [G]  | [G]   | [S]  | [S] | [S] 従業員|
  |         |   d(正面)| 売店 | 船室1 | 機関 | 制御| 前室(>=2.5|
  |         |         |      |       | 室   | 室  +----d------+  z = hb-2.0
  |         |         |      |       |      |     | [O]踊り場 |
  +----||---+---------+--------------+------------+----||-----+  z = +hb
    客用タラップ(1.5m)                            従業員タラップ(1.4m)
                         +Z (岸壁 y=0)
```

| 層 | 軸 | 区画 | 最小時 (m) | 最大時 (m) | 幅・奥行 (最小〜最大) |
|---|---|---|---|---|---|
| 1 層 | X | 前部甲板 `[O]` | `0.00 〜 6.50` | `0.00 〜 7.50` | `6.50 〜 7.50` |
| 1 層 | X | 乗船ロビー `[G]` | `6.50 〜 12.00` | `7.50 〜 14.25` | `5.50 〜 6.75` |
| 1 層 | X | 客用階段・廊下・売店/船室帯 `[G]` | `12.00 〜 19.75` | `14.25 〜 22.00` | `7.75`（固定） |
| 1 層 | X | 従業員階段・機関室・制御室帯 `[S]` | `19.75 〜 27.50` | `22.00 〜 29.75` | `7.75`（固定） |
| 1 層 | X | 厨房・従業員前室・屋外踊り場帯 `[S]/[O]` | `27.50 〜 30.00` | `29.75 〜 33.25` | `2.50 〜 3.50`（`>= 2.4`） |
| 1 層 | Z | 左舷階段室・厨房帯 (`-hb .. zSt1`) | `-6.75 〜 -1.50` | `-7.50 〜 -2.25` | `5.25`（階段室 `>= 3.5`） |
| 1 層 | Z | 客用廊下 (`zSt1 .. zCG1`) / 従業員通路 (`zSt1 .. zCS1`) | `-1.50 〜 +0.90` / `+0.30` | `-2.25 〜 +0.15` / `-0.45` | `2.40` / `1.80`（境界扉重なり `1.80`） |
| 1 層 | Z | 右舷客用室 (`zCG1 .. hb`) / 機関室等 (`zCS1 .. hb`) | `+0.90` / `+0.30 〜 +6.75` | `+0.15` / `-0.45 〜 +7.50` | `5.85〜7.35` / `6.45〜7.95` |
| 1 層 | Z | 従業員前室 (`zCS1 .. hb-2.0`) / 屋外踊り場 (`hb-2.0 .. hb`) | `+0.30 〜 +4.75` / `+4.75 〜 +6.75` | `-0.45 〜 +5.50` / `+5.50 〜 +7.50` | `4.45〜5.95` / `2.00`（`>= 1.8`） |

**2 層（客席ラウンジ・船室階 `y2 = 6.0m`）** — 前半分を全幅の客席ラウンジにする（所見 8）
```text
                         -Z (海側 / 左舷)
            X1        xStG0          Xm           xStS1       X2
            +---------+--------------+------------+-----------+  z = -hb
            | [O] 左舷側廊 (幅 1.75m、前部甲板から外階段で接続) |
            +---d-----+--------------+------------+-----------+  z = -hs
            |         | [G] ST-G     | [S] ST-S   | [S] 船員室2|
            | [G]     | (7.75 x 3.50)| (7.75x3.50)|           |
            | 客席    +------d-------+-----d------+----d------+  z = zSt1
            | ラウンジ ===[G] 客用廊下|[R] [S] 従業員通路(1.8m)|
            | (全幅   +---d------d---+--d-----d---+----d------+  z = zCS1 / zCG1
            |  55〜   | [G]  | [G]   | [S]  | [S] | [S] 船員室3|
            |  78m²)  | 船室A| 船室B |船員室1| 配膳|           |
            +---d-----+--------------+------------+-----------+  z = +hs
            | [O] 右舷側廊 (幅 1.75m、2層屋内扉から出る)       |
            +---------+--------------+------------+-----------+  z = +hb
                         +Z (岸壁側)
```

| 層 | 軸 | 区画 | 最小時 (m) | 最大時 (m) | 幅・奥行 (最小〜最大) |
|---|---|---|---|---|---|
| 2 層 | X | 客席ラウンジ `[G]`（全幅） | `6.50 〜 12.00` | `7.50 〜 14.25` | `5.50 〜 6.75`（面積 `55〜78 m²`） |
| 2 層 | X | 客用階段・廊下・船室 A/B 帯 `[G]` | `12.00 〜 19.75` | `14.25 〜 22.00` | `7.75` |
| 2 層 | X | 従業員階段・船員室/配膳帯 `[S]` | `19.75 〜 27.50` | `22.00 〜 29.75` | `7.75` |
| 2 層 | X | 船尾船員室帯 `[S]` | `27.50 〜 30.00` | `29.75 〜 33.25` | `2.50 〜 3.50` |
| 2 層 | Z | 左舷側廊 `[O]` / 右舷側廊 `[O]` | `-6.75〜-5.00` / `+5.00〜+6.75` | `-7.50〜-5.75` / `+5.75〜+7.50` | `1.75`（`>= 1.75`） |
| 2 層 | Z | 階段室帯 (`-hs .. zSt1`) | `-5.00 〜 -1.50` | `-5.75 〜 -2.25` | `3.50`（`ST-G` / `ST-S` 共収容） |
| 2 層 | Z | 客用廊下 (`zSt1 .. zCG1`) / 従業員通路 (`zSt1 .. zCS1`) | `-1.50 〜 +0.90` / `+0.30` | `-2.25 〜 +0.15` / `-0.45` | `2.40` / `1.80` |
| 2 層 | Z | 右舷船室 (`zCG1 .. hs`) / 船員室・配膳 (`zCS1 .. hs`) | `+0.90` / `+0.30 〜 +5.00` | `+0.15` / `-0.45 〜 +5.75` | `4.10〜5.60` / `4.70〜6.20` |

**3 層（上甲板・船橋 `y3 = 9.0m`、`thirdDeckChance = 0.5` で生成）**
```text
                         -Z (海側 / 左舷)
               X1+3   xStG0          Xm           xStS1       X2
               +------+--------------+------------+-----------+  z = -hs
               | [G]  | [G] ST-G     | [S] ST-S   | [S] 海図  |
               | 展望 | (7.75 x 3.50)| (7.75x3.50)|  通信室   |
               | ラウ +------d-------+-----d------+----d------+  z = zSt1
               | ンジ ===[G] 客用廊下|[R] [S] 従業員通路(1.8m)|
               | (全幅+------d-------+--------d---------------+  z = zCS1 / zCG1
               | )    | [G] VIP船室  | [S] 操舵室 (前面窓)    |
               +------+--------------+------------+-----------+  z = +hs
                         +Z (岸壁側)
```

| 層 | 軸 | 区画 | 最小時 (m) | 最大時 (m) | 幅・奥行 (最小〜最大) |
|---|---|---|---|---|---|
| 3 層 | X | 展望ラウンジ `[G]` | `9.50 〜 12.00` | `10.50 〜 14.25` | `2.50 〜 3.75`（幅 `10.0〜11.5m`） |
| 3 層 | X | 客用階段・廊下・VIP 船室帯 `[G]` | `12.00 〜 19.75` | `14.25 〜 22.00` | `7.75` |
| 3 層 | X | 従業員階段・操舵室・海図室帯 `[S]` | `19.75 〜 30.00` | `22.00 〜 33.25` | `10.25 〜 11.25` |
| 3 層 | Z | 2 層屋内帯（`-hs .. +hs`）と完全一致 | `-5.00 〜 +5.00` | `-5.75 〜 +5.75` | `10.00 〜 11.50` |

**段 1c の実装で決めたこと**（`PassengerShipGenerator.ts`。間取りは `planFerry`、タラップ・敷地・壁・床は船で共通の `buildOnce`）

- **階段の向き**: 客用は船尾へ、従業員用は船首へ 1 本目を上る。1・3 層目の階段室の扉が、境界扉（`x = Xm`）から離れる。
- **岸壁の側は部屋の位置で決める**: `EntryStaging`（待機エリア・岸壁の手すり）と `SiegePerimeter`（海面）は、同じ `frontSideOf`（`src/world/frontSide.ts`）を使う。船は、岸壁 `pier` の部屋が船体のどちら側に接しているかで決める。開始位置に近い縁で決めていたときは、タラップが船首に寄ると海と警察車両が 90° ずれた（貨物船 456 件中 21 件）。
- **甲板・側廊・船尾の手すり**は `covers` の `prop: 'rail'`（海と岸壁を見通せる）。岸壁の海側の縁だけ `walls`（高さ 1.05m）。
- **側廊の床スラブ**は、真下の部屋の境で分ける。スラブの下面が下の部屋の天井になり、1 枚に 1 つのゾーンの材質しか付かないため。
- 1 層目の階段室の、側廊の下にあたる空き（幅 1.75m）には、壁沿いに植木・長椅子・ロッカーを置く。
- 外観のため、船体の縁に防舷材の帯、屋根に煙突を足した。

---

#### 建物 2: 豪華客船（`cruise_liner.json` / 大・3 層＋吹き抜け大広間）

パラメータ範囲: `beam = 18.5..21.0m`（`hb = 9.25..10.5m`）、`pw = 1.75..2.0m`（`hs = 7.5..8.5m`）、`X1 = 6.5..7.5m`、`Xa = X1 + 9.0`、`Lm = 11.5..13.0m`、`Ls = 10.5..12.0m`、`Xm = Xa + Lm`、`X2 = Xm + Ls`、`xHole1 = X1 + 6.5`、`xStG21 = Xa + 7.75`、`xStS1 = Xm + 7.75`。階高 `H = 3.0m`（`y1=3.0, y2=6.0, y3=9.0`）。

**1 層（アトリウム・レストラン・機関階 `y1 = 3.0m`）**
```text
                         -Z (海側 / 左舷)
  x=0      X1      xHole1 Xa             Xm          xStS1       X2
  +--------+-------+------+--------------+-----------+-----------+  z = -hb
  | 外階段→| [G] カジノ   | [G]          | [S] 機関室| [S] 発電  |
  | (左舷) | (9.0x5.25~6.5)| レストラン  +-----------+  機室     |  z = -3.65
  |        +---d---+------+              | [S] ST-S  |           |
  | [O]    | [G]   | [G]  +------d-------+-----d-----+-----d-----+  z = -4.0 / -1.25 / -0.9
  | 前部   | 吹き抜| ホワ ===[G] 客用廊下|[R] [S] 船員通路(1.8m) |  z = 0
  | 乗船   | け大広| イエ |   (幅 2.5m)  +---d---+---+-----d-----+  z = +0.9 / +1.25 / +4.0
  | 甲板   | 間    | (2.5)+------d-------+[S]|   |   | [S] 従業員|
  |        | [ST-G1↑]     | [G] バー     |厨 |洗 |   | 前室(>=2.75)
  |  d(正面)+---d---+------+              |房 |濯 |   +-----d-----+  z = hb-2.0
  |        | [G] ショップ |              |   |室 |   | [O]踊り場 |
  +---||---+-------+------+--------------+-----------+-----||----+  z = +hb
   客用タラップ(1.5m)                                従業員タラップ(1.4m)
                         +Z (岸壁 y=0)
```
※ 1 層 `grand_atrium`（`[X1, xHole1] × [-4.0, +4.0]`）のみ `ceilingY = y2 + 2.8 = 8.8m`（2 層吹き抜け穴と完全一致）。`atrium_foyer`（`[xHole1, Xa] × [-4.0, +4.0]`）は通常の `ceilingY = 5.8m` で 2 層後方回廊の下に収まり、大広間とは扉なし開口（`open: true`）で一体接続する。大階段 `ST-G1`（幅 `1.8m`, `Fl = 4.05m`）は穴内の `x ∈ [X1 + 2.45, X1 + 6.5]`, `z ∈ [-0.9, +0.9]` に置き、`+x` 方向へ上って 2 層後方回廊に着く。

| 層 | 軸 | 区画 | 最小時 (m) | 最大時 (m) | 幅・奥行 (最小〜最大) |
|---|---|---|---|---|---|
| 1 層 | X | 前部甲板 `[O]` | `0.00 〜 6.50` | `0.00 〜 7.50` | `6.50 〜 7.50` |
| 1 層 | X | 大広間 `[G]` / ホワイエ `[G]`（カジノ・ショップは全 9.0m） | `6.50 〜 13.00` / `13.00 〜 15.50` | `7.50 〜 14.00` / `14.00 〜 16.50` | `6.50` / `2.50`（計 `9.00`） |
| 1 層 | X | レストラン・客用廊下・バー帯 `[G]` | `15.50 〜 27.00` | `16.50 〜 29.50` | `11.50 〜 13.00` |
| 1 層 | X | 機関室・ST-S・厨房・洗濯室帯 `[S]` | `27.00 〜 34.75` | `29.50 〜 37.25` | `7.75` |
| 1 層 | X | 発電機室・従業員前室・屋外踊り場帯 `[S]/[O]` | `34.75 〜 37.50` | `37.25 〜 41.50` | `2.75 〜 4.25`（`>= 2.4`） |
| 1 層 | Z | 前帯: カジノ / 大広間 / ショップ | `-9.25〜-4.0` / `-4.0〜+4.0` / `+4.0〜+9.25` | `-10.5〜-4.0` / `-4.0〜+4.0` / `+4.0〜+10.5` | `5.25〜6.5` / `8.0` / `5.25〜6.5` |
| 1 層 | Z | 中央帯: レストラン / 客用廊下 / バー | `-9.25〜-1.25` / `-1.25〜+1.25` / `+1.25〜+9.25` | `-10.5〜-1.25` / `-1.25〜+1.25` / `+1.25〜+10.5` | `8.0〜9.25` / `2.5` / `8.0〜9.25` |
| 1 層 | Z | 船尾帯: 機関室 / ST-S / 船員通路 / 厨房・前室・踊り場 | `-9.25〜-3.65` / `-3.65〜-0.9` / `-0.9〜+0.9` / `+0.9〜+9.25` | `-10.5〜-3.65` / `-3.65〜-0.9` / `-0.9〜+0.9` / `+0.9〜+10.5` | `5.6〜6.85` / `2.75` / `1.8` / `8.35〜9.6`（うち踊り場 `2.0`） |

**2 層（吹き抜け回廊・劇場ラウンジ階 `y2 = 6.0m`）** — 回廊は穴を含む 1 室（所見 5）
```text
                         -Z (海側 / 左舷)
           X1      xHole1 Xa        xStG21   Xm          xStS1       X2
           +-------+------+---------+--------+-----------+-----------+  z = -hb
           | [O] 左舷側廊 (幅 1.75〜2.0m、1層前部甲板から外階段)     |
           +---d---+------+---------+--------+-----------+-----------+  z = -hs
           | [G] 大広間回廊 (1室: 9.0 x 15.0~17.0m)  | [S]船員室1| [S]船員室3
           | +-----+      | [G] 劇場ラウンジ |           +-----------+  z = -3.65
           | |吹き | 2.5m | (11.5~13 x 6.25~7.25)        | [S] ST-S  |
           | |抜け | 後方 +---------d--------+-----d-----+-----d-----+  z = -1.25 / -0.9
           | |穴   | 回廊 ===[G] 客用廊下(2.5m)|[R][S] 船員通路(1.8m)|  z = 0
           | |6.5x8| [G1着]+---d-----+---d----+--d----d--+-----d-----+  z = +0.9 / +1.25
           | +-----+      | [G]ST-G2| [G]VIP |[S]| [S]   | [S]船員室4|
           | (rail手すり) +---------+ ラウンジ|配 |船員室2|           |  z = +3.5
           |       d→     | [G]VIPバー(7.75m)|膳 |       |           |
           +---d---+------+---------+--------+-----------+-----------+  z = +hs
           | [O] 右舷側廊 (幅 1.75〜2.0m、2層屋内扉から出る)         |
           +-------+------+---------+--------+-----------+-----------+  z = +hb
                         +Z (岸壁側)
```

| 層 | 軸 | 区画 | 最小時 (m) | 最大時 (m) | 幅・奥行 (最小〜最大) |
|---|---|---|---|---|---|
| 2 層 | X | 大広間回廊 `[G]`（1 室。内部に穴 `6.5×8.0m`） | `6.50 〜 15.50`（穴 `6.50〜13.00`） | `7.50 〜 16.50`（穴 `7.50〜14.00`） | `9.00`（後方回廊 `2.50`、左右回廊 `3.50〜4.50`） |
| 2 層 | X | 劇場（全幅）・ST-G2/VIP バー（`7.75`）・VIP ラウンジ（残） | `15.50 〜 23.25` / `23.25 〜 27.00` | `16.50 〜 24.25` / `24.25 〜 29.50` | `7.75` / `3.75 〜 5.25`（計 `11.50〜13.00`） |
| 2 層 | X | 船尾従業員帯（ST-S 帯 `7.75` + 後端 `2.75〜4.25`） | `27.00 〜 34.75` / `34.75 〜 37.50` | `29.50 〜 37.25` / `37.25 〜 41.50` | `7.75` / `2.75 〜 4.25` |
| 2 層 | Z | 劇場 / 客用廊下 / ST-G2 / VIP バー（`+Z` 合計 = `hs`） | `-7.5〜-1.25` / `-1.25〜+1.25` / `+1.25〜+3.5` / `+3.5〜+7.5` | `-8.5〜-1.25` / `-1.25〜+1.25` / `+1.25〜+3.5` / `+3.5〜+8.5` | `6.25〜7.25` / `2.5` / `2.25` / `4.0〜5.0` |
| 2 層 | Z | 従業員帯: 船員室1 / ST-S / 船員通路 / 配膳・船員室2 | `-7.5〜-3.65` / `-3.65〜-0.9` / `-0.9〜+0.9` / `+0.9〜+7.5` | `-8.5〜-3.65` / `-3.65〜-0.9` / `-0.9〜+0.9` / `+0.9〜+8.5` | `3.85〜4.85` / `2.75` / `1.8` / `6.6〜7.6` |

**3 層（スイート・船橋階 `y3 = 9.0m`）**
```text
                         -Z (海側 / 左舷)
             X1+2    Xa        xStG21   Xm          xStS1       X2
             +-------+---------+--------+-----------+-----------+  z = -hs
             |       | [G]スイート1|スイート2| [S]海図室| [S]船員室5
             | [G]   |         |        +-----------+           |  z = -3.65
             | 展望  +----d----+---d----+ [S] ST-S  |           |
             | ラウ  |                  +-----d-----+-----d-----+  z = -1.25 / -0.9
             | ンジ  ===[G] 客室廊下(2.5m)|[R][S] 船員通路(1.8m)|  z = 0
             | (全幅)+----d----+---d----+-----d-----+-----d-----+  z = +0.9 / +1.25
             |       | [G]ST-G2| [G]    | [S] 操舵室| [S]船員室6|
             |   d→  +---------+スイート4| (前面窓)  |           |  z = +3.5
             |       |[G]スイート3(7.75)|           |           |
             +-------+---------+--------+-----------+-----------+  z = +hs
                         +Z (岸壁側)
```

| 層 | 軸 | 区画 | 最小時 (m) | 最大時 (m) | 幅・奥行 (最小〜最大) |
|---|---|---|---|---|---|
| 3 層 | X | 展望ラウンジ `[G]` | `8.50 〜 15.50` | `9.50 〜 16.50` | `7.00`（全幅 `15.0〜17.0m`） |
| 3 層 | X | スイート 1〜4・ST-G2 帯 `[G]` | `15.50 〜 27.00` | `16.50 〜 29.50` | `11.50 〜 13.00` |
| 3 層 | X | 海図室・ST-S・操舵室・船員室帯 `[S]` | `27.00 〜 37.50` | `29.50 〜 41.50` | `10.50 〜 12.00` |
| 3 層 | Z | 2 層屋内帯（`-hs .. +hs`）と完全一致 | `-7.50 〜 +7.50` | `-8.50 〜 +8.50` | `15.00 〜 17.00` |

**段 2 の実装で決めたこと**（`PassengerShipGenerator.ts` の `planLiner`。★は客船にも適用）

- ★ **従業員通路は幅 `2.1m`、従業員区画の扉は幅 `0.9m`（`door.staffWidth`）**。平面図と割り付け表の `1.8m` は当初の値。扉は開けた人から遠い側へ開くので、部屋や階段室から出ると扉板が通路に出る。幅 `1.8m`・扉 `1.2m` では脇が `0.44m` しか残らず、SWAT が船尾の部屋へ行けなくなった（全室の掃討で実測）。客船は客用階段室の扉も `0.9m`。
- ★ **境界の扉の前を空ける**: 境界の扉は階段室と反対側（`+Z`）へ寄せ、蝶番も階段室と反対側に付ける（階段室側に付けると、開いた扉板の先と階段室の扉の枠の間が `0.57m` しか残らず通れない）。廊下のほかの扉は境界から `1.5m` 以上離す。階段室の扉板が開いたままでも、境界の扉を通れるようにするため。
- 階段室の裏の部屋（機関室・2 層の船員室・海図室）は通路に接しないので、船尾の部屋から入る。
- 大広間とホワイエの間の開口は垂れ壁を付けない。正面と両脇の扉は、四隅の柱（高さ `5.8m`）とピアノの前を避けた範囲に置く。
- 吊り灯は `covers` の `chandelier`（描画は `SceneryShip.ts`）。当たりは吊り棒の途中の `8cm` 角だけで、床から `2m`、上の階の床から `1m` 離れているので、どの階の床の物とも数えられない。光源は足していない。
- 劇場は、座席の列を船尾側の舞台へ向けて並べる。
- 窓は幅 `1.5m`・間隔 `2.5m`。ガラスは 1 枚ずつ描くため、小さな窓を多く並べると描画の部品が増える。
- ★ **扉と家具の向きは 3 建物で共通**（`ZonedLayout.ts`）: `hingeAwayFromOpposite`（向かい合う扉の蝶番を遠い側へ）、`doorKeepOutHalf`（全開の扉板の先まで家具を置かない）、`orientFurniture`（壁際の家具は正面を部屋の内側へ、中央の家具は縦横を向きで表す）、`mapFurniture`（左右反転でも正面の向きを保つ）。貨物船などほかの建物は、従来どおり `mapBox` を使う。
- ★ **絨毯の色は `tint` で付ける**: 粗さは地の明るさから作られるので、濃い色の地は濡れたように光る。

---

#### 建物 3: ホテル（`hotel.json` / 大・3 層）

パラメータ範囲: `W = 24.0..28.0m`、`D = 18.5..21.0m`、`Sd = 6.25..7.0m`、`zSC0 = Sd - 1.75`（`4.5..5.25m`）、`Dg = D - Sd`（`12.25..14.0m`）、**客室奥行は計算値**: `Rg = snap((Dg - 2.4) / 2, 0.25)`（`5.0..5.75m`）、`zGC0 = Sd + Rg`、`zGC1 = zGC0 + 2.4`、`Fg = D - zGC1`（`4.85..5.85m`）、`xStG0 = W - 8.0`。階高 `H = 3.2m`（`y = 0.0, 3.2, 6.4`）。

**1 層（ロビー・宴会場・厨房階 `y = 0.0m`）**
```text
                         -Z (裏手 搬入ヤード / rear 突入口)
  x=0              8.0         8+(W-8)/2            xStG0       W
  +----------------+----||-----+--------------------+-----------+  z = 0
  | [S] ST-S       | [S] 搬入口| [S] 厨房                       |
  | (8.0 x 4.5~5.25)| (外扉1.6)| (8.0~10.0 x 4.5~5.25)          |
  +-------d--------+-----d-----+-----------d--------------------+  z = zSC0
  | [S] 従業員通路 (幅 1.75m、全幅)                             |
  +---------------------[R]--------------------[R]--------------+  z = Sd
  | [G] バーラウンジ| [G] メインロビー     | [G] 宴会場         |
  | (7.5 x 7.4~8.15)|  [受付台]         d→ | (8.0 x 5.6~6.35)   |
  |                 |                      +--------------------+  z = zGC1 - 1.8
  |                 |                        [G] 階段ホール     |
  +-------d---------+                        (8.0 x 1.8) 開口   |
  |                 |                      +--------d-----------+  z = zGC1
  | [G] 化粧室      |  (8.5~12.5 x Dg)     | [G] ST-G           |
  | (7.5 x 4.85~5.85)|                     | (8.0 x 4.85~5.85)  |
  +-----------------+---------||-----------+--------------------+  z = D
                         正面玄関 (両開き 2.0m)
                         +Z (正面アプローチ / front 突入口)
```

1 層の主階段室（ST-G）の扉は、`addStairCore` が返す扉の区間（`z = zGC1` 側）に置く必要があるため、宴会場の手前に奥行 `2.0m` の**階段ホール**（客用・家具なし）を取る。ロビーと階段ホールの間は扉なしの開口で、宴会場を通らずにロビーから階段へ行ける。宴会場へはロビーから直接入る扉があり、`STAFF ONLY` 扉はロビー側と宴会場側に 1 枚ずつ置く。

**ホテルの通路の幅**（統合時の実測で変更。平面図と割り付け表の `1.75m`・階段ホール `1.8m` は当初の値）: 通路 `1.75m` に幅 `1.2m` の扉が開くと脇が `0.45m` ほどしか残らず、全室の掃討で SWAT が 1 層から進めなくなった（8 シード中 6 件）。次のとおり直し、8 シードとも 20 秒以上の停止が無くなった。

- 従業員通路 `2.1m`、階段ホール `2.0m`。従業員区画と階段室の扉は `0.9m`（`door.staffWidth`）。通路を広げた分は裏の部屋の奥行（`4.15〜4.9m`）から取り、客室の並びと外形は変えない。
- 通路を挟んで向かい合う扉は、中心を `2.2m` 以上離すことを優先する。境界の扉の蝶番は、向かいのいちばん近い扉から遠い側に付ける。
- 2・3 層の連絡通路の境界の扉は、従業員階段室から遠い側へ寄せる。

**2 層・3 層（客室階 `y = 3.2m` / スイート階 `y = 6.4m`）** — 幅 1.8m の連絡通路の端に `STAFF ONLY` 扉（所見 7）
```text
                         -Z (裏手)
  x=0              8.0   9.8   8+(W-8)/2            xStG0       W
  +----------------+-----------+--------------------+-----------+  z = 0
  | [S] ST-S       | [S] リネン室 | [S] 配膳室 / 設備室         |
  | (8.0 x 4.5~5.25)|             |                             |
  +-------d--------+------d-------+-----------d-----------------+  z = zSC0
  | [S] 従業員通路 (幅 1.75m、全幅)                             |
  +----------------+[R]+----------------------------------------+  z = Sd
  | [G]室1 | [G]室2|[G]| [G] 客室3 / スイート | [G] 客室4 / 室  |
  | (4.0)  | (4.0) |連絡| (7.1~9.1 x Rg)      | (7.1~9.1 x Rg)  |
  +---d----+---d---+===+----------d-----------+--------d--------+  z = zGC0
  | [G] 客室廊下 (幅 2.4m、全幅)                                |
  +-----d-------+-----d-------+-----d------+-------d------------+  z = zGC1
  | [G] 客室5   | [G] 客室6   | [G] 客室7  | [G] ST-G           |
  | (5.3~6.7)   | (5.3~6.7)   | (5.3~6.7)  | (8.0 x 4.85~5.85)  |
  +-------------+-------------+------------+--------------------+  z = D
                         +Z (正面側)
```
※ 2・3 層とも `service_link`（`x ∈ [8.0, 9.8]`, 幅 `1.8m`）が `staff_corridor`（`z = Sd`）と `guest_corridor`（`z = zGC0`）を直結し、`z = Sd` 端に `STAFF ONLY` 扉（`restricted: true`）、`z = zGC0` 端に開口を置く。客室を通り抜けずに従業員側と客室廊下を往来できる。

| 層 | 軸 | 区画 | 最小時 (m) | 最大時 (m) | 幅・奥行 (最小〜最大) |
|---|---|---|---|---|---|
| 全層 | Z | 従業員室・ST-S 帯 (`0 .. zSC0`) | `0.00 〜 4.50` | `0.00 〜 5.25` | `4.50 〜 5.25`（ST-S `>= 2.75`） |
| 全層 | Z | 従業員通路 (`zSC0 .. Sd`) | `4.50 〜 6.25` | `5.25 〜 7.00` | `1.75` |
| 2・3 層 | Z | 後列客室＋連絡通路 (`Sd .. zGC0`) | `6.25 〜 11.25` | `7.00 〜 12.75` | `Rg = 5.00 〜 5.75`（計算値） |
| 2・3 層 | Z | 客室廊下 (`zGC0 .. zGC1`) | `11.25 〜 13.65` | `12.75 〜 15.15` | `2.40` |
| 2・3 層 | Z | 前列客室＋ST-G (`zGC1 .. D`) | `13.65 〜 18.50` | `15.15 〜 21.00` | `Fg = 4.85 〜 5.85`（ST-G `>= 3.75`） |
| 1 層 | X | バー/化粧室 / ロビー / 宴会場・階段ホール・ST-G | `0〜7.5` / `7.5〜16.0` / `16.0〜24.0` | `0〜7.5` / `7.5〜20.0` / `20.0〜28.0` | `7.5` / `8.5〜12.5` / `8.0` |
| 1 層 | Z | 宴会場 (`Sd .. zGC1-1.8`) | `6.25 〜 11.85` | `7.00 〜 13.35` | `5.60 〜 6.35` |
| 1 層 | Z | 階段ホール (`zGC1-1.8 .. zGC1`) | `11.85 〜 13.65` | `13.35 〜 15.15` | `1.80` |
| 2・3 層 | X | 後列: 室1・2 / 連絡通路 / 室3・4 | `0〜8.0` / `8.0〜9.8` / `9.8〜24.0` | `0〜8.0` / `8.0〜9.8` / `9.8〜28.0` | `8.0` / `1.8` / `14.2〜18.2` |
| 2・3 層 | X | 前列: 客室 3 室 / ST-G | `0〜16.0` / `16.0〜24.0` | `0〜20.0` / `20.0〜28.0` | `16.0〜20.0` / `8.0` |
| 全層 | X | 裏帯: ST-S / 搬入口・リネン / 厨房・配膳 | `0〜8.0` / `8.0〜16.0` / `16.0〜24.0` | `0〜8.0` / `8.0〜18.0` / `18.0〜28.0` | `8.0` / `8.0〜10.0` / `8.0〜10.0` |

### 寸法の検算結果（3 建物 × 最小・中央・最大、不一致 0 件）

一時スクリプト（コミット対象外）にて、各層の部屋非重複・外形面積一致・全廊下幅 `>= 1.6m`（かつ扉開き代 `1.55m` 以上）・専用階段室の 2 列幅と両端踊り場 `>= 1.8m`・前部甲板の左舷外階段＋踊り場・従業員前室幅 `>= 2.4m`・境界扉スパン `>= 1.8m` を自動検算した結果。

| 建物 | 寸法点 | 外形 (幅×長, m) | 屋内面積 (m²) | 客室奥行 / 内訳 | 不一致・違反件数 |
|---|---|---|---|---|---|
| 客船 (`ferry`) | 最小 | `13.5 × 30.0` | 2 層 `547.25` / 3 層 `752.25` | 1F `312.25`, 2F `235.0`, 3F `205.0` | **0** |
| 客船 (`ferry`) | 中央 | `14.25 × 31.75` | 2 層 `612.75` / 3 層 `846.56` | 1F `346.69`, 2F `266.06`, 3F `233.81` | **0** |
| 客船 (`ferry`) | 最大 | `15.0 × 33.25` | 2 層 `675.38` / 3 層 `937.00` | 1F `379.25`, 2F `296.13`, 3F `261.63` | **0** |
| 豪華客船 (`cruise_liner`) | 最小 | `18.5 × 37.5` | `1,416.00` | 1F `568.0`, 2F `413.0`（穴 52 除）, 3F `435.0` | **0** |
| 豪華客船 (`cruise_liner`) | 中央 | `19.75 × 39.5` | `1,606.63` | 1F `634.88`, 2F `476.13`（穴 52 除）, 3F `495.63` | **0** |
| 豪華客船 (`cruise_liner`) | 最大 | `21.0 × 41.5` | `1,775.50` | 1F `705.5`, 2F `526.0`（穴 52 除）, 3F `544.0` | **0** |
| ホテル (`hotel`) | 最小 | `24.0 × 18.5` | `1,332.00` | `Rg = 5.00m`, `Fg = 4.85m`（1 層 `444.0`） | **0** |
| ホテル (`hotel`) | 中央 | `26.0 × 19.75` | `1,540.50` | `Rg = 5.50m`, `Fg = 5.35m`（1 層 `513.5`） | **0** |
| ホテル (`hotel`) | 最大 | `28.0 × 21.0` | `1,764.00` | `Rg = 5.75m`, `Fg = 5.85m`（1 層 `588.0`） | **0** |

---

## 3. 公開インターフェース

### 3.1 新規共通モジュール: `src/world/generator/ZonedLayout.ts`

客船・豪華客船・ホテルの 3 建物で共通する「客用／従業員用の帯分割・部屋列配分・境界扉（立入禁止）生成・2 列折り返し専用階段室・吹き抜け穴切り欠き」を担う純粋関数群。DOM・Babylon.js に依存せず、`Rng` 以外の乱数を一切消費しない。

| 関数名 | 署名 | 入力の前提 | 戻り値 | 副作用 | 呼び出し元・頻度 |
|---|---|---|---|---|---|
| `pickZonedDefs` | `(rng: Rng, defs: readonly ZonedRoomDef[], count: number, used?: Map<string, number>) => ZonedRoomDef[]` | `count >= 0` | `minCount` を優先確保後に重み付き抽出した部屋定義配列（長さ ≤ `count`）。`used` を渡すと層・帯をまたいで `minCount` / `maxCount` を数える | `rng` 消費、`used` 更新 | `PassengerShipGenerator` / `HotelGenerator`（生成時・層ごと） |
| `splitBand` | `(rng: Rng, defs: readonly ZonedRoomDef[], total: number, snap: number, minLen: number) => number[] \| null` | `total > 0`, `snap > 0`, `minLen > 0` | 合計が厳密に `total`（誤差 `< EPS`）・各要素 `>= minLen`・格子スナップ済みの長さ配列（格子に乗らない端数は最後の室が吸収）。収まらなければ `null` | `rng` 消費 | 同上（生成時・帯ごと） |
| `populateRoomRow` | `(opts: RoomRowOptions) => DRoom[]` | 矩形帯 `band: Rect`, 廊下接触辺 `doorSide: RectSide`（並び軸はここから決まる）, 廊下 `corridor: DRoom`, 列ごとに変える ID の接尾辞 `idTag`, 禁止区間 `forbid?: [number, number][]`, 向かいの扉の中心 `avoid?`, 隣室との連絡扉の確率 `linkChance?`, `ops: OpeningList` | 生成した `DRoom[]`（`zone` 設定済み）。全室に廊下扉（または同じゾーンの隣接室扉）を `ops` へ追加。長さが足りなければ必須（`minCount`）以外の部屋を減らし、それでも置けなければ `RetryGeneration` を throw | `rng`・`ops` 更新 | 同上（生成時・層ごと） |
| `connectZoneBoundary` | `(rng: Rng, ops: OpeningList, floorY: number, axis: LineAxis, wallCoord: number, guestRooms: readonly DRoom[], staffRooms: readonly DRoom[], door: DedicatedDoorDef, wallT: number, snap: number, targetCount: number) => number` | `wallCoord` が客用室群と従業員室群の境界線（`axis` は壁の延びる向き。`x = wallCoord` の壁なら `'z'`）。渡した部屋のどの組にも扉が付きうるので、つなぎたい廊下・通路だけを渡す。`targetCount >= 1` | 実際に配置した境界扉の数（`>= 1`、1 枚も置けなければ `RetryGeneration` を throw）。全扉に `op.restricted = true` を設定 | `rng`・`ops` 更新 | 同上（生成時・層ごと） |
| `addStairCore` | `(opts: StairCoreOptions) => StairCore`（`{ stairs: StairDef[]; holes: FloorHole[]; rooms: DRoom[]; links: { a: string; b: string }[]; doorSpans: StairDoorSpan[] }`） | 連続する層配列 `floorYs`（長さ 2〜3。間隔 = `steps * rise`）、専用階段室の矩形 `rect`（内法幅 `>= width * 本数 + 0.1 * (本数 - 1)`、長さ `>= flightL + 3.6`）、層によって部屋が広いときの `floorRects?`、廊下に接する辺 `doorSide`、1 本目の上り方向 `dir: 1 \| -1`。本数は層数 - 1 | 3 層では **2 本を左右に並べ 2 本目を逆向き（`-dir`）に上る** `StairDef[]`、上階床の切り欠き `holes`（昇降口 `openSide` と、壁に接して手すりの要らない辺 `wallSides` 付き）、階段室 `rooms`（`isStair: true`）、到達性検査用 `links`、**扉を置ける踊り場の区間 `doorSpans`（層ごとに 1 つ）** | `grid` へ各層の階段室全体の `keepOut` を登録 | 同上（生成時・客用/従業員用の 2 系統） |
| `hingeStairDoors` | `(doors: readonly DoorDef[], cores: readonly StairCore[]) => DoorDef[]` | `openingsToDoors` の後、`mapDoor` の前（正準座標）に呼ぶ | 階段室の扉だけ、蝶番を階段から遠い側にそろえた `DoorDef[]` | なし（純粋関数） | 同上（生成時 1 回・必須） |
| `subtractFloorHoles` | `(rooms: readonly DRoom[], holesByFloor: ReadonlyMap<number, readonly Rect[]>, slabThickness: number, defaultMat: (r: DRoom) => string) => BoxDef[]` | `rooms`（屋外含む）・層ごとの階段穴/吹き抜け穴マップ | 穴を `subtractRects` で抜いた床スラブ `BoxDef[]` | なし（純粋関数） | 同上（生成時 1 回） |
| `addHoleRailings` | `(holes: readonly FloorHole[], railH: number, railT: number) => BoxDef[]`（`FloorHole = { floorY; rect; openSide?; openSpan?; wallSides? }`） | 階段穴・吹き抜け縁の矩形と昇降口の開き区間。`openSpan` 省略時は `openSide` の全長を開ける（階段穴は幅が階段の幅と同じ変数なので、そのまま一致する） | **`covers` に入れる `prop: 'rail'` の手すり `BoxDef[]` のみ**（`walls` には入れない。射撃・視線・投擲物を通しつつ落下を止める）。手すりは穴の外側に置く | なし（純粋関数） | 同上（生成時 1 回） |

#### 階段室の使い方（段 1b の実装で確定）

- **扉は `doorSpans` の中にだけ置く**: 1 層目と 3 層目は 1 本目の下端側の踊り場、2 層目は上端側の踊り場。§2.5 の平面図の `d` は階段室の辺を示すだけで、辺の中央ではない。階段の脇に通路が無い幅の階段室では、2 層目の反対側の踊り場へは行けない。`pickDoorCenter(rng, span.lo, span.hi, ...)` で選び、`ops.add(span.floorY, span.axis, span.c, ...)` で足す。
- **`hingeStairDoors` を必ず通す**: `openingsToDoors` は蝶番の側を乱数で決める。階段側に付くと、開いた扉板（幅 1.2m）が昇降口をふさぎ、廊下側の列を通れない（歩行の確認で実際に停止した）。
- **階段の並びと幅**: 廊下の反対側の壁沿いに 1 本目、0.1m 空けて廊下側に 2 本目を置く。残りが手すりを除いて 0.8m 以上なら廊下側を通路にし、足りなければ詰まる溝を作らないよう階段の幅に足す。実際の幅は `stairs[].width` を見る（例: 内寸 2.75m の従業員階段は 1.15 → 1.225m、3.5m の客用階段は 1.5 → 1.6m）。
- **1 層目だけ広い階段室（客船の `-hb .. zSt1`）**: `rect` に上階と共通の範囲（`-hs .. zSt1`）、`floorRects` に層ごとの部屋の矩形を渡す。

### 3.2 `DedicatedCommon.ts` と `CargoShipGenerator.ts` からの再利用一覧（関数・シンボル名）

**貨物船 `CargoShipGenerator.ts` のコードおよび出力は一切変更しない。** `CargoShipGenerator.ts` 内のローカル関数 `pickDefs` / `splitLength` は `ZonedLayout.ts` へ同等の汎用版（`pickZonedDefs` / `splitBand`）として新規実装し、貨物船の乱数消費・丸め結果に影響を与えない。

| 出典ファイル | シンボル・関数名 | 再利用方法 |
|---|---|---|
| `src/world/generator/DedicatedCommon.ts` | `DRoom`, `DOpening` | そのまま再利用（`DRoom.zone?: 'guest' \| 'staff'`, `DOpening.restricted?: boolean` を任意追加） |
| `src/world/generator/DedicatedCommon.ts` | `ceilTo`, `floorTo`, `snapTo`, `snapLen`, `boxFromBounds`, `openingPoint`, `openingStrip` | import してそのまま利用 |
| `src/world/generator/DedicatedCommon.ts` | `OpeningList`, `pickDoorCenter`, `lockDoors` | import してそのまま利用 |
| `src/world/generator/DedicatedCommon.ts` | `openingsToDoors` | import して利用（`if (o.restricted) d.restricted = true;` を 1 行追加。未設定時は従来と完全一致） |
| `src/world/generator/DedicatedCommon.ts` | `assertReachable` | import して全室到達性検査に利用（屋外階段リンクを含まない屋内グラフ検査を実行） |
| `src/world/generator/DedicatedCommon.ts` | `toRoomDefs` | import して利用（`if (r.zone) def.zone = r.zone;` を 1 行追加。未設定時は従来と完全一致） |
| `src/world/generator/DedicatedCommon.ts` | `indoorArea`, `placeAllies`, `placeEntities`, `furnishRooms` | import してそのまま利用（豪華客船 2 層のみ `indoorArea` から吹き抜け穴面積 `52 m²` を差し引く） |
| `src/world/generator/CargoShipGenerator.ts` | `generateCargoShip` / `buildOnce`（船体正準座標・タラップ・側廊・窓配置パターン） | コードは共有・変更せず設計パターンを手本として `PassengerShipGenerator.ts` に実装 |
| `src/world/generator/SiteTransform.ts` | `computeSiteFrame`, `lotSize`, `mapBox`, `mapDoor`, `mapFacing`, `mapPoint`, `mapSpawn`, `mapStair`, `mapWindow`, `pickSiteTransform`, `swapsAxes` | そのまま import。`mapDoor` は `{ ...d, ... }` のため `restricted` を自動保持 |
| `src/world/generator/Placement.ts` | `PlacementGrid`, `PROP_PASS_GAP` (0.9m), `makesTightWallSlot` | そのまま import。家具間隔・壁クリアランスは 0.9m を遵守 |

### 3.3 生成器エントリポイント

- `src/world/generator/PassengerShipGenerator.ts`:
  - `export function generatePassengerShip(tpl: PassengerShipGeneratorTemplate, seed: number, mapId: string, doorLeafHeight: number): GeneratedMapRaw`
- `src/world/generator/HotelGenerator.ts`:
  - `export function generateHotel(tpl: HotelGeneratorTemplate, seed: number, mapId: string, doorLeafHeight: number): GeneratedMapRaw`
- 呼び出し元: `src/world/generator/index.ts` の `generateMap()` に `template.type === 'passenger_ship'` と `template.type === 'hotel'` の 2 分岐を追加。

---

## 4. 不変条件・性質

保証できるものだけを性質として列挙する。すべての性質に ID を付け、§9 の検証項目と対応付ける。

| 性質 ID | 性質の定義 | 保証方法（構造による成立） | 対応検証 (§9) |
|---|---|---|---|
| **P-01** | **決定性**: 同一の `(template, seed, mapId, doorLeafHeight)` に対して、`generateMap` は常に同一の部屋・扉・階段・家具・人物を出力する | `Rng`（mulberry32）のみを使用。`Math.random()` を一切呼ばない | V-01 |
| **P-02** | **屋内全層到達性（屋外階段非依存）**: 屋内全室は、屋外階段を経由せず屋内扉と屋内階段（専用階段室 `ST-G` / `ST-S` および豪華客船の `ST-G1` / `ST-G2`）のみを使って 1 層正面入口から到達可能である | `assertReachable` を「屋外階段リンクを除いた屋内グラフ」で実行し、不成立時は `RetryGeneration` で再試行する | V-02 |
| **P-03** | **2 方向突入の存在（踊り場・前室つき）**: 3 建物すべてで、客用側突入経路（正面タラップ／正面玄関）と従業員側突入経路（船尾従業員タラップ → 奥行 `>= 1.8m` 屋外踊り場 → 幅 `>= 2.4m` 従業員前室／ホテル裏手搬入口）の両方が存在する | 正面突入口と従業員突入口を必須要素として生成し、配置不能時は `RetryGeneration` で再試行する | V-03 |
| **P-04** | **ゾーン分離と立入禁止境界扉**: すべての屋内室が `zone: 'guest' \| 'staff'` を持ち、各層に `restricted: true` の境界扉が 1 枚以上存在する。ホテル 2・3 層では境界扉が客室ではなく幅 1.8m の連絡通路に開く | `DRoom.zone` を必須化し、`connectZoneBoundary` が各層で `>= 1` 枚の `restricted: true` 扉を保証。`openingsToDoors`・`mapDoor`・`validateMap` で値を保持 | V-04 |
| **P-05** | **専用階段室と家具隙間の契約**: 階段は廊下を塞がず（廊下幅 `>= 1.75m`）、家具どうしおよび家具と壁の隙間は `Placement.ts` の `PROP_PASS_GAP`（0.9m）または閉鎖隙間（`<= 0.5m`）に従い、扉開き代・階段踊り場・吹き抜け穴と重ならない | 階段を専用階段室（`addStairCore`）へ分離し、すべての家具を `PlacementGrid.placeFurniture` / `placeBox`（`gap = 0.9`）と `addKeepOut` 経由でのみ配置する | 構造保証＋§10 実機確認 |
| **P-06** | **窓の腰壁安全高さ**: すべての外窓の `sill` は歩行段差上限 `STEP_HEIGHT` より十分高い（`>= 1.0m`） | テンプレート JSON で `window.sill = 1.1` を設定し、`DataLoader` の既存検証を通す | V-06 |
| **P-07** | **貨物船・既存シード非破壊**: `cargo_ship` の生成出力は 1 バイトも変わらず、`stages.json` の既存シードは `late: true` で新建物に当たったシード以外すべて従来と同一の建物になる | `CargoShipGenerator.ts` を無変更とし、`stages.json` の追加候補すべてに `late: true` を付ける | V-07 |
| **P-08** | **屋内面積の規模整合**: 生成される屋内面積は、客船 2 層 `500〜700 m²`・3 層 `700〜980 m²`、豪華客船 `1,200〜1,850 m²`、ホテル `1,200〜1,850 m²` の範囲に収まる | テンプレートの `hull` / `building` 寸法範囲を §2.5 の検算済み設計値に固定する | V-08 |
| **P-09** | **吹き抜けと階段穴の非閉塞・射線透過手すり**: 豪華客船の吹き抜け穴（`6.5×8.0m`）および全階段穴は上階スラブから `subtractRects` で切り欠かれ、`addKeepOut` で家具・人物を除外し、縁の手すりは `covers` の `prop: 'rail'` のみで配置する | `addStairCore`・`subtractFloorHoles`・`addHoleRailings` で構造的に生成する | V-09 |
| **P-10** | **海面の非干渉（当たりなし・海の矩形一括除外）**: 海面メッシュはコライダを持たず、3 船共通の「海の矩形（`seaRect`）」内にパトカーと規制線を作らず、アスファルトを `subtractRects` で抜く。客船・豪華客船では岸壁の海側端に手すりの当たりがあり人が海面上へ歩けない | `SiegePerimeter` が `seaRect` で車両・規制線・アスファルトを一括制御。`PassengerShipGenerator`＋`EntryStaging` が岸壁海側端を封鎖する | V-10＋§10 画面確認 |

---

## 5. 境界条件の表

| 入力・状況 | 期待動作 | 根拠・実装上の扱い |
|---|---|---|
| `seed = 0` / 負数 / `NaN` / `> 0xffffffff` | 受理（`normalizeSeed` で uint32 に正規化） | `generator/index.ts` の `generateMap` で全生成器共通に正規化済み |
| 試行内での部屋割り・扉配置・人物配置の失敗 | 再試行（`RetryGeneration` を throw、`maxAttempts = 40` 回まで別乱数で再試行） | `CargoShipGenerator.ts` の `generateCargoShip` と同一の再試行ループ |
| 40 回すべて失敗 | 明示エラー（`Error` を throw、`[generator:<id>] seed=<seed>: 40 回の試行で...`） | サイレントに壊れたマップを返さない |
| 部屋幅が `minLen`（2.4m）未満になる分割 | 部屋数を 1 つ減らして `splitBand` を再実行。1 室でも収まらなければ `RetryGeneration` | `CargoShipGenerator.ts` の `buildOnce` と同一の縮退手順 |
| 階段室の脇で廊下側へ扉が取れない部屋 | 隣接する同ゾーンの部屋との仕切り壁へ扉を移す（それでも無理なら `RetryGeneration`） | `CargoShipGenerator.ts` の `buildOnce` と同一のフォールバック |
| 1→2 層と 2→3 層の階段重なり（所見 2） | `addStairCore` 内で 2 列並列・逆向き昇降に固定し、上階階段が下階階段の出口を塞がない | `WorldBuilder.addStair` の詰まった箱コライダ仕様に適合 |
| 境界扉の施錠（`lockDoors`） | 内側扉（`!o.exterior && !o.open`）のみ施錠対象。外部扉（タラップ先・正面玄関・裏口）は施錠しない。`maxLocked` は客船 3・豪華客船 4・ホテル 4 | 外部突入口が施錠されて初動で詰まるのを防ぐ。境界扉は蹴破り／C2／解錠で突破可能 |
| 客船の 3 層目なし（`thirdDeckChance = 0.5` で 2 層になったとき） | 2 層のみで完結し、3 層向け階段・床穴・部屋を生成しない。`ceilingHeight = y2 + clear` | `floorYs = hasThird ? [y1, y2, y3] : [y1, y2]` で統一制御 |
| 屋上突入口（`EntryStaging.addRoofAccess`）— 客船・豪華客船 | 屋上階・テラス降下は拒否（`NO_ROOF_MOTIFS` に含めるため `null` を返す）。代わりに `EntryStaging.deckEntry` が前部甲板へのヘリ降下を付ける | 屋上階段を付けると手すり・上部構造と衝突するため（貨物船と同一扱い）。甲板の突入口は [entry-points.md](./entry-points.md) の「船の甲板」 |
| 屋上突入口 — ホテル（3 層） | シード 35% で `addRoofAccess` を試行。3F 客室壁沿いに置ければ屋上階＋`roof_access_stair` を付与。**置けない場合は `null` を返して屋上なしのまま正常終了**（生成失敗にしない） | `EntryStaging.addRoofAccess` の既存仕様。3F 全室の `ceilingY` を揃えることで配置成功率を確保 |
| 過去の立ち往生事例①: 正面窓の腰壁が低く経路探索が窓を歩行開口と誤認 | すべての外窓で `sill = 1.1m`（`> STEP_HEIGHT`）を固定。`DataLoader` の窓検証を通過させる | `new-facilities-...md` 引き継ぎ |
| 過去の立ち往生事例②: SWAT が屋外階段経由の屋内回り込みを組まない | 屋内階段だけで全層を接続し、左舷の外階段（1 本）は補助ルートとする | 同文書引き継ぎ。P-02 で強制 |
| 過去の立ち往生事例③: 二重扉の狭い風除室で突入隊が詰まる | ホテル正面玄関・客船ロビー入口は単一扉（または広い両開き扉 `entranceWidth = 2.0m`）から直接広いロビーへ開く | 同文書引き継ぎ |
| 過去の立ち往生事例④: 家具と壁の間に 0.5〜0.9m の細い溝ができて隊員が詰まる | `PlacementGrid` の `makesTightWallSlot` と `gap = 0.9m` / `wallClearance = 0.9m` を厳守 | `Placement.ts` 準拠 |
| 豪華客船アトリウムの 2 層吹き抜け穴で落下・射線遮断 | 吹き抜け穴 4 辺（大階段上端 `1.8m` を除く）に **`covers` の `prop: 'rail'`**（`ColliderKind = 'rail'`, `throwPass: true`）のみを配置し、`walls` には入れない | `WorldBuilder.buildCovers` の既存 `rail` コライダ仕様を活用 |
| `DoorDef.restricted` / `RoomDef.zone` の欠落 | `undefined` / `false` として従来どおり描画（既存マップに一切影響しない） | 安全側の既定 |

---

## 6. 時間・予算の意味論

### 設計（構造）で保証すること
- **生成計算量**: 1 試行あたり部屋数 $R \le 40$・開口数 $O \le 60$ に対し、部屋分割・壁構築・到達性検査は $O(R^2 + O^2)$、試行回数は最大 `maxAttempts = 40` 回で有界（無限ループしない）。
- **描画コスト（ライト上限）**: `RoomLightPool` のスロット数（既定 8 灯・画質プリセット従属）は変えない。ゾーン別照明は `LightSpot` の `color` / `intensity` を変えるだけであり、PointLight 本数・シェーダ負荷は増加しない。
- **静的バッチ統合**: 部屋ごとの壁面塗り分け（`buildRoomAwareWalls`）は材質ごとにメッシュ分割した後に `batchStaticMeshes`（セル 16m）で統合されるため、既存モジュラー建物と同等のドローコール数に収まる。
- **海面メッシュ**: `SiegePerimeter` 内で `seaRect` 1 枚の `PlaneGeometry` のみを追加。動的更新・影投影なし（`castShadow = false`, `userData.noShadow = true`）。

### 保証しないこと
- 特定端末での生成ミリ秒数や FPS の絶対値（実測で処理を打ち切るタイムアウト方式は採らない）。

---

## 7. 既存コードとの接続

### 7.1 ゾーンごとの見た目を実現する最小変更

#### 現行コードの調査結果と最小変更（5 箇所・関数名で特定）

| ファイル | 対象関数・メソッド | 変更内容 | 既存モチーフへの影響 |
|---|---|---|---|
| `src/world/WorldBuilder.ts` | `WorldBuilder` コンストラクタ（`perBox` 判定） | `perBox` の条件を `DEDICATED_MOTIF_IDS.has(map.motif) && !ZONED_MOTIF_IDS.has(map.motif)` に変更し、客船・豪華客船・ホテルは `buildRoomAwareWalls()` と `buildFloorSlabs()` を使う | `air_force_one`・`supermarket`・`cargo_ship` は従来どおり `perBox === true` で無変更 |
| `src/world/WorldBuilder.ts` | `interiorWallTex`, `buildFloorSlabs`, `buildFloorAndCeiling` | `room.zone === 'staff'` なら `motif.staffWallTex` / `motif.staffCeilingTex`、`room.zone === 'guest'` なら `motif.guestWallTex` を返す分岐を追加 | `room.zone === undefined` の既存マップは無変更 |
| `src/world/WorldBuilder.ts` | `buildLights` | `const isStaff = room.zone === 'staff' && atm.staffLights !== undefined;` を判定し、`isStaff` の室は `atm.staffLights[idx % ...]` と `atm.staffIntensity ?? roomIntensity * 0.7` を使用（拡散板 `diffuser` の色も同じ `tint` から算出） | `room.zone === undefined` の既存マップは無変更 |
| `src/world/WorldBuilder.ts` | `addSiegePerimeter`（`urban` 判定、所見 12） | `urban` の例外条件に `map.motif === 'hotel'` を追加（`map.motif === 'supermarket' || map.motif === 'hotel' || !DEDICATED_MOTIF_IDS.has(map.motif)`）し、ホテル周囲の街並み・道路・街灯を維持する | 既存モチーフは無変更 |
| `src/world/Decals.ts` | `addFloorDecal`, `addWallDecal` | `room.zone === 'guest'` のときは `hazard` / `stripe` を候補から除外、`room.zone === 'staff'` のときは `hazard` / `stripe` を優先選択 | `room.zone === undefined` の既存マップは無変更 |
| `src/world/Door.ts` | `Door` コンストラクタ・`buildMesh` | `def.restricted === true` のとき、扉板の表裏（高さ `y ≈ 1.48m`、幅 `0.42m × 0.14m`）に警告プレート（`CREW ONLY` または `STAFF ONLY` の Canvas テクスチャ、`TextureLibrary` にキャッシュ）を `pivot` へ子要素として追加。扉と一緒に回転する | `def.restricted` 省略時は何も追加せず無変更 |

#### 3 モチーフの材質・照明パレット（`src/world/Motif.ts`）

| モチーフ | 客用 壁 / 床 / 天井 | 客用 照明色・強度 | 従業員用 壁 / 床 / 天井 | 従業員用 照明色・強度 | 外壁 (`exteriorTex`) | 立入禁止文言 |
|---|---|---|---|---|---|---|
| `ferry` | `panel`（木目 `wallStyle: 'wood'`）/ `carpet`, `wood`, `tile` / `ceiling` | `[0xffd49e, 0xffe2b8]` / `10.5` | `metal`（鋼板）/ `metal`, `tile` / `metal` | `[0xd4e6f2, 0xc8dce8]` / `6.8` | `metal`（白・紺系の船体色） | `CREW ONLY` |
| `cruise_liner` | `panel`（高級木目 `wallStyle: 'wood'`）/ `carpet`, `marble`, `wood` / `ceiling`（`coffer`） | `[0xffcf90, 0xffe0b0]` / `10.8` | `metal`（鋼板）/ `metal`, `tile` / `metal` | `[0xd0e2ee, 0xc4d8e6]` / `6.6` | `metal`（白・金帯の船体色） | `CREW ONLY` |
| `hotel` | `panel`（暖色木目 `wallStyle: 'wood'`）/ `carpet`, `marble`, `wood` / `ceiling`（`coffer`） | `[0xffd69e, 0xffe4bc]` / `10.5` | `concrete`（打ち放し）/ `tile`, `concrete` / `concrete` | `[0xdce8f0, 0xcfdde8]` / `6.8` | `brick`（煉瓦・石調） | `STAFF ONLY` |

### 7.2 部屋一覧と prop 一覧

#### 部屋一覧（全 3 建物）

| 建物 | 部屋 ID | 日本語名 | 英語名（`i18n.ts`） | ゾーン | 床材 | 主な家具 prop（既存 / ★新規） | `spawnWeight` |
|---|---|---|---|---|---|---|---|
| 客船 | `ferry_lobby` | 乗船ロビー | Boarding Lobby | `guest` | `wood` | `reception_desk`, `sofa`, `planter` | 0.9 |
| 客船 | `ferry_lounge` | 客席ラウンジ | Passenger Lounge | `guest` | `carpet` | `sofa`, `coffee_table`, `booth_seat`, `vending_machine` | 1.8 |
| 客船 | `ferry_shop` | 船内売店 | Ship Shop | `guest` | `wood` | `counter`, `shelf`, `vending_machine` | 1.3 |
| 客船 | `ferry_cabin` | 客船船室 | Passenger Cabin | `guest` | `carpet` | `bed`, `tv_board`, `wardrobe`, `table` | 1.5 |
| 客船 | `ferry_obs_lounge` | 展望ラウンジ | Observation Lounge | `guest` | `carpet` | `sofa`, `bar`, `table`, `chair` | 1.6 |
| 客船 | `engine_room` | 機関室 | Engine Room | `staff` | `metal` | ★`marine_engine`, ★`pipe_rack`, `metal_rack` | 1.8 |
| 客船 | `engine_control` | 機関制御室 | Engine Control Room | `staff` | `metal` | `console_bank`, `metal_rack`, `chair` | 1.6 |
| 客船 | `galley` | 厨房 | Galley | `staff` | `tile` | `kitchen_counter`, `fridge`, `metal_rack` | 1.5 |
| 客船 | `crew_cabin` | 船員室 | Crew Cabin | `staff` | `metal` | `ship_bunk`, `gear_locker`, `desk` | 1.4 |
| 客船 | `pantry` | 配膳室 | Pantry | `staff` | `tile` | `kitchen_counter`, `shelf`, `crates` | 1.1 |
| 客船 | `staff_vestibule` | 従業員前室 | Crew Vestibule | `staff` | `metal` | `gear_locker`（端のみ、通路確保） | 0.4 |
| 客船 | `wheelhouse` | 操舵室 | Wheelhouse | `staff` | `metal` | `helm_console`, `console`, `chair` | 1.8 |
| 客船 | `chart_room` | 通信・海図室 | Chart & Radio Room | `staff` | `metal` | `comm_desk`, `table`, `file_cabinet` | 1.3 |
| 豪華客船 | `grand_atrium` | 吹き抜け大広間 | Grand Atrium | `guest` | `marble` | `column`, `piano`, `sofa`, `planter` | 1.2 |
| 豪華客船 | `atrium_foyer` | 大広間ホワイエ | Atrium Foyer | `guest` | `marble` | `reception_desk`, `planter` | 0.8 |
| 豪華客船 | `atrium_gallery` | 大広間回廊 | Atrium Gallery | `guest` | `carpet` | `planter`, `bench`（穴 `addKeepOut` 厳守） | 0.9 |
| 豪華客船 | `theater_lounge` | 劇場ラウンジ | Theater Lounge | `guest` | `carpet` | ★`theater_seat_row`, `podium`, `mic_stand`, `speaker`, `piano` | 2.0 |
| 豪華客船 | `cruise_restaurant` | レストラン | Main Restaurant | `guest` | `carpet` | ★`buffet_counter`, `dining_table`, `booth_seat`, `sideboard` | 1.9 |
| 豪華客船 | `casino` | カジノ | Casino | `guest` | `carpet` | ★`gaming_table`, `bar`, `sofa`, `vending_machine` | 2.0 |
| 豪華客船 | `cruise_bar` / `vip_bar` | VIPバー | VIP Bar | `guest` | `wood` | `bar`, `sofa`, `coffee_table`, `booth_seat` | 1.5 |
| 豪華客船 | `vip_lounge` | VIPラウンジ | VIP Lounge | `guest` | `carpet` | `sofa`, `coffee_table`, `piano`, `planter` | 1.5 |
| 豪華客船 | `cruise_shop` | ブティック | Boutique | `guest` | `marble` | `display_case`, `counter`, `shelf` | 1.2 |
| 豪華客船 | `cruise_suite` | スイート客室 | Luxury Suite | `guest` | `carpet` | `bed`, `sofa`, `coffee_table`, `tv_board`, `wardrobe` | 1.6 |
| 豪華客船 | `generator_room` | 発電機室 | Generator Room | `staff` | `metal` | `generator_unit`, ★`pipe_rack`, `console_bank` | 1.7 |
| 豪華客船 | `laundry_room` | 洗濯室 | Laundry Room | `staff` | `tile` | `laundry_washer`, `metal_rack`, `table` | 1.3 |
| 豪華客船 | （機関室・厨房・船員室・配膳室・従業員前室・操舵室・海図室は客船と共通） | — | — | `staff` | `metal`/`tile` | 同上 | 0.4〜1.8 |
| ホテル | `hotel_lobby` | メインロビー | Main Lobby | `guest` | `marble` | `reception_desk`, `sofa`, `coffee_table`, `planter`, `column` | 1.0 |
| ホテル | `banquet_hall` | 宴会場 | Banquet Hall | `guest` | `carpet` | `banquet_table`, ★`buffet_counter`, `podium`, `speaker`, `piano` | 2.0 |
| ホテル | `hotel_bar` | バーラウンジ | Bar Lounge | `guest` | `wood` | `bar`, `sofa`, `booth_seat`, `coffee_table` | 1.6 |
| ホテル | `stair_hall` | 階段ホール | Stair Hall | `guest` | `marble` | 家具なし（1 層・通路） | 0 |
| ホテル | `guest_restroom` | 化粧室 | Restroom | `guest` | `tile` | `toilet`, `sink`, `stall` | 0.5 |
| ホテル | `guest_room` | 客室 | Guest Room | `guest` | `carpet` | `bed`, `tv_board`, `wardrobe`, `desk`, `sofa` | 1.6 |
| ホテル | `hotel_suite` | スイート | Suite | `guest` | `carpet` | `bed`, `sofa`, `coffee_table`, `tv_board`, `wardrobe`, `bar` | 1.8 |
| ホテル | `service_link` | 連絡通路 | Service Corridor Link | `guest` | `carpet` | 家具なし（通路優先・幅 1.8m） | 0.3 |
| ホテル | `hotel_kitchen` | 厨房 | Hotel Kitchen | `staff` | `tile` | `kitchen_counter`, `fridge`, `metal_rack` | 1.8 |
| ホテル | `linen_room` | リネン室 | Linen Room | `staff` | `tile` | `laundry_washer`, `shelf`, `metal_rack` | 1.4 |
| ホテル | `mechanical_room` | 機械室 | Mechanical Room | `staff` | `concrete` | `generator_unit`, ★`pipe_rack`, `console_bank`, `drums` | 1.7 |
| ホテル | `loading_dock` | 搬入口 | Loading Dock | `staff` | `concrete` | `pallet`, `crates`, `metal_rack`, `tool_shelf` | 1.3 |
| ホテル | `service_pantry` | 配膳室 | Service Pantry | `staff` | `tile` | `kitchen_counter`, `fridge`, `shelf` | 1.2 |
| 共通 | `guest_corridor` / `staff_corridor` | 客用廊下 / 従業員通路 | Guest / Staff Corridor | `guest`/`staff` | `carpet`/`metal`/`concrete` | 家具なし（通路優先） | 0.4〜0.5 |
| 共通 | `guest_stair` / `staff_stair` | 主階段室 / 従業員階段室 | Main / Staff Stairwell | `guest`/`staff` | `wood`/`metal` | 家具なし（`isStair: true`） | 0 |

#### 新規作成する prop（`src/world/Scenery.ts` に 5 種のみ追加）

既存の `SCENERY_PROPS` で足りる `generator_unit`（発電機）、`reception_desk`（受付台）、`laundry_washer`（洗濯機）、`bed` / `ship_bunk` / `bar` / `banquet_table` / `dining_table` / `kitchen_counter` / `fridge` / `podium` / `mic_stand` / `speaker` / `piano` / `helm_console` / `life_raft_box` / `ice_machine` / `vending_machine` はすべて既存をそのまま使う。新規追加は以下の 5 種のみ。

| prop ID | 用途 | 寸法 W × D × H (m) | 配置 (`place`) | 視覚構成（`Scenery.ts` 部品メッシュ） | 遮蔽・AI 扱い |
|---|---|---|---|---|---|
| `marine_engine` | 機関室の大型ディーゼル機関 | `2.8 × 1.3 × 1.85` | `center` / `wall` | 濃灰金属のクランクケース箱＋上部シリンダヘッド列（円柱×4）＋排気マニホールド管＋黄色の計器箱 | 立ち全身遮蔽（死角を形成） |
| `pipe_rack` | 機関室・発電機室・機械室の配管棚 | `2.0 × 0.55 × 2.0` | `wall` | 鋼製支柱フレーム＋水平太管 3 本（灰・黄・赤の識別色）＋円柱バルブハンドル×3 | 背の高い壁沿い遮蔽 |
| `buffet_counter` | レストラン・宴会場のビュッフェ台 | `2.4 × 0.9 × 1.15` | `center` / `wall` | 木目＋大理石天板のカウンター＋ステンレス製ウォーマー皿×3＋半透明ガラスのスニーズガード | しゃがみ遮蔽（高さ 1.15m、`findCover` 対象） |
| `gaming_table` | カジノのゲーム台（ブラックジャック／ルーレット） | `2.1 × 1.15 × 0.92` | `center` | 木目脚・外縁パッド＋深緑ラシャ天板（`fabric` 0x1b6b3a）＋チップトレイ・ルーレット円盤 | しゃがみ遮蔽（高さ 0.92m、`findAmbushSpot` 対象） |
| `theater_seat_row` | 劇場ラウンジの固定座席列（4 連） | `2.4 × 0.72 × 0.95` | `center` | 黒金属フレーム＋深紅ベルベット調（`fabric` 0x7c1f28）の座面・背もたれ×4 連＋肘掛け | しゃがみ遮蔽（列配置で視線を切る） |

### 7.3 海面の描き方（所見 6 反映・3 船共通「海の矩形」方式）

3 船（`cargo_ship`・`ferry`・`cruise_liner`）で **共通の海面計算・描画ヘルパー**（`SiegePerimeter.ts` 内 `computeSeaRect` / `buildSeaSurface`）を使う。海面メッシュは見た目のみで **コライダを持たない**。

#### 「海の矩形（`seaRect`）」の定義（8 変換対応）
`SiegePerimeter` コンストラクタ内で、`map.motif` が `SHIP_MOTIF_IDS` に含まれるとき:
1. 岸壁側 `pierSide = nearestSide(sides, sp.x, sp.z)`（`sp = front?.spawn ?? map.playerSpawn`）、海側 `seaSide = sides.find(s => s.nx === -pierSide.nx && s.nz === -pierSide.nz)!` を求める。
2. 敷地の海方向の範囲 `[seaStart, seaEnd]` を決める:
   - **貨物船 (`cargo_ship`)**: 貨物船の出力を変えないため `seaStart = seaSide.half`（`map.floor` の海側外縁）、`seaEnd = seaSide.half + GROUND_REACH`。海面高さ `y = -0.005`。
   - **客船・豪華客船 (`ferry` / `cruise_liner`)**: `map.rooms` から `id === 'pier'`（岸壁）を取得し、岸壁の海側縁座標を `seaStart` とする（見つからない安全側フォールバックは `seaSide.half`）。`seaEnd = seaSide.half + GROUND_REACH`。海面高さ **`y = +0.025`**（下の `y = 0` コンクリートスラブとの Z ファイティングを回避。船体は `y = 0..y1` で海面を貫く）。
3. 辺に沿う方向は `±(seaSide.span + GROUND_REACH)` とし、ワールド座標の軸平行矩形 `seaRect: Rect` を 1 つ確定する。

#### `seaRect` による一括制御（全 4 辺・全 8 変換で矛盾ゼロ）
1. **アスファルトの切り欠き**: `buildGround` で敷地外周 4 枚のアスファルト矩形それぞれに `subtractRects(asphaltRect, [seaRect])` を適用する。これにより、海が `±X`・`±Z` のどの向きに来てもアスファルトと海面の角が重なってちらつくことが無い。
2. **パトカーの除外**: `SiegePerimeter` コンストラクタの応援パトカー配置（全 4 辺ループ）で、配置予定点 `(p.x, p.z)` が `seaRect`（余白 `3.0m` 込み）に入る場合はスキップする。船首側・船尾側の辺の海半分にパトカーが浮くのを防ぐ。
3. **規制線の除外**: `buildBarrier` でバリケード柱・テープの各区間が `seaRect` 内に入る場合はスキップする（岸壁の陸側区間だけに規制線が出る）。
4. **待機エリア車両**: 3 船とも地上 `y = 0` の外周ドアを持たないため、`EntryStaging` の車両は `frontSide`（岸壁側）のみに置かれ、`seaRect` には入らない。
5. **海面への立入防止（客船・豪華客船のみ）**:
   - `PassengerShipGenerator.ts`: 岸壁の海側縁（`z = hb`）の船首脇（`x ∈ [lot.x0, 0]`）と船尾脇（`x ∈ [X2, lot.x1]`）に高さ `1.05m` の岸壁手すり／車止めを `walls` へ追加。
   - `EntryStaging.ts`: `expandLot` 後に `ferry` / `cruise_liner` の場合、`pier` 部屋の海側縁の延長線上にある左右エプロン幅（`apronDepth = 7.5m`）ぶんにも高さ `1.05m` の手すりを `walls` へ追加し、エプロン経由の海面進入を完全に封鎖する。
   - **フォールバック規定**: 実装時に支障が出た場合は `computeSeaRect` の開始位置を `seaSide.half` に切り替える 1 行変更で貨物船と同じ外縁開始へ下げられる。

### 7.4 その他の既存ファイルとの接続点

| ファイル | 対象関数・定数 | 変更内容 |
|---|---|---|
| `src/core/types.ts` | `MOTIF_IDS`, `DEDICATED_MOTIF_IDS`, `RoomDef`, `DoorDef`, `AnyGeneratorTemplate` | 3 モチーフ追加、`SHIP_MOTIF_IDS`, `ZONED_MOTIF_IDS`, `RoomDef.zone`, `DoorDef.restricted`, `PassengerShipGeneratorTemplate`, `HotelGeneratorTemplate` 追加 |
| `src/core/DataLoader.ts` | `validateMap`, `validateGeneratorTemplate`, `loadStageMap` | `DoorDef.restricted`・`RoomDef.zone` の読取・検証（省略可）、`validatePassengerShipTemplate`・`validateHotelTemplate` 追加、`loadStageMap` の専用型分岐へ `'passenger_ship'` / `'hotel'` 追加 |
| `src/world/generator/index.ts` | `buildReconciledSummary`, `generateMap` | `ferry` / `cruise_liner` / `hotel` のブリーフィング要約（通報から約 1 時間・交渉直前の時系列を厳守）と `generatePassengerShip` / `generateHotel` 分岐を追加 |
| `public/data/stages.json` | `random_house.variants`, `random_embassy.variants` | 既存の後ろに `late: true` で追加: 中に `ferry`（weight 1）、大に `cruise_liner`（weight 1）, `hotel`（weight 1） |
| `src/core/i18n.ts` | `MOTIF_EN`, `ROOM_NAME_EN`, `STAGE_EN` | 3 モチーフの英名・ブリーフィング英文と §7.2 の全部屋英語名を追加 |
| `tools/map-review/analyzer.ts` | `FACILITY_MOTIFS`, `MOTIF_ALLOWED_PROPS` | `ferry`, `cruise_liner`, `hotel` を登録し、客室・厨房の実物家具（`bed`, `tv_board`, `wardrobe`, `fridge`）を許可 |
| `tools/map-review/fixed-seeds.json` | 配列末尾 | `ferry`・`cruise_liner`・`hotel` の固定シードを各 1 件以上追加 |

### 変更しないもの
- `src/world/generator/CargoShipGenerator.ts`（コード・出力とも無変更）
- `public/data/generators/cargo_ship.json`（無変更）
- `src/rules/DailyChallenge.ts`（日替わり式・ローテーション無変更）
- `src/rules/Standoff.ts`・AI 戦闘・知覚ロジック

---

## 8. エラー処理・安全側の既定

- **テンプレート JSON 検証失敗**: `DataLoader.ts` の `Reader` により `DataError` を明示的に throw する（不正な範囲・未知の `zone`・`window.sill <= STEP_HEIGHT`・`snap` 不正など）。
- **生成リトライ超過**: `maxAttempts`（40 回）を超えた場合は明示 `Error` を throw し、不完全なマップを返さない。
- **任意フィールド欠落**:
  - `RoomDef.zone` 欠落 → `WorldBuilder` は従来の `interiorTex` / `roomLights` を使用。
  - `DoorDef.restricted` 欠落 → `Door.ts` は通常扉として描画。
  - `MotifDef.staffWallTex` / `staffLights` 欠落 → `interiorTex` / `roomLights` へフォールバック。
- **屋上アクセス不可（ホテル）**: `EntryStaging.addRoofAccess` が `null` を返した場合は屋上突入口を付けずに正面・裏口の 2 突入口で正常完了する。
- **海面描画時の `pier` 部屋不在**: `map.rooms.find(r => r.id === 'pier')` が見つからない場合は、安全側として `seaSide.half`（`map.floor` 外縁）開始へフォールバックする。

---

## 9. 検証設計（新しいテストは書かない。`npm run map:export` と生成時検査で数える項目）

ディレクター方針（2026-11-20）に従い、**新しいユニットテスト・E2E テスト・ブラウザテストは書かない**。`tools/map-review/analyzer.ts` に実在する検査コード（`ISOLATED_ROOM`, `MISSING_STAIRS`, `EMPTY_FLOOR_NO_SUSPECTS`, `MOTIF_FURNITURE_MISMATCH`, `SPAWN_OUTSIDE_BOUNDS`）、生成時の `assertReachable`、および `fixed-seeds.json` ＋生成器直接 30 シード集計（所見 10・11 反映）で性質を確認する。

| 検証 ID | 対応性質 | 実際の確認手段・合格基準 | 壊れたときに検出される異常 |
|---|---|---|---|
| **V-01** | P-01 | `fixed-seeds.json` の 3 建物固定シードを 2 回 `npm run map:export` し、出力 JSON の部屋・扉・階段・家具・人物が完全一致（差分 0 件） | `Math.random()` 混入・非決定的な順序依存 |
| **V-02** | P-02 | 生成時の屋内グラフ `assertReachable`（屋外階段除外）が全試行で通過し、`npm run map:export` の `analyzer.ts` 出力で `ISOLATED_ROOM` = 0、`MISSING_STAIRS` = 0、`EMPTY_FLOOR_NO_SUSPECTS` = 0、`SPAWN_OUTSIDE_BOUNDS` = 0 | 階段リンク欠落・境界扉欠落・屋外階段依存の孤立層 |
| **V-03** | P-03 | 出力 JSON 集計で、`ferry` / `cruise_liner` はタラップ `stairs` が 2 本（客用＋従業員用）かつ `staff_vestibule` 存在、`hotel` は `entryPoints` に `front` と `rear` の両方が存在（100%） | 従業員側突入口の欠落・裏口の外周判定漏れ |
| **V-04** | P-04 | 出力 JSON 集計で、3 建物の全屋内室に `zone`（`'guest' \| 'staff'`）があり欠落 0 件、各層（`floorY` ごと）に `restricted === true` の扉が 1 枚以上。ホテル 2・3 層の境界扉は `service_link` に接続 | ゾーン未付与・境界扉漏れ・`openingsToDoors`/`mapDoor`/`validateMap` での値落ち |
| **V-06** | P-06 | 3 建物の全 `windows` で `sill >= 1.0`（違反 0 件）かつ `DataLoader` 検証通過 | 低腰壁窓による SWAT 立ち往生の再発 |
| **V-07** | P-07 | 既存 `cargo_ship` 固定シードの出力 JSON（部屋・床・壁・扉・座標）が変更前と 100% 一致。`stages.json` の既存シードは `late: true` 該当分以外変化 0% | `CargoShipGenerator` への誤変更・`late: true` 漏れ |
| **V-08** | P-08 | `fixed-seeds.json` への 3 建物追加に加え、各建物の生成器を直接 30 シード呼び出して集計し、屋内面積が客船 2 層 `500〜700 m²`・3 層 `700〜980 m²`、豪華客船 `1,200〜1,850 m²`、ホテル `1,200〜1,850 m²` に収まること（`--random 30` 単体では `late: true` の標本数が少ないため直接集計を併用） | 寸法設定ミスによる過小／過大マップ |
| **V-09** | P-09 | 出力 JSON 集計で、`cruise_liner` 1 層に `ceilingY - floorY >= 5.5` の `grand_atrium` が 1 室あり、2 層 `floors` が吹き抜け穴（`6.5×8.0m`）および全階段穴と重ならず、穴縁の手すりがすべて `covers`（`prop === 'rail'`）であること | 吹き抜け天井潰れ・穴塞ぎ・`walls` への手すり誤配置 |
| **V-10** | P-10 | 3 船の `vehicles` 全座標が岸壁側（海側 0 台）、`ferry`/`cruise_liner` で岸壁海側縁の手すり壁が存在すること。`analyzer.ts` で `MOTIF_FURNITURE_MISMATCH` = 0 | 海側への待機車両配置・未許可家具の混入 |

※ 性質 **P-05**（家具隙間・扉前・階段踊り場の詰まり有無）および `SiegePerimeter` の海側パトカー・規制線除外・アスファルト切り欠きは `analyzer.ts` には検査コードが無いため、機械確認は `PlacementGrid` / `seaRect` の構造保証に留め、最終確認は §10 の画面・実プレイ確認で行う（所見 6・10 反映）。

---

## 10. 受け入れ基準と未確認

### 自動・headless（`tsc` / `build` / `map:export` / 30 シード集計）で確認できる基準
1. `npx tsc --noEmit` および `npm run build` が終了コード 0。
2. `npm run map:export -- --random 30`（`fixed-seeds.json` に 3 建物追加済み）で生成失敗 0 件、`ISOLATED_ROOM` / `MISSING_STAIRS` / `SPAWN_OUTSIDE_BOUNDS` / `MOTIF_FURNITURE_MISMATCH` が 0 件。
3. §9 の V-01〜V-10（V-05 除く）がすべて基準を満たす。
4. `CargoShipGenerator.ts` と `cargo_ship.json` に git diff が無い。

### 人の目・実機確認が要るもの（未確認として残す）
- `npm run dev`（`?unlockAll=1&seed=...&motif=ferry|cruise_liner|hotel`）でのスクリーンショットおよび実プレイ確認:
  1. 客用（絨毯・木目・暖色）と従業員用（鋼板／打ち放し・配管・警告・白暗灯り）の視覚的コントラストが明確か。
  2. 「`CREW ONLY`」「`STAFF ONLY`」プレートが扉の両面で読め、開閉に追従するか。
  3. 豪華客船の吹き抜け大広間で 2 層回廊から 1 層を見下ろせ、`prop: 'rail'` 越しに撃てるか・大階段 `ST-G1` を昇降できるか。
  4. 3 船で海面が Z ファイティングせず見え、**海の上にパトカーや規制線が浮いておらず**、客船・豪華客船では側廊から船体脇の海が見え、岸壁端から海へ歩けないか。
  5. ホテル周囲に街並み・道路・街灯が表示されているか。
  6. 家具隙間・専用階段室・従業員前室・境界扉で SWAT 隊員が詰まらないか、重くないか。

---

## 11. 審査チェックリスト

審査員は以下の項目を機械的に照合する。

- [ ] **所見 1・2（階段室）**: 階段が廊下から独立した階段室にあり、2 層超で 2 列並列・逆向き昇降になっているか。豪華客船の 1→2 層大階段と 2→3 層階段室が両方図にあるか。
- [ ] **所見 3・4（甲板・外階段・従業員タラップ）**: 外階段が左舷 1 本のみ、甲板長 `>= 6.5m`、側廊 `>= 1.75m`、従業員タラップ先に奥行 `>= 1.8m` 屋外踊り場と幅 `>= 2.4m` 従業員前室があるか。
- [ ] **所見 5（吹き抜け）**: 回廊が穴を含む 1 室、穴 `6.5×8.0m`、`addKeepOut`・床抜き・面積減算、`covers` の `prop: 'rail'` 限定、2 層 Z 合計一致が明記されているか。
- [ ] **所見 6（海面）**: 3 船共通の `seaRect` で全 4 辺のパトカー・規制線除外と `subtractRects` アスファルト切り欠きが明記されているか。
- [ ] **所見 7（ホテル上階）**: `guestRoomDepth` 削除（計算値化）と、2・3 層の幅 1.8m `service_link` 端への `STAFF ONLY` 扉配置が明記されているか。
- [ ] **所見 8・9（客船ラウンジ・面積）**: 客船 2 層前半分が全幅ラウンジで、面積基準が 2 層 `500〜700`・3 層 `700〜980 m²` に合致し、検算表の不一致が 0 件か。
- [ ] **所見 10〜13（検証・街並み・参照）**: §9 が実在コード（`ISOLATED_ROOM` 等）と 30 シード直接集計に一致し、`WorldBuilder.addSiegePerimeter` の `hotel` 例外があり、行番号が関数名に置き換わっているか。
- [ ] **製造分割**: 1a / 1b / 1c / 2 / 3a / 3b / 4 / 5 の 8 段に分かれ、各段 10 ファイル以内・完了基準が観測可能か。

---

## 12. リスクと未決事項・製造順序

### 製造順序（8 段・各段 10 ファイル以内、審査所見反映）

前提: 計画の段階 1（4 モチーフの先行登録: `types.ts`・`Motif.ts`・`MotifScenes.ts`（`Record<MotifId>` 表 4 箇所を含む）・`Materials.ts`・`i18n.ts`・`index.ts`）が完了していること。各段の共通完了基準は `npx tsc --noEmit` と `npm run build` が終了 0 であること。

| 段 | 目的・進捗 | 変更・新規ファイル（上限 10 個） | 完了の基準 |
|---|---|---|---|
| **1a** | **型・検証・ゾーンの見た目・立入禁止扉**（製造中: `t1048/bp-zone-render`） | 1. `src/core/types.ts`<br>2. `src/core/DataLoader.ts`<br>3. `src/world/generator/DedicatedCommon.ts`<br>4. `src/world/Motif.ts`<br>5. `src/world/WorldBuilder.ts`<br>6. `src/world/Door.ts`<br>7. `src/world/Decals.ts`（計 7） | `RoomDef.zone`・`DoorDef.restricted` が `validateMap` / `openingsToDoors` / `toRoomDefs` / `mapDoor` を通り、ゾーン別壁・床・照明・デカールと扉両面プレートが描画される |
| **1b** | **`ZonedLayout.ts` と専用階段室** | 1. `src/world/generator/ZonedLayout.ts`（新）<br>2. `src/core/types.ts`（§2.3 のテンプレート型。`GeneratorTemplate` の合併型へは 1c・4 で入れる）（計 2） | `pickZonedDefs` / `splitBand` / `populateRoomRow` / `connectZoneBoundary` / `addStairCore`（2 列逆向き折り返し）/ `hingeStairDoors` / `subtractFloorHoles` / `addHoleRailings`（`prop: 'rail'` 限定）が実装され型チェック通過 |
| **1c** | **客船（`ferry`）の生成** | 1. `src/world/generator/PassengerShipGenerator.ts`（新）<br>2. `public/data/generators/ferry.json`（新）<br>3. `src/world/generator/index.ts`<br>4. `public/data/stages.json`<br>5. `src/world/EntryStaging.ts`（`NO_ROOF_MOTIFS` 追加）（計 5） | `ferry` が 2〜3 層で生成され、V-01〜V-08 のうち `ferry` 分（2 層 500〜700 / 3 層 700〜980 m²）と `cargo_ship` 非破壊（V-07）を満たす |
| **2** | **豪華客船（`cruise_liner`・吹き抜け大広間）** | 1. `public/data/generators/cruise_liner.json`（新）<br>2. `src/world/generator/PassengerShipGenerator.ts`（アトリウム 1 室回廊・`ST-G1`/`ST-G2` 対応）<br>3. `src/world/Motif.ts`（`ferry`/`cruise_liner` パレット仕上げ）<br>4. `src/core/i18n.ts`（船 2 種の部屋・ブリーフィング英文）<br>5. `public/data/stages.json`（`cruise_liner` 追加）<br>6. `tools/map-review/analyzer.ts`<br>7. `tools/map-review/fixed-seeds.json`（計 7） | `cruise_liner` が 3 層＋吹き抜け大広間（V-09）で生成され、直接 30 シード集計で失敗 0・`ISOLATED_ROOM` 0・屋内面積 1,200〜1,850 m² |
| **3a** | **船・宴会の新規部品 5 種**（製造中: `t1048/bp-ship-props`） | 1. `src/world/Scenery.ts`（`marine_engine`, `pipe_rack`, `buffet_counter`, `gaming_table`, `theater_seat_row`）（計 1） | 5 種の新規 prop が `SCENERY_PROPS` とビルダーに登録され描画・ビルド通過 |
| **3b** | **3 船共通海面・岸壁海側封鎖** | 1. `src/world/SiegePerimeter.ts`（`computeSeaRect`・`buildSeaSurface`・全 4 辺パトカー/規制線除外・`subtractRects` アスファルト切り欠き）<br>2. `src/world/EntryStaging.ts`（客船/豪華客船の岸壁エプロン海側端手すり）<br>3. `src/world/generator/PassengerShipGenerator.ts`（岸壁海側端の船首・船尾脇手すり）（計 3） | V-10 通過。3 船すべてで海面が表示され、海上にパトカー・規制線が無く、`cargo_ship` の生成出力は無変更のまま |
| **4** | **ホテルの間取り（`hotel`）** | 1. `src/world/generator/HotelGenerator.ts`（新）<br>2. `public/data/generators/hotel.json`（新）<br>3. `src/core/DataLoader.ts`（`validateHotelTemplate`）<br>4. `src/world/generator/index.ts`（`hotel` 分岐・ブリーフィング）<br>5. `public/data/stages.json`（`hotel` 追加）<br>6. `tools/map-review/fixed-seeds.json`<br>7. `src/world/WorldBuilder.ts`（`addSiegePerimeter` の `urban` 例外に `hotel` 追加、所見 12）（計 7） | `hotel` が 3 層・計算客室奥行・2〜3 層 `service_link` 境界扉で生成され、正面・裏口の 2 突入口＋シード 35% の屋上降下が機能。直接 30 シード集計で失敗 0・面積 1,200〜1,850 m² |
| **5** | **ホテルの内装・仕上げ** | 1. `src/world/Motif.ts`（`hotel` パレット・照明・`STAFF ONLY`）<br>2. `src/core/i18n.ts`（ホテル部屋・ブリーフィング英文）<br>3. `public/data/generators/hotel.json`（家具密度調整）<br>4. `tools/map-review/analyzer.ts`（`hotel` 家具許可）<br>5. `AGENTS.md`（Layout 反映、必要時）（計 5） | ホテル全層で客用（絨毯・木目・暖色）と従業員用（打ち放し・タイル・白暗灯り・`STAFF ONLY`）が切り替わり、全 3 建物が §9 の V-01〜V-10 を全通過する |

### リスクと対策

| リスク | 影響 | 対策 |
|---|---|---|
| 豪華客船の吹き抜け大広間で、1→2 層大階段 `ST-G1` の上端着地部と 2 層手すりの開口幅がずれる | 隊員が 2 層へ上がれない | `ST-G1` の Z 範囲 `[-0.9, +0.9]` と `addHoleRailings` の `openSpan` を同一変数で共有し、開口幅 `1.8m` を構造的に一致させる |
| 客船・豪華客船で `y = +0.025` の海面メッシュが岸壁縁のスラブと干渉、またはエプロン端の封鎖漏れで海面上へ歩ける | 見た目の破綻・没入感低下 | `PassengerShipGenerator` と `EntryStaging` の双方で `pier` 海側縁を `map.floor` 全幅にわたり `1.05m` 手すりで封鎖。支障が出た場合は `computeSeaRect` の開始位置を `seaSide.half`（貨物船方式）へ切替可能 |
| ホテル 3F で `EntryStaging.addRoofAccess` の階段設置条件を満たす部屋が少なく屋上降下率が低くなる | 屋上突入が出にくい（生成自体は失敗しない） | 3F スイート・客室の内寸を 5.0m × 5.0m 以上とし、廊下側以外の 1 辺に窓なし区間を確保して `pickRoofStair` 成功率を高める |
| 部屋数増加（ホテル 30 室超）によるドローコール増 | 描画負荷上昇 | `buildRoomAwareWalls` 後の `batchStaticMeshes`（16m セル）と `RoomLightPool` の 8 灯上限を維持する |

### 未決事項・確定済み決定（すべて解決済み）
1. **海面の開始位置（確定）**: 3 船共通の `seaRect` を使い、パトカー・規制線除外と `subtractRects` アスファルト切り欠きを行う。客船・豪華客船は岸壁海側縁から開始（`y = +0.025`＋岸壁海側端手すり封鎖）、貨物船は出力無変更で `map.floor` 外縁から開始。
2. **「関係者以外立入禁止」扉の表現（確定）**: `DoorDef.restricted?: boolean` を追加し、`Door.ts` で扉板両面にプレート描画（船 = `CREW ONLY`、ホテル = `STAFF ONLY`）。`validateMap`・`mapDoor`・`openingsToDoors` で値を保持。
3. **ホテルの屋上突入口（確定）**: 船 2 種は `NO_ROOF_MOTIFS` に入れて無効化。ホテルは `EntryStaging.addRoofAccess` を有効のまま維持し、置けないシードは屋上なしで正常終了。
