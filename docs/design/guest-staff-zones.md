# プログラム設計書: 客用／従業員用に分かれた建物（客船・豪華客船・ホテル）

- 対象 WP: `guest-staff-zones`（区分 C: 設計書）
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
- 客用／従業員用の区割り共通部品 `src/world/generator/ZonedLayout.ts`
- 客船・豪華客船の生成器 `src/world/generator/PassengerShipGenerator.ts`（`type: 'passenger_ship'`、テンプレート `public/data/generators/ferry.json` / `cruise_liner.json`）
- ホテルの生成器 `src/world/generator/HotelGenerator.ts`（`type: 'hotel'`、テンプレート `public/data/generators/hotel.json`）
- 部屋ゾーン（`guest` / `staff`）に応じた床・壁・天井・照明色の切替（`WorldBuilder.ts`・`Motif.ts`・`Decals.ts`）
- 境界扉の「関係者以外立入禁止」プレート描画（`DoorDef.restricted`・`Door.ts`）
- 新規 prop（機関・配管棚・ビュッフェ台・ゲーム台・劇場座席列）の `Scenery.ts` 登録と既存 prop の流用
- 3 船共通の海面描画（`SiegePerimeter.ts` および客船・豪華客船の岸壁縁封鎖）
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
    width: number;              // 1.15（従業員階段）/ 客用階段は guestWidth
    guestWidth: number;         // 1.5（ferry）/ 1.8（cruise_liner）
    gangwayWidth: number;       // 1.5
    landing: number;            // 2.2
    railHeight: number;         // 1.05
  };
  hull: {
    beam: NumRange;             // ferry: 14..16, cruise_liner: 18..21
    foreDeckLength: NumRange;   // ferry: 5..6.5, cruise_liner: 6..7.5
    cabinLength: NumRange;      // 船体屋内長 ferry: 21..24, cruise_liner: 28..33
    promenadeWidth: NumRange;   // ferry: 1.5..1.75, cruise_liner: 1.75..2.0
    staffRatio: NumRange;       // 船尾側従業員エリアの奥行比率（0.34..0.40）
  };
  /** true で 1〜2 層貫通の吹き抜け大広間を生成（cruise_liner のみ true） */
  atrium: boolean;
  /** 3 層目の生成確率（ferry: 0.5、cruise_liner: 1.0） */
  thirdDeckChance: number;
  corridorWidth: { guest: number; staff: number }; // guest: 2.4〜2.5, staff: 1.6〜1.8
  names: {
    pier: string;
    foreDeck: string;
    atrium: string;
    atriumGallery: string;
    guestCorridor: string;
    staffCorridor: string;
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
    guestWidth: number;         // 1.6
    staffWidth: number;         // 1.15
    landing: number;            // 2.0
    railHeight: number;         // 1.05
  };
  building: {
    width: NumRange;            // 24..28
    depth: NumRange;            // 18..21
    staffBandDepth: NumRange;   // 裏側従業員帯の奥行 4.75..5.75
    guestCorridorWidth: number; // 2.4
    staffCorridorWidth: number; // 1.75
    guestRoomDepth: NumRange;   // 客室階（2〜3F）の客室奥行 4.25..5.0
    frontPorticoDepth: number;  // 正面車寄せアプローチ 4.5
    rearYardDepth: number;      // 裏手搬入ヤード 5.5
  };
  names: {
    frontApproach: string;
    rearYard: string;
    lobby: string;
    guestCorridor: string;
    staffCorridor: string;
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

## 2.5 各建物・各層の平面図と寸法（TODO 1）

### 既存マップの屋内面積実測値（基準）
本設計書作成時に現行生成器で各 30 シード（`seed = s * 1009`, `s = 1..30`）を実生成して計測した値（`outdoor: false` の部屋 `width × depth` 合計）。

| テンプレート | 規模 | 層数 | 屋内面積 最小〜最大 (m²) | 中央値 / 平均 (m²) | 屋内室数（平均） | 敷地平均 W×D (m) |
|---|---|---|---|---|---|---|
| `house` | 中 | 1〜3 | 477.6 〜 1291.1 | 847.8 / 876.6 | 10〜29 (19.3) | 39.2 × 41.4 |
| `supermarket` | 中 | 1 | 527.4 〜 775.8 | 622.8 / 627.6 | 8〜10 (8.9) | 39.8 × 41.6 |
| `downtown` | 中/大 | 3 | 701.4 〜 846.0 | 775.5 / 776.2 | 23〜29 (25.3) | 31.3 × 29.9 |
| `embassy` | 大 | 1〜3 | 1054.4 〜 2351.5 | 1710.3 / 1755.7 | 15〜40 (28.3) | 54.1 × 55.7 |
| `cargo_ship` | 大 | 3 | 356.8 〜 500.4 | 424.6 / 425.4 | 14〜18 (15.2) | 38.7 × 39.6 |

### 新規 3 建物の目標寸法と面積

| 建物 | 規模 | 層数 | 建物外形（屋内部分） | 目標屋内面積 (m²) | 屋内室数目安 | 対応する既存基準 |
|---|---|---|---|---|---|---|
| 客船 (`ferry`) | 中 | 2〜3 | 幅 11〜13m × 長 21〜24m（船幅 14〜16m） | 520 〜 780 | 14 〜 22 | `supermarket`(628) / `house`(848) |
| 豪華客船 (`cruise_liner`) | 大 | 3（＋吹き抜け） | 幅 14.5〜17m × 長 28〜33m（船幅 18〜21m） | 1,150 〜 1,650 | 22 〜 32 | `embassy`(1,054〜2,351) 中核帯 |
| ホテル (`hotel`) | 大 | 3 | 幅 24〜28m × 奥行 18〜21m | 1,300 〜 1,750 | 26 〜 36 | `embassy`(p50 1,710) |

※ 正準座標の規約:
- **船（`ferry`・`cruise_liner`）**: `CargoShipGenerator.ts` と同じ。船首 `x = 0` → 船尾 `x = L`、船幅 `z ∈ [-hb, +hb]`、**岸壁は `+Z` 側（`z ≥ hb`, `y = 0`）**、**海は `-Z` 側および船首・船尾脇（`z < hb` の船体外）**。
- **ホテル（`hotel`）**: `DowntownGenerator.ts` / `DedicatedCommon.ts` と同じ。正面幅 `x ∈ [0, W]`、**正面アプローチ（客用突入口）は `+Z` 側（`z = D`）**、**裏手搬入ヤード（従業員突入口）は `-Z` 側（`z = 0`）**。
- 凡例: `[G]` = 客用ゾーン (`guest`)、`[S]` = 従業員ゾーン (`staff`)、`[O]` = 屋外 (`outdoor`)、`[R]` = 立入禁止扉 (`CREW ONLY` / `STAFF ONLY`)、`===` = 開口（扉なし）、`ST-G` = 客用階段、`ST-S` = 従業員階段。

---

#### 建物 1: 客船（`ferry.json` / 中・2〜3 層）
- 船幅 `2*hb = 14〜16m`（半幅 `7〜8m`）、屋内幅 `2*hs = 11〜13m`（両舷側廊 `1.5〜1.75m`）、前部屋外甲板 `X1 = 5〜6.5m`、屋内長 `21〜24m`（客用 `X1..Xm` 約 62% = `13〜15m`、従業員用 `Xm..X2` 約 38% = `8〜9m`）、階高 `H = 3.0m`（`y1=3.0, y2=6.0, y3=9.0`）。
- 岸壁（`+Z`）からタラップ 2 本: **客用タラップ**（前部甲板へ → 正面ロビー）と、**従業員タラップ**（船尾側へ → 従業員通路の直接突入口）。

**1 層（甲板階 `y1 = 3.0m`）** — 屋内約 240〜300 m²
```text
                         -Z (海側 / 左舷)
  x=0        X1(5.5)            Xm(19.5)              X2(28.0)
  +----------+------------------+----------------------+  z = -hb (-7.5)
  |          | [G] 売店 (4.5x5) | [S] 機関室 (8.5x5.5) |
  | [O]      |                  |                      |
  | 乗船甲板 |=====+   d        |      d               |
  | (屋外)   | [G] | [G]        |[R] [S] 従業員通路    |  z = 0
  |  (5.5x15)| ロビ| 通路(2.4m) |=======(幅 1.8m)======|
  |          | ー  | [ST-G]↑    |    [ST-S]↑     d     |
  |          | (6x |  d         |  d       d           |
  |   d(正面)|  6) | [G] 船室   | [S] 機関 | [S] 厨房  |
  |          |     |  (4.5x4.5) |  制御室  |  /船員室  |
  +----||----+------------------+----------||----------+  z = +hb (+7.5)
     客用タラップ                        従業員タラップ
     (幅 1.5m)                            (幅 1.4m)
                         +Z (岸壁 y=0, 待機エリア)
```

**2 層（客席・船室階 `y2 = 6.0m`）** — 屋内約 240〜300 m²
```text
                         -Z (海側 / 左舷)
  x=0        X1(5.5)            Xm(19.5)              X2(28.0)
             +------------------+----------------------+  z = -hb (-7.5)
             | [O] 左舷側廊 (幅 1.5m、1層から外階段)   |
             +---d--------------+----------------------+  z = -hs (-6.0)
             | [G] 客室1 | 客室2| [S] 船員室1 | 船員室2|
             | (4.5x4.8) |(4.5) | (4.2x4.2)   |(4.3)   |
             +----d--------d----+------d--------d------+  z = -1.2
             | [G] 客席ラウンジ |[R] [S] 従業員通路    |  z = 0
             | === 客室廊下(2.4)|    (幅 1.8m) [ST-S]↕ |
             |     [ST-G]↕      |                      |
             +----d--------d----+------d---------------+  z = +1.2
             | [G] 客室3 | 客室4| [S] 配膳/リネン室    |
             +---d--------------+----------------------+  z = +hs (+6.0)
             | [O] 右舷側廊 (幅 1.5m、1層から外階段)   |
             +------------------+----------------------+  z = +hb (+7.5)
                         +Z (岸壁側)
```

**3 層（上甲板・船橋 `y3 = 9.0m`、`thirdDeckChance = 0.5` で生成）** — 屋内約 150〜190 m²
```text
                         -Z (海側 / 左舷)
             X1+3(8.5)          Xm(19.5)              X2(28.0)
             +------------------+----------------------+  z = -hs (-6.0)
             | [G] 展望ラウンジ | [S] 通信・海図室     |
             |  (11.0 x 6.0)    |   (8.5 x 4.5)        |
             |                  +------d---------------+  z = -1.5
             |    [ST-G]↓       |[R] [S] 踊り場 [ST-S]↓|  z = 0
             |                  +------d---------------+  z = +1.5
             | [G] VIP船室/バー | [S] 操舵室 (前面窓)  |
             +------------------+----------------------+  z = +hs (+6.0)
                         +Z (岸壁側)
```
※ 3 層なし（2 層構成）のときは 1〜2 層で屋内約 480〜600 m²、3 層ありのときは約 630〜780 m²。いずれも `ST-G`・`ST-S` の 2 本の屋内階段だけで全層が完結する。

---

#### 建物 2: 豪華客船（`cruise_liner.json` / 大・3 層＋吹き抜け大広間）
- 船幅 `2*hb = 18〜21m`（半幅 `9.0〜10.5m`）、屋内幅 `2*hs = 14.5〜17.0m`（両舷側廊 `1.75〜2.0m`）、前部屋外甲板 `X1 = 6.0〜7.5m`、屋内長 `28〜33m`（客用 `X1..Xm` 約 64% = `18〜21m`、従業員用 `Xm..X2` 約 36% = `10〜12m`）、階高 `H = 3.0m`（`y1=3.0, y2=6.0, y3=9.0`）。
- **吹き抜け大広間（アトリウム）**: 1 層前方中央 `x ∈ [X1, X1+9]`, `z ∈ [-4.5, +4.5]` の床面積 81 m² に対し、`ceilingY = y2 + 2.8 = 8.8m` を設定。2 層はアトリウム外周に幅 `2.5m` の **吹き抜け回廊**（手すり `rail` で縁取り）を巡らせ、2 層から 1 層への撃ち下ろしと 1 層からの見上げ射線を作る。

**1 層（プロムナード・機関階 `y1 = 3.0m`）** — 屋内約 440〜540 m²
```text
                         -Z (海側 / 左舷)
  x=0     X1(6.5)      X1+9(15.5)     Xm(26.0)            X2(37.0)
  +-------+------------+--------------+--------------------+  z = -hb (-9.5)
  |       | [G] カジノ | [G] レストラン| [S] 機関室        |
  |       | (9.0x5.0)  |  (10.5x5.5)  |   (6.0x6.5)        |
  | [O]   +---d--------+----d---------+--d-------+---------+  z = -4.5
  | 乗船  | [G] 吹き抜け大広間        |[R] [S] 船員通路    |  z = 0
  | 甲板  |  (天井高 5.8m: 2層貫通)   |====(幅 1.8m)=======|
  | (屋外)|  [ST-G]↑   | === 客用廊下 | [S] 発電機室 [ST-S]↑
  |       +---d--------+----d---------+--d-------+---------+  z = +4.5
  |  d    | [G] ショップ| [G] バー    | [S] 厨房 | [S] 洗濯室
  |       | (9.0x5.0)  | (10.5x5.0)   | (6.0x5.0)| (5.0x5.0)
  +---||--+------------+--------------+----------||--------+  z = +hb (+9.5)
   客用タラップ                               従業員タラップ
                         +Z (岸壁 y=0, 待機エリア)
```

**2 層（劇場・回廊階 `y2 = 6.0m`）** — 屋内約 380〜470 m²（吹き抜け穴 45〜55 m² を除く）
```text
                         -Z (海側 / 左舷)
          X1(6.5)      X1+9(15.5)     Xm(26.0)            X2(37.0)
          +------------+--------------+--------------------+  z = -hb (-9.5)
          | [O] 左舷側廊 (幅 1.8m、外階段で1層と接続)      |
          +---d--------+--------------+--------------------+  z = -hs (-7.7)
          | [G] 回廊北 | [G] 劇場ラウンジ (10.5x9.5)       |
          | +--------+ |  [ステージ + 座席列] | [S] 船員室1|
          | | 吹き抜 | |                      +----d-------+  z = -1.0
          | | け穴   | |=== 客用廊下(2.5m) ==|[R] [S] 通路 |  z = 0
          | | (手すり) | [ST-G]↕              |   [ST-S]↕  |
          | +--------+ +----d---------+-------+----d-------+  z = +1.0
          | [G] 回廊南 | [G] VIPバー  | [S] 配膳 | [S] 船員室2
          +---d--------+--------------+--------------------+  z = +hs (+7.7)
          | [O] 右舷側廊 (幅 1.8m、外階段で1層と接続)      |
          +------------+--------------+--------------------+  z = +hb (+9.5)
                         +Z (岸壁側)
```

**3 層（スイート・船橋階 `y3 = 9.0m`）** — 屋内約 390〜490 m²
```text
                         -Z (海側 / 左舷)
          X1+2(8.5)                   Xm(26.0)            X2(37.0)
          +---------------------------+--------------------+  z = -hs (-7.7)
          | [G] スイート1 | スイート2 | スイート3 |[S] 海図|
          |   (5.8x6.4)   | (5.8x6.4) | (5.9x6.4) | (5.5)  |
          +------d--------+----d------+----d------+---d----+  z = -1.25
          | [G] 展望ラウンジ == 客室廊下(2.5m) ==|[R][S]通路|  z = 0
          |                     [ST-G]↓          | [ST-S]↓ |
          +------d--------+----d------+----d------+---d----+  z = +1.25
          | [G] スイート4 | スイート5 | スイート6 |[S] 操舵|
          |   (5.8x6.4)   | (5.8x6.4) | (5.9x6.4) | 室/控室|
          +---------------------------+--------------------+  z = +hs (+7.7)
                         +Z (岸壁側)
```

---

#### 建物 3: ホテル（`hotel.json` / 大・3 層）
- 建物外形: 幅 `W = 24〜28m`（`x ∈ [0, W]`）、奥行 `D = 18〜21m`（`z ∈ [0, D]`）。階高 `H = 3.2m`（有効高 `2.96m`, スラブ `0.24m`, `y = 0.0, 3.2, 6.4`）。
- 奥行方向の 2 ゾーン構成:
  - **裏側（従業員用 `staff`）**: `z ∈ [0, Sd]`（`Sd = 5.0〜5.75m`）＋裏側従業員通路（幅 `1.75m`）＋従業員階段室（`ST-S`、幅 `1.15m`）。
  - **正面側（客用 `guest`）**: `z ∈ [Sd, D]`（奥行 `13〜15.5m`）。1F はロビー・宴会場・バー、2〜3F は中央廊下（幅 `2.4m`）を挟む客室 6〜8 室。
- 突入口: 正面玄関（`+Z`、`front`）、裏手搬入口（`-Z`、`rear`）、さらに `EntryStaging.addRoofAccess` によりシード 35% で屋上降下（`roof`）が自動付与される。

**1 層（ロビー・宴会・厨房階 `y = 0.0m`）** — 屋内約 460〜560 m²
```text
                         -Z (裏手 搬入ヤード / rear 突入口)
  x=0                 8.5         16.5                W(26.0)
  +-------------------+---||------+--------------------+  z = 0
  | [S] 機械室        | [S] 搬入口| [S] 厨房           |
  |   (8.5 x 3.8)     | (8.0x3.8) |   (9.5 x 3.8)      |
  +--------d----------+-----d-----+---------d----------+  z = 3.8
  | [ST-S]↑  [S] 従業員通路 (幅 1.75m、全幅)           |
  +------------[R]-------------------------[R]---------+  z = 5.55 (境界壁)
  | [G] バーラウンジ  | [G] メインロビー   | [G] 宴会場|
  |   (7.5 x 7.5)     |  [受付台] [ST-G]↑  | (9.0x13.5)|
  +--------d----------+                    |           |
  | [G] 化粧室/クローク|=== (9.5 x 13.5) ==|   d       |
  +-------------------+-------||-----------+-----------+  z = D (19.5)
                         正面玄関 (両開き)
                         +Z (正面アプローチ / front 突入口)
```

**2 層（標準客室階 `y = 3.2m`）** — 屋内約 460〜560 m²
```text
                         -Z (裏手)
  x=0                 9.0         17.0                W(26.0)
  +-------------------+-----------+--------------------+  z = 0
  | [S] リネン室      | [S] 配膳室| [S] 従業員控室/倉庫|
  |   (9.0 x 3.8)     | (8.0x3.8) |   (9.0 x 3.8)      |
  +--------d----------+-----d-----+---------d----------+  z = 3.8
  | [ST-S]↕  [S] 従業員通路 (幅 1.75m)                 |
  +------------[R]-------------------------[R]---------+  z = 5.55 (境界壁)
  | [G] 客室1  | [G] 客室2  | [G] 客室3  | [G] 客室4   |  (各 6.5 x 5.2m)
  +-----d------+-----d------+-----d------+-----d-------+  z = 10.75
  |     [G] 客室廊下 (幅 2.4m)     [ST-G]↕             |
  +-----d------+-----d------+-----d------+-----d-------+  z = 13.15
  | [G] 客室5  | [G] 客室6  | [G] 客室7  | [G] ラウンジ|  (各 6.5 x 6.35m)
  +------------+------------+------------+-------------+  z = D (19.5)
                         +Z (正面側)
```

**3 層（スイート・上級客室階 `y = 6.4m`）** — 屋内約 460〜560 m²
```text
                         -Z (裏手)
  x=0                 9.0         17.0                W(26.0)
  +-------------------+-----------+--------------------+  z = 0
  | [S] リネン室      | [S] 設備室| [S] 倉庫           |
  +--------d----------+-----d-----+---------d----------+  z = 3.8
  | [ST-S]↓  [S] 従業員通路 (幅 1.75m)                 |
  +------------[R]-------------------------[R]---------+  z = 5.55 (境界壁)
  | [G] スイート1 (8.5x5.2) | [G] スイート2 | [G] 客室 |
  +---------d---------------+------d--------+----d-----+  z = 10.75
  |     [G] 客室廊下 (幅 2.4m)     [ST-G]↓             |
  +---------d---------------+------d--------+----d-----+  z = 13.15
  | [G] スイート3 (8.5x6.35)| [G] 客室      | [G] 客室 |
  +-------------------------+---------------+----------+  z = D (19.5)
                         +Z (正面側)
```
※ 3 層全室の `ceilingY` を `y3 + 2.96 = 9.36m` で揃えるため、`EntryStaging.addRoofAccess` が客室またはスイートの壁沿い（`len + landing = 4.82m`, `width + sideClear = 2.8m` を十分満たす）へ屋上アクセス階段を自動配置できる。

---

## 3. 公開インターフェース（TODO 2）

### 3.1 新規共通モジュール: `src/world/generator/ZonedLayout.ts`

客船・豪華客船・ホテルの 3 建物で共通する「客用／従業員用の帯分割・部屋列配分・境界扉（立入禁止）生成・2 系統屋内階段シャフト・吹き抜け穴切り欠き」を担う純粋関数群。DOM・Babylon.js に依存せず、`Rng` 以外の乱数を一切消費しない。

| 関数名 | 署名 | 入力の前提 | 戻り値 | 副作用 | 呼び出し元・頻度 |
|---|---|---|---|---|---|
| `pickZonedDefs` | `(rng: Rng, defs: readonly ZonedRoomDef[], count: number, used?: Map<string, number>) => ZonedRoomDef[]` | `count >= 0`, `defs.length > 0` | `minCount` を優先確保後に重み付き抽出した部屋定義配列（長さ ≤ `count`） | `rng` を消費、`used` を更新 | `PassengerShipGenerator` / `HotelGenerator`（生成時・層ごと） |
| `splitBand` | `(rng: Rng, defs: readonly ZonedRoomDef[], total: number, snap: number, minLen: number) => number[] \| null` | `total > 0`, `snap > 0`, `minLen > 0` | 合計が厳密に `total`（誤差 `< EPS`）・各要素 `>= minLen`・格子スナップ済みの長さ配列。収まらなければ `null` | `rng` を消費 | 同上（生成時・帯ごと） |
| `populateRoomRow` | `(opts: RoomRowOptions) => DRoom[]` | 矩形帯 `band: Rect`, 並び軸 `'x' \| 'z'`, 廊下接触辺, 禁止区間 `forbid?: [number, number][]`, `ops: OpeningList` | 生成した `DRoom[]`（`zone` 設定済み）。全室に廊下扉（または隣接室扉）を `ops` へ追加。置けなければ `RetryGeneration` を throw | `rng`・`ops` を更新 | 同上（生成時・層ごと） |
| `connectZoneBoundary` | `(rng: Rng, ops: OpeningList, floorY: number, axis: LineAxis, wallCoord: number, guestRooms: readonly DRoom[], staffRooms: readonly DRoom[], door: DedicatedDoorDef, wallT: number, snap: number, targetCount: number) => number` | `wallCoord` が客用室群と従業員室群の境界線。`targetCount >= 1` | 実際に配置した境界扉の数（`>= 1`、1 枚も置けなければ `RetryGeneration` を throw）。全扉に `op.restricted = true` を設定 | `rng`・`ops` を更新 | 同上（生成時・層ごと） |
| `addStairShaft` | `(opts: StairShaftOptions) => { stairs: StairDef[]; holes: Rect[]; rooms: DRoom[]; links: { a: string; b: string }[] }` | 連続する層配列 `floorYs: readonly number[]`（長さ 2〜3）、シャフト矩形、進行方向、段寸法 | 各層間をつなぐ屋内階段 `StairDef[]`、上階床の切り欠き `holes: Rect[]`、階段踊り場室 `rooms: DRoom[]`、到達性検査用 `links` | `grid` へ階段・踊り場の `keepOut` を登録 | 同上（生成時・客用/従業員用の 2 系統） |
| `subtractFloorHoles` | `(rooms: readonly DRoom[], holesByFloor: ReadonlyMap<number, readonly Rect[]>, slabThickness: number, defaultMat: (r: DRoom) => string) => BoxDef[]` | `rooms`（屋外含む）・層ごとの階段穴/吹き抜け穴マップ | 穴を `subtractRects` で抜いた床スラブ `BoxDef[]` | なし（純粋関数） | 同上（生成時 1 回） |
| `addHoleRailings` | `(holes: readonly { floorY: number; rect: Rect; openSide: 'x0' \| 'x1' \| 'z0' \| 'z1' }[], railH: number, railT: number, material: string) => BoxDef[]` | 階段穴・吹き抜け縁の矩形と昇降口辺 | 昇降口以外の 3 辺（吹き抜けは全 4 辺）に立てる手すり `BoxDef[]`（`prop: 'rail'` または壁箱） | なし（純粋関数） | 同上（生成時 1 回） |

### 3.2 `DedicatedCommon.ts` と `CargoShipGenerator.ts` からの再利用一覧（行番号つき）

**貨物船 `CargoShipGenerator.ts` のコードおよび出力は一切変更しない。** `CargoShipGenerator.ts` 内のローカル関数 `pickDefs` / `splitLength` は `ZonedLayout.ts` へ同等の汎用版（`pickZonedDefs` / `splitBand`）として新規実装し、貨物船の乱数消費・丸め結果に影響を与えない。

| 出典ファイル | シンボル | 行番号 | 再利用方法 |
|---|---|---|---|
| `src/world/generator/DedicatedCommon.ts` | `DRoom` | L14-L25 | そのまま再利用（`zone?: 'guest' \| 'staff'` を任意追加） |
| `src/world/generator/DedicatedCommon.ts` | `DOpening` | L27-L36 | そのまま再利用（`restricted?: boolean` を任意追加） |
| `src/world/generator/DedicatedCommon.ts` | `ceilTo` / `floorTo` / `snapTo` / `snapLen` | L38-L48 | import してそのまま利用 |
| `src/world/generator/DedicatedCommon.ts` | `boxFromBounds` | L50-L61 | import して船体・手すり・壁生成に利用 |
| `src/world/generator/DedicatedCommon.ts` | `openingPoint` / `openingStrip` | L63-L71 | import して扉開き代 `keepOut` 登録に利用 |
| `src/world/generator/DedicatedCommon.ts` | `OpeningList` | L73-L92 | import してそのまま利用 |
| `src/world/generator/DedicatedCommon.ts` | `pickDoorCenter` | L95-L103 | import して扉位置決定に利用 |
| `src/world/generator/DedicatedCommon.ts` | `lockDoors` | L106-L114 | import して内側扉施錠に利用（立入禁止扉の優先施錠は §5 参照） |
| `src/world/generator/DedicatedCommon.ts` | `openingsToDoors` | L116-L130 | import して利用（`if (o.restricted) d.restricted = true;` を 1 行追加。未設定時は従来と完全一致） |
| `src/world/generator/DedicatedCommon.ts` | `assertReachable` | L133-L150 | import して全室到達性検査に利用（屋外階段を使わない屋内グラフ検査も併用） |
| `src/world/generator/DedicatedCommon.ts` | `toRoomDefs` | L153-L172 | import して利用（`if (r.zone) def.zone = r.zone;` を 1 行追加。未設定時は従来と完全一致） |
| `src/world/generator/DedicatedCommon.ts` | `indoorArea` | L174-L178 | import して編成計算に利用 |
| `src/world/generator/DedicatedCommon.ts` | `placeAllies` | L181-L199 | import して隊員整列に利用 |
| `src/world/generator/DedicatedCommon.ts` | `placeEntities` | L210-L374 | import して各階分散配置（`spreadFloors`）に利用 |
| `src/world/generator/DedicatedCommon.ts` | `furnishRooms` | L377-L387 | import して家具配置に利用 |
| `src/world/generator/CargoShipGenerator.ts` | 船体正準座標・タラップ・両舷側廊・外階段・手すり・船体箱の構成パターン | L136-L172, L347-L385, L545-L606 | コードは共有・変更せず設計パターンを手本として `PassengerShipGenerator.ts` に実装 |
| `src/world/generator/CargoShipGenerator.ts` | 窓の間隔配置 `addWindow` / `spread` パターン | L391-L416 | `PassengerShipGenerator.ts`・`HotelGenerator.ts` で同等の窓配置ロジックを採用（腰壁 `sill >= 1.0` を強制） |
| `src/world/generator/SiteTransform.ts` | `computeSiteFrame`, `lotSize`, `mapBox`, `mapDoor`, `mapFacing`, `mapPoint`, `mapSpawn`, `mapStair`, `mapWindow`, `pickSiteTransform`, `swapsAxes` | L35-L264 | そのまま import。`mapDoor` (L135) は `{ ...d, ... }` のため `restricted` を自動保持 |
| `src/world/generator/Placement.ts` | `PlacementGrid`, `PROP_PASS_GAP` (0.9m), `makesTightWallSlot` | L9-L168 | そのまま import。家具間隔・壁クリアランスは 0.9m を遵守 |

### 3.3 生成器エントリポイント

- `src/world/generator/PassengerShipGenerator.ts`:
  - `export function generatePassengerShip(tpl: PassengerShipGeneratorTemplate, seed: number, mapId: string, doorLeafHeight: number): GeneratedMapRaw`
- `src/world/generator/HotelGenerator.ts`:
  - `export function generateHotel(tpl: HotelGeneratorTemplate, seed: number, mapId: string, doorLeafHeight: number): GeneratedMapRaw`
- 呼び出し元: `src/world/generator/index.ts` の `generateMap()`（L381-L406）に `template.type === 'passenger_ship'` と `template.type === 'hotel'` の 2 分岐を追加。

---

## 4. 不変条件・性質

保証できるものだけを性質として列挙する。すべての性質に ID を付け、§9 の検査項目と 1 対 1 以上で対応付ける。

| 性質 ID | 性質の定義 | 保証方法（構造による成立） | 対応検査 (§9) |
|---|---|---|---|
| **P-01** | **決定性**: 同一の `(template, seed, mapId, doorLeafHeight)` に対して、`generateMap` は常に同一の部屋・扉・階段・家具・人物を出力する | `Rng`（mulberry32）のみを使用。`Math.random()` を一切呼ばない | V-01 |
| **P-02** | **屋内全層到達性（屋外階段非依存）**: 屋内全室は、屋外階段を経由せず屋内扉と屋内階段（`ST-G` / `ST-S`）のみを使って 1 層正面入口から到達可能である | `assertReachable` を「屋外階段リンクを除いた屋内グラフ」で実行し、不成立時は `RetryGeneration` で再試行する | V-02 |
| **P-03** | **2 方向突入の存在**: 3 建物すべてで、客用側からの突入経路（正面タラップ／正面玄関）と従業員側からの突入経路（船尾従業員タラップ／裏手搬入口）の両方が存在する | 正面突入口と従業員突入口を必須要素として生成し、配置不能時は `RetryGeneration` で再試行する | V-03 |
| **P-04** | **ゾーン分離と立入禁止境界扉**: すべての屋内室が `zone: 'guest' \| 'staff'` を持ち、各層に `restricted: true` の境界扉が 1 枚以上存在する | `DRoom.zone` を必須化し、`connectZoneBoundary` が各層で `>= 1` 枚の `restricted: true` 扉を保証する | V-04 |
| **P-05** | **通路幅と家具隙間の契約**: 家具どうしおよび家具と壁の隙間は `Placement.ts` の `PROP_PASS_GAP`（0.9m）または閉鎖隙間（`<= 0.5m`）に従い、扉開き代・階段踊り場と重ならない | すべての家具を `PlacementGrid.placeFurniture` / `placeBox`（`gap = 0.9`, `wallClearance = 0.9`）と `addKeepOut` 経由でのみ配置する | V-05 |
| **P-06** | **窓の腰壁安全高さ**: すべての外窓の `sill` は歩行段差上限 `STEP_HEIGHT` より十分高い（`>= 1.0m`） | テンプレート JSON で `window.sill >= 1.0` を設定し、`DataLoader` の既存検証を通す | V-06 |
| **P-07** | **貨物船・既存シード非破壊**: `cargo_ship` の生成出力は 1 バイトも変わらず、`stages.json` の既存シードは `late: true` で新建物に当たったシード以外すべて従来と同一の建物になる | `CargoShipGenerator.ts` を無変更とし、`stages.json` の追加候補すべてに `late: true` を付ける | V-07 |
| **P-08** | **屋内面積の規模整合**: 生成される屋内面積は、客船（中）が 480〜850 m²、豪華客船（大）が 1,050〜1,750 m²、ホテル（大）が 1,200〜1,850 m² の範囲に収まる | テンプレートの `hull` / `building` 寸法範囲を §2.5 の設計値に固定する | V-08 |
| **P-09** | **吹き抜けと階段穴の非閉塞・落下防止**: 豪華客船の吹き抜け穴および全階段穴は上階スラブから `subtractRects` で切り欠かれ、昇降口以外の縁に手すりがある | `addStairShaft`・`subtractFloorHoles`・`addHoleRailings` で構造的に生成する | V-09 |
| **P-10** | **海面の非干渉（当たりなし・車両非重複）**: 海面メッシュはコライダを持たず、海側には待機車両・応援パトカーを置かない。客船・豪華客船では岸壁の海側端に手すり／車止めの当たりがあり人が海面上へ歩けない | `SiegePerimeter` が海面を視覚専用で生成し海側のパトカー生成をスキップ。`PassengerShipGenerator`＋`EntryStaging` が岸壁海側端をコライダで封鎖する | V-10 |

---

## 5. 境界条件の表（TODO 6）

| 入力・状況 | 期待動作 | 根拠・実装上の扱い |
|---|---|---|
| `seed = 0` / 負数 / `NaN` / `> 0xffffffff` | 受理（`normalizeSeed` で uint32 に正規化） | `generator/index.ts` L379 で全生成器共通に正規化済み |
| 試行内での部屋割り・扉配置・人物配置の失敗 | 再試行（`RetryGeneration` を throw、`maxAttempts = 40` 回まで別乱数で再試行） | `CargoShipGenerator.ts` L40-L50 と同一の再試行ループ |
| 40 回すべて失敗 | 明示エラー（`Error` を throw、`[generator:<id>] seed=<seed>: 40 回の試行で...`） | サイレントに壊れたマップを返さない |
| 部屋幅が `minLen`（2.4m）未満になる分割 | 部屋数を 1 つ減らして `splitBand` を再実行。1 室でも収まらなければ `RetryGeneration` | `CargoShipGenerator.ts` L207-L214 と同一の縮退手順 |
| 階段の脇で廊下側へ扉が取れない部屋 | 隣接する同ゾーンの部屋との仕切り壁へ扉を移す（それでも無理なら `RetryGeneration`） | `CargoShipGenerator.ts` L268-L278 と同一のフォールバック |
| 境界扉の施錠（`lockDoors`） | 内側扉（`!o.exterior && !o.open`）のみ施錠対象。外部扉（タラップ先・正面玄関・裏口）は施錠しない。`maxLocked` は客船 3・豪華客船 4・ホテル 4 | 外部突入口が施錠されて初動で詰まるのを防ぐ。境界扉も内側扉なので確率で施錠され得るが、全扉施錠でも SWAT は蹴破り／C2／解錠で突破可能 |
| 客船の 3 層目なし（`thirdDeckChance = 0.5` で 2 層になったとき） | 2 層のみで完結し、3 層向け階段・床穴・部屋を生成しない。`ceilingHeight = y2 + clear` | `floorYs = hasThird ? [y1, y2, y3] : [y1, y2]` で統一制御 |
| 屋上突入口（`EntryStaging.addRoofAccess`）— 客船・豪華客船 | 拒否（`NO_ROOF_MOTIFS` に含めるため `null` を返し、屋上・テラス降下を付けない） | 船上にヘリ降下・屋上階段を付けると手すり・上部構造と衝突するため（貨物船と同一扱い） |
| 屋上突入口 — ホテル（3 層） | シード 35% で `addRoofAccess` を試行。3F 客室壁沿いに置ければ屋上階＋`roof_access_stair` を付与。**置けない場合は `null` を返して屋上なしのまま正常終了**（生成失敗にしない） | `EntryStaging.ts` L486-L565 の既存仕様。3F 全室の `ceilingY` を揃えることで配置成功率を確保 |
| 過去の立ち往生事例①: 正面窓の腰壁が低く経路探索が窓を歩行開口と誤認（スーパーマーケット事例） | すべての外窓で `sill = 1.1m`（`> STEP_HEIGHT`）を固定。`DataLoader` の窓検証を通過させる | `docs/design/new-facilities-motel-museum-biolab-supermarket-cargo-ship.md` L38 引き継ぎ |
| 過去の立ち往生事例②: SWAT が屋外階段経由の屋内回り込みを組まない（貨物船事例） | 屋内階段（`ST-G`・`ST-S`）だけで全層を接続し、両舷の外階段は補助ルートとする | 同文書 L52 引き継ぎ。P-02 で強制 |
| 過去の立ち往生事例③: 二重扉の狭い風除室で突入隊が詰まる（スーパーマーケット事例） | ホテル正面玄関・客船ロビー入口は **単一扉（または広い両開き扉 `entranceWidth = 2.0m`）から直接広いロビー**へ開く。狭い風除室の二重扉は作らない | 同文書 L34 引き継ぎ |
| 過去の立ち往生事例④: 廊下や部屋の家具と壁の間に 0.5〜0.9m の細い溝ができて隊員が詰まる | `PlacementGrid` の `makesTightWallSlot` と `gap = 0.9m` / `wallClearance = 0.9m` を厳守 | `Placement.ts` L9-L26 準拠 |
| 豪華客船アトリウムの 2 層吹き抜け穴で落下・射線遮断 | 吹き抜け穴 4 辺に `prop: 'rail'`（`ColliderKind = 'rail'`, `throwPass: true`）を配置。落下を止めつつ射撃・視線・投擲物を通す | `WorldBuilder.ts` L29-L33, L283-L287 の既存 `rail` コライダ仕様を活用 |
| `DoorDef.restricted` / `RoomDef.zone` の欠落 | `undefined` / `false` として従来どおり描画（既存マップに一切影響しない） | 安全側の既定 |

---

## 6. 時間・予算の意味論

### 設計（構造）で保証すること
- **生成計算量**: 1 試行あたり部屋数 $R \le 40$・開口数 $O \le 60$ に対し、部屋分割・壁構築・到達性検査は $O(R^2 + O^2)$、試行回数は最大 `maxAttempts = 40` 回で有界（無限ループしない）。
- **描画コスト（ライト上限）**: `RoomLightPool` のスロット数（既定 8 灯・画質プリセット従属）は変えない。ゾーン別照明は `LightSpot` の `color` / `intensity` を変えるだけであり、PointLight 本数・シェーダ負荷は増加しない。
- **静的バッチ統合**: 部屋ごとの壁面塗り分け（`buildRoomAwareWalls`）は材質ごとにメッシュ分割した後に `batchStaticMeshes`（セル 16m）で統合されるため、既存モジュラー建物と同等のドローコール数に収まる。
- **海面メッシュ**: `SiegePerimeter` 内で 1〜3 枚の単純な `PlaneGeometry`（＋岸壁縁の垂れ板 1 枚）のみを追加。動的更新・影投影なし（`castShadow = false`, `userData.noShadow = true`）。

### 保証しないこと
- 特定端末での生成ミリ秒数や FPS の絶対値（実測で処理を打ち切るタイムアウト方式は採らない）。

---

## 7. 既存コードとの接続

### 7.1 ゾーンごとの見た目を実現する最小変更（TODO 3）

#### 現行コードの調査結果
1. **床材（`map.floors`）**:
   - `WorldBuilder.ts` L184: `const perBox = map.motif !== undefined && DEDICATED_MOTIF_IDS.has(map.motif);`
   - `perBox === true` のときは `buildBoxes(map.floors, ...)` が `BoxDef.material` を 6 面すべてに貼るため、上階の絨毯が下階の天井に見えてしまう。
   - 一方 `buildFloorSlabs()`（L660-L700）は **上面を `def.material`、下面・側面を下階室の天井材** で塗り分ける仕組みをすでに持っている。
2. **壁材（`map.walls`）**:
   - `perBox === true` のときは `buildBoxes(map.walls, ...)` が 1 箱 1 材質のため、**客用室と従業員室を隔てる 1 枚の仕切り壁で表裏の材質を変えられない**。
   - 一方 `buildRoomAwareWalls()`（L515-L627）は壁を部屋境界で自動分割し、表裏それぞれの面が面する部屋を `indoorRoomAt()` で調べて `interiorWallTex(room)` を貼る仕組みをすでに持っている。
3. **照明色（`WorldBuilder.buildLights()`）**:
   - L962-L995 で全屋内室に `atm.roomLights[idx % tints.length]` と `atm.roomIntensity` を一律適用している。部屋単位の色・強度分岐はまだ無い。
4. **デカール（`Decals.ts`）**:
   - L110-L120 で全屋内室へ一様に `motif.decals` からランダム貼付しているため、客用の絨毯・木目空間に `hazard` / `stripe`（黄黒の警告縞）が出てしまう可能性がある。
5. **立入禁止扉（`Door.ts`）**:
   - `DoorDef` にプレート有無のフラグが無く、`Door.ts` には扉板へのサイン描画がまだ無い。

#### 必要な最小変更（5 箇所）

| ファイル | 変更箇所（現行行番号） | 変更内容 | 既存モチーフへの影響 |
|---|---|---|---|
| `src/world/WorldBuilder.ts` | L184-L190 | `perBox` の条件を `DEDICATED_MOTIF_IDS.has(map.motif) && !ZONED_MOTIF_IDS.has(map.motif)` に変更し、客船・豪華客船・ホテルは `buildRoomAwareWalls()` と `buildFloorSlabs()` を使う | `air_force_one`・`supermarket`・`cargo_ship` は従来どおり `perBox === true` で無変更 |
| `src/world/WorldBuilder.ts` | `interiorWallTex` (L459-L466), `buildFloorSlabs` (L660-L680), `addCeilingMesh` 呼出 (L367) | `room.zone === 'staff'` なら `motif.staffWallTex` / `motif.staffCeilingTex`、`room.zone === 'guest'` なら `motif.guestWallTex` を返す分岐を各 2〜3 行追加 | `room.zone === undefined` の既存マップは無変更 |
| `src/world/WorldBuilder.ts` | `buildLights` (L962-L995) | `const isStaff = room.zone === 'staff' && atm.staffLights !== undefined;` を判定し、`isStaff` の室は `atm.staffLights[idx % ...]` と `atm.staffIntensity ?? roomIntensity * 0.7` を使用（拡散板 `diffuser` の色も同じ `tint` から算出） | `room.zone === undefined` の既存マップは無変更 |
| `src/world/Decals.ts` | `addFloorDecal` / `addWallDecal` (L141-L154) | `room.zone === 'guest'` のときは `hazard` / `stripe` を候補から除外、`room.zone === 'staff'` のときは `hazard` / `stripe` を優先選択 | `room.zone === undefined` の既存マップは無変更 |
| `src/world/Door.ts` | `Door` コンストラクタ・`buildMesh` (L180-L245) | `def.restricted === true` のとき、扉板の表裏（高さ `y ≈ 1.48m`、幅 `0.42m × 0.14m`）に警告プレート（黄黒縁＋白地に `CREW ONLY` または `STAFF ONLY` の Canvas テクスチャ、`TextureLibrary` にキャッシュ）を `pivot` へ子要素として追加。扉と一緒に回転する | `def.restricted` 省略時は何も追加せず無変更 |

#### 3 モチーフの材質・照明パレット（`src/world/Motif.ts`）

| モチーフ | 客用 壁 / 床 / 天井 | 客用 照明色・強度 | 従業員用 壁 / 床 / 天井 | 従業員用 照明色・強度 | 外壁 (`exteriorTex`) | 立入禁止文言 |
|---|---|---|---|---|---|---|
| `ferry` | `panel`（木目 `wallStyle: 'wood'`）/ `carpet`, `wood`, `tile` / `ceiling` | `[0xffd49e, 0xffe2b8]` / `10.5` | `metal`（鋼板）/ `metal`, `tile` / `metal` | `[0xd4e6f2, 0xc8dce8]` / `6.8` | `metal`（白・紺系の船体色） | `CREW ONLY` |
| `cruise_liner` | `panel`（高級木目 `wallStyle: 'wood'`）/ `carpet`, `marble`, `wood` / `ceiling`（`coffer`） | `[0xffcf90, 0xffe0b0]` / `10.8` | `metal`（鋼板）/ `metal`, `tile` / `metal` | `[0xd0e2ee, 0xc4d8e6]` / `6.6` | `metal`（白・金帯の船体色） | `CREW ONLY` |
| `hotel` | `panel`（暖色木目 `wallStyle: 'wood'`）/ `carpet`, `marble`, `wood` / `ceiling`（`coffer`） | `[0xffd69e, 0xffe4bc]` / `10.5` | `concrete`（打ち放し）/ `tile`, `concrete` / `concrete` | `[0xdce8f0, 0xcfdde8]` / `6.8` | `brick`（煉瓦・石調） | `STAFF ONLY` |

※ 船体・手すり等の屋外壁（両面とも `indoorRoomAt === null`）は `buildRoomAwareWalls()` の既定により `exteriorTex = 'metal'` が貼られるため、客船・豪華客船でも船体外板と手すりは自動的に鋼板になる。

### 7.2 部屋一覧と prop 一覧（TODO 4）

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
| 客船 | `wheelhouse` | 操舵室 | Wheelhouse | `staff` | `metal` | `helm_console`, `console`, `chair` | 1.8 |
| 客船 | `chart_room` | 通信・海図室 | Chart & Radio Room | `staff` | `metal` | `comm_desk`, `table`, `file_cabinet` | 1.3 |
| 豪華客船 | `grand_atrium` | 吹き抜け大広間 | Grand Atrium | `guest` | `marble` | `column`, `piano`, `sofa`, `planter`, `reception_desk` | 1.2 |
| 豪華客船 | `atrium_gallery` | 大広間回廊 | Atrium Gallery | `guest` | `carpet` | `planter`, `bench` | 0.8 |
| 豪華客船 | `theater_lounge` | 劇場ラウンジ | Theater Lounge | `guest` | `carpet` | ★`theater_seat_row`, `podium`, `mic_stand`, `speaker`, `piano` | 2.0 |
| 豪華客船 | `cruise_restaurant` | レストラン | Main Restaurant | `guest` | `carpet` | ★`buffet_counter`, `dining_table`, `booth_seat`, `sideboard` | 1.9 |
| 豪華客船 | `casino` | カジノ | Casino | `guest` | `carpet` | ★`gaming_table`, `bar`, `sofa`, `vending_machine` | 2.0 |
| 豪華客船 | `cruise_bar` | VIPバー | VIP Bar | `guest` | `wood` | `bar`, `sofa`, `coffee_table`, `booth_seat` | 1.5 |
| 豪華客船 | `cruise_shop` | ブティック | Boutique | `guest` | `marble` | `display_case`, `counter`, `shelf` | 1.2 |
| 豪華客船 | `cruise_suite` | スイート客室 | Luxury Suite | `guest` | `carpet` | `bed`, `sofa`, `coffee_table`, `tv_board`, `wardrobe` | 1.6 |
| 豪華客船 | `generator_room` | 発電機室 | Generator Room | `staff` | `metal` | `generator_unit`, ★`pipe_rack`, `console_bank` | 1.7 |
| 豪華客船 | `laundry_room` | 洗濯室 | Laundry Room | `staff` | `tile` | `laundry_washer`, `metal_rack`, `table` | 1.3 |
| 豪華客船 | `crew_corridor` | 船員通路 | Crew Corridor | `staff` | `metal` | `crates`（最小限）, 警告デカール | 0.5 |
| 豪華客船 | （機関室・厨房・船員室・配膳室・操舵室・海図室は客船と共通） | — | — | `staff` | `metal`/`tile` | 同上 | 1.3〜1.8 |
| ホテル | `hotel_lobby` | メインロビー | Main Lobby | `guest` | `marble` | `reception_desk`, `sofa`, `coffee_table`, `planter`, `column` | 1.0 |
| ホテル | `banquet_hall` | 宴会場 | Banquet Hall | `guest` | `carpet` | `banquet_table`, ★`buffet_counter`, `podium`, `speaker`, `piano` | 2.0 |
| ホテル | `hotel_bar` | バーラウンジ | Bar Lounge | `guest` | `wood` | `bar`, `sofa`, `booth_seat`, `coffee_table` | 1.6 |
| ホテル | `guest_restroom` | 化粧室 | Restroom | `guest` | `tile` | `toilet`, `sink`, `stall` | 0.5 |
| ホテル | `guest_room` | 客室 | Guest Room | `guest` | `carpet` | `bed`, `tv_board`, `wardrobe`, `desk`, `sofa` | 1.6 |
| ホテル | `hotel_suite` | スイート | Suite | `guest` | `carpet` | `bed`, `sofa`, `coffee_table`, `tv_board`, `wardrobe`, `bar` | 1.8 |
| ホテル | `floor_lounge` | フロアラウンジ | Floor Lounge | `guest` | `carpet` | `sofa`, `coffee_table`, `vending_machine`, `ice_machine` | 1.2 |
| ホテル | `hotel_kitchen` | 厨房 | Hotel Kitchen | `staff` | `tile` | `kitchen_counter`, `fridge`, `metal_rack` | 1.8 |
| ホテル | `linen_room` | リネン室 | Linen Room | `staff` | `tile` | `laundry_washer`, `shelf`, `metal_rack` | 1.4 |
| ホテル | `mechanical_room` | 機械室 | Mechanical Room | `staff` | `concrete` | `generator_unit`, ★`pipe_rack`, `console_bank`, `drums` | 1.7 |
| ホテル | `loading_dock` | 搬入口 | Loading Dock | `staff` | `concrete` | `pallet`, `crates`, `metal_rack`, `tool_shelf` | 1.3 |
| ホテル | `service_pantry` | 配膳室 | Service Pantry | `staff` | `tile` | `kitchen_counter`, `fridge`, `shelf` | 1.2 |
| ホテル | `staff_lounge` | 従業員控室 | Staff Room | `staff` | `linoleum` | `gear_locker`, `table`, `vending_machine` | 1.3 |
| 共通 | `guest_corridor` | 客室廊下 / 客用廊下 | Guest Corridor | `guest` | `carpet` | 家具なし（通路優先） | 0.4 |
| 共通 | `staff_corridor` | 従業員通路 | Staff Corridor | `staff` | `metal`/`concrete` | 家具なし（通路優先） | 0.5 |
| 共通 | `guest_stair` / `staff_stair` | 主階段 / 従業員階段 | Main Stair / Staff Stair | `guest`/`staff` | `wood`/`metal` | 家具なし（`isStair: true`） | 0 |

#### 新規作成する prop（`src/world/Scenery.ts` に 5 種のみ追加）

既存の `SCENERY_PROPS`（`Scenery.ts` L11-L26）で足りる `generator_unit`（発電機）、`reception_desk`（受付台）、`laundry_washer`（洗濯機）、`bed` / `ship_bunk` / `bar` / `banquet_table` / `dining_table` / `kitchen_counter` / `fridge` / `podium` / `mic_stand` / `speaker` / `piano` / `helm_console` / `life_raft_box` / `ice_machine` / `vending_machine` はすべて既存をそのまま使う。新規追加は以下の 5 種のみ。

| prop ID | 用途 | 寸法 W × D × H (m) | 配置 (`place`) | 視覚構成（`Scenery.ts` 部品メッシュ） | 遮蔽・AI 扱い |
|---|---|---|---|---|---|
| `marine_engine` | 機関室の大型ディーゼル機関 | `2.8 × 1.3 × 1.85` | `center` / `wall` | 濃灰金属のクランクケース箱＋上部シリンダヘッド列（円柱×4）＋排気マニホールド管＋黄色の計器箱 | 立ち全身遮蔽（死角を形成） |
| `pipe_rack` | 機関室・発電機室・機械室の配管棚 | `2.0 × 0.55 × 2.0` | `wall` | 鋼製支柱フレーム＋水平太管 3 本（灰・黄・赤の識別色）＋円柱バルブハンドル×3 | 背の高い壁沿い遮蔽 |
| `buffet_counter` | レストラン・宴会場のビュッフェ台 | `2.4 × 0.9 × 1.15` | `center` / `wall` | 木目＋大理石天板のカウンター＋ステンレス製ウォーマー皿×3＋半透明ガラスのスニーズガード | しゃがみ遮蔽（高さ 1.15m、`findCover` 対象） |
| `gaming_table` | カジノのゲーム台（ブラックジャック／ルーレット） | `2.1 × 1.15 × 0.92` | `center` | 木目脚・外縁パッド＋深緑ラシャ天板（`fabric` 0x1b6b3a）＋チップトレイ・ルーレット円盤 | しゃがみ遮蔽（高さ 0.92m、`findAmbushSpot` 対象） |
| `theater_seat_row` | 劇場ラウンジの固定座席列（4 連） | `2.4 × 0.72 × 0.95` | `center` | 黒金属フレーム＋深紅ベルベット調（`fabric` 0x7c1f28）の座面・背もたれ×4 連＋肘掛け | しゃがみ遮蔽（列配置で視線を切る） |

### 7.3 海面の描き方（TODO 5・PM 承認済み方針）

3 船（`cargo_ship`・`ferry`・`cruise_liner`）で **共通の海面描画ヘルパー**（`SiegePerimeter.ts` 内 `buildSeaSurface`）を使う。海面メッシュは見た目のみで **コライダを持たない**。

#### 海側の特定（8 変換対応）
- `SiegePerimeter` コンストラクタ内で、`map.motif` が `SHIP_MOTIF_IDS` に含まれるとき:
  - 岸壁側 `pierSide = nearestSide(sides, sp.x, sp.z)`（`sp = front?.spawn ?? map.playerSpawn`）。
  - 海側 `seaSide = sides.find(s => s.nx === -pierSide.nx && s.nz === -pierSide.nz)!`。
- **海側の車両除外**:
  - `SiegePerimeter.ts` L117-L122 の応援パトカーループで `if (seaSide && s === seaSide) continue;` とし、海側にはパトカーを置かない。
  - 待機エリアの車両（`EntryStaging.ts`）は `frontSide`（岸壁側）と `rear`（地上外周ドアがある辺）にしか置かれない。3 船とも地上 `y = 0` の外周ドアを持たないため（乗船はタラップ経由 `y = y1`）、`EntryStaging` が海側へ車両を置くことは構造上発生しない。

#### 開始位置の 2 モード（貨物船 vs 客船・豪華客船）
1. **貨物船 (`cargo_ship`) — 外縁開始（貨物船出力無変更）**:
   - `CargoShipGenerator.ts` および `EntryStaging.ts` の出力を一切変更しない。
   - `SiegePerimeter.buildGround()` で `seaSide` のアスファルト面を省き、代わりに `seaSide.half`（`map.floor` の海側外縁）から `GROUND_REACH = 80m` 先まで（左右端も `±(span + GROUND_REACH)` まで）海面メッシュを描く（高さ `y = -0.005`、ダークネイビーの波目手続きテクスチャ、`roughness = 0.28`, `metalness = 0.18`、夜襲時はさらに暗色化）。
2. **客船・豪華客船 (`ferry` / `cruise_liner`) — 船体脇開始**:
   - 海側の床スラブと `map.floor` は省かず、既存の歩行支持面・`EntryStaging.expandLot`・経路探索の契約をそのまま維持する。
   - `map.rooms` から `id === 'pier'` の部屋（岸壁）を取得し、岸壁の海側の縁（船体と接する線 `quayEdge`）から `seaSide` 方向へ `map.floor` 外縁の先 80m まで海面メッシュを重ねる（高さ **`y = +0.025`** とし、下にある `y = 0` コンクリートスラブとの Z ファイティングを防ぐ。船体は `y = 0..y1` で海面を貫くため、船体直下と船首・船尾の脇から海面が見える）。
   - **海面への立入防止（当たり）**:
     - `PassengerShipGenerator.ts`: 岸壁の海側縁（`z = hb`）の船首脇（`x ∈ [lot.x0, 0]`）と船尾脇（`x ∈ [X2, lot.x1]`）に高さ `1.05m` の岸壁手すり／車止め箱を `walls` へ追加する。
     - `EntryStaging.ts`: `expandLot` 後に `map.motif === 'ferry' || map.motif === 'cruise_liner'` の場合、`pier` 部屋の海側縁の延長線上にある左右エプロン幅（`apronDepth = 7.5m`）ぶんにも同じ高さ `1.05m` の岸壁縁手すりを `walls` へ追加し、エプロン経由で海面上へ回り込めないように完全に封鎖する。
   - **フォールバック規定**: もし実装時に `pier` 延長封鎖または `y = +0.025` 重ね描画で経路探索・突入口に支障が出た場合は、該当箇所の行番号と理由を報告し、客船・豪華客船も貨物船と同じ外縁開始へ切り替えられるよう `buildSeaSurface(startCoord)` の引数 1 つで切替可能にしておく。

### 7.4 その他の既存ファイルとの接続点

| ファイル | 変更箇所 | 変更内容 |
|---|---|---|
| `src/core/types.ts` | L140-L157, L790-L920 | `MOTIF_IDS`, `DEDICATED_MOTIF_IDS`, `SHIP_MOTIF_IDS`, `ZONED_MOTIF_IDS`, `RoomDef.zone`, `DoorDef.restricted`, `PassengerShipGeneratorTemplate`, `HotelGeneratorTemplate`, `AnyGeneratorTemplate` |
| `src/core/DataLoader.ts` | L249-L266 (`validateMap` doors), L280-L305 (`validateMap` rooms), L570 (`validateGeneratorTemplate`), L3322 (`loadStageMap`) | `DoorDef.restricted`・`RoomDef.zone` の読取・検証（省略可）、`validatePassengerShipTemplate`・`validateHotelTemplate` の追加、`loadStageMap` の専用型分岐へ `'passenger_ship'` / `'hotel'` 追加 |
| `src/world/generator/index.ts` | L54-L120 (`buildReconciledSummary`), L381-L406 (`generateMap`) | `ferry` / `cruise_liner` / `hotel` のブリーフィング要約（通報から約 1 時間・交渉直前の時系列を厳守）と `generatePassengerShip` / `generateHotel` 分岐を追加 |
| `public/data/stages.json` | `random_house.variants`, `random_embassy.variants` | 既存の後ろに `late: true` で追加: 中に `{ "generator": "ferry", "weight": 1, "late": true }`、大に `{ "generator": "cruise_liner", "weight": 1, "late": true }`, `{ "generator": "hotel", "weight": 1, "late": true }` |
| `src/core/i18n.ts` | `MOTIF_EN`, `ROOM_NAME_EN`, `STAGE_EN` | 3 モチーフの英名・ブリーフィング英文（通報 1 時間後基準）と §7.2 の全部屋英語名を追加 |
| `tools/map-review/analyzer.ts` | L15 (`FACILITY_MOTIFS`), L27 (`MOTIF_ALLOWED_PROPS`) | `ferry`, `cruise_liner`, `hotel` を `FACILITY_MOTIFS` に追加し、客室・厨房の実物家具（`bed`, `tv_board`, `wardrobe`, `fridge`）を `MOTIF_ALLOWED_PROPS` へ登録 |
| `tools/map-review/fixed-seeds.json` | 末尾 | `ferry`・`cruise_liner`・`hotel` の固定シードを各 1 件以上追加 |

### 変更しないもの
- `src/world/generator/CargoShipGenerator.ts`（コード・出力とも無変更）
- `public/data/generators/cargo_ship.json`（無変更）
- `src/rules/DailyChallenge.ts`（日替わり式・ローテーション無変更）
- `src/rules/Standoff.ts`・AI 戦闘・知覚ロジック（既存の屋内・屋外判定と `rail` コライダでそのまま動作）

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

## 9. 検証設計（新しいテストは書かない。`npm run map:export` で数える項目）

ディレクター方針（2026-11-20）に従い、**新しいユニットテスト・E2E テスト・ブラウザテストは書かない**。代わりに、各実装段で `npx tsc --noEmit`・`npm run build` と `npm run map:export -- --random 30`（および固定シード出力 JSON の集計）を用いて性質 P-01〜P-10 を機械的に確認する。

| 検証 ID | 対応性質 | `npm run map:export` / 出力 JSON で数える項目・合格基準 | 壊れたときに検出される異常 |
|---|---|---|---|
| **V-01** | P-01 | 同一シードを 2 回 `map:export` して部屋・扉・階段・家具・人物の件数と座標ハッシュが一致（差分 0 件） | `Math.random()` 混入・非決定的な `Set`/`Map` 順序依存 |
| **V-02** | P-02 | `map:export` の生成失敗 0 件・到達不能（`unreachable_room`）0 件。加えて 3 建物の固定シードで屋外階段を除いた屋内グラフの到達不能 0 件 | 階段リンク欠落・境界扉欠落・屋外階段依存の孤立層 |
| **V-03** | P-03 | `ferry` / `cruise_liner` はタラップ `stairs` が 2 本（客用＋従業員用）、`hotel` は `entryPoints` に `front` と `rear` の両方が存在（出現率 100%） | 従業員側突入口の欠落・裏口が外周判定から漏れる |
| **V-04** | P-04 | 3 建物の全屋内室で `zone` が `'guest' \| 'staff'`（欠落 0 件）、各層（`floorY` ごと）に `restricted === true` の扉が 1 枚以上（0 枚の層が 0 件） | ゾーン未付与・境界扉の配置漏れ・`openingsToDoors`/`mapDoor`/`validateMap` での `restricted` 落ち |
| **V-05** | P-05 | `map:export` の `door_blocked` / `tight_gap` / `stair_blocked` 等の issue が 0 件 | `keepOut` 漏れ・`PlacementGrid` を通さない家具直置き |
| **V-06** | P-06 | 3 建物の全 `windows` で `sill >= 1.0`（違反 0 件） | 低腰壁窓による SWAT 立ち往生の再発 |
| **V-07** | P-07 | 既存 `cargo_ship` の固定シード出力（部屋数・床スラブ数・壁数・ドア数・座標）が変更前と 100% 一致。`stages.json` で `late: true` 以外の既存シードのモチーフ変化率 0% | `CargoShipGenerator` への誤変更・`late: true` の付け忘れ |
| **V-08** | P-08 | `map:export` 30 シード分の屋内面積が、客船 480〜850 m²、豪華客船 1,050〜1,750 m²、ホテル 1,200〜1,850 m² の範囲内 | 寸法設定ミスによる過小／過大マップ |
| **V-09** | P-09 | `cruise_liner` の 1 層に `ceilingY - floorY >= 5.5` の吹き抜け室が 1 室あり、2 層スラブが吹き抜け穴と階段穴を塞いでいない（穴中心に 2 層床スラブが重なる件数 0） | 吹き抜け天井の潰れ・階段穴塞ぎ |
| **V-10** | P-10 | 3 船の `vehicles` の全座標が `pierSide`（岸壁側）にあり海側 0 台。`ferry`/`cruise_liner` で岸壁海側縁の船首・船尾脇に手すり壁が存在 | 海側への車両配置・海面歩行抜け |

---

## 10. 受け入れ基準と未確認

### 自動・headless（`tsc` / `build` / `map:export`）で確認できる基準
1. `npx tsc --noEmit` および `npm run build` が終了コード 0。
2. `npm run map:export -- --random 30` で生成失敗 0 件・到達不能 0 件・新規モチーフ固定シードがすべて通る。
3. §9 の V-01〜V-10 がすべて基準を満たす。
4. `CargoShipGenerator.ts` と `cargo_ship.json` に git diff が無い。

### 人の目・実機確認が要るもの（未確認として残す）
- `npm run dev`（`?unlockAll=1&seed=...&motif=ferry|cruise_liner|hotel`）でのスクリーンショットおよび実プレイ確認:
  1. 客用（絨毯・木目・暖色）と従業員用（鋼板／打ち放し・配管・警告・白暗灯り）の視覚的コントラストが明確か。
  2. 「`CREW ONLY`」「`STAFF ONLY`」プレートが扉の両面で読め、開閉に追従するか。
  3. 豪華客船の吹き抜け大広間で 2 層回廊から 1 層を見下ろせるか・手すり越しに撃てるか。
  4. 3 船で海面が Z ファイティングせず見え、客船・豪華客船では側廊から船体脇の海が見え、岸壁端から海へ歩けないか。
  5. SWAT 隊員が階段・境界扉・通路で詰まらないか、重くないか。

---

## 11. 審査チェックリスト

審査員は以下の項目を機械的に照合する。

- [ ] **性質 P-01〜P-10**: 10 件すべてに ID があり、§9 の V-01〜V-10 と紐づいているか。
- [ ] **平面図と寸法**: 客船（2〜3 層）・豪華客船（3 層＋吹き抜け）・ホテル（3 層）の **全層** の文字平面図があり、幅・奥行・通路幅・階段位置・部屋数・広さが記載されているか。
- [ ] **面積根拠**: 貨物船・大使館（および中規模基準）の実測屋内面積が記載され、新 3 建物の目標面積と整合しているか。
- [ ] **`ZonedLayout.ts` と再利用**: 公開関数の署名・責務が揃い、`DedicatedCommon.ts` / `CargoShipGenerator.ts` の再利用一覧に行番号が付いているか。貨物船の出力無変更が明記されているか。
- [ ] **ゾーン描画の最小変更**: `WorldBuilder.ts`・`Motif.ts`・`Door.ts`・`Decals.ts` の変更箇所が現行コードの行番号と一致し、`DoorDef.restricted` が `validateMap`・`mapDoor`・`openingsToDoors` で落ちないことが明記されているか。
- [ ] **部屋一覧と prop**: 全部屋に ID・日英名・ゾーン・prop・`spawnWeight` があり、新規 prop 5 種に寸法が付いているか。既存 prop（`generator_unit`・`reception_desk`・`laundry_washer` 等）を流用しているか。
- [ ] **海面**: 3 船共通ヘルパーであり、貨物船は外縁開始・客船/豪華客船は船体脇開始（`y = +0.025`＋岸壁海側端手すり＋海側車両除外）、コライダなし、支障時フォールバック方針が書かれているか。
- [ ] **境界条件**: 再試行・到達性・施錠・屋上突入口（船 2 種無効、ホテル有効＋置けないときは屋上なしで正常終了）・過去不具合 4 件の引き継ぎが揃っているか。
- [ ] **製造 5 段**: 各段の変更ファイル数が 10 個以内で、完了基準が観測可能か。
- [ ] **ひな形 12 節**: §1〜§12 が欠けずに揃い、保証できないことを「保証する」と書いていないか。

---

## 12. リスクと未決事項・製造順序（TODO 7）

### 製造順序（5 段・各段 10 ファイル以内）

前提: 計画の段階 1（4 モチーフの登録: `types.ts`・`Motif.ts`・`Materials.ts`・`i18n.ts`・`index.ts` の骨格登録）が先に完了しているか、または段 1 の中で `ferry`/`cruise_liner`/`hotel` 分のみ先行登録する。各段の完了基準は共通で `npx tsc --noEmit` と `npm run build` が終了 0、かつ下記段別基準を満たすこと。

| 段 | 目的 | 変更・新規ファイル（上限 10 個） | 完了の基準 |
|---|---|---|---|
| **段 1** | **区割りと客船**（`ZonedLayout.ts`・ゾーン描画・立入禁止扉・客船 `ferry`） | 1. `src/world/generator/ZonedLayout.ts`（新）<br>2. `src/world/generator/PassengerShipGenerator.ts`（新）<br>3. `public/data/generators/ferry.json`（新）<br>4. `src/world/generator/DedicatedCommon.ts`<br>5. `src/world/generator/index.ts`<br>6. `src/core/types.ts`<br>7. `src/core/DataLoader.ts`<br>8. `src/world/WorldBuilder.ts`<br>9. `src/world/Door.ts`<br>10. `public/data/stages.json`（計 10） | `ferry` が 2〜3 層で生成され、V-01〜V-08 のうち `ferry` 分と `cargo_ship` 非破壊（V-07）を満たす。客用／従業員用の壁・床・照明色と `CREW ONLY` プレートが切り替わる |
| **段 2** | **豪華客船**（`cruise_liner`・吹き抜け大広間・3 層対応・モチーフ定義と翻訳） | 1. `public/data/generators/cruise_liner.json`（新）<br>2. `src/world/generator/PassengerShipGenerator.ts`（吹き抜け大広間対応）<br>3. `src/world/Motif.ts`（`ferry`/`cruise_liner` パレット完成）<br>4. `src/world/Decals.ts`（ゾーン別デカール）<br>5. `src/core/i18n.ts`（船 2 種の部屋・ブリーフィング英文）<br>6. `public/data/stages.json`（`cruise_liner` 追加）<br>7. `tools/map-review/analyzer.ts`<br>8. `tools/map-review/fixed-seeds.json`（計 8） | `cruise_liner` が 3 層＋吹き抜け大広間（V-09）で生成され、`npm run map:export -- --random 30` で失敗・到達不能 0 件。屋内面積 1,050〜1,750 m² |
| **段 3** | **船の部品と海面**（新規 prop 5 種・3 船共通海面・岸壁海側封鎖） | 1. `src/world/Scenery.ts`（`marine_engine`, `pipe_rack`, `buffet_counter`, `gaming_table`, `theater_seat_row`）<br>2. `src/world/SiegePerimeter.ts`（3 船共通 `buildSeaSurface`＋海側パトカー除外）<br>3. `src/world/EntryStaging.ts`（`NO_ROOF_MOTIFS` 追加＋客船/豪華客船の岸壁エプロン海側端手すり）<br>4. `src/world/generator/PassengerShipGenerator.ts`（岸壁海側端の船首・船尾脇手すり）<br>5. `src/world/Materials.ts`（立入禁止プレート用キャッシュヘルパー必要時）（計 5） | 5 種の新規 prop が描画され、V-10 を満たす。3 船すべてで海面が表示され、`cargo_ship` の生成出力は無変更のまま |
| **段 4** | **ホテルの間取り**（`HotelGenerator.ts`・`hotel.json`・3 層客用/従業員区割り・屋上降下対応） | 1. `src/world/generator/HotelGenerator.ts`（新）<br>2. `public/data/generators/hotel.json`（新）<br>3. `src/core/DataLoader.ts`（`validateHotelTemplate`）<br>4. `src/world/generator/index.ts`（`hotel` 分岐・ブリーフィング）<br>5. `public/data/stages.json`（`hotel` を `late: true` で追加）<br>6. `tools/map-review/fixed-seeds.json`（計 6） | `hotel` が 3 層で生成され、正面・裏口の 2 突入口＋シード 35% の屋上降下が機能する。`map:export` で失敗・到達不能 0 件、屋内面積 1,200〜1,850 m² |
| **段 5** | **ホテルの内装**（パレット・壁/床/照明・`STAFF ONLY`・翻訳・仕上げ） | 1. `src/world/Motif.ts`（`hotel` パレット・照明・`STAFF ONLY`）<br>2. `src/core/i18n.ts`（ホテル部屋・ブリーフィング英文）<br>3. `public/data/generators/hotel.json`（家具密度・`buffet_counter` 等の調整）<br>4. `tools/map-review/analyzer.ts`（`hotel` 家具許可）<br>5. `AGENTS.md`（新規ファイル追加を Layout に反映、必要時）（計 5） | ホテル全層で客用（絨毯・木目・暖色）と従業員用（打ち放し・タイル・白暗灯り・`STAFF ONLY`）が切り替わり、全 3 建物の `map:export -- --random 30` が V-01〜V-10 を全通過する |

### リスクと対策

| リスク | 影響 | 対策 |
|---|---|---|
| 豪華客船のアトリウム吹き抜け穴の縁で、2 層回廊幅が狭くなり SWAT 隊員が詰まる | 2 層制圧の停滞 | 回廊幅を 2.5m 以上に固定し、回廊内には家具を最小限（壁沿いベンチのみ、通路幅 1.8m 以上確保）に抑える |
| 客船・豪華客船で `y = +0.025` の海面メッシュが岸壁縁のスラブと干渉、またはエプロン端の封鎖漏れで海面上へ歩ける | 見た目の破綻・没入感低下 | `PassengerShipGenerator` と `EntryStaging` の双方で `pier` 海側縁を `map.floor` 全幅にわたり `1.05m` 手すりで封鎖。支障が出た場合は `buildSeaSurface` の開始位置を外縁（貨物船方式）へ切替可能 |
| ホテル 3F で `EntryStaging.addRoofAccess` の階段設置条件（壁長 4.82m・横幅 2.8m・窓扉なし）を満たす部屋が少なく屋上降下率が低くなる | 屋上突入が出にくい（生成自体は失敗しない） | 3F スイート・客室の内寸を 5.2m × 6.0m 以上とし、廊下側以外の 1 辺に窓なし区間を確保して `pickRoofStair` 成功率を高める |
| 部屋数増加（ホテル 30 室超）によるドローコール増 | 描画負荷上昇 | `buildRoomAwareWalls` 後の `batchStaticMeshes`（16m セル）と `RoomLightPool` の 8 灯上限を維持する |

### 未決事項・PM 確認結果（すべて解決済み）
1. **海面の開始位置（確定）**: 客船・豪華客船は船体直下・脇から海面を表示（`map.floors`/`map.floor` は省かず、視覚専用メッシュを `y = +0.025` に重ねて外縁 +80m まで描画し、岸壁海側端を手すり／車止めで封鎖、海側車両なし）。貨物船は出力無変更で `map.floor` 外縁から +80m。3 船で共通描画部品を使用。
2. **「関係者以外立入禁止」扉の表現（確定）**: `DoorDef.restricted?: boolean` を追加し、`Door.ts` で扉板両面にプレート描画（船 = `CREW ONLY`、ホテル = `STAFF ONLY`）。`validateMap`・`mapDoor`・`openingsToDoors` で値を保持。
3. **ホテルの屋上突入口（確定）**: 船 2 種は `NO_ROOF_MOTIFS` に入れて無効化。ホテルは `EntryStaging.addRoofAccess` を有効のまま維持し、置けないシードは屋上なしで正常終了。
