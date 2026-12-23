# Babylon.js へのフルスクラッチ移行計画

状態: 計画（未着手）。調査日 2026-12-23。

## 結論

- エンジンは **Babylon Lite（`@babylonjs/lite` 1.48.0、WebGPU 専用）** を第一候補にする。段階 0 の実機確認で不合格なら **`@babylonjs/core` 9.40.0** に切り替える。
- **描画・演出・画面の組み立てはゼロから書く**。Three.js のコードは写さない。
- **ルール・AI・マップ生成・交渉・音声・DOM の UI は引き継ぐ**。エンジンに依存せず、テスト 1,057 件（unit 693 / e2e 364）で守られているため。
- WebGPU が無い環境には、移行直前の Three.js 版を `classic/` として残して案内する。

## 現状

`src/` は 166 ファイル・93,254 行。

| 区分 | 行数 | 扱い |
|---|---|---|
| `three` を import しない | 53,253 | 引き継ぐ |
| 数学型（`Vector3` / `Ray` / `Box3` 等）だけ使う 15 ファイル | 10,851 | 自前の数学型に差し替えて引き継ぐ |
| メッシュ・材質・光源を扱う 42 ファイル | 29,150 | 作り直す。判定などのロジックが混ざるものは先に分離する |

テストは 108 ファイル中 63 が `three` を直接 import している。

## エンジンの選定

同じ実マップ（`house`、シード 4242、当たり判定の箱 742 個）を両エンジンで描く試作を作って比べた。構成は太陽・点光源 1・スポット 4 の影、AO、霧、ACES、全室のクラスタードライト。

| | Babylon Lite 1.48.0 | `@babylonjs/core` 9.40.0 | 現在（three 0.187） |
|---|---|---|---|
| 読み込む JS（gzip） | **62 KB** | 約 520 KB | three チャンクだけで 152 KB |
| WebGPU | 描画を確認 | 起動したが描画結果は未確認 | 未使用 |
| WebGL2 | 非対応（対応予定なし） | 描画を確認 | 使用中 |
| API の安定性 | 1.x の 59 リリース中 26 回に破壊的変更 | 安定 | — |

試作の JS は Babylon と最小限のシーンだけの量で、ゲーム本体は含まない。描画はソフトウェア GPU で確認したため、**性能は未測定**。

Lite を選ぶ理由は、容量が core の約 1/8 であることと、作り直すなら WebGPU 前提で設計できること。代償は次の 4 つ。

1. **WebGPU が必須**。対応は全世界の利用者の約 86%。Firefox の Linux / Android 版、iOS 18 以前などでは動かない。
2. **API が動く**。版は `^` を付けずに固定し、更新は単独の PR で行う。
3. **右手系ビルドが試験的**。座標系は右手系のまま保つ（ビルド条件 `babylon-lite-rh`）。問題が出たときに備え、座標の受け渡しを `src/view/` の 1 か所に集める。
4. **通常メッシュの自動カリングが無い**。部屋とドアのつながりから見える部屋だけ描く仕組みを自作する。

## 目標の構成

```
src/
  sim/    ルール・AI・当たり判定・武器・ドアの状態。エンジンにも DOM にも依存しない
  view/   Babylon Lite。sim の状態を毎フレーム読んで描くだけで、sim を書き換えない
  ui/     DOM の画面（引き継ぎ）
  app/    起動・場面遷移・ゲームループ
```

- `@babylonjs/*` を import してよいのは `src/view/` だけ。ESLint は無いので、import を調べるユニットテストで守る。
- 今は 1 クラスに同居している判定と見た目を分ける。主な対象は `HumanoidBody`、`Door`、`WorldBuilder`、`DoorTraps`、`Fortify`。
- `Vector3` などは同名メソッドを持つ自前の小さな数学型にする。向きの規約（yaw 0 = -Z、回転順 YXZ）は変えない。

## 機能の対応

| 現在 | 移行後 |
|---|---|
| `PostFX` の GTAO | `createSsaoTask`（XeGTAO） |
| `OutputPass` のシェーダ文字列を置換して入れた暗視・周辺減光 | `createCustomPostProcessTask`（WGSL で書き直す） |
| 装備の別シーン重ね描き | `createOverlayScene` |
| `RoomLightPool`（近い 8 灯に割り当て） | 最寄りの影付き 1 灯は通常の点光源。残りは段階 0 で A / B を比較 |
| ― A | クラスタードライトで全室を点灯。影が付かず、壁越しの光漏れが増えるおそれ |
| ― B | 部屋ごとにメッシュを分け、`includedOnlyMeshes` で照らす部屋を限定。漏れを防げる |
| フラッシュライト・太陽の影 | `createPcfSpotlightShadowGenerator` / `createPcfDirectionalShadowGenerator` |
| `StaticBatcher` | 部屋×材質で頂点を直接組み立て、`createMeshFromData` に渡す |
| 人型・小物の箱 | thin instance |
| `CanvasTexture` / `Sprite` | `createDynamicTexture` / ビルボードスプライト |
| オプティワンド | レンダーターゲットへの別描画 + 自作パス |
| 赤外線レーザーの `layers` | Lite にレイヤーマスクが無いため、描画タスクごとに対象メッシュを分ける |
| 環境マップ（`RoomEnvironment`） | 事前生成した環境マップを `public/` に置く |
| 動的解像度・画質プリセット | `maxDevicePixelRatio` で調整。MSAA は 1 か 4 のみなので「中」の 2 は選び直す |
| GPU 名による初期画質判定 | `GPUAdapter.info` |

