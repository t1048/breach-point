# プログラム設計書: 突入の演出（ヘリからのファストロープ・装甲車からの降車・船の甲板への降下）

- 作成日: 2026-12-28 ／ 区分: C（設計書。製品コードは未着手）
- 起点: ディレクターの要望（2026-12-28）「ヘリからのファストロープのイベントシーンから突入が始まると面白い」「普通のヘリでも」「SWAT 用装甲車から降りるシーンも欲しい」
- 前提の設計: [entry-points.md](./entry-points.md)（突入口・車両）、[opening-standoff.md](./opening-standoff.md)（膠着）、[guest-staff-zones.md](./guest-staff-zones.md)（船の甲板）
- 行番号はコミット `6dee6a5` のもの。関数名を正とし、行は目安にする。

## 1. 目的と範囲

SWAT モードで交渉が終わって突入に入るとき、6〜9 秒の場面を流す。前半は外からのカメラで状況を見せ、後半は自分の目線に移り、そのまま操作につなぐ。

- **含む**: ヘリ降下（屋上・ルーフテラス）、装甲車からの降車（玄関・裏口）、船 3 種の甲板へ降りるヘリの突入口、飛ばす操作、設定、動きの少ない表示への配慮。
- **含まない**: 容疑者モードの場面（§12 に候補だけ）、新しい外部素材、ヘリの当たり・撃墜、場面の間の敵の動き、無線の音声。
- **変えないもの**: 場面が終わった後の位置・向き・弾・条件・乱数の列・リプレイ・記録タイム。

### 考え方（この設計の要）

場面は **`App.startMission()` の手前**に置く。今の `startMission()` は、交渉結果の反映、消耗、突入時の停電、罠と施錠の抽選、膠着の字幕、日替わりの開始の記録、マウスの固定を 1 回で行う。場面が終わったらこの関数をそのまま呼ぶ。だから「終わった後は今の開始と同じ」が、個別の復元ではなく順序で成り立つ。場面の間は、ゲームの更新（`App.update` の `playing` の部分）を 1 度も呼ばない。

## 2. データ構造と保存

| 名前 | 場所 | 内容 |
|---|---|---|
| `InsertionKind` | `src/insertion/InsertionPlan.ts`（新規） | `'heli' \| 'truck'`。船の甲板は `heli` の変種 |
| `InsertionPlan` | 同上 | 場面 1 回分の、時間割・カメラ・人物の道筋。作った後は変えない |
| `INSERTION` | 同上 | 秒・速さ・距離の定数を集めた唯一の場所（§3.6） |
| `seenKeys: Set<string>` | `src/insertion/InsertionScene.ts` のモジュール変数 | 最後まで見たか、飛ばした場面。ページを開いている間だけ覚え、`localStorage` には保存しない |
| `insertionScene: boolean` | `Settings.ts` の `GameSettings` | 既定 `true`。`cqb.settings.v1` に入る |
| `zone?: 'deck'` | `EntryPointDef`（`types.ts:219`） | 船の甲板の突入口だけに付く。文言の切り替えに使う |
| `'insertion'` | `App.ts:102` の `AppPhase` | `negotiation` と `playing` の間の段階 |

- 単位は秒・メートル・ラジアン。`PlayerSpawn.yaw` だけは度・時計回りなので、`PlayerController.yawRad`（`-yaw × π/180`）を使う。
- 旧い設定に `insertionScene` が無い、または真偽値でないときは `true` にする（`sanitize`、`Settings.ts:79`）。版は上げない。
- やり直しの判定キーは `mode|map.id|seed|motif|activeEntryId`。**突入口を含める**。突入口を選び直すと `main.ts` の `restart()` で同じシードのミッションが作り直されるので、マップだけで判定すると、ヘリを選んだ人が場面を見られないことがある。

## 3. 公開インターフェース

### 3.1 差し込む場所

| 今のコード | 変更 |
|---|---|
| `App.wrapNegotiation`（`App.ts:1787`）の `() => this.startMission()` | `() => this.beginInsertion()` にする。**ここが唯一の入口** |
| `App.startMission`（`:1309`） | 段階の条件に `'insertion'` を足す。場面の途中で直接呼ばれたら、`finishInsertion` の手順 1〜4 を済ませてから今の処理をする |
| `App.startMission`（`:1314`）の `wasLockedDuringPlay = false` | `= this.input.isPointerLocked` にする。場面で先に固定するので、固定の変化イベントがもう来ない。`false` のままだと Esc で一時停止しなくなる |
| `App.lockPointer`（`:1348`） | 固定済みなら何もしない。やり直しの条件（`:1353`）に `'insertion'` を足す |
| `App.update`（`:1579`） | 先頭に `insertion` の分岐を足し、`updateInsertion(dt)` だけを呼んで戻る |
| `App.render`（`:1760`） | `insertion` は毎フレーム描く。`postfx.render()` だけを使い、手元の装備（`equipmentScene`）とオプティワンドは描かない |
| `App.onPointerLockChange`（`:1147`） | `insertion` 中に固定が外れたら、場面を飛ばす |
| `App.destroy`（`:2567`） | 先頭で `this.insertion?.dispose()` を呼ぶ |

調べた結果、変えなくてよいもの:

- `Squad`: 隊員は生成時に待機位置へ置かれる（`Squad.ts:354` 以降）。場面の間は `squad.root.visible = false` にし、演技は別の `HumanoidBody` が行う。
- `PlayerController`: カメラは `update` でだけ動く（`applyCamera`、`:699`）。目線は `getEyePosition()`・`yawRad`・`pitchRad` で読めるので、変更は要らない。
- ミニマップ・初回の案内（`squadTour`）: `startMission` で初めて表示される（`:1321`〜`1324`）。
- `TitleScreen` の背景: 自分のシーンとカメラを持つ（`TitleScreen.ts:206`）。出動時に破棄されるので関係しない。低いアングル・ゆっくりした横移動・固定した注視点という撮り方だけを参考にする。乱数の手ぶれは使わない。

### 3.2 計画（純粋関数。DOM・描画・乱数に依存しない）

```ts
// src/insertion/InsertionPlan.ts
export interface Pt { x: number; y: number; z: number }
export interface CameraPose { pos: Pt; yaw: number; pitch: number; roll: number; fov: number }
export interface ActorPlan {
  allyIndex: number;            // map.allies の番号
  startSec: number | null;      // null = 最初から待機位置に立っている（先行班）。startSec より前の人物は見せない
  rope: 'A' | 'B' | null;       // 装甲車では null
  path: readonly Pt[];          // 降りた後に歩く折れ線。最後は隊員の待機位置
  walkSpeed: number;            // 終わりまでに着く速さ（2.5〜4.2m/s）
  finalYaw: number;
}
export interface InsertionPlan {
  kind: InsertionKind;
  place: 'roof' | 'terrace' | 'deck' | 'ground'; // 見出しの文言と時間割の切り替え
  totalSec: number;             // 6〜9
  povSec: number;               // 自分の目線に切り替わる時刻
  povMode: 'move' | 'fade';     // fade = 暗転して開始位置を見せる
  anchor: Pt;                   // 影と部屋の明かりの中心
  actors: readonly ActorPlan[];
  exterior: { from: Pt; to: Pt };   // 外のカメラの始めと終わりの位置（ゆっくり寄せる）
  heli?: { from: Pt; hover: Pt; yaw: number; ropeA: { local: Pt; foot: Pt }; ropeB: { local: Pt; foot: Pt }; slideSec: number }; // local = 機体の局所座標
  truck?: { vehicleIndex: number; side: 1 | -1; path: readonly Pt[] };
}
/** 場面を作れないときは null（呼び出し側はすぐ startMission へ進む） */
export function planInsertion(map: MapData, solids: readonly AABB[], end: { eye: Pt; yaw: number; pitch: number; fov: number }, opts: { reducedMotion: boolean }): InsertionPlan | null;
/** 時刻 t のカメラ。t >= totalSec では end と同じ値を返す */
export function cameraAt(plan: InsertionPlan, end: { eye: Pt; yaw: number; pitch: number; fov: number }, t: number, out: CameraPose): CameraPose;
```

