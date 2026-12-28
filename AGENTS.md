# AGENTS.md

## Project

BREACH POINT。SWAT 4 テイストのブラウザ完結型 3D CQB タクティカル FPS。SWAT モードと容疑者（籠城 vs SWAT）モードの 2 モードを備え、シード決定論的ランダムマップ生成・突入前交渉・部隊指示 / 敵 SWAT AI・交戦規定（RoE）・停電 / 配電盤 / 暗視装置・XP 進行度 / 装備解放・日英バイリンガル UI を提供する。

- **公開先 URL**: `https://t1048.github.io/breach-point/`
- **リポジトリ構成**: 単一 SPA（モノレポではない。`public/` に JSON データと `.webp` テクスチャを配置）

## Stack (do not introduce alternatives)

- **ランタイム**: Babylon.js `@babylonjs/core` `^9.40.0`（唯一の `dependencies`。WebGL2 必須。Three.js は使わない）
- **言語**: TypeScript `^7.0.2`（`tsconfig.json`: `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `noFallthroughCasesInSwitch: true`, `target: "ES2022"`, `include: ["src"]`）
- **ビルド**: Vite `^8.3.8`（`vite.config.ts`: `base: './'`, `rolldownOptions` で `babylon` をチャンク分割）
- **テスト**: Vitest `^5.1.1`（`vitest.config.ts` / `vitest.e2e.config.ts`、いずれも `environment: 'node'`）＋ 画面の確認だけ Playwright `1.63.0`（`playwright.config.ts`、Chromium のソフトウェア描画）
- **Node.js**: CI は 26（LTS）。Vitest 5 が `^22.12 || ^24 || >=26` を要求するため 20 では動かさない
- **UI / スタイリング**: Vanilla DOM（`document.createElement`）＋各 UI モジュール内の `<style>` テンプレート文字列注入。外部 `.css` ファイルは無し
- **無いもの（勝手に追加しない）**: React / Vue 等の UI フレームワーク、Tailwind / CSS Modules / Sass、ESLint、Prettier、Husky

## Commands

- `npm run dev` — Vite 開発サーバー起動
- `npm run build` — 型チェック＋本番ビルド（`tsc --noEmit && vite build`）
- `npm run preview` — ビルド結果のローカルプレビュー
- `npm test` — ユニットテスト実行（`vitest run`、`tests/unit/**/*.test.ts`）
- `npm run test:e2e` — Node 環境 E2E シミュレーションテスト実行（`vitest run -c vitest.e2e.config.ts`、`tests/e2e/**/*.test.ts`）
- `npm run test:browser` — 実ブラウザでの画面確認（`playwright test --trace off`、`tests/browser/**/*.spec.ts`）。Chromium が無ければ先に `npx playwright install chromium`
- **CI 実行順（PR）**: `npm ci` → `npx tsc --noEmit` → `npm test` → `npm run test:e2e`。並行する別ジョブで `npm run test:browser`
- **`lint` / `format` スクリプトは無い。勝手に追加・捏造しない**

## Layout

（ここに書いたファイルが実在することは `tests/unit/agentsLayout.test.ts` が確かめる。移動・改名したらここも直す）

- `index.html` — エントリ HTML（`/src/main.ts` をロード、最小リセット CSS のみ）
- `src/main.ts` — ブート処理・タイトルとミッションの切り替え・共有 URL の解釈・HMR 破棄
- `src/App.ts` — `App` クラス。1 回のミッションの組み立て・毎フレームの更新・破棄
- `src/core/` — `DataLoader.ts`（JSON 読み込みとスキーマ / 相互参照検証）、`EventBus.ts` / `events.ts`、`GameLoop.ts`、`InputManager.ts`、`Audio.ts`、`Settings.ts`、`GraphicsQuality.ts`、`device.ts`、`i18n.ts`、`sharedResources.ts`、`types.ts`
- `src/gfx/` — シーンの記述（`object3d.ts` / `mesh.ts` / `material.ts` / `light.ts` / `shapes.ts` 等）・数学型（`math.ts`）・光源の仕分け（`lightGrid.ts`）。エンジンにも DOM にも依存しない。`babylon/` だけが Babylon.js を import し、`BabylonRenderer.ts` / `SceneView.ts` / `FrameBlock.ts` / `ShadowMaps.ts` / `surfaceShader.ts` / `PostFX.ts` で描く
- `src/world/` — `WorldBuilder.ts`、`Door.ts`、`DoorTraps.ts`、`BreakerPanel.ts`、`EntryStaging.ts`、`SiegeDressing.ts`（立てこもりの盾の配置と持ち場）、`PropClearance.ts`（家具と通行の検査）、`SiegePerimeter.ts`（包囲網・装甲車・ヘリの見た目）、`deckAxes.ts`（船の甲板の向き）、`entryTruck.ts`（隊員が降りる装甲車）、`NightRaid.ts`、`RoomLightPool.ts`、`MuzzleLights.ts`、`Flashlights.ts`、`Materials.ts`、`Motif.ts`、`StaticBatcher.ts`、`generator/`（`ModularGenerator.ts`, `AircraftGenerator.ts`, `HouseGenerator.ts`, `StageVariant.ts`, `Rng.ts` 等）
- `src/insertion/` — 突入の演出（交渉の後、操作の前に流す約 8 秒の場面）。`InsertionPlan.ts`（時間割・カメラ・人物の道筋。純粋関数）、`InsertionScene.ts`（人物・ロープ・字幕・音の実行と片付け）
- `src/ai/shared/` — 両モード共通の部品だけ（`HumanoidBody.ts`、`Morale.ts`、`SquadRoute.ts`、`Standoff.ts`、`SiegePost.ts`、`ShotClearance.ts`、`StateMachine.ts`、`DarknessView.ts`）
- `src/modes/` — `PreAssaultNegotiation.ts`、`NegotiationOutcome.ts`、`gameMode.ts`（両モード共通）。NPC はモードごとに完全に分ける
- `src/modes/swat_mode/` — SWAT モードの NPC: `EnemySuspect.ts`、`SwatModeCivilian.ts`、`SwatModeEntities.ts`、`SwatModeCombat.ts`、`SwatModePerception.ts`、`Squad.ts`、`squad/`、`Ambush.ts`、`HostageShield.ts`、`HostageThreat.ts`、`SuspectAlert.ts`、`ScoutIntel.ts`
- `src/modes/suspect_mode/` — 容疑者モードの NPC とルール: `SuspectMode.ts`、`Accomplice.ts`、`SuspectModeEntities.ts`、`SuspectModeHostage.ts`、`SuspectAllies.ts`、`SwatTeam.ts`、`swat/`（`SwatHunter.ts` 等）、`Fortify.ts`、`HostageGrab.ts`
- `src/player/` — `PlayerController.ts`、`Interaction.ts`、`Arrest.ts`、`PlayerDoorWork.ts`、`Optiwand.ts`、`NightVision.ts`、`ViewModel.ts`、`WarningCall.ts`、`Medkit.ts`
- `src/weapons/` — `WeaponSystem.ts`、`Flashbang.ts`、`TearGas.ts`
- `src/rules/` — `Mission.ts`、`RoE.ts`、`ScoreBoard.ts`、`SuspectScore.ts`、`Progression.ts`、`DailyChallenge.ts`、`ReplayRecorder.ts`、`SeedFavorites.ts`、`Standoff.ts`、`Power.ts`、`MissionRoster.ts`、`siegeFatigue.ts`、`wounds.ts`
- `src/ui/` — `TitleScreen.ts`、`BriefingScreen.ts`、`NegotiationPhase.ts`、`Hud.ts`、`Minimap.ts`、`CommandMenu.ts`、`PauseMenu.ts`、`ResultScreen.ts`、`ReplayScreen.ts`、`SquadTour.ts`、`firstRun.ts`、`shareLinks.ts` 等
- `public/data/` — `stages.json`、`weapons.json`、`ai_profiles.json`、`squad.json`、`perception.json`、`player.json`、`doors.json`、`roe.json`、`siege.json`、`generators/*.json`
- `public/textures/` — `.webp` テクスチャ群
- `tests/unit/`・`tests/e2e/`・`tests/browser/` — Vitest ユニットテスト・決定的 E2E テスト（`tests/e2e/helpers/setupDeterministic.ts`）・Playwright の画面確認
- `docs/design/` — 機能設計メモ（`scripts/` ディレクトリは無し）
- `tools/map-review/` — マップ生成の点検ツール（`npm run map:export`）

## Quirks / things an agent will get wrong without this

- **ゲームの前提（文言・機能を作るときに必ず踏まえる）**: 時間は「通報 → 約 30 分で包囲完了 → 約 1 時間で電話交渉の開始 → 約 6 時間目に突入」と進む（`public/data/siege.json` の `negotiationStartHour` / `startHour`）。**ブリーフィングは交渉の直前（通報から約 1 時間）**、突入後の場面は長い籠城の後として書く。ブリーフィング文（`generator/index.ts` の `buildReconciledSummary`・`Motif.ts` / テンプレートの `summaries`・`i18n.ts` の英文）に「終盤」「6 時間が経過」「双方が消耗」と書くと、次の交渉画面と矛盾する。逆に突入後の台詞や状況では、数時間の籠城の結果（消耗・停電など）を前提にしてよい。
- **突入開始時の膠着**: 開始時は `src/rules/Standoff.ts` の膠着状態で、屋内と屋外をまたぐ視線（窓越し）では AI が交戦を始めない。発砲・ドア破り・閃光弾・催涙ガス・トラップ起爆・SWAT の建物進入で破れる（`siege.json` の `standoff`、設計は `docs/design/opening-standoff.md`）。AI に新しい交戦開始の経路を足すときは `CombatContext.standoff` を確認する。
- **立てこもりの盾と持ち場**: `loadStageMap` は突入口の後に `applySiegeDressing` をかけ、倒した机・棚などの盾を `covers` に足す（元の家具は減る）。ミッション開始時に `assignSiegePosts` が容疑者の一部を盾の裏へ移し、`EntityDef.post` を持つ容疑者は `SiegePost` で持ち場を守る。敵を見る・撃たれる・横や後ろの敵の音などで外れると戻らないので、容疑者を動かす処理を足すときは先に持ち場を外す（`leavePost` / `releasePost`）。`generateMap` を直接呼ぶテストには付かない。設計は `docs/design/siege-dressing.md`。
- **突入口と待機エリア**: `DataLoader.loadStageMap` が生成後に `src/world/EntryStaging.ts` の `applyEntryStaging` をかけ、敷地外周に待機エリア（`map.floor` が `siege.json` の `entry.apronDepth` だけ広がる）・当たり付きの車両（`map.vehicles`）・突入口（`map.entryPoints`: front / rear / roof）を足す。船は屋上の代わりに甲板へ降りる（`id: 'roof'`、`zone: 'deck'`。`doorId` は無い）。豪華客船は前部甲板に波よけの列も足す。屋上階（屋上の床・手すり・`roof_access_stair`）はシードで `entry.roofAccessChance` の確率。`generateMap` を直接呼ぶテストには付かない。設計は `docs/design/entry-points.md`。
- **突入の演出**: SWAT モードは、交渉が終わると `App.beginInsertion` が `src/insertion/` の場面（ヘリ・装甲車・船の甲板）を流してから `startMission()` を呼ぶ。場面の間は `phase = 'insertion'` で、ゲームの更新は 1 度も呼ばない。演出はゲームの状態と `Math.random` に触らない（場面の有無で開始の状態が変わらないようにするため）。`startMission()` を直接呼ぶと場面を通らないので、ブラウザテストはそのまま動く。設定 `insertionScene` で切れる。装甲車の後ろの扉はいつも閉じていて（当たりは車全体の箱なので、開けておくと見えない壁になる）、場面の間だけ開く。設計は `docs/design/insertion-scenes.md`。
- **進行度・解放システム（README 未記載・コード wins）**: `src/rules/Progression.ts` により Lv.1 初期状態では容疑者モード・中 / 大マップ・一部武器 / 装備がロックされる。通常起動時は 3D 背景の `TitleScreen` が開き、`?seed=<数値>` 付き共有 URL のみタイトルと解放判定をスキップして直接マップ生成する。`?unlockAll=1`（または `true`）で全要素を即時解放できる。
- **README と実装の差分（コード wins）**: README の `public/data/` 一覧に無い `public/data/siege.json` を `DataLoader.loadAll()` が必須読み込みする。また README は容疑者モード武器を「改造フルオート拳銃のみ」としているが、実装では進行度に応じ `machine_pistol` / `suspect_smg` / `suspect_shotgun` / `suspect_ar`・ベスト・仲間方針を選択でき、停電 / 配電盤（`Power.ts` / `BreakerPanel.ts`）と暗視装置（`NightVision.ts`）も実装済み。
- **`localStorage` キー接頭辞（すべて `cqb.`）**: `cqb.settings.v1`（設定・言語）、`cqb.progression.v1`（XP・解放・ロードアウト）、`cqb.favorites.v1`（お気に入りシード・モード別初クリア記念、`src/rules/SeedFavorites.ts`）、`cqb.daily.v1`（日替わり事件の記録、`src/rules/DailyChallenge.ts`）、`cqb.tour.negotiation.v1` / `cqb.tour.squad.v1` / `cqb.tour.controls.v1`（初回の案内の既読）。設定メニューの「進行度・記録をリセット」（`src/rules/resetSaveData.ts`）は `cqb.settings.v1` 以外の `cqb.*` を全削除する（新しいキーも `cqb.` 接頭辞にすれば自動で対象になる）。**キー名や構造を破壊的に変更しない**。プライベートモード対策の try-catch + メモリフォールバックを維持する。
- **乱数の使い分け**: マップ生成は `src/world/generator/Rng.ts`（mulberry32）でシード決定論的。AI・戦闘・交渉等は `Math.random()` を使用し、`npm run test:e2e` は `tests/e2e/helpers/setupDeterministic.ts` の `beforeEach` で `seedRandom(0x5eed)` により固定している。
- **描画層（`src/gfx/`）**: ゲーム側は `import * as GFX from '../gfx'` でシーンを組み立て、`babylon/SceneView` が毎フレーム差分だけを Babylon.js へ写す。**`src/gfx/babylon/` の外で `@babylonjs/*` を import しない**（ルール・AI・テストを Node で動かすため）。設計は `docs/design/babylon-migration.md`。
- **数学型の規約**: `GFX.Vector3` 等の `add` / `sub` / `multiply` は**自分自身を書き換える**（Babylon.js の同名メソッドは新しい値を返す）。右手系・Y が上・カメラの前は -Z・既定の回転順は XYZ（視点は YXZ）。
- **ライトは 1 つの uniform block にまとめ、マスごとに仕分ける**: 同時に 60 本前後点くため、Babylon.js 標準の `PBRMaterial`（1 灯 1 block）では WebGL2 の上限 12 を超える。物体は `surfaceShader.ts` の `ShaderMaterial` で描き、光源は `FrameBlock.ts` が `lightGrid.ts` で画面のタイル × 奥行きに仕分ける（クラスタードライティング）。`ClusteredLightContainer` は標準材質用なので使わない。上限は `MAX_LIGHTS`、影は太陽 1・点光源 1・円錐光 2。**届く距離（`distance`）が 0 の点光源・円錐光は仕分けられず全画素で計算される**ので、必ず距離を付ける。屋外の灯りは `light.outdoor = true` にする（影が無いので、付けないと壁を抜けて屋内を照らす）。
- **夜間の突入**: `src/world/NightRaid.ts` がシードと施設から決める。変わるのは見た目だけで、AI の知覚や停電の扱いには影響させない。
- **日替わり事件**: `DailyChallenge.ts` が端末の暦日だけから決める。**シードの式・`ROTATION`・第 1 回の日付を変えると、版の違う人どうしで別の事件になる**。マップ生成を変えたときも同じシードの間取りが変わる点に注意。
- **リプレイ**: AI は `Math.random()` で動くためシードからは再現できず、`ReplayRecorder.ts` が位置を 5 回 / 秒で記録する。`App` のコンストラクタの途中でも `PowerGrid` などのイベントが飛ぶので、記録側はその前に作る。
- **シードだけでは建物が決まらない場合がある**: Lv.1 の小マップは建物の候補を絞って生成する（`getAllowedMotifsForStage`）。同じマップを作り直すときは `src/main.ts` の `restart()` を使い、シードから作るときは `poolForMotif` で候補を戻す（共有 URL は `&motif=` を足す）。
- **マウスが固定されるまで時間を進めない**: `App` のループはポインタロックが無い間 `update()` を呼ばない。検証で進めたいときは開発ビルドの `window.__cqbStep(秒)` を使う。
- **影の描き直し**: 光源の `shadow.autoUpdate = false` ＋ `needsUpdate = true` を立てたフレームだけ描く。
- **共有レンダラとリトライ破棄**: `src/core/sharedResources.ts` が `BabylonRenderer`・`TextureLibrary`・`AudioEngine` を共有し、リトライ時は `App.destroy()` → `new App(...)` で再生成する。シーンを使い終わったら **`renderer.releaseScene(scene)` を必ず呼ぶ**（呼ばないと GPU 資源が残る）。
- **コンソールデバッグフック**: `src/main.ts` が `window.__cqbRetry(mapId?, seed?, mode?)` と `window.__cqbTitle()` を公開している。本番コードへの無関係なデバッグ通信は無い（`fetch` は `DataLoader.ts` の `public/data/` 取得のみ）。
- **`tsconfig.json` の対象範囲**: `include: ["src"]` のため `tsc --noEmit` は `tests/` を型チェックしない。テストの検証は `npm test` / `npm run test:e2e` / `npm run test:browser` で行う。

## Deploy / CI

- **PR CI（`.github/workflows/ci.yml`）**: `pull_request` トリガー、Node 26。`test` ジョブ = `npm ci` → `npx tsc --noEmit` → `npm test` → `npm run test:e2e`、`browser` ジョブ = `npm ci` → Chromium の導入 → `npm run test:browser`。
- **本番デプロイ（`.github/workflows/deploy.yml`）**: `main` への push および `workflow_dispatch` で起動。`build` ジョブで `npm ci` → `npm test` → `npm run test:e2e` → `npm run build` を実行し、`./dist` を GitHub Pages（`https://t1048.github.io/breach-point/`）へデプロイ。
- **相対パス設定**: `vite.config.ts` の `base: './'` と `DataLoader.ts` の `import.meta.env.BASE_URL` によりサブパス `/breach-point/` で動作する。**絶対パス `/data/...` をハードコードしない**。

## Conventions

- **クラス設計**: ゲームシステム・UI・エンティティは TypeScript クラスで構成し、破棄時は `destroy()` / `dispose()` でイベント購読・DOM・シーンのリソース（`disposeObject`）を解放する。
- **イベント・状態管理**: 外部状態管理ライブラリは使わず、ゲーム内イベントは型付き `EventBus`（`src/core/EventBus.ts` / `events.ts`）、設定と進行度はモジュールシングルトン＋`subscribe*` リスナー（`Settings.ts`, `Progression.ts`）で管理する。
- **UI とスタイル**: 各画面クラス（`Hud.ts`, `TitleScreen.ts` 等）が独自の `<style>` を `document.head` に注入し DOM を組み立てる。日英テキストは `src/core/i18n.ts` の `t(ja, en)` を通す。
- **データ駆動**: 数値パラメータはコードに直書きせず `public/data/*.json` に置き、`DataLoader.ts` でバリデーションする。

## Cursor Cloud specific instructions

- 追加サービス（DB / バックエンド API 等）不要の静的 SPA。
- **ローカル起動最短手順**: `npm install`（または `npm ci`）→ `npm run dev`。テストは `npm test` / `npm run test:e2e` / `npm run test:browser`。
- **クリーン状態の作り方**: ブラウザの DevTools で `localStorage` の `cqb.*` キーを削除する。解放済み状態の確認には URL に `?unlockAll=1` を付ける。