## 段階

各段階の終わりに `npx tsc --noEmit`・`npm test`・`npm run test:e2e`・`npm run build` を通す。段階 1 は現行版のまま `main` に入れられる。

### 段階 0: 実機での可否判定

暗視・オーバーレイ・部屋の照明 A / B を加えた試作ページを作り、実際の GPU で測る。

合格条件:

- 高画質・1080p で 60 fps、内蔵 GPU の「中」で 60 fps（または現行版と同等以上）
- 影・AO・暗視・装備の重ね描きが右手系で正しく出る
- リトライを 20 回繰り返して GPU メモリが増え続けない
- GPU デバイスを失ったときに復帰できる。Lite の自動復旧は点光源とスポットの影に非対応なので、シーンを作り直す方式で確かめる

### 段階 1: ロジックの切り離し（Three.js のまま）

1. **乱数を先に分ける**。Three.js は UUID 生成で `Math.random` を使い、メッシュ 1 個（形状・材質込み）で 12 回消費する。このまま外すと e2e の乱数列がずれ、AI の結果が変わる。47 ファイル・172 か所の `Math.random` のうち、ゲームの判断に使うものを `sim/random.ts` に移す。
2. この時点で e2e の結果が変わり得る。落ちたテストは期待値を安易に変えず、乱数列の違いか不具合かを 1 件ずつ見分ける。
3. 基準値を記録する。固定シードの全マップの `MapData` と当たり判定、代表シナリオの位置・向き・命中の履歴。
4. 数学型を差し替え、上記 5 クラスを sim と view に分ける。

合格条件: `src/sim/` とそのテストに `three` の import が無く、3 の記録と一致する。

### 段階 2: 描画の土台

エンジン起動、WebGPU 非対応時の案内、材質とテクスチャ、影、後処理、画質プリセット、破棄と再生成。開発中は別ページ `next.html` で動かし、現行版に触れない。

合格条件: 空の部屋を 3 画質で表示でき、リトライで漏れが無い。

### 段階 3: 建物

壁・床・階段・ドア・窓・家具・外周・車両・モチーフ装飾、部屋単位のカリング、停電。

合格条件: `tools/map-review/fixed-seeds.json` の全シードで、現行版と並べた画像に欠けや裏返りが無い。

### 段階 4: 人物・武器・演出

人型、一人称装備、ドア操作、閃光弾、催涙ガス、トラップ、バリケード、レーザー、フラッシュライト。

合格条件: 両モードを開始から結果画面まで通しで遊べる。

### 段階 5: 特殊表示

暗視装置（全世代）、オプティワンド、部隊指示のマーカー、3D タイトル、解放演出。

### 段階 6: 切り替え

1. `index.html` を新版にし、Three.js 版の最終ビルドを `classic/` に置く。同じオリジンなので `cqb.*` の進行度は共有される。
2. `three` と `@types/three` を外す。
3. `AGENTS.md`（Stack・Quirks・Layout）、README、`vite.config.ts` のチャンク設定、CI を更新する。

## 変えないもの

- シードから生成されるマップ（共有 URL とお気に入りが壊れるため）
- `localStorage` の `cqb.*` のキーと構造
- URL の引数（`?seed=`、`?unlockAll=1`）と `public/data/*.json` の数値
- ゲームの前提（籠城の終盤、開始時の膠着）

## 主なリスク

| リスク | 対処 |
|---|---|
| Lite の不具合・破壊的変更で止まる | 段階 0 で判定。後から core に替える場合も `src/view/` の書き直しで済む |
| 段階 1 で AI の挙動が変わる | 乱数の分離を最初に単独で行い、記録と照合する |
| 明るさや減衰の計算が違い、暗所の難度が変わる | 視認判定は sim 側の数値なので不変。見た目は並べた画像で合わせる |
| WebGPU の画面を CI で確認できない | 既定のヘッドレス Chromium では canvas 出力時にデバイスを失う。Vulkan + SwiftShader のフラグなら動くが遅い。CI はロジックのテストのみとし、画面は手元で低解像度撮影と実機で確認する |

## 決めること

1. WebGPU 専用にして `classic/` で補うか。1 つの版で WebGL2 まで支えるなら core を選ぶ（JS は約 520 KB）。
2. ロジックも書き直すか。この計画では引き継ぐ。書き直すと約 64,000 行とテストの作り直しになり、見た目や速度は良くならない。

## 参考

- [Babylon Lite](https://doc.babylonjs.com/lite/) / [機能比較](https://github.com/BabylonJS/Babylon-Lite/blob/master/docs/lite/02-feature-comparison.md) / [右手系](https://github.com/BabylonJS/Babylon-Lite/blob/master/docs/lite/07-right-handed-system.md)
- [Babylon.js 9.0](https://blogs.windows.com/windowsdeveloper/2026/03/26/announcing-babylon-js-9-0/)
- [WebGPU の対応状況](https://caniuse.com/webgpu)