- 人の道筋の当たりは、`EntryStaging.segmentBlocked` と同じく、**足元 +0.5〜+1.6m の高さに掛かる箱だけ**を見る。床の箱は当たりにしない。
- `map` は `applyEntryPoint` の後のもの。`solids` は `world.colliders` から `kind: 'rail'` と `'ceiling'` を除いた箱。
- 呼び出しは、`planInsertion` が場面ごとに 1 回、`cameraAt` が毎フレーム 1 回。

### 3.3 実行

```ts
// src/insertion/InsertionScene.ts
export interface InsertionDeps {
  scene: GFX.Scene; camera: GFX.PerspectiveCamera; textures: TextureLibrary;
  audio: InsertionAudio; host: HTMLElement; rigs: InsertionRigs;
  end: { eye: Pt; yaw: number; pitch: number; fov: number }; startHour: number; lowQuality: boolean;
  shields: readonly boolean[];   // 隊員ごとの盾の有無（Squad.allies の shielded）
}
export class InsertionScene {
  constructor(plan: InsertionPlan, deps: InsertionDeps);
  get anchor(): Pt;
  /** dt 秒進める。終わったら true。終わった後に呼んでも何も変えず true */
  update(dt: number): boolean;
  /** 冪等。人物・ロープ・字幕の DOM・音を片付け、ヘリと扉を最終の状態へ渡す */
  dispose(): void;
}
export function insertionKey(mode: string, map: Pick<MapData, 'id' | 'seed' | 'motif' | 'activeEntryId'>): string;
export function insertionSeen(key: string): boolean;
/** 最後まで流したか、飛ばしたときだけ呼ぶ */
export function markInsertionSeen(key: string): void;
```

```ts
// App.ts（private）
private insertion: InsertionScene | null = null;
private beginInsertion(): void;             // 流すかを決め、流さないなら startMission()
private updateInsertion(dt: number): void;  // 毎フレーム
private finishInsertion(seen: boolean): void; // 完走・スキップ・固定解除・エラーの共通の出口。エラーは seen = false
private restoreFromInsertion(): void;       // 隊員の表示・指示の抑止・押下の消去・カメラを戻す。場面が作れなかったときも必ず通す
```

`beginInsertion` の順序:

1. `phase !== 'negotiation'` なら戻る。`input.consumeAnyPress()` を 1 回空読みし、交渉を終えた Enter・クリックを捨てる。
2. キーを作る。ここではまだ記憶しない。
3. `mode !== 'swat'`、`insertionSeen(key)`、`!getSettings().insertionScene`、`plan === null` のどれかなら `startMission()` を呼んで戻る。
4. `negotiationPhase.hide()`、`phase = 'insertion'`、`squad.root.visible = false`、`powerChip` を隠して `powerChipText = ''`（空にしないと、`refreshPowerChip` が同じ文言とみなして再表示しない）。
5. `input.allowAutoPointerLock = true`、`input.suppressSquadShortcuts = true`、`audio.unlock()`、`lockPointer()`。**固定の要求は必ずここで出す**。場面の後では、操作の直後という条件が切れてブラウザに拒まれる。
6. `InsertionScene` を作る。コンストラクタの途中で例外が出たら、作った分をコンストラクタの中で片付けてから投げ直す。`App` は `restoreFromInsertion()` を通してから `startMission()` へ進む（見たことにしない）。

`updateInsertion` は、`world.update(dt, scene.anchor)`、`insertion.update(dt)`、`audioBridge.updateListener(camera)`、`audio.update(dt)` の順に呼ぶ。続けて `input.consumeAnyPress()` を**毎フレーム**呼び、0.35 秒までの結果は捨て、それより後なら飛ばす。最後に `consumeWheel`・`consumeMouseDelta`・`endFrame` を呼ぶ。`world.update` にカメラでなく `anchor` を渡すのは、カメラが 2m 動くたびに太陽の影を描き直すのを避けるため。

`finishInsertion` の順序:

1. `const s = this.insertion; if (!s) return; this.insertion = null; s.dispose()`。`seen` のときだけ `markInsertionSeen(key)`。
2. ここから 4 までは `restoreFromInsertion()`。`squad.root.visible = true`、`input.suppressSquadShortcuts = false`、`input.flushForHandoff()`。
3. カメラを `player.getEyePosition()` と `rotation.set(pitchRad, yawRad, 0)` に置き、`player.setBaseFov(getSettings().fov)` で画角を戻す。固定が取れていないと `player.update` が呼ばれず、カメラが途中の位置に残るため。
4. `world.lights.snap(camera.position)`、`world.markSunShadowDirty()`。
5. `startMission()`。

### 3.4 既存クラスに足すもの

| 場所 | 署名 | 内容 |
|---|---|---|
| `InputManager` | `consumeAnyPress(): boolean` | 前回から、キー（リピートと Ctrl・Alt・Meta・F1〜F12 を除く）かマウスのボタンが新しく押されたか |
| `InputManager` | `flushForHandoff(): void` | 押下・ホイール・視点の蓄積・指揮メニューの操作・押しっぱなしのキーを消す。左ボタンが押されていれば `blockFireUntilRelease = true`（飛ばすクリックで発砲し、膠着が破れるのを防ぐ） |
| `HumanoidBody` | `setRopeSlide(on: boolean): void` | §3.5 |
| `AudioEngine` | `startRotorLoop(pos: Vec3): LoopHandle \| null` | `LoopHandle = { setPos(p: Vec3): void; stop(fadeSec: number): void }`。音がまだ使えないときは `null`。場面が次のフレームに再び試す。ループは `activeCleanups` に登録し、`stop(fadeSec)` の後も消え終わるまで登録を残す（`stopAll()` で必ず止まる）。`dispose` は `stop(1.5)` を呼ぶ |
| `AudioEngine` | `playRopeSlide(pos: Vec3, sec: number): void`、`playBootLanding(pos: Vec3): void`、`playTruckDoor(pos: Vec3): void` | 今の合成（ノイズ＋帯域フィルタ＋低い正弦波）で作る。**ノイズの開始位置は固定値**にする。`randomNoiseOffset`（`Audio.ts:1982`）は `Math.random` を使うので呼ばない。同じ理由で `playSwatFootstep` も使わない |
| `SiegePerimeter` | `readonly rigs: InsertionRigs` | 下の型 |
| `WorldBuilder` | `get insertionRigs(): InsertionRigs` | `perimeter` が無ければ `{ heli: null, trucks: [] }` |

```ts
// src/world/SiegePerimeter.ts
export interface HeliRig {
  setPose(p: Vec3, yaw: number, pitch: number, roll: number): void; // 呼んだ後は、update の揺れを止める
  aimLamp(at: Vec3 | null): void;                                  // 照明を降下点へ向けて 3 倍に強める。null で戻す
  release(sec: number): void;                                      // 今の姿勢から定位置へ sec 秒で戻し、今の揺れに合流
}
/** 扉の既定は「開いたまま」（1）。場面を始めるときに 0 にし、終わったら 1 のまま残す。setCabinVisible(true) は後ろの面の黒い板を隠す */
export interface TruckRig { vehicleIndex: number; setDoors(open01: number): void; setCabinVisible(on: boolean): void }
export interface InsertionRigs { heli: HeliRig | null; trucks: readonly TruckRig[] }
```

- `release` の動きは `SiegePerimeter.update`（`:692`）の中で進む。見た目だけなので、突入後に動いていてよい。
- ヘリは今も `dynamicHeli` で静的バッチから外れている。装甲車の後ろの扉は今は静的バッチに入るので（`:634`）、`userData.dynamicDoor` を付けて `skip` と行列の凍結から外す。

### 3.5 隊員の動き

| 動き | 作り方 |
|---|---|
| 歩いて待機位置へ行く、車から 0.55m 降りる、車両の裏に並ぶ | **今の姿勢で作れる**。`setPosition` と `tick`、`faceToward`、`setReadyPose('low')`。`ground` は空のままにし、`footY` を 0.55 → 0 に 0.25 秒で動かす |
| 荷室の中で身をかがめる | **今の `crouch`** |
| ロープを滑り降りる | **足す**（`setRopeSlide`） |

`setRopeSlide(true)` の間、`tick` は足の接地計算（`HumanoidBody.ts:356`〜`416`）を通さず、関節へ直接入れる: 肩 `x = 2.75`・`z = side × 0.12`、肘 `x = 0.45`、股 `x = 0.35`、膝 `x = -0.75`、足首 `x = 0.3`（ラジアン）。銃は胸の前（`0, 1.08, -0.2`、`rotation.z = 1.2`）に下げ、盾は隠す。`false` にしたら盾を戻し、 `feetReady = false`、`swing = -1` に戻し、次の `tick` で足を今の位置に置き直す。新しい `Pose` は足さない。`Pose` を増やすと `height`・`getAABB`・`placeWeapon` の分岐が変わり、戦闘の当たりに影響するため。

**手袋の手**: 手元の装備（`equipmentScene`）は場面の間は描かない。ロープを握る両手は、`InsertionScene` が箱を組んだ簡単なメッシュ（手袋と袖）で `scene` に作り、目線の場面の間だけ見せ、`dispose` で片付ける。

### 3.6 位置の決め方と定数

**ヘリ**（屋上・テラス・甲板で共通）

- 降下点 A は、`playerSpawn` から開始の向きへ 0.42m 前（ロープを目の前に握り、着いたときに目が開始位置に来る）。B は、隊員の待機位置のうち、A からの距離が 2.2m に最も近いもの。
- ヘリの中心は A と B の中点。機体の左右が A→B に沿う向きにする。2 通りの向きのうち、尾が高い障害物から遠い方。同点なら A が右舷。
- 高さ（機体の中心）は `max(足元 + 8.5, 中心から 6.5m 以内の最も高い箱の上面 + 3.0)`。
- ロープの上端は、機体の局所座標 `(0.2, 0.72, ±1.6)`（扉の上に張り出した腕の先）。毎フレーム機体の姿勢から求めるので、機体が揺れても離れない。
- 滑る距離は `高さ − 2.1 − 足元`。隊員の時間は `clamp(距離 / 5.0, 1.3, 2.0)` 秒。
- 接近の始点は、中心から水平 30m・上へ 9m。向きは、機体の尾の方（重み 0.85）とカメラの反対側（0.65）を混ぜる。機首から入って来て、止まる前に機首を上げて減速する。
- 機体は作り直した: 左右の扉を開け放した客室（赤い灯り）、機首と風防、エンジン、尾部とテールローター、車輪、回るローターの円盤、点滅灯。突入後に上空で待つ機体も同じ物になる。
- 夜は照明の光の筋（重ねた円錐）を外の絵にだけ出す。画質「低」以外では、ローターの風の土ぼこりを出す。太陽の影は、機体が動く間だけ毎秒 12 回まで描き直す。
- 順番: B に残る隊員を最後にし、ほかは待機位置が遠い順。人数が奇数なら B から、偶数なら A から、0.4 秒おきに交互に降りる。
- 降りた後は待機位置へまっすぐ 2.5m/s で歩く。直線が箱（余白 0.25m）に当たる隊員は `startSec = null`（先行班）にする。

**装甲車**

- 使う車は、`map.vehicles` の `armored_truck` のうち `playerSpawn` に最も近いもの。
- 車の局所座標（+X が前）で、後ろの面は `x = -4.125`、荷室の床は `y = 0.55`。
- 道筋は `E0 (x, 0)` → `E1 (x, side × 1.95)` → 待機位置。`x` は `-4.65`、`-4.8`、`-5.0` の順に試す。`side` は待機位置のある側。
- 直線で当たるときは `(0, side × 2.9)` を経由する。それでも当たる隊員は先行班にする。自分の道筋が当たるときは `povMode = 'fade'`。
- 扉は 1.25m の 2 枚。260 度開き、車体の側面に沿わせる。**既定は「開いたまま」**で、場面を流さないとき（設定オフ・やり直し・容疑者モード）も開いている。場面の始まりにだけ閉じる。110 度で止めると、`E0`→`E1` の通り道をふさぐ。
- 荷室の中は、目線の場面の間だけ `setCabinVisible(true)` で見せる（床・左右の壁・天井・前の壁・長椅子の板）。外からの場面では、後ろの面に黒い板を置き、奥行きがあるように見せる。
- 側面の白い文字帯は、今は荷室を横切る 1 個の箱なので、**左右 2 枚の薄い板**（厚さ 0.02、z = ±1.26）に分ける。外の見た目は同じ。
- 床より上に出る後輪は、荷室の壁際の**車輪の覆いの板**で隠す（左右 1 つずつ。長椅子の下に収まる高さ）。

**外からのカメラ**（画角 60 度）

- ヘリ: 中心から水平 13m、16 方位 × 高さ（足元 + 6、3、9 の順）を調べる。A と B の胸とヘリの下面が見え、2.4m 寄せる間も箱から 0.35m 以上離れる最初の点。方位は、機体を斜め前（機首の向きとの余弦 0.62）から見る順、次に敷地の正面側に近い順。真横からだと、2 本のロープが重なって 1 本に見えるため。
- 装甲車: 局所 `(-7.5, 6.5)`、`(-9, 6)`、`(-6, 7)`、`(-10, 4)`、`(-4, 7.5)`（z は `side` 倍）、高さ 2.1m。後ろの扉が見える最初の点。
- 見つからなければ `planInsertion` は `null`。

### 3.7 時間割

`Ts` は隊員が滑る秒数。画面の表示の文言は §3.8。上下に黒い帯（画面の高さの 9%）を出す。

**(a) ヘリ: 屋上・ルーフテラス（全 8.0 秒、`povSec = 5.2`）**

| 秒 | カメラ | 人物・物 | 音 | 画面の表示 |
|---|---|---|---|---|
| 0.0〜1.6 | 外。固定した位置からヘリを追う | ヘリが上空へ入り、機首を上げて止まる。先行班がいれば待機位置に立つ | ローターを 0.4 秒で上げる | 帯が入る。見出し H1 |
| 1.6〜2.1 | 外。注視点がヘリから降下点の中間へ下がる | ロープが 2 本、上端から足元まで伸びる | ロープの擦れ（短い） | H1 |
| 2.1〜5.2 | 外。ゆっくり降下点へ寄せる（画角 60 → 52） | 隊員が 0.4 秒おきに降り、着地したら待機位置へ走る | 降りるごとに擦れ、着地ごとに靴音 | 見出し H2。右下に S1（0.5 秒から最後まで） |
| 5.2〜5.6 | **自分の目線**。ロープの上端の下、目の高さは機体の中心 − 0.5。真下寄り（−55 度）を見る | 残りの隊員が下で動く。手袋の手がロープを握る | ローターが大きく聞こえる | S1 |
| 5.6〜7.4 | 目線のまま滑り降りる（初めと終わりを緩める）。視線は −55 → −15 度 | 手はロープに沿う | 擦れ（1.8 秒） | S1 |
| 7.4〜7.6 | 着地。0.18m 沈んで戻る | ロープから手を離す。ロープは機体が引き上げ、7.7 秒までに画面から消える | 靴音 | S1 |
| 7.6〜8.0 | 開始の向き・水平・設定の画角へ | 隊員は全員、待機位置で開始の向き | ローターを 1.5 秒で下げ始める | 帯が引く |
| 8.0 | 開始位置の目線と一致 | `startMission()`。ヘリは 3 秒で今の定位置へ戻る | | 今の膠着の字幕 |

**(b) 装甲車: 玄関・裏口（全 7.6 秒、`povSec = 4.2`）**

| 秒 | カメラ | 人物・物 | 音 | 画面の表示 |
|---|---|---|---|---|
| 0.0〜0.8 | 外。車両の斜め後ろ、低い位置。建物が奥に入る | 装甲車と回転灯。扉は閉じている | 遠くのざわめきは無し（静けさを出す） | 帯が入る。見出し T1 |
| 0.8〜1.5 | 外。扉へ少し寄せる（画角 60 → 54） | 後ろの扉が 2 枚とも開き、荷室の明かりが漏れる | 扉の音 | T1 |
| 1.5〜4.2 | 外。注視点が扉から車両の裏へ移る | 隊員が 0.45 秒おきに降り、車両の裏へ並ぶ（遠い位置の隊員から。3m/s） | 降りるごとに靴音 | 見出し T2。右下に S1（0.5 秒から） |
| 4.2〜4.6 | **自分の目線**。荷室の中（局所 `x = -1.8`、目の高さ 0.55 + 1.35）から外を見る | 前の隊員が角を曲がる | 荷室に足音 | S1 |
| 4.6〜5.1 | 出口へ進む | | 靴音 | S1 |
| 5.1〜5.35 | 0.55m 降りる | | 靴音 | S1 |
| 5.35〜7.1 | `E1` を回り、開始位置へ走る（道は 6.5〜7.1m なので、秒速 4m ほど。酔いを避けるため 1.15 秒から延ばした） | 並んだ隊員が見える | 靴音 5 回 | S1 |
| 7.1〜7.6 | 開始の向き・水平・設定の画角へ | 全員が待機位置 | | 帯が引く |
| 7.6 | 一致 | `startMission()`。扉は開いたまま残る | | 今の膠着の字幕 |

`povMode = 'fade'` のときは、4.2〜5.7 秒も外のカメラを続け、5.7〜6.0 秒で暗転、6.0〜6.5 秒で開始位置を見せて終わる（全 6.5 秒）。

**(c) 船の甲板へのヘリ（全 8.5 秒、`povSec = 5.7`）**

| 秒 | カメラ | 人物・物 | 音 | 画面の表示 |
|---|---|---|---|---|
| 0.0〜2.1 | 外。海か岸壁の側から、甲板と上部構造を入れる | ヘリが船首の側から入り、甲板の上で止まる | ローター | 見出し D1 |
| 2.1〜2.6 | 外。注視点が下がる | ロープが落ちる（8〜12m） | 擦れ | D1 |
| 2.6〜5.7 | 外。甲板へ寄せる | (a) と同じ順番で降りる | 擦れ・靴音 | 見出し D2、S1 |
| 5.7〜6.1 | 自分の目線。甲板を見下ろす | 上部構造の窓明かりが目の高さに見える | ローター | S1 |
| 6.1〜7.9 | 滑り降りる | | 擦れ | S1 |
| 7.9〜8.1 | 着地 | | 靴音（金属の甲板なので少し高い音） | S1 |
| 8.1〜8.5 | 開始の向きへ | 全員が待機位置 | ローターを下げ始める | 帯が引く |

### 3.8 文言

`t(ja, en)` を通す。時刻は `siege.json` の `startHour` から作る。

| ID | 日本語 | English |
|---|---|---|
| H1 | 通報から約 {n} 時間 — 突入班、屋上へ | About {n} hours in — assault team inbound to the roof |
| H2 | ファストロープ降下 | Fast-roping in |
| T1 | 通報から約 {n} 時間 — 突入班、配置につく | About {n} hours in — assault team moving into position |
| T2 | 降車、車両の裏へ | Dismount. Stack behind the truck |
| D1 | 通報から約 {n} 時間 — 突入班、甲板へ | About {n} hours in — assault team inbound to the deck |
| D2 | 甲板へファストロープ降下 | Fast-roping onto the deck |
| S1 | 何かキーを押すとスキップ | Press any key to skip |
| 設定の行 | 突入の演出 | Insertion Scene |
| 設定の注 | 同じマップ・同じ突入口のやり直しでは流れません | Not shown when you retry the same map and entry point |
| 甲板の突入口 | ヘリで甲板へ降下 | Helicopter insertion (deck) |
| 甲板の説明 | 甲板に降りて、船内の扉へ直行する | Fast-rope onto the deck, right by the doors |

ルーフテラスの場面では、H1 の「屋上へ」を「ルーフテラスへ」（`to the roof terrace`）にする。

## 4. 不変条件・性質

| ID | 性質 | 成り立たせ方 |
|---|---|---|
| **P-01** | 場面の間、敵・民間人・隊員・膠着・警戒度・電源・扉・`simTime`・リプレイの記録は進まない | `App.update` の `insertion` の分岐は、`updateInsertion` だけを呼んで戻る |
| **P-02** | 場面の間、ゲームのイベントバスに何も流さない | `InsertionScene` に `bus` を渡さない |
| **P-03** | 場面は `Math.random` を 1 度も呼ばない | 計画は寸法だけから決める。音は開始位置を固定する。`src/insertion/` に `Math.random` を書かない |
| **P-04** | 終わった後の状態は、場面を流さないときと同じ | 完走・スキップ・固定解除・エラーのどれも、今の `startMission()` を 1 回だけ通る。場面はプレイヤー・隊員・武器の値を書き換えない |
| **P-05** | 終わりのカメラは、開始の目線・向き・画角と一致する | `cameraAt` の終端と `finishInsertion` の手順 3 の両方で、プレイヤーの値をそのまま入れる |
| **P-06** | 0.35 秒を過ぎたら、いつでも 1 回の操作で飛ばせる | `consumeAnyPress` を毎フレーム呼び、0.35 秒までは捨てる。0.35 秒は、交渉を終えた Enter を拾わないための間 |
| **P-07** | 飛ばす操作は、ゲームの操作にならない | `flushForHandoff` が押下を消し、左ボタンは離すまで発砲させない |
| **P-08** | `startMission()` は場面 1 回につき 1 回だけ動く | `finishInsertion` は `insertion` を先に `null` にする。`startMission` は段階で二重の開始を防ぐ（今と同じ） |
| **P-09** | 長さは 6〜9 秒（時間は `dt` の積み上げ。1 フレームは最大 0.05 秒） | 時間割は 6.5・7.6・8.0・8.5 秒だけ。人物の到着を待たない |
| **P-10** | 同じマップ・同じ突入口の場面は、最後まで見たか飛ばした後のやり直しでは流さない | `finishInsertion` でだけ記憶する。別の突入口を選べば流れる |
| **P-11** | 片付けた後に、人物・ロープ・DOM・音が残らない | `dispose` が 1 か所で消す。人物は `body.dispose()` と `disposeObject(root)`。`destroy()` からも呼ぶ |
| **P-12** | 船の甲板の突入口は、既存の玄関・車両・間取り・乱数の列を変えない。貨物船と客船は、生成結果に突入口が 1 つ増えるだけ。豪華客船は、前部甲板に波よけの列が加わる | `deckEntry` と `addForeDeckBreakwater` は乱数を引かず、`entryPoints` と `covers` の末尾に足すだけ |
| **P-13** | 甲板の 8 か所は、立てて、甲板の扉まで歩いて行けて、タラップ・外階段・扉の前をふさがない | §7.2 の条件で候補を絞る。8 か所そろわなければ付けない |
| **P-14** | 容疑者モードでは場面を流さない | `beginInsertion` の手順 3 |

## 5. 境界条件の表

| # | 入力・状況 | 期待する動作 |
|---|---|---|
| B-01 | 場面の最初の 0.35 秒にキーを押す、Enter を押し続ける | 無視する。リピートは数えない |
| B-02 | 左クリックで飛ばし、押したままにする | 発砲しない。離してからのクリックで撃てる |
| B-03 | 右クリック・Tab・Z・X・Space で飛ばす | 飛ぶだけ。指揮メニュー・指示・警告は出ない |
| B-04 | Esc を押す、Alt+Tab で離れる（固定が外れる） | 場面を終えて `startMission()` へ。固定が無い間は今の決まりどおり時間が止まり、「クリックで再開」が出る |
| B-05 | 固定を最初から拒まれる | 場面は流れる（敵も時間も動かないので安全）。終わったら B-04 と同じくクリックを待つ |
| B-06 | 固定が場面の途中で取れる | そのまま続ける。終わったらすぐ操作できる |
| B-07 | タブを隠す | 描画のコールバックが止まり、場面も止まる。戻ると続きから（`dt` は最大 0.05 秒） |
| B-08 | `dt` が 0、負、NaN | 進めない（`Number.isFinite(dt) && dt > 0` のときだけ足す） |
| B-09 | 大きな `dt` で終わりを越える | 終端の値で止め、`true` を返す。越えた分は捨てる |
| B-10 | 場面の途中で `startMission()` が直接呼ばれる | 場面を片付け、手順どおりに 1 回だけ始める |
| B-11 | 場面の途中で `destroy()`（HMR、`__cqbRetry`） | 片付けて終わる。`startMission()` は呼ばない |
| B-12 | 装甲車を置けなかったマップ、計画が `null` | 場面なしで今の開始 |
| B-13 | 自分の降車の道筋がほかの車にふさがれている | `povMode = 'fade'` |
| B-14 | 隊員の道筋が手すり・箱・階段の柵に当たる | その隊員は最初から待機位置に立つ |
| B-15 | 隊員が 0 人 | B を使わず、ロープ A だけにする。ヘリは A の真上（ロープの上端が A に来る位置） |
| B-16 | 盾持ちの隊員 | 盾を持ったまま歩く。滑る間は盾を隠す |
| B-17 | 途中で画面の大きさを変える | 今の `onResize` で足りる |
| B-18 | 交渉で電気を止めてある | 停電のまま流す |
| B-19 | 「突入と同時に停電」を選んである | 場面の間は明るいまま。`startMission()` の瞬間に落ちる |
| B-20 | 音がまだ使えない、ミュート | 無音で流す。使えるようになったらローターを鳴らす |
| B-21 | 設定を切って突入し、入れ直して同じマップをやり直す | 流す（まだ見ていないため） |
| B-22 | ページを再読み込みして同じマップを始める | 流す（記憶はページの中だけ） |
| B-23 | 豪華客船で、波よけの列を置いても窓から見える位置が残る | 見える位置が最も少ない置き方で、突入口を付ける（膠着があるので、開始時は撃たれない）。数えた 348 件には無かった |
| B-24 | 屋上で突入した後、玄関に選び直してやり直し、また屋上に戻す | 玄関の場面は流れる。2 回目の屋上は流れない |
| B-25 | 場面の途中でエラーか `destroy()` になる | 見たことにしない。次は流す |

## 6. 時間・予算の意味論

- 時間割の長さは固定する。人物の歩きが遅れても待たず、終わりに本物の隊員へ入れ替える。
- 実際に見える秒数は、処理が重く 1 フレームが 0.05 秒を超える環境では延びる。**9 秒以内の実時間は保証しない**。
- 1 フレームの追加は、人物 5 体までの `tick`、カメラ 1 回、行列の更新だけ。敵・隊員・視認の計算は止まる。
- 計画は突入のときに 1 回だけ。カメラの候補（48 点 × 箱の数）と甲板の候補（1 点 1 点の窓の判定）は、マップ 1 枚あたり数ミリ秒の見込み。甲板の判定はマップの生成時に済む。
- 描画の準備（新しい材質の最初の描画）で、最初の 1 フレームが引っかかることがある。無いとは保証しない。

## 7. 既存コードとの接続

### 7.1 影響の一覧

| 機能 | 影響 |
|---|---|
| リプレイ | なし。`replay.update` は `playing` でだけ呼ばれる。`0 秒` は操作の始まりのまま |
| 日替わり事件 | なし。`recordDailyStart` は `startMission` の中。場面の途中で閉じたら、挑戦した数に入らない |
| 共有 URL・お気に入り | なし。どちらもブリーフィングから始まり、初めて突入するときに場面が流れる |
| 初回の案内 | なし。Z キーの案内は `startMission` で出る |
| 味方の指示 | なし。場面の間は `suppressSquadShortcuts` で止め、終わりに戻す |
| 突入口の選び直し | `restart()` で App を作り直す。キーに突入口が入るので、その突入口の場面をまだ見ていなければ流れる。`main.ts` の変更は要らない |
| 結果画面・一時停止からのやり直し | 同じキーなので流れない |
| HUD | 場面の間は `body.cqb-insertion .cqb-hud { display: none }` で隠す。スタイルは `InsertionScene` が入れ、`dispose` でクラスを外す |

### 7.2 船の甲板の突入口（`EntryStaging.deckEntry(map): EntryPointDef | null`）

`applyEntryStaging`（`:879`）の `heli` を、`roof ? roofEntry(roof) : (deckEntry(m) ?? terraceEntry(m))` にする。`NO_ROOF_MOTIFS` は変えない（屋上階とテラスは、船では今後も作らない）。

1. 対象の部屋は `cargo_deck`（貨物船）か `fore_deck`（客船・豪華客船）。
2. 0.9m の格子（縁から 0.7m 内側）で候補を取り、次を除く。
   - 甲板 +0.1〜+1.8m にある箱（コンテナ・手すり・壁）から 0.45m 未満
   - タラップの上端・外階段の下端の先 1.8m（幅は階段 + 左右 0.4m）と、外階段の真下から 0.3m 未満
   - 甲板の扉の中心から 1.7m 未満
   - タラップの上端から歩いて届かない所（0.25m の升目、体の半径 0.35m の塗りつぶし）
3. 各候補の頭（+1.55m）が、どの外窓からも見えないかを調べる。`windowEyes` の目線を使い、壁・床・手すり以外の什器を遮るものとして数える。
4. 候補を 1 つずつ開始位置とみなし、半径 5m 以内から、見えない所を先・近い順に 8 か所取る。点数は `見えない数 × 10 − 最も遠い距離 + 開始位置が見えなければ 5`。最も高いものを使う。同点は座標の順。
5. 貨物船と客船は、8 か所そろわない、または先頭の 6 か所（自分 + 隊員の上限 5）に窓から見える所があれば `null`。豪華客船は、2〜5 の代わりに次の「波よけの列」で決める。
6. `id: 'roof'`、`kind: 'roof'`、`method: 'heli'`、`zone: 'deck'`。`target` は最も近い甲板の扉。`spawn.yaw` はその扉の向き。

**豪華客船の波よけの列（`addForeDeckBreakwater(map): { map: MapData; slots: Pt[] }`）**

2・3 層の広間の窓が前部甲板を見下ろすので、船首側に背の高い物を一列に並べ、その船首側の陰に隊員を並べる。実際の船の前部甲板にある波よけに見立てる。

- 物: 通風筒 `vent_cowl`（1.0 × 0.9m）、救命いかだの架台 `raft_rack`（1.8 × 0.9m）3 台、通風筒 1 本を、この順に隙間なく並べる。長さ 7.4m、高さ 2.3m。どちらも新しい `prop` で、`SceneryShip.ts` に今の箱と円柱の部品で描く。当たりは箱そのものなので、向こうが見える隙間を作らない。
- 位置: 船首の縁から列の手前の面まで 1.4m。甲板の中央に置く。タラップの上・外階段の前・扉から 1.7m の範囲に掛かるときだけ、0.45m ずつ左右へずらす。
- 船首は、甲板の扉がある辺の反対側として決める（8 通りの向きに対応するため）。
- 待機位置は、縁から 0.75m の一列。列の中心から `±0.4`、`±1.2`、`±2.0`、`±2.8` m の 8 か所を、この順に使う。先頭が自分。
- `spawn.yaw` は、扉に近い方の列の端へ向ける。扉へ向けると、目の前の架台だけが見えるため。
- 全部が隠れる置き方があればそれを使い、無ければ、先頭 6 か所のうち見える数が最も少ないものを使う（B-23）。
- 空く通路: 列と船首の手すりの間が 1.3m、列と上部構造の間が 4.2m 以上、列の両端が 5.5m 以上。
- `expandLot` の後、車両を置く前に呼ぶ。高さが違うので、岸壁の待機位置の計算には影響しない（`stagingSlots` は `y < 1.8` の物だけを見る）。
- 列は、どの突入口・どちらのモードでも置かれる。

**数えた結果**（一時スクリプト。シード 1〜3000 の中・大マップで船に当たった全 1,098 件。スクリプトは入れていない）

| 船 | 件数 | 甲板の大きさ | 8 か所そろう | 先頭 6 か所とも窓から見えない | 8 か所とも見えない | ロープの長さ |
|---|---|---|---|---|---|---|
| 貨物船 | 351 | 20〜28 × 12〜15m | 351（100%） | **351（100%）** | 351（100%） | 8.3〜11.6m |
| 客船 | 399 | 6.5〜7.5 × 13.5〜15m | 399（100%） | **399（100%）** | 399（100%） | 8.6〜11.6m |
| 豪華客船（列なし） | 348 | 6.5〜7.5 × 18.5〜21m | 348（100%） | 168（48%） | 100（29%） | 8.8〜11.6m |
| **豪華客船（列あり）** | 348 | 同じ | 348（100%） | **348（100%）** | **348（100%）** | 8.3〜8.8m |

- 列を置いた後に、**窓から見える位置が残る船は 0 件、見えている位置の数も 0**。348 件のすべてで、列は甲板の中央に置けた。
- 列を置くとロープが短くなるのは、降下点が船首へ寄り、ヘリが上部構造の真上を避けられるため。
- 船の全件で、外からのカメラの候補は 12 点以上見つかった。
- 屋上・テラス（小・中・大のシード 1〜300、900 件中 303 件）も全件で見つかった。ロープは 8.3m。
- 装甲車（船の全件と、小・中・大のシード 1〜300 の船以外。玄関・裏口の 2,484 か所）は、外からのカメラが全件で見つかった。降車の道筋は 2,460 か所（99.0%）で通り、残る 24 か所は `fade` になる。車の裏へ回って開始位置までの道は 6.5〜7.1m。

**容疑者モード**: 敵 SWAT も甲板へ来る。「両モードの SWAT は同じ突入口を使う」という今の決まりに合わせ、`suspectModeWeights` の値は変えない。船には裏口が無いので、甲板が選ばれる割合は `0.2 / (0.45 + 0.2) = 31%`。貨物船と客船は条件 2 で甲板の扉まで歩いて行けることを確かめ、豪華客船は列の周りに 1.3m 以上の通路を残しているため、玄関から来た SWAT が甲板に着いた後と同じ道になる。到達の時間は未確認なので、公開前の回帰で `suspect_progress` の船の例を `entry: 'roof'` でも確かめる。

### 7.3 実ブラウザのテストが止まらないこと

`tests/browser/helpers.ts` の `app.start` は `__cqbApp.startMission()` を直接呼ぶ。入口を `wrapNegotiation` に置くので、この呼び方では場面を通らず、今のテストは手順を変えずに動く。交渉画面を通る「ブリーフィングと交渉の経過時間」は、交渉が始まった所で終わる。`entry_staging.test.ts` は貨物船の甲板も自動で調べる（車両の陰の検査は `ground` だけ）。

既存の期待値を変えるのは 1 か所だけ: `tests/unit/settingsAndI18n.test.ts:77` の `toEqual` に `insertionScene: true` を足す。

### 7.4 夜間・停電・画質・動きの少ない表示

| 条件 | 扱い |
|---|---|
| 夜間 | 今の空・霧・回転灯のまま。ヘリの照明（今ある 1 灯）が降下点を照らすように、場面の間だけ向きを合わせる |
| 停電 | 屋内の明かりは落ちたまま。荷室の明かりは車の電源なので点く |
| 画質「低」 | 光を足さない。荷室の明かりは光る板だけにする。人物は同じ人数（最大 5 体） |
| 画質「中・高」 | 荷室に点光源を 1 つ足す（届く距離 5m、`outdoor = true`）。目線の場面が終わったら消す |
| `prefers-reduced-motion: reduce` | カメラを動かさない。外からの固定した絵を続け、終わりの 1.2 秒前に暗転し、開始位置を静止で見せる。滑り降りる目線・着地の沈み・画角の変化は無し。長さは同じ |
| 設定で切る | 今の開始とまったく同じ |

## 8. エラー処理・安全側の既定

- `planInsertion` と `InsertionScene` の生成・更新の例外は `App` で受ける。`console.error` に残し、`finishInsertion(false)`（生成前・生成中なら `restoreFromInsertion` → `startMission`）へ進む。**演出の失敗で遊べなくしない**。
- `rigs.heli` が無いのに `method === 'heli'`、装甲車の番号が合わないときは、計画なしとして扱う。
- `matchMedia` が無い環境では「動きあり」とする。
- 設定の値が壊れていれば `true`。

## 9. テスト設計（新しいテストは書かない）

ディレクターの方針により、新しいテストは書かず、既存の全回帰も公開前に 1 回だけ別の依頼で回す。製造の各段では、次の表で性質を確かめる。

| 性質 | 確かめ方 | 壊れたときの見え方 |
|---|---|---|
| P-01・P-02 | 開発ビルドで場面を流し、`__cqbApp.simTime` が 0、`__cqbApp.replay.durationSec` が変わらないこと | 開始時に敵の位置がずれる |
| P-03・P-12 | `src/insertion/` と、足した音の関数・`deckEntry` に `Math.random`・`rng` が無いことを検索する | |
| P-04・P-05 | 場面ありとなしで、開始直後の `player.position`・`yawRad`・`camera.fov`・弾数を比べる | 視点が飛ぶ、画角が違う |
| P-06・P-07 | 左クリック・右クリック・Enter・Esc で飛ばす | 発砲して「膠着が破れた」と出る |
| P-08・P-11 | 3 回続けて出動し、`__cqbDebug.memory` の形状とテクスチャの数が増え続けないこと | 数が増える、ローターが鳴り続ける |
| P-09・P-10・P-14 | 時計で測る。結果画面からやり直す。容疑者モードで始める | |
| P-13 | コードを読んで条件 2〜5 と照らす | 甲板で動けない |

場面を手で確かめるには、ブリーフィングから普通に進む。開発ビルドのコンソールなら、交渉画面を開いた後に `__cqbApp.beginInsertion()` を呼ぶ。`__cqbStep(秒)` は場面も進める。

## 10. 受け入れ基準と未確認

| ID | 受け入れ基準 | 段 |
|---|---|---|
| A-1 | 屋上の突入口で、ヘリが入り、ロープが落ち、隊員が順に降り、最後に自分の目線で着地して、そのまま動ける | 1 |
| A-2 | キー・クリック 1 回で飛ばせて、発砲・指示が起きない | 1 |
| A-3 | 同じマップ・同じ突入口のやり直しでは流れない。別の突入口に変えると流れる | 1 |
| A-4 | 玄関・裏口で、扉が開き、隊員が降りて車両の裏へ並び、自分の目線で開始位置に着く | 2 |
| A-5 | 設定で切れる。動きの少ない表示では、カメラが動かない | 2 |
| A-6 | 貨物船・客船・豪華客船のすべてで「ヘリで甲板へ降下」を選べる。豪華客船では、波よけの列の陰に降りる | 3 |
| A-7 | 各段の後に `npx tsc --noEmit` と `npm run build` が終了 0 | 全 |

**未確認**（実装後にディレクターのプレイで確かめる）: 場面の見栄え、滑り降りる速さの気持ちよさ、酔い、音の大きさ、荷室の中の見え方、低い画質での滑らかさ。敵 SWAT が甲板から来たときの到達時間も未確認。

## 11. 審査チェックリスト

- [ ] `beginInsertion` の入口は `wrapNegotiation` の 1 か所だけか
- [ ] `insertion` の分岐が、`simTime`・`replay`・`squad`・`swatEntities`・`standoff` の更新より前で戻っているか
- [ ] 完走・スキップ・固定解除・エラー・`startMission` の直接呼び出しの 5 通りが、`startMission()` を 1 回だけ通るか
- [ ] `destroy()` では `startMission()` を呼ばないか
- [ ] マウスの固定を場面の最初に要求し、`wasLockedDuringPlay` が正しく入るか（開始後に Esc で一時停止するか）
- [ ] `flushForHandoff` が左ボタンの押しっぱなしを止めるか
- [ ] `powerChipText` を空にしてから隠しているか
- [ ] `Math.random`・`randomNoiseOffset`・`playSwatFootstep` を場面から呼んでいないか
- [ ] `setRopeSlide(false)` の後、足が前の場所に残らないか
- [ ] 足した光に届く距離と `outdoor` が付いているか
- [ ] 装甲車の扉だけが静的バッチから外れ、車体は今のままか
- [ ] `deckEntry` と `addForeDeckBreakwater` が乱数を引かず、`entryPoints` と `covers` の末尾に足すだけか。貨物船と客船の `covers` は変わらないか
- [ ] §5 の B-01〜B-25 が、コードのどこで成り立つかを言えるか

### 製造の順序

| 段 | 内容 | 変更するファイル | 完了の基準 |
|---|---|---|---|
| **1. 土台とヘリ** | 段階 `insertion`、計画、実行、飛ばす処理、引き渡し、屋上・テラスの場面 | `src/insertion/InsertionPlan.ts`（新規）、`src/insertion/InsertionScene.ts`（新規）、`src/App.ts`、`src/core/InputManager.ts`、`src/core/Audio.ts`、`src/ai/shared/HumanoidBody.ts`、`src/world/SiegePerimeter.ts`、`src/world/WorldBuilder.ts`、`src/core/Settings.ts`（項目だけ）、`tests/unit/settingsAndI18n.test.ts`（期待値 1 行）（**10**） | A-1〜A-3・A-7。玄関・裏口は今の開始のまま |
| **2. 装甲車と設定** | 扉と荷室、降車の場面、設定の行、動きの少ない表示 | `InsertionPlan.ts`、`InsertionScene.ts`、`SiegePerimeter.ts`、`WorldBuilder.ts`、`Audio.ts`、`src/ui/PauseMenu.ts`（設定画面の行）（**6**） | A-4・A-5・A-7 |
| **3. 船の甲板** | `deckEntry`、豪華客船の波よけの列、船の時間割と文言、突入口の説明、文書 | `src/core/types.ts`、`src/world/EntryStaging.ts`、`src/world/Scenery.ts`、`src/world/SceneryShip.ts`、`src/ui/BriefingScreen.ts`、`InsertionPlan.ts`、`InsertionScene.ts`、`docs/design/entry-points.md`、`docs/design/guest-staff-zones.md`（§5 の「屋上突入口」の行）、`AGENTS.md`（構成と突入口の説明）（**10**） | A-6・A-7。シード 1〜3000 の件数が §7.2 の表と合う |

段 1 が終わるまで、段 2 と 3 は始めない（`InsertionPlan.ts` と `InsertionScene.ts` を共有するため）。段 1 と 2 の間に公開しない（設定画面で切れるのは段 2 から）。`src/insertion/` を足すので、`AGENTS.md` の構成の更新は段 3 でまとめて行う。

## 12. リスクと未決事項

| リスク | 影響 | 対応 |
|---|---|---|
| 場面の後でマウスの固定を拒まれる | 始まった瞬間に操作できない | 場面の最初に要求する。だめでも今のクリック待ちに落ちる |
| 画面の動きで酔う | 遊ぶ人が離れる | 飛ばす操作、設定、動きの少ない表示 |
| 毎回見て飽きる | 演出が邪魔になる | やり直しでは流さない。飛ばす操作を最初から出す |
| 窓越しに見える敵が止まっている | 不自然に見える | 建物から離れたカメラと 5 秒前後の短さで目立たせない。気になれば、外からの場面の向きを変える |
| 荷室の内側と外の車体が重なって見える | 絵が壊れる | 荷室は目線の場面でだけ見せ、車体の内側は裏面なので描かれない |

**決まったこと**（2026-12-28、PL の回答）

| ID | 決定 | 理由 |
|---|---|---|
| Q1 | 豪華客船は全件に甲板の突入口を付ける。前部甲板に遮蔽物を置いて隠し、それでも見える位置が残る船は、最も少ない並びで付ける。貨物船の生成結果は変えない | 船へのヘリ降下は要望の中心で、半分の船で出ないのは避けたい |
| Q2 | 同じマップ・同じ突入口の場面を、最後まで見たか飛ばした後のやり直しでは流さない。覚えるのはページを開いている間だけ | 突入口の選び直しも作り直しになるため、マップだけで数えるとヘリの場面を見られない人が出る |

| Q3〜Q11 | 設計審査（2026-12-28）の所見 9 件をすべて採用し、本文へ反映した: 文字帯を 2 枚に分けて後輪を覆う（§3.6）、`consumeAnyPress` は毎フレーム（§3.3）、戻し処理を 1 関数にして `finishInsertion(seen)`（§3.3）、`Settings.ts` の項目は段 1（§11）、道筋の当たりは +0.5〜+1.6m（§3.2）、手袋の手は `InsertionScene`（§3.5）、扉の既定は開いたまま・出番前の人物は見せない（§3.2・§3.6）、ローターは `activeCleanups` に登録して 1.5 秒で消す（§3.4）、装甲車は全 7.6 秒（§3.7） | 製造のやり直しと、開始後に状態が残る不具合を防ぐ |

未決事項は無い。

**容疑者モードの候補**（今回は作らない）

1. 突入の時刻になったら、敵 SWAT の選んだ突入口に合わせて、窓の外でヘリか装甲車の降車を本物の隊員が演じる。
2. 操作は奪わず、ローターの音が近づくことで、どちらから来るかを推測できるようにする。
3. 場面の部品（`HeliRig`・`TruckRig`・`setRopeSlide`）は使い回せるが、敵が撃たれ得るので、当たりと膠着の扱いを別に設計する。

## 13. 段 1（土台とヘリ）の結果（2026-12-28）

時間割は (a) の値のまま使った（全 8.0 秒。実時間 7.9 秒）。直したのは §3.6 の、カメラの方位・寄せる距離・ロープの上端・接近の始点。

連続画像（0.5 秒ごと。証跡なので Git には入れず、作業フォルダに置く）: `docs/screenshots/insertion/` の `roof-night.jpg`（`random_house` シード 6）、`roof-day.jpg`（同 17）、`terrace.jpg`（同 25）。

**出口ごとの開始の状態**（`random_house` シード 17、屋上。設定を切って始めたときと、開始の瞬間の値を比べた）

比べた値: 位置・向き・画角・カメラ・残弾・閃光弾とガスの数・隊員の位置と向き・敵の位置・`simTime`・リプレイの長さ・膠着・隊員の表示・指示の抑止・DOM・`startMission` の回数。

| 出口 | 結果 |
|---|---|
| 最後まで | 一致 |
| 飛ばす（Space） | 一致 |
| 固定が外れる | 一致 |
| 生成の失敗（わざと例外） | 一致 |
| 更新の途中の失敗（わざと例外） | 一致 |
| `startMission` の直接呼び出し | 一致 |

| 操作 | 結果 |
|---|---|
| 交渉を終えた Enter を押し続ける | 飛ばない（0.80 秒まで確認） |
| 左クリックで飛ばして 0.6 秒押したまま | 残弾 30 → 30、膠着のまま。離して撃つと 27 に減る |
| 右クリック・Tab・Z・X・Space で飛ばす | 指揮メニューは開かず、隊員の指示も変わらない |
| 飛ばした後に固定が外れる | 一時停止になる |
| 途中でやり直し 3 回・タイトルへ 1 回 | 人物・DOM・スタイル・音の残りは 0。形状 366・テクスチャ 30 のまま増えない |
| 同じ突入口のやり直し／玄関／屋上に戻す／容疑者モード | どれも流れない（玄関の場面は段 2） |

**件数**（ヘリの突入口があるマップを、小・中・大で各 50 シード）

| 大きさ | 屋上／テラス | `null` | カメラが箱に入る | 隊員 | 先行班（人数／あるマップ） | 着くのが間に合わない隊員 |
|---|---|---|---|---|---|---|
| 小 | 38／12 | 0 | 0 | 150 | 6／6 | 0 |
| 中 | 40／10 | 0 | 0 | 186 | 11／7 | 0 |
| 大 | 31／19 | 0 | 0 | 246 | 17／10 | 0 |

カメラは 0.02 秒ごとに、手すりの当たりと天井を除く箱（余白 0.1m）で調べた。機体は当たりを持たないので、この件数には入らない（連続画像で、機体に埋まらないことを見た）。

**未確認**: 音の大きさと聞こえ方、滑り降りる速さの気持ちよさ、酔い、画質「低」での滑らかさ。
