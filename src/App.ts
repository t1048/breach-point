import * as GFX from './gfx';
import { AdaptiveResolution } from './core/AdaptiveResolution';
import { PostFX } from './gfx/babylon/PostFX';
import type { BabylonRenderer } from './gfx/babylon/BabylonRenderer';
import { GameLoop } from './core/GameLoop';
import { InputManager } from './core/InputManager';
import { disposeObject } from './core/dispose';
import type { AIProfile, AimSettleParams, DoorConfig, MapData, PerceptionConfig, PlayerConfig, RoeConfig, RoomDef, NightVisionConfig, NvgGeneration, SiegeConfig, SquadConfig, StageEntry, StageThreat, SuspectAlertConfig, Vec3, WeaponDef } from './core/types';
import { CivilianState, SuspectState, createGameEventBus, type GameEventBus } from './core/events';
import type { SwatModeCivilian } from './modes/swat_mode/SwatModeCivilian';
import type { EnemySuspect } from './modes/swat_mode/EnemySuspect';
import type { AudioEngine } from './core/Audio';
import { acquireSharedAudio, acquireSharedRenderer, acquireSharedTextures } from './core/sharedResources';
import { AudioBridge } from './core/AudioBridge';
import { PlayerController } from './player/PlayerController';
import { Interaction } from './player/Interaction';
import { WeaponSystem } from './weapons/WeaponSystem';
import { Flashbang, hasLineOfSight } from './weapons/Flashbang';
import { TearGas } from './weapons/TearGas';
import { FlashOverlay } from './ui/FlashOverlay';
import { Subtitle } from './ui/Subtitle';
import { Arrest } from './player/Arrest';
import { PlayerDoorWork } from './player/PlayerDoorWork';
import { WarningCall } from './player/WarningCall';
import { SwatModeEntities } from './modes/swat_mode/SwatModeEntities';
import { Hud } from './ui/Hud';
import { Minimap, type FloorPlanAllyState, type FloorPlanWaypoint } from './ui/Minimap';
import { BriefingScreen } from './ui/BriefingScreen';
import { applyEntryPoint, pickSuspectModeEntry } from './world/EntryStaging';
import { NegotiationPhase } from './ui/NegotiationPhase';
import { SquadTour } from './ui/SquadTour';
import { isFirstRun, markSeen } from './ui/firstRun';
import { buildSuspectNegotiation, buildSwatNegotiation } from './modes/PreAssaultNegotiation';
import { applyNegotiationOutcome as applyOutcomeToWorld, type NegotiationWorld } from './modes/NegotiationOutcome';
import { SuspectSelfAid } from './modes/swat_mode/SuspectSelfAid';
import type { NegotiationOutcome } from './core/types';
import { HostageGrab } from './modes/suspect_mode/HostageGrab';
import { Fortify } from './modes/suspect_mode/Fortify';
import { SuspectModeEntities } from './modes/suspect_mode/SuspectModeEntities';
import type { SuspectModeHostage } from './modes/suspect_mode/SuspectModeHostage';
import { PepperEffect } from './player/PepperEffect';
import { TearGasEffect } from './player/TearGasEffect';
import { ResultScreen, ScoreHud } from './ui/ResultScreen';
import { RoE } from './rules/RoE';
import { Mission } from './rules/Mission';
import { aiFatigueEffects, fatigueTier, playerFatigueEffects } from './rules/siegeFatigue';
import { atmosphereOf, isNightRaid } from './world/NightRaid';
import { MuzzleLights } from './world/MuzzleLights';
import { WorldBuilder, type Collider } from './world/WorldBuilder';
import { DOOR_KICK_DURATION_SEC, DoorSystem } from './world/Door';
import { WindowBarricadeGroup } from './world/WindowBarricadeGroup';
import { TextureLibrary } from './world/Materials';
import { motifById } from './world/Motif';
import { ViewModel, type InteractAnimKind } from './player/ViewModel';
import { Optiwand } from './player/Optiwand';
import { MedkitUse } from './player/Medkit';
import { ScoutIntel } from './modes/swat_mode/ScoutIntel';
import { SuspectAlert, type NegotiationAlertInfo } from './modes/swat_mode/SuspectAlert';
import { HostageThreat } from './modes/swat_mode/HostageThreat';
import { stageThreatOf } from './core/DataLoader';
import { DoorTrapSystem, rigCount, type BlastVictim } from './world/DoorTraps';
import { SquadSystem, scaleInventory, type Cell } from './modes/swat_mode/Squad';
import { listExteriorEntries } from './modes/swat_mode/SwatSquadTactics';
import { SwatTeam } from './modes/suspect_mode/SwatTeam';
import { applyMissionRoster, indoorFloorArea } from './rules/MissionRoster';
import { assignSiegePosts } from './world/SiegeDressing';
import {
  getEffectiveSuspectLoadout,
  getEffectiveSwatLoadout,
  getSuspectUnlocks,
  getProgression,
  getSwatUnlocks,
  recordMissionResult,
} from './rules/Progression';
import { computeSuspectScore } from './rules/SuspectScore';
import { dailyStreak, recordDailyResult, recordDailyStart, type DailyChallenge, type DailyOutcome } from './rules/DailyChallenge';
import { ReplayRecorder, ReplayState, type ReplayPose } from './rules/ReplayRecorder';
import { recordFirstClear } from './rules/SeedFavorites';
import { PowerGrid, type PowerChange } from './rules/Power';
import { BreakerControl, BreakerPanelMesh, findPanelPlacement } from './world/BreakerPanel';
import { allyDarkModeFor, FlashlightSystem, type GlareInfo } from './world/Flashlights';
import { raycastColliders } from './world/ColliderIndex';
import { NightVision, nvgGenerationFor, selfLightBounce } from './player/NightVision';
import { IR_LASER_LAYER, irLaserVisibleFor } from './ai/shared/TacticalOptics';
import type { NegotiationPowerCtl } from './modes/PreAssaultNegotiation';
import { PauseMenu } from './ui/PauseMenu';
import type { SeedShareInfo } from './ui/shareLinks';
import { getQualityProfile, getSettings, subscribeSettings } from './core/Settings';
import { t, tMotifLabel, tRoomName, tStageName } from './core/i18n';
import { type GameMode } from './modes/gameMode';
import {
  SuspectMission,
  prepareSuspectMode,
  suspectWeapons,
  swatWeapons,
  type ResultReport,
} from './modes/suspect_mode/SuspectMode';
import { SuspectAllyDirector } from './modes/suspect_mode/SuspectAllies';
import { InsertionScene, insertionKey, insertionSeen, markInsertionSeen } from './insertion/InsertionScene';
import { INSERTION, planInsertion, type EndPose } from './insertion/InsertionPlan';
import { SWAT_UNIFORM_COLOR } from './modes/swat_mode/SwatSquadProfile';
import { Standoff } from './rules/Standoff';
import type { StandoffBreakReason } from './core/events';
import { allyWorkRateForPolicy, suspectLoadout, type SuspectLoadout } from './modes/suspect_mode/SuspectLoadout';

type AppPhase = 'briefing' | 'negotiation' | 'insertion' | 'playing' | 'paused' | 'ended';

const EMPTY_COVERAGE: readonly Cell[] = [];
/** マウスの固定を拒まれてから、やり直すまでの時間（Chrome は Esc の後しばらく受け付けない） */
const LOCK_RETRY_MS = 1400;
/** ミニマップの敵赤点: 最後に確認してから濃いまま残す秒数 */
const ENEMY_DOT_HOLD_SEC = 2.5;
/** ミニマップの敵赤点: 保持後にフェードアウトする秒数 */
const ENEMY_DOT_FADE_SEC = 1.5;
/** ミニマップの民間人（人質）点: 見失った後も残す最小の濃さ */
const CIVILIAN_DOT_MIN_ALPHA = 0.45;

/** 1 回の起動で生成した全リソースをまとめて破棄できるアプリ。リトライ = destroy → 再 create。 */
export class App {
  private readonly renderer: BabylonRenderer;
  private readonly resolution: AdaptiveResolution;
  private readonly postfx: PostFX;
  private lastDpr = window.devicePixelRatio || 1;
  private lastSwatChildren = 0;
  private lastFortifyChildren = 0;
  private lastSquadChildren = 0;
  private lastReloadP = -1;
  private readonly replyProjScratch = new GFX.Vector3();
  private readonly replyEyeScratch = new GFX.Vector3();
  private readonly minimapEyeScratch = new GFX.Vector3();
  private readonly camDirScratch = new GFX.Vector3();
  private readonly enemySightings = new Map<
    string,
    { x: number; y: number; z: number; t: number; kind: 'threat' | 'civilian' | 'unarmed' }
  >();
  private readonly scene = new GFX.Scene();
  private readonly equipmentScene = new GFX.Scene();
  private readonly camera: GFX.PerspectiveCamera;
  private readonly input: InputManager;
  private readonly loop: GameLoop;
  private readonly world: WorldBuilder;
  private readonly muzzleLights: MuzzleLights;
  private readonly bus: GameEventBus = createGameEventBus();
  private readonly audio: AudioEngine;
  private readonly audioBridge: AudioBridge;
  private readonly player: PlayerController;
  private readonly interaction: Interaction;
  private readonly doors: DoorSystem;
  private readonly weapons: WeaponSystem;
  private readonly flashOverlay: FlashOverlay;
  private readonly flashbang: Flashbang;
  private readonly subtitle: Subtitle;
  private pendingReply = '';
  private readonly warningCall: WarningCall | null = null;
  private readonly arrest: Arrest | null = null;
  private readonly doorWork: PlayerDoorWork | null = null;
  private readonly swatEntities: SwatModeEntities | null = null;
  private readonly suspectEntities: SuspectModeEntities | null = null;
  private readonly hud: Hud;
  private readonly minimap: Minimap;
  private briefingScreen: BriefingScreen;
  private negotiationPhase: NegotiationPhase;
  /** 交渉画面を作り直す（言語切替時。交渉開始前のみ） */
  private makeNegotiation!: () => NegotiationPhase;
  /** ブリーフィング画面を作り直す（言語切替時。マップは再生成しない） */
  private makeBriefing!: () => BriefingScreen;
  private readonly pauseMenu: PauseMenu;
  private readonly unsubSettings: () => void;
  private wasLockedDuringPlay = false;
  private staticFrameRendered = false;
  /** 初回のみ: Z キーで仲間に指示するツアー（SWAT モード） */
  private squadTour: SquadTour | null = null;
  private readonly hostageGrab: HostageGrab | null = null;
  /** 救急キット（容疑者モードだけ） */
  private readonly medkit: MedkitUse | null = null;
  private readonly fortify: Fortify | null = null;
  private readonly pepper: PepperEffect | null = null;
  private readonly tearGas: TearGas;
  private readonly tearGasEffect: TearGasEffect | null = null;
  private readonly roe: RoE | null = null;
  private readonly mission: Mission | null = null;
  private readonly scoreHud: ScoreHud | null = null;
  private readonly swatTeam: SwatTeam | null = null;
  private readonly suspectMission: SuspectMission | null = null;
  private readonly allyDirector: SuspectAllyDirector | null = null;
  private readonly mode: GameMode;
  private readonly weaponDefs: readonly WeaponDef[];
  private readonly suspectReserveMagazines?: number;
  private readonly resultScreen: ResultScreen;
  private readonly textures: TextureLibrary;
  private readonly environment: GFX.Environment;
  private readonly viewModel: ViewModel;
  private readonly squad: SquadSystem | null = null;
  /** オプティワンド（SWAT モードのみ）。偵察情報は隊と共有する */
  private readonly optiwand: Optiwand | null = null;
  private readonly scoutIntel: ScoutIntel | null = null;
  /** SWAT モード: ドアのブービートラップ / 窓バリケード / 容疑者の警戒度 / 人質処刑の脅迫 */
  private readonly doorTraps: DoorTrapSystem | null = null;
  private readonly windowBarricades: WindowBarricadeGroup | null = null;
  private readonly alertBus: GameEventBus | null = null;
  private readonly suspectAlert: SuspectAlert | null = null;
  private readonly hostageThreat: HostageThreat | null = null;
  private readonly squadCfg: SquadConfig;
  /** 容疑者モードの現在の持ち込み・方針ロードアウト（ブリーフィング変更追従用） */
  private suspectLoadout: SuspectLoadout | null = null;
  /** SWAT モード: 報道協定・規制線拡大（外部中継遮蔽）状態と初手外周突入の警戒半減管理 */
  private mediaCordonActive = false;
  private mediaCordonExteriorDoorId: string | null = null;
  private mediaCordonExteriorC2Consumed = false;
  private mediaCordonExteriorTick = -1;
  private swatTickCount = 0;
  /** 交渉の結果（突入時の警戒度ベースラインと緊張）。交渉 UI が更新する */
  private negotiationBaseline = 0;
  /** 籠城の消耗（0..100）と設定。突入の前に 1 回決まり、籠城中は変わらない（交渉が書き換えるのは WP3b） */
  private readonly siegeCfg: SiegeConfig;
  /** 救急キット 1 個の回復量（犯人 AI の手当てにも使う） */
  private readonly playerMedkitHeal: number;
  private siegeFatigue: number;
  private negotiationInfo: NegotiationAlertInfo = { tension: 0, trust: 0, ultimatums: 0, broken: false };
  private readonly mapId: string;
  private readonly daily: DailyChallenge | null;
  /** プレイ中の経過秒。ポーズ中・クリック待ちの間は進まない */
  private simTime = 0;
  private readonly replay: ReplayRecorder;
  private replayTitle = '';
  private lockRetry = 0;
  private seedShareInfo: SeedShareInfo | undefined;
  private readonly initialHostageCount: number;
  private phase: AppPhase = 'briefing';
  /** 建物の電源（外部の供給 × 屋内の配電盤） */
  private readonly power = new PowerGrid();
  private readonly breakerMesh: BreakerPanelMesh | null = null;
  private readonly breaker: BreakerControl | null = null;
  /** 配電盤のある部屋の名前（表示用） */
  private readonly panelRoomName: string | null = null;
  /** 停電中のライト（容疑者 NPC・容疑者モードのプレイヤー） */
  private readonly flashlights: FlashlightSystem;
  /** 暗視装置（SWAT モードのみ。最初は旧世代 Gen1 の緑、UNLOCK_ROADMAP の gadget:nvg で Gen3 白色蛍光へ） */
  private nightVision: NightVision | null = null;
  private readonly nvgCfg: NightVisionConfig;
  private readonly equipLights: { light: GFX.Light; color: number; intensity: number }[] = [];
  /** 通電時の霧色（停電時に暗くし、復旧時に戻す） */
  private readonly baseFogColor: GFX.Color;
  /** SWAT モード: 突入と同時に停電させる（交渉の突入プラン） */
  private breachBlackout = false;
  /** 交渉の結果（どちらのモードでも同じ形。startMission で applyNegotiationOutcome がワールドへ反映） */
  private negotiationOutcome: (() => NegotiationOutcome) | null = null;
  private negotiationApplied = false;
  /** SWAT モード: 交渉が長引いて犯人が追加で仕掛けたドアの罠と施錠・準備秒数 */
  private extraDoorTraps = 0;
  private extraDoorLocks = 0;
  private prepBonusSec = 0;
  /** 容疑者モード: 交渉の「探りを入れる」で到達した段階（0..3） */
  private swatProbeStage: 0 | 1 | 2 | 3 = 0;
  /** ステージ規模による脅威（待ち伏せ・不意の接敵・罠の数） */
  private readonly stageThreat: StageThreat;
  /** SWAT モード: 交渉で犯人に渡った救急キット */
  private suspectSelfAid: SuspectSelfAid | null = null;
  /** 電源の約束の時計を動かしたか（突入開始で動く） */
  private powerLockClockStarted = false;
  /** 容疑者モード: 突入時の SWAT の停電を処理したか */
  private suspectBreachPowerDone = false;
  /** スローフォンの盗聴器を仕掛けた部屋（SWAT モード） */
  private bugRoom: RoomDef | null = null;
  private readonly rooms: readonly RoomDef[];
  /** 突入開始時の膠着（窓越しに見えただけでは撃ち始めない）。両モード共通 */
  private readonly standoff: Standoff;
  /** SWAT モード: 容疑者 AI が配電盤でブレーカーを落とすまでの手間（秒） */
  private aiBreakerSec = 0;
  private aiBreakerDone = false;
  /** 容疑者モード: プレイヤーのライトで SWAT の暗視装置を眩ませたあとの再判定までの秒数 */
  private readonly dazzleCd = new Map<string, number>();
  private dazzleSayCd = 0;
  private readonly powerChip = document.createElement('div');
  private powerChipText = '';
  /** 突入の演出（交渉が終わってから startMission まで） */
  private readonly map: MapData;
  private insertion: InsertionScene | null = null;
  private insertionKey = '';

  constructor(
    container: HTMLElement,
    map: MapData,
    playerCfg: PlayerConfig,
    doorCfg: DoorConfig,
    weaponDefs: WeaponDef[],
    aiProfiles: AIProfile[],
    roeCfg: RoeConfig,
    perceptionCfg: PerceptionConfig,
    stages: readonly StageEntry[],
    squadCfg: SquadConfig,
    suspectAlertCfg: SuspectAlertConfig,
    swatAimSettle: AimSettleParams,
    siegeCfg: SiegeConfig,
    onSelectStage: (stageId: string) => void,
    onRetry: () => void,
    onRegenerate: (seed?: number) => void,
    mode: GameMode,
    onBackToTitle: () => void,
    /** 突入口（SWAT モードはブリーフィングで選ぶ。未指定はメイン玄関） */
    entry: { id?: string | null; onSelect?: (id: string) => void } = {},
    /** daily = 日替わり事件として遊ぶ。limitedPool = 解放前で建物の候補を絞って作ったマップ */
    run: { daily?: DailyChallenge; limitedPool?: boolean } = {},
  ) {
    this.daily = run.daily ?? null;
    this.mode = mode;
    this.siegeCfg = siegeCfg;
    this.playerMedkitHeal = playerCfg.medkit.heal;
    this.siegeFatigue = siegeCfg.startFatigue;
    this.squadCfg = squadCfg;
    const suspect = mode === 'suspect';
    const swatUnlocks = getSwatUnlocks();
    const suspectUnlocks = getSuspectUnlocks();
    const swatLoadout = getEffectiveSwatLoadout();
    const suspectLoadoutCfg = getEffectiveSuspectLoadout();
    map = assignSiegePosts(applyMissionRoster(map), siegeCfg.dressing);
    // 突入口: SWAT モードはプレイヤーの選択、容疑者モードは敵 SWAT がシードと無関係にその場で選ぶ
    const entryId = suspect ? pickSuspectModeEntry(map, siegeCfg.entry.suspectModeWeights, Math.random) : (entry.id ?? null);
    map = applyEntryPoint(map, entryId);
    let swatSpawns: { x: number; y: number; z: number }[] = [];
    let swatCount = 0;
    let loadout: SuspectLoadout | null = null;
    if (suspect) {
      const setup = prepareSuspectMode(map);
      map = setup.map;
      swatSpawns = setup.swatSpawns;
      swatCount = setup.swatCount;
      loadout = suspectLoadout(indoorFloorArea(map.rooms), {
        primaryWeapon: suspectLoadoutCfg.primaryWeapon,
        vest: suspectLoadoutCfg.vest,
        allyPolicy: suspectLoadoutCfg.allyPolicy,
      });
      this.suspectLoadout = loadout;
    }
    this.mapId = map.id;
    this.map = map;
    this.stageThreat = stageThreatOf(stages, map.id);
    this.initialHostageCount = map.entities.filter((e) => e.type === 'civilian').length;
    const initialSettings = getSettings();
    // 画質プリセットはミッション中は固定（ライト本数・MSAA が変わるとシェーダ再コンパイル / バッファ再確保になる）
    const quality = getQualityProfile();
    const shared = acquireSharedRenderer(container);
    this.renderer = shared.renderer;
    this.environment = shared.environment;
    this.resolution = new AdaptiveResolution(this.renderer, initialSettings.aoEnabled, quality);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowsEnabled = initialSettings.shadowsEnabled;

    this.camera = new GFX.PerspectiveCamera(initialSettings.fov, window.innerWidth / window.innerHeight, 0.1, 160);
    // 空・霧・露出は施設と時間帯（夕暮れ / 夜）で変わる
    const motif = map.motif ? motifById(map.motif) : null;
    const visual = motif?.id === 'residence' ? null : motif;
    const atm = atmosphereOf(map);
    this.scene.background = new GFX.Color(atm.background);
    this.baseFogColor = new GFX.Color(atm.fog);
    this.scene.fog = new GFX.Fog(this.baseFogColor.clone(), atm.fogNear, atm.fogFar);
    this.renderer.toneMappingExposure = atm.exposure;
    this.textures = acquireSharedTextures(() => new TextureLibrary());
    this.textures.bindPalette(visual ? visual.palette : null);
    this.world = new WorldBuilder(map, this.textures, quality);
    this.world.addSiegePerimeter({ scene: !suspect, people: () => this.swatSidePositions() });
    this.scene.add(this.world.root);
    this.scene.shelter = this.world.shelter;
    this.muzzleLights = new MuzzleLights(this.scene, this.bus, quality.muzzleLights);
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.35;
    this.postfx = new PostFX(this.renderer, this.scene, this.camera, quality.msaaSamples);
    this.postfx.setAO(this.resolution.aoActive);
    this.resolution.onChange = (_ratio, aoAllowed) => this.postfx.setAO(aoAllowed);

    this.input = new InputManager(this.renderer.domElement);
    this.input.allowAutoPointerLock = false;
    this.player = new PlayerController(this.camera, this.input, this.world.colliders, playerCfg, this.bus, map);
    // 負傷モデル（被弾で速度低下・照準乱れ）は SWAT モードのみ。頭部倍率と防弾チョッキの式は両モード共通
    this.player.woundsEnabled = !suspect;
    // ロードアウトに応じて防弾ベストを着用
    if (!suspect) {
      this.player.equipVest('swat', swatLoadout.vest, true);
    } else if (suspectLoadoutCfg.vest !== 'none') {
      this.player.equipVest('suspect', suspectLoadoutCfg.vest, true);
    }
    this.audio = acquireSharedAudio();
    this.audio.stopAll();
    this.audio.setMasterVolume(initialSettings.masterVolume);
    this.audio.setMuted(initialSettings.muted);
    this.audioBridge = new AudioBridge(this.bus, this.audio, this.player, this.world.colliders, playerCfg.arrest.radioReportChance ?? 0.38);
    this.audioBridge.updateListener(this.camera);
    this.interaction = new Interaction(this.input, doorCfg.wheelStepThreshold);
    this.doors = new DoorSystem(
      map,
      doorCfg,
      this.world.colliders,
      this.bus,
      this.player,
      playerCfg.radius,
      this.interaction,
      this.input,
      this.textures,
      suspect ? 'suspect' : 'swat',
    );
    this.scene.add(this.doors.root);
    this.weaponDefs = weaponDefs;
    this.suspectReserveMagazines = loadout?.reserveMagazines;
    const activePrimaryId = suspect ? suspectLoadoutCfg.primaryWeapon : swatLoadout.primaryWeapon;
    this.weapons = new WeaponSystem(
      this.player,
      this.input,
      this.world.colliders,
      suspect
        ? suspectWeapons(weaponDefs, loadout?.reserveMagazines, activePrimaryId)
        : swatWeapons(weaponDefs, activePrimaryId),
      this.bus,
      activePrimaryId,
    );
    this.flashOverlay = new FlashOverlay(document.body);
    this.tearGas = new TearGas(this.world.colliders, this.bus, map.ceilingHeight, map.rooms);
    this.scene.add(this.tearGas.root);
    this.flashbang = new Flashbang(this.player, this.input, this.world.colliders, weaponDefs, this.bus, this.weapons, this.flashOverlay, map.ceilingHeight, this.tearGas);
    this.scene.add(this.flashbang.root);
    if (suspect) {
      this.suspectEntities = new SuspectModeEntities(
        map.entities,
        aiProfiles,
        this.weapons,
        this.world.colliders,
        playerCfg.warning,
        this.bus,
        map.rooms,
        { cfg: perceptionCfg, player: this.player },
        this.textures,
        { doors: this.doors, bounds: map.floor, stairs: this.world.stairs },
        this.tearGas,
      );
      this.scene.add(this.suspectEntities.root);
    } else {
      this.roe = new RoE(roeCfg, this.bus); // SwatModeEntities より先に entityHit を購読する
      this.swatEntities = new SwatModeEntities(
        map.entities,
        aiProfiles,
        this.weapons,
        this.world.colliders,
        playerCfg.warning,
        this.bus,
        map.rooms,
        { cfg: perceptionCfg, player: this.player },
        this.textures,
        { doors: this.doors, bounds: map.floor, stairs: this.world.stairs },
        this.tearGas,
      );
      this.roe.attach(this.swatEntities);
      this.scene.add(this.swatEntities.root);
    }
    this.rooms = map.rooms;
    this.standoff = new Standoff(siegeCfg.standoff, map.rooms, this.bus);
    this.suspectEntities?.attachStandoff(this.standoff);
    this.swatEntities?.attachStandoff(this.standoff);
    this.bus.on('standoffBroken', ({ reason }) => {
      if (this.phase === 'playing') this.subtitle.show(this.standoffBrokenText(reason), 3.2);
    });
    // 配電盤（屋内の 1 階の壁）。容疑者も SWAT も F 長押しでメインブレーカーを落とす / 上げる
    const placement = findPanelPlacement(
      { rooms: map.rooms, doors: map.doors, windows: map.windows, colliders: this.world.colliders },
      map.seed ?? 0,
    );
    if (placement) {
      this.breakerMesh = new BreakerPanelMesh(placement);
      this.scene.add(this.breakerMesh.root);
      this.panelRoomName = tRoomName(placement.room.name);
      this.breaker = new BreakerControl({
        mesh: this.breakerMesh,
        interaction: this.interaction,
        eye: () => this.player.getEyePosition(this.replyEyeScratch),
        viewDir: () => this.camera.getWorldDirection(this.camDirScratch),
        power: this.power,
        actor: suspect ? 'suspect' : 'swat',
        showGauge: suspect ? (label, ratio) => this.suspectMission?.showGauge(label, ratio) : undefined,
        onFlip: () => {
          const p = this.player.getEyePosition(this.replyEyeScratch);
          this.audio.playReload('rack');
          this.bus.emit('noise', { pos: { x: p.x, y: p.y, z: p.z }, radius: 7, kind: 'door', source: 'player' });
        },
      });
    }
    this.nvgCfg = playerCfg.nightVision;
    this.flashlights = new FlashlightSystem({
      scene: this.scene,
      camera: this.camera,
      colliders: this.world.colliders,
      suspects: () => (suspect ? this.suspectEntities!.accomplices.values() : this.swatEntities!.suspects.values()),
      playerLight: true,
      poolSize: quality.flashlightPool,
      shadowMapSize: quality.localShadowMap,
      // SWAT モードの分隊はプレイヤーの装備方針に合わせてライト / 暗視装置を使う
      allies: suspect ? undefined : () => this.squad!.allies,
    });
    if (suspect) this.suspectEntities!.attachDarkness(this.flashlights);
    else this.swatEntities!.attachDarkness(this.flashlights);
    // 電源の変化は、このあとの組み立て中（最初から停電の状況）にも届くので先に用意する
    this.replay = new ReplayRecorder(map, this.bus, () => this.replayPoses());
    this.power.onChange((c) => this.onPowerChange(c));
    if (!suspect) {
      const swatEntities = this.swatEntities!;
      const scoutIntel = new ScoutIntel();
      this.scoutIntel = scoutIntel;
      this.doorTraps = new DoorTrapSystem({
        doors: this.doors,
        bus: this.bus,
        colliders: this.world.colliders,
        cfg: squadCfg.doorTrap,
        swatPositions: () => this.swatSidePositions(),
        suspectPositions: () => this.suspectPositions(),
        victims: () => this.trapVictims(),
        rooms: map.rooms,
        onSpotted: (_doorId, how) =>
          this.subtitle.show(
            how === 'crack'
              ? t('扉の隙間にワイヤー — ブービートラップだ！', 'Tripwire through the gap — booby trap!')
              : t('扉の裏に爆薬 — ブービートラップだ！', 'Charge rigged on the door — booby trap!'),
            2.4,
          ),
      });
      this.scene.add(this.doorTraps.root);
      swatEntities.attachDoorTraps((doorId) => this.doorTraps?.isRigged(doorId) === true);
      const flashDef = weaponDefs.find((w) => w.id === 'flashbang');
      this.squad = new SquadSystem(
        map.allies,
        squadCfg,
        this.player,
        this.input,
        this.world.colliders,
        map.floor,
        this.world.stairs,
        this.doors,
        swatEntities,
        this.bus,
        this.textures,
        this.weapons,
        { range: flashDef?.range ?? 8, blindSec: flashDef?.throwable?.blindMaxSec ?? 2 },
        map.rooms,
        playerCfg.arrest,
        {
          flashbang: this.flashbang,
          tearGas: this.tearGas,
          intel: scoutIntel,
          traps: this.doorTraps,
          memberLoadouts: swatLoadout.squad,
          allowStealthEntry: swatUnlocks.stealthEntry,
          allowShield: swatUnlocks.shieldMember,
          allowGas: swatUnlocks.teargas,
          allowC2: swatUnlocks.c2Breach,
        },
      );
      this.squad.menu.setFeatureLocks({
        gasLocked: !swatUnlocks.teargas,
        optiwandLocked: !swatUnlocks.optiwand,
        c2Locked: !swatUnlocks.c2Breach,
        stealthLocked: !swatUnlocks.stealthEntry,
      });
      swatEntities.attachSquad(this.squad, squadCfg.presenceBonusPerAlly);
      {
        // 隊員が増えた分、プレイヤーの携行数も比例して増やす（4 人編成が基準）
        const pf = scaleInventory({ flashbang: this.flashbang.remaining, gas: 0 }, map.allies.length).flashbang;
        this.flashbang.setCount(pf);
        this.flashbang.setGasCount(
          swatUnlocks.teargas ? scaleInventory({ flashbang: 0, gas: this.flashbang.remainingGas }, map.allies.length).gas : 0,
        );
      }
      this.scene.add(this.squad.root);
    }
    this.viewModel = new ViewModel(this.textures);
    this.viewModel.resize(this.camera.aspect);
    this.bus.on('shotFired', ({ shooter }) => {
      if (shooter === 'player') this.viewModel.kick();
    });
    this.bus.on('doorBreached', () => this.world.markSunShadowDirty());
    this.bus.on('c2Detonated', () => this.world.markSunShadowDirty());
    this.bus.on('bulletImpact', () => {
      if (this.fortify || this.windowBarricades) this.world.markSunShadowDirty();
    });
    this.equipmentScene.add(
      this.viewModel.root,
      new GFX.HemisphereLight(0xfff0dc, 0x5a6270, 3.0),
    );
    const equipmentLight = new GFX.DirectionalLight(0xfff1d6, 2.6);
    equipmentLight.position.set(-1, 2, 1);
    this.equipmentScene.add(equipmentLight);
    for (const c of this.equipmentScene.children) {
      const l = c as GFX.Light;
      if (l.isLight) this.equipLights.push({ light: l, color: l.color.getHex(), intensity: l.intensity });
    }
    if (!suspect) {
      this.syncNightVisionUnlock();
    }
    this.subtitle = new Subtitle(document.body);
    if (!suspect) {
      // オプティワンド（プレイヤー）・ミラー確認（隊員）で見つけた容疑者・民間人もミニマップに点で表示
      const scoutIntel = this.scoutIntel!;
      scoutIntel.onContact = (c) => {
        const kind = c.kind === 'civilian' ? 'civilian' : c.armed ? 'threat' : 'unarmed';
        this.recordEnemySighting(c.id, c.x, c.y, c.z, kind);
      };
      if (swatUnlocks.optiwand) {
        this.optiwand = new Optiwand({
          player: this.player,
          input: this.input,
          colliders: this.world.colliders,
          cfg: playerCfg.optiwand,
          doorThickness: doorCfg.thickness,
          doors: this.doors,
          entities: this.swatEntities!,
          rooms: map.rooms,
          intel: scoutIntel,
          bus: this.bus,
          subtitle: this.subtitle,
          weapons: this.weapons,
          host: document.body,
          allyFeed: () => this.squad!.getScoutFeed(),
          traps: this.doorTraps,
        });
        // 停電中のワンド映像に向けられた容疑者のライト（旧世代の暗視映像なら白飛び）
        this.optiwand.glareProvider = (eye, dir, cam) => this.flashlights.glareInfo(eye, dir, cam);
      }
      // ワンド映像に映った床も、人の視線と同じく視認済みとしてミニマップを塗りつぶす
      this.squad!.extraCoverageViews = () => this.optiwand?.coverageViews() ?? [];
    }
    this.bus.on('suspectStateChanged', ({ id, from, to }) => {
      const reply =
        from === 'SURRENDER' && to === 'ENGAGE'
          ? t('隙を見せたな！', 'Got an opening!')
          : to === 'HESITATE'
            ? t('待ってくれ……', 'Wait, hold on...')
            : to === 'SURRENDER'
              ? t('わかった、手を上げる！', 'Okay, hands up!')
              : '';
      const actor = this.suspectEntities
        ? this.suspectEntities.accomplices.get(id)
        : this.swatEntities?.suspects.get(id);
      if (!reply || !actor) return;
      const chest = actor.body.chestPos();
      const screen = this.replyProjScratch.set(chest.x, chest.y, chest.z).project(this.camera);
      if (Math.max(Math.abs(screen.x), Math.abs(screen.y), Math.abs(screen.z)) <= 1 &&
          hasLineOfSight(this.world.colliders, this.player.getEyePosition(this.replyEyeScratch), chest)) {
        this.pendingReply = t(`容疑者「${reply}」`, `Suspect: "${reply}"`);
      }
    });
    if (!suspect) {
      const swatEntities = this.swatEntities!;
      this.windowBarricades = new WindowBarricadeGroup({
        windows: map.windows,
        colliders: this.world.colliders as Collider[],
        scene: this.scene,
        bus: this.bus,
        textures: this.textures,
        subtitle: this.subtitle,
        player: this.player,
      });
      this.warningCall = new WarningCall(playerCfg.warning, this.player, this.bus, this.subtitle, this.input);
      this.arrest = new Arrest(playerCfg.arrest, this.player, swatEntities, this.bus, this.interaction);
      if (this.doorTraps) {
        this.doorWork = new PlayerDoorWork({
          player: this.player,
          input: this.input,
          interaction: this.interaction,
          doors: this.doors,
          traps: this.doorTraps,
          entities: swatEntities,
          bus: this.bus,
          subtitle: this.subtitle,
          root: this.scene,
          trap: squadCfg.doorTrap,
          allowC2: swatUnlocks.c2Breach,
        });
      }
      // 報道協定・規制線拡大（mediaCordon）発動時は最初の外周ドアブリーチ/C2 1 回分の警戒度上昇を ×0.5 に半減
      const alertBus = createGameEventBus();
      this.alertBus = alertBus;
      const exteriorDoorIds = new Set(listExteriorEntries(map.rooms, this.doors.doors).map((e) => e.id));
      this.bus.on('flashDetonated', (e) => alertBus.emit('flashDetonated', e));
      this.bus.on('noise', (e) => alertBus.emit('noise', e));
      this.bus.on('gasDetonated', (e) => alertBus.emit('gasDetonated', e));
      this.bus.on('doorTrapDetonated', (e) => alertBus.emit('doorTrapDetonated', e));
      this.bus.on('suspectStateChanged', (e) => alertBus.emit('suspectStateChanged', e));
      this.bus.on('doorBreached', (e) => {
        if (this.mediaCordonActive && exteriorDoorIds.has(e.doorId) && this.mediaCordonExteriorDoorId === null) {
          this.mediaCordonExteriorDoorId = e.doorId;
          this.mediaCordonExteriorTick = this.swatTickCount;
          const al = this.suspectAlert;
          if (al) al.add('breach', al.hearFactor(e.pos) * 0.5);
          return;
        }
        alertBus.emit('doorBreached', e);
      });
      this.bus.on('c2Detonated', (e) => {
        if (
          this.mediaCordonActive &&
          exteriorDoorIds.has(e.doorId) &&
          !this.mediaCordonExteriorC2Consumed &&
          (this.mediaCordonExteriorDoorId === null ||
            (this.mediaCordonExteriorDoorId === e.doorId && this.mediaCordonExteriorTick === this.swatTickCount))
        ) {
          this.mediaCordonExteriorDoorId = e.doorId;
          this.mediaCordonExteriorC2Consumed = true;
          const al = this.suspectAlert;
          if (al) al.add('c2', al.hearFactor(e.pos) * 0.5);
          return;
        }
        alertBus.emit('c2Detonated', e);
      });
      // 容疑者側の警戒度（閃光弾・銃声・ブリーチ等で上がる）と、高警戒時の人質処刑の脅迫
      this.suspectAlert = new SuspectAlert(
        suspectAlertCfg,
        () => swatEntities.suspects.values(),
        alertBus,
        this.negotiationBaseline,
      );
      swatEntities.attachAlert(this.suspectAlert);
      // 建物の規模が大きいほど容疑者は待ち構え、偵察なしの突入は不利になる
      swatEntities.ambushChanceMul = this.stageThreat.ambushChanceMul;
      this.squad!.unscoutedReactionMul = this.stageThreat.unscoutedReactionMul;
      this.squad!.wandHintAvailable = swatUnlocks.optiwand;
      this.hostageThreat = new HostageThreat({
        cfg: suspectAlertCfg,
        alert: this.suspectAlert,
        suspects: () => swatEntities.suspects.values(),
        civilians: () => swatEntities.civilians.values(),
        rooms: map.rooms,
        officers: () => this.swatSidePositions(),
        bus: this.bus,
        say: (text, sec) => this.subtitle.show(text, sec),
        execute: (civilianId, suspectId) => this.executeHostage(civilianId, suspectId),
        tensionHigh: () => this.negotiationInfo.tension >= suspectAlertCfg.execution.tensionMin,
      });
    }
    if (suspect) {
      const suspectEntities = this.suspectEntities!;
      const releaseHostage = (c: { id: string }): void => {
        const h = suspectEntities.hostages.get(c.id);
        if (h && h.evacuate()) this.weapons.removeTarget(h);
      };
      const hostages = (): SuspectModeHostage[] =>
        [...suspectEntities.hostages.values()].filter(
          (c) => c.alive && !c.evacuated && !c.shieldedBy && c.state !== CivilianState.SECURED,
        );
      this.flashbang.setCount(0); // 容疑者は閃光弾・CS ガスを持たない
      this.flashbang.setGasCount(0);
      // 代わりにケミカルライト（3 キーで構えて投げる。停電中でも周囲を照らせる）
      this.flashbang.setChemCount(weaponDefs.find((w) => w.id === 'chemlight')?.magazineSize ?? 0);
      // 容疑者モード: 部隊指揮メニュー（Tab / 右クリック）を無効化
      this.input.orderMenuEnabled = false;
      this.input.onOrderMenu = undefined;
      this.swatTeam = new SwatTeam({
        spawns: swatSpawns,
        count: swatCount,
        player: this.player,
        colliders: this.world.colliders,
        bus: this.bus,
        weapons: this.weapons,
        doors: this.doors,
        bounds: map.floor,
        stairs: this.world.stairs,
        rooms: map.rooms,
        windows: map.windows,
        flashbang: this.flashbang,
        tearGas: this.tearGas,
        flashOverlay: this.flashOverlay,
        subtitle: this.subtitle,
        civilians: () => suspectEntities.hostages.values(),
        textures: this.textures,
        suspects: () => suspectEntities.armedAccompliceTargets(),
        restrainables: () => suspectEntities.restrainTargets(),
        shieldActive: () => this.hostageGrab?.shieldEffective ?? true,
        onPepper: (target) => {
          if (target === 'hostage' && this.hostageGrab?.holding) this.hostageGrab.onHostagePeppered();
          else this.pepper?.hit();
        },
        aimSettle: swatAimSettle,
        hearing: perceptionCfg.swatHearing,
        // 知識の鮮度（perception.json）と、SWAT モードの分隊と同じ携行数・ミラー確認（squad.json）
        intel: perceptionCfg.swatIntel,
        gear: this.squadCfg.inventory,
        mirror: this.squadCfg.mirror,
        standoff: () => this.standoff,
        isPlayerSurrendering: () => this.suspectMission?.isSurrendering ?? false,
        isPlayerSurrendered: () => this.suspectMission?.isSurrendered ?? false,
      });
      suspectEntities.attachSwatTargets(() => this.swatTeam?.livingTargets() ?? []);
      this.scene.add(this.swatTeam.root);
      this.suspectMission = new SuspectMission(
        this.swatTeam,
        this.player,
        suspectEntities,
        this.doors,
        this.input,
        this.subtitle,
        this.bus,
        this.interaction,
        (report, failed) => this.endMission(failed, report),
        // 突入開始の瞬間に、仲間の容疑者へ消耗による士気ペナルティを 1 回だけ適用する
        () => this.applySiegeMorale(),
        () => (this.swatTeam && !this.swatTeam.hasStarted && this.swatProbeStage >= 3 ? this.swatTeam.describeProbeStage3(true) : null),
      );
      const sm = this.suspectMission;
      this.allyDirector = new SuspectAllyDirector({
        suspects: () => suspectEntities.accomplices.values(),
        player: this.player,
        interaction: this.interaction,
        subtitle: this.subtitle,
        bus: this.bus,
        team: this.swatTeam,
        colliders: this.world.colliders,
        showGauge: (label, ratio) => sm.showGauge(label, ratio),
        allyPolicy: suspectLoadoutCfg.allyPolicy,
        footstep: playerCfg,
      });
      sm.attachRally(() => this.allyDirector?.rallySurrendered());
      this.hostageGrab = new HostageGrab(
        this.player,
        suspectEntities,
        this.world.colliders,
        this.subtitle,
        this.weapons,
        this.interaction,
        (label, ratio) => sm.showGauge(label, ratio),
        () => this.doors.aimed(2.6) !== null,
        this.bus,
      );
      this.medkit = new MedkitUse({
        player: this.player,
        input: this.input,
        weapons: this.weapons,
        cfg: playerCfg.medkit,
        isHoldingHostage: () => this.hostageGrab?.holding != null,
        isThrowableEquipped: () => this.flashbang.equipped,
        showGauge: (label, ratio) => sm.showGauge(label, ratio),
        subtitle: this.subtitle,
      });
      if (loadout && loadout.medkits > 0) this.medkit.add(loadout.medkits);
      this.pepper = new PepperEffect(this.player, this.weapons, this.subtitle, this.renderer.domElement);
      this.tearGasEffect = new TearGasEffect(this.player, this.weapons, this.tearGas, this.subtitle, this.bus);
      this.fortify = new Fortify({
        windows: map.windows,
        colliders: this.world.colliders as Collider[],
        scene: this.scene,
        textures: this.textures,
        player: this.player,
        input: this.input,
        interaction: this.interaction,
        doors: this.doors,
        subtitle: this.subtitle,
        bus: this.bus,
        weapons: this.weapons,
        allies: () => suspectEntities.accomplices.values(),
        civilians: () => suspectEntities.hostages.values(),
        entry: swatSpawns[0] ?? { x: 0, y: 0, z: 0 },
        isPrep: () => sm.preparing,
        showGauge: (label, ratio) => sm.showGauge(label, ratio),
        loadout: loadout ?? undefined,
        unlocks: suspectUnlocks.fortify,
        rooms: map.rooms,
        onCivilianKilled: (c) => sm.addEntry(t(`民間人殺害・トラップ (${c.id})`, `Civilian Killed by Trap (${c.id})`), -400),
        trapCfg: squadCfg.doorTrap,
        allyWorkRateMul: () => this.suspectLoadout?.allyWorkRateMul ?? 1,
        addChemlights: (n) => this.flashbang.setChemCount(this.flashbang.remainingChem + n),
        isPowerOut: () => !this.power.on,
      });
      sm.attachFortify(this.fortify);
      suspectEntities.attachDoorTraps((doorId) => this.fortify?.isTrapped(doorId) === true);
      this.swatTeam.attachTraps(this.fortify);
      this.swatTeam.attachBarricades(this.fortify);
      this.fortify.attachReceiver(this.swatTeam);
      const team = this.swatTeam;
      // 交渉が始まる時点で、SWAT が建物の電気をすでに止めているかを一度だけ決める
      // （言語切替で交渉画面を作り直しても引き直さない。突入の瞬間に隠れて止めることはしない）
      if (Math.random() < this.siegeCfg.powerPreCutChance) {
        this.power.setUtility(false, 'negotiation');
        this.siegeFatigue = Math.min(100, this.siegeFatigue + this.siegeCfg.powerCutFatigue);
      }
      this.makeNegotiation = () => this.wrapNegotiation(
        buildSuspectNegotiation({
          hostages,
          releaseHostage,
          addPrep: (sec) => sm.addPrep(sec),
          breakdown: () => sm.breakdown(),
          prepSec: () => sm.prepLeft,
          cfg: this.siegeCfg.negotiation,
          medkitCount: () => this.medkit?.count ?? 0,
          medkitSpec: () => ({ ...playerCfg.medkit }),
          withdrawSwat: () => team.withdraw(),
          allies: () => [...suspectEntities.accomplices.values()],
          swatCount: () => team.total,
          fatigue: () => this.siegeFatigue,
          setFatigue: (v) => {
            this.siegeFatigue = Math.max(0, Math.min(100, v));
          },
          supplyFatigue: () => this.siegeCfg.supplyFatigue,
          siegeHour: () => this.siegeCfg.startHour,
          negotiationStartHour: () => this.siegeCfg.negotiationStartHour,
          fatigueTier: () => fatigueTier(this.siegeFatigue, this.siegeCfg.player.tiers),
          markScouted: () => team.setScouted(true),
          clearScouted: () => team.setScouted(false),
          leakRoomIds: () => {
            const p = this.player.position;
            const r = this.roomAt(p.x, p.y, p.z);
            return r ? [r.id] : [];
          },
          swatPlanHint: () =>
            team.getEntryStyle() === 'stealth'
              ? t('静かに忍び込む構え', 'planning a quiet entry')
              : t('一気に突入する構え', 'planning a dynamic entry'),
          swatIntel: {
            stage1: () => team.describeProbeStage1(),
            stage2: () => team.describeProbeStage2(),
            stage3: () => team.describeProbeStage3(false),
          },
          onProbeStage: (stage) => {
            this.swatProbeStage = stage;
          },
          powerCutFatigue: () => this.siegeCfg.powerCutFatigue,
          unlockedCards: getSuspectUnlocks().negotiationCards,
          power: this.negotiationPower(),
        }),
      );
      this.negotiationPhase = this.makeNegotiation();
    } else {
      const swatEntities = this.swatEntities!;
      const releaseHostage = (c: SwatModeCivilian): void => {
        if (c.evacuate()) this.weapons.removeTarget(c);
      };
      const hostages = (): SwatModeCivilian[] =>
        [...swatEntities.civilians.values()].filter((c) => c.alive && !c.evacuated && !c.shieldedBy && c.state !== CivilianState.SECURED);
      this.makeNegotiation = () => this.wrapNegotiation(
        buildSwatNegotiation({
          cfg: this.siegeCfg.negotiation,
          powerCutFatigue: () => this.siegeCfg.powerCutFatigue,
          roomIdOf: (s: EnemySuspect) => this.roomAt(s.body.px, s.body.footY, s.body.pz)?.id ?? null,
          hostageRoomIdOf: (c) => {
            const civ = swatEntities.civilians.get(c.id);
            return civ ? (this.roomAt(civ.body.px, civ.body.footY, civ.body.pz)?.id ?? null) : null;
          },
          hostageRoomName: (c) => {
            const civ = swatEntities.civilians.get(c.id);
            const raw = civ ? (this.roomAt(civ.body.px, civ.body.footY, civ.body.pz)?.name ?? '不明な区画') : '不明な区画';
            return tRoomName(raw);
          },
          suspects: () => [...swatEntities.suspects.values()],
          hostages,
          releaseHostage,
          executeHostage: (c: SwatModeCivilian) => {
            if (c.damage(9999)) this.weapons.removeTarget(c);
          },
          alertCfg: suspectAlertCfg,
          onOutcome: (info, baseline) => {
            this.negotiationInfo = info;
            this.negotiationBaseline = baseline;
          },
          fatigue: () => this.siegeFatigue,
          setFatigue: (v) => {
            this.siegeFatigue = Math.max(0, Math.min(100, v));
          },
          supplyFatigue: () => this.siegeCfg.supplyFatigue,
          siegeHour: () => this.siegeCfg.startHour,
          negotiationStartHour: () => this.siegeCfg.negotiationStartHour,
          fatigueTier: () => fatigueTier(this.siegeFatigue, this.siegeCfg.player.tiers),
          unlockedCards: getSwatUnlocks().negotiationCards,
          autoCutPower: getSwatUnlocks().autoCutPower,
          power: {
            ...this.negotiationPower(),
            breachBlackout: () => this.breachBlackout,
            setBreachBlackout: (v) => {
              this.breachBlackout = v;
            },
          },
          bug: {
            plant: (s: EnemySuspect) => {
              this.bugRoom = this.roomAt(s.body.px, s.body.footY, s.body.pz);
              return tRoomName(this.bugRoom?.name ?? '不明な区画');
            },
            planted: () => this.bugRoom !== null,
          },
          roomName: (s: EnemySuspect) => {
            const raw =
              map.rooms.find(
                (r) =>
                  Math.abs((r.floorY ?? 0) - s.body.footY) < 0.75 &&
                  Math.abs(s.body.px - r.x) <= r.width / 2 &&
                  Math.abs(s.body.pz - r.z) <= r.depth / 2,
              )?.name ?? '不明な区画';
            return tRoomName(raw);
          },
        }),
      );
      this.negotiationPhase = this.makeNegotiation();
      this.mission = new Mission(
        swatEntities,
        (failed) => this.endMission(failed),
        this.input,
        () => this.player.alive,
        (active) => this.squad?.setPostClearActive(active),
      );
    }
    this.hud = new Hud(
      document.body,
      this.player,
      this.weapons,
      this.input,
      this.camera,
      this.bus,
      this.flashbang,
      this.interaction,
      this.mission ?? undefined,
      suspect ? undefined : (this.squad ?? undefined),
    );
    if (this.medkit) {
      const kit = this.medkit;
      this.hud.medkitProvider = () => kit.count;
    }
    if (suspect) this.wireFatigueSymptoms();
    // 停電・暗視装置・ライトの状態（上部中央。プレイ中だけ表示）
    this.powerChip.style.cssText =
      `position:fixed;top:${suspect ? 98 : 12}px;left:50%;transform:translateX(-50%);z-index:5;pointer-events:none;display:none;` +
      'padding:4px 12px;border-radius:999px;background:rgba(0,0,0,.62);border:1px solid rgba(255,210,77,.5);font:bold 13px/1.4 sans-serif';
    document.body.appendChild(this.powerChip);
    if (this.optiwand) {
      const wand = this.optiwand;
      this.hud.toolLabel = () => wand.toolLabel();
    }
    if (this.suspectAlert) {
      const al = this.suspectAlert;
      const th = this.hostageThreat;
      this.hud.alertProvider = () => ({ value: al.value, tier: al.tier, threat: th?.isActive === true });
    }
    if (!suspect) {
      this.hud.setFeatureLocks({
        stealthLocked: !swatUnlocks.stealthEntry,
        gasLocked: !swatUnlocks.teargas,
        optiwandLocked: !swatUnlocks.optiwand,
      });
    }
    this.minimap = new Minimap(
      document.body,
      map,
      this.player,
      this.doors,
      suspect || !this.squad ? EMPTY_COVERAGE : this.squad.coverage,
      suspect
        ? () => this.suspectMinimapAllies()
        : this.squad
          ? () => this.squad!.getMinimapAllies()
          : undefined,
      suspect
        ? () => this.suspectMinimapEntryWaypoints()
        : this.squad
          ? () => this.squad!.getMinimapWaypoints()
          : undefined,
      suspect ? undefined : () => this.minimapContacts(),
      suspect ? undefined : () => this.minimapPulses(),
      suspect ? () => this.suspectMinimapHostages() : () => this.minimapVisibleEnemies(),
    );
    this.minimap.setVisible(false);
    // 配電盤の位置を両モードのミニマップに表示（落ちていれば赤く点滅）
    if (this.breakerMesh) {
      const at = this.breakerMesh.at;
      this.minimap.breakerProvider = () => ({ x: at.x, z: at.z, floorY: at.room.floorY ?? 0, on: this.power.breaker });
    }

    const seedShareInfo: SeedShareInfo | undefined =
      map.seed !== undefined
        ? { stage: map.id, seed: map.seed, mode, motif: map.motif, limitedPool: run.limitedPool }
        : undefined;
    this.seedShareInfo = seedShareInfo;
    this.replayTitle = map.motif ? tMotifLabel(map.motif, motif?.label ?? map.name) : tStageName(map.id, map.name);
    const tags = [
      ...(this.daily ? [t(`📅 日替わり事件 #${this.daily.number}`, `📅 Daily Incident #${this.daily.number}`)] : []),
      ...(isNightRaid(map) ? [t('🌙 夜間', '🌙 Night')] : []),
    ];

    this.pauseMenu = new PauseMenu(document.body, {
      onResume: () => this.resumeGame(),
      onRetry: () => onRetry(),
      onBackToBriefing: () => onRetry(),
      onBackToTitle,
      onProgressionChange: () => {
        this.syncNightVisionUnlock();
        this.refreshPowerChip();
        if (this.phase === 'briefing') this.relocalizeBriefing();
      },
      seedInfo: seedShareInfo,
    });

    this.makeBriefing = () =>
      new BriefingScreen(document.body, map, {
        onStart: () => this.openNegotiation(),
        // 日替わり事件はマップが決まっているので、間取りの作り直しは出さない
        onRegenerate: this.daily ? undefined : onRegenerate,
        tags,
        mode,
        onBackToTitle,
        onOpenSettings: () => this.pauseMenu.open('settings'),
        seedShareInfo,
        onLoadoutChange: () => this.applyBriefingLoadout(),
        entryPoints: suspect ? undefined : map.entryPoints,
        activeEntryId: map.activeEntryId,
        onSelectEntry: entry.onSelect,
      });
    this.briefingScreen = this.makeBriefing();
    this.briefingScreen.show();
    if (isFirstRun('negotiation')) this.negotiationPhase.showFirstTimeTip(() => markSeen('negotiation'));
    if (!suspect && map.allies.length > 0 && isFirstRun('squad')) {
      this.squadTour = new SquadTour(document.body, () => markSeen('squad'));
    }
    if (this.roe) this.scoreHud = new ScoreHud(this.hud.topRightSlot, this.roe);
    this.resultScreen = new ResultScreen(document.body, this.roe, onRetry, {
      stages,
      currentStageId: map.id,
      // 指定の広さ・新しいシード（モチーフ解放も守るため onRegenerate ではなくステージ指定の再生成を使う）
      onNextMap: (stageId) => onSelectStage(stageId),
      seedShareInfo,
      onBackToTitle,
      mode,
      textures: this.textures,
      playUnlockSound: (first) => this.audio.playUnlockJingle(first),
      playXpTick: (ratio, levelUp) => this.audio.playXpTick(ratio, levelUp),
    });

    this.unsubSettings = subscribeSettings((s, prev) => {
      this.audio.setMasterVolume(s.masterVolume);
      this.audio.setMuted(s.muted);
      if (s.fov !== prev.fov) {
        this.player.setBaseFov(s.fov);
        this.invalidateStaticFrame();
      }
      if (s.aoEnabled !== prev.aoEnabled) {
        this.resolution.reset(undefined, s.aoEnabled);
        this.postfx.setAO(this.resolution.aoActive);
        this.invalidateStaticFrame();
      }
      if (s.shadowsEnabled !== prev.shadowsEnabled) {
        this.renderer.shadowsEnabled = s.shadowsEnabled;
        this.world.markSunShadowDirty();
        this.resolution.reset(undefined, s.aoEnabled);
        this.invalidateStaticFrame();
      }
      if (s.graphicsQuality !== prev.graphicsQuality) {
        this.invalidateStaticFrame();
      }
      if (s.fpsCap !== prev.fpsCap) {
        this.loop.setMaxFps(s.fpsCap);
      }
      if (s.language !== prev.language) {
        // 言語切替でマップを作り直さない。文言を焼き込んだ画面だけ作り直す
        if (this.phase === 'briefing') this.relocalizeBriefing();
        this.hud.refreshLocale();
      }
    });

    this.input.onPointerLockChange = (locked) => {
      if (this.phase === 'playing') {
        if (locked) {
          this.wasLockedDuringPlay = true;
        } else if (this.wasLockedDuringPlay) {
          this.pauseGame();
        }
      } else if (this.phase === 'insertion' && !locked) {
        // Esc や Alt+Tab で固定が外れたら、演出を飛ばして今の「クリックで再開」に任せる
        this.finishInsertion(true);
      }
    };
    window.addEventListener('keydown', this.onGlobalKeyDown);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('resize', this.onResize);
    Object.defineProperty(window, '__cqbDebug', {
      configurable: true,
      get: () => this.getDebugInfo(),
    });
    if (import.meta.env.DEV) {
      // 開発時のみ: 描画せずにシミュレーションを進める（AI 挙動の自動検証用）
      (window as unknown as { __cqbStep?: (sec: number) => void }).__cqbStep = (sec: number) => {
        for (let t = 0; t < sec; t += 1 / 30) this.update(1 / 30);
      };
      (window as unknown as { __cqbApp?: unknown }).__cqbApp = this;
    }

    this.applyShadowFlags(this.scene);
    this.lastSwatChildren = this.swatTeam?.root.children.length ?? 0;
    this.lastFortifyChildren = this.fortify?.root.children.length ?? 0;
    this.lastSquadChildren = this.squad?.root.children.length ?? 0;
    this.world.lights.snap(this.camera.position);
    this.loop = new GameLoop(
      (dt, raw) => {
        // マウスが固定されるまでは時間を進めない（操作できないまま撃たれるのを防ぐ）
        if (this.phase === 'playing' && !this.input.isPointerLocked) {
          this.idleUntilLocked();
          return;
        }
        this.resolution.sample(raw, this.phase === 'playing');
        this.update(dt);
      },
      () => this.render(),
    );
    this.loop.setMaxFps(initialSettings.fpsCap);
    this.loop.start();
  }

  /** ブリーフィング → 突入前交渉 */
  /** ブリーフィング中のロードアウト変更を即座にプレイヤー武器・ベスト・仲間作業倍率へ反映する */
  private applyBriefingLoadout(): void {
    if (this.mode === 'suspect') {
      const lo = getEffectiveSuspectLoadout();
      const def = this.weaponDefs.find((w) => w.id === lo.primaryWeapon);
      if (def) this.weapons.setPrimaryWeapon(def, this.suspectReserveMagazines);
      else this.weapons.selectWeapon(lo.primaryWeapon);
      this.player.equipVest('suspect', lo.vest, true);
      if (this.suspectLoadout) {
        this.suspectLoadout = {
          ...this.suspectLoadout,
          primaryWeapon: lo.primaryWeapon,
          vest: lo.vest,
          allyPolicy: lo.allyPolicy,
          allyWorkRateMul: allyWorkRateForPolicy(lo.allyPolicy),
        };
      }
    } else {
      const lo = getEffectiveSwatLoadout();
      const def = this.weaponDefs.find((w) => w.id === lo.primaryWeapon);
      if (def) this.weapons.setPrimaryWeapon(def);
      else this.weapons.selectWeapon(lo.primaryWeapon);
      this.player.equipVest('swat', lo.vest, true);
    }
  }

  /** ブリーフィング中の言語切替: ブリーフィングと（まだ始まっていない）交渉画面だけを作り直す */
  private relocalizeBriefing(): void {
    this.briefingScreen.dispose();
    this.negotiationPhase.dispose();
    this.negotiationPhase = this.makeNegotiation();
    if (isFirstRun('negotiation')) this.negotiationPhase.showFirstTimeTip(() => markSeen('negotiation'));
    this.briefingScreen = this.makeBriefing();
    this.briefingScreen.show();
  }

  private openNegotiation(): void {
    if (this.phase !== 'briefing') return;
    this.pauseMenu.hide();
    this.phase = 'negotiation';
    this.invalidateStaticFrame();
    this.audio.unlock();
    this.briefingScreen.hide();
    this.negotiationPhase.show();
  }

  /**
   * 籠城の消耗の効果を適用する（startMission で 1 回）。
   * 容疑者モード: プレイヤーと仲間の容疑者の両方に効く（士気は突入開始の瞬間に別途 applySiegeMorale）。
   * SWAT モード: 容疑者 AI だけに効く（拡散・反応時間・士気。プレイヤーは常に消耗 0 扱い）。
   */
  private applySiegeFatigue(): void {
    const v = this.siegeFatigue;
    const ai = aiFatigueEffects(v, this.siegeCfg.ai);
    if (this.mode === 'suspect') {
      this.player.setFatigueEffects(playerFatigueEffects(v, this.siegeCfg.player));
      for (const s of this.suspectEntities?.accomplices.values() ?? []) s.applyFatigue(ai);
    } else {
      for (const s of this.swatEntities?.suspects.values() ?? []) {
        s.applyFatigue(ai);
        s.applyFatigueMorale(ai.moraleDelta);
      }
    }
  }

  /**
   * 容疑者モード: 消耗の症状を HUD・音・字幕につなぐ。
   * 字幕は症状ごとに最初の 1 回だけ説明し、以降は音（息づかい・弾倉の音）だけで知らせる。
   */
  private wireFatigueSymptoms(): void {
    const tiers = this.siegeCfg.player.tiers;
    this.hud.fatigueProvider = () => ({
      value: this.siegeFatigue,
      tier: fatigueTier(this.siegeFatigue, tiers),
      winded: this.player.isWinded,
      breath: this.player.breathLevel,
    });
    const explained = new Set<string>();
    const explainOnce = (key: string, ja: string, en: string): void => {
      if (explained.has(key)) return;
      explained.add(key);
      this.subtitle.show(t(ja, en), 2.6);
    };
    this.player.onFatigueCue = (cue, strength) => {
      if (cue === 'breath') {
        this.audio.playBreath(strength);
      } else if (cue === 'winded') {
        this.audio.playBreath(1);
        explainOnce(
          'winded',
          '息が切れた……。息が整うまで走れない（消耗が高いほど早く切れる）',
          "You're out of breath... You can't run until you catch it (the more worn out, the sooner it happens).",
        );
      } else {
        explainOnce(
          'tremor',
          '手が震えて照準がずれた。消耗が高いほど頻繁に起きる',
          'Your hands shook and your aim drifted. Happens more the more worn out you are.',
        );
      }
    };
    this.weapons.onReloadFumble = () => {
      this.audio.playReload('fumble');
      explainOnce(
        'fumble',
        '手が震えて弾倉を取り落としかけた。装填が遅れる',
        'Your shaking hands nearly dropped the magazine. The reload takes longer.',
      );
    };
  }

  /** 容疑者モードの突入開始の瞬間: 仲間の容疑者へ消耗による士気ペナルティ（1 体 1 回） */
  private applySiegeMorale(): void {
    const { moraleDelta } = aiFatigueEffects(this.siegeFatigue, this.siegeCfg.ai);
    for (const s of this.suspectEntities?.accomplices.values() ?? []) s.applyFatigueMorale(moraleDelta);
  }

  private endPose(): EndPose {
    const eye = this.player.getEyePosition(new GFX.Vector3());
    return { eye: { x: eye.x, y: eye.y, z: eye.z }, yaw: this.player.yawRad, pitch: this.player.pitchRad, fov: getSettings().fov };
  }

  /**
   * 交渉の終わり → 突入の演出 → startMission。演出を流さないときは、すぐ startMission へ進む。
   * ゲームの状態は startMission まで何も動かさないので、演出の有無で開始の状態は変わらない。
   */
  private beginInsertion(): void {
    if (this.phase !== 'negotiation') return;
    this.input.consumeAnyPress(); // 交渉を終えた Enter・クリックを捨てる
    this.insertionKey = insertionKey(this.mode, this.map);
    if (this.mode !== 'swat' || insertionSeen(this.insertionKey) || !getSettings().insertionScene) {
      this.startMission();
      return;
    }
    try {
      const end = this.endPose();
      const rigs = this.world.insertionRigs;
      const solids = this.world.colliders.filter((c) => c.kind !== 'rail' && c.kind !== 'ceiling').map((c) => c.aabb);
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
      const plan = planInsertion(this.map, solids, end, { reducedMotion });
      const truck = plan?.truck;
      if (!plan || (plan.heli && !rigs.heli) || (truck && !rigs.trucks.some((r) => r.vehicleIndex === truck.vehicleIndex))) {
        this.startMission();
        return;
      }
      this.negotiationPhase.hide();
      this.phase = 'insertion';
      this.invalidateStaticFrame();
      if (this.squad) this.squad.root.visible = false;
      this.powerChip.style.display = 'none';
      this.powerChipText = '';
      this.input.allowAutoPointerLock = true;
      this.input.suppressSquadShortcuts = true;
      this.audio.unlock();
      // 固定の要求は操作の直後でないと拒まれるので、演出の後ではなくここで出す
      this.lockPointer();
      this.insertion = new InsertionScene(plan, {
        scene: this.scene,
        camera: this.camera,
        textures: this.textures,
        audio: this.audio,
        host: document.body,
        rigs,
        end,
        startHour: this.siegeCfg.startHour,
        lowQuality: getSettings().graphicsQuality === 'low',
        // 空が暗い施設は、昼の設定でも照明の光の筋を見せる
        night: isNightRaid(this.map) || this.baseFogColor.r + this.baseFogColor.g + this.baseFogColor.b < 0.12,
        shields: this.squad?.allies.map((a) => a.shielded) ?? [],
        uniform: SWAT_UNIFORM_COLOR,
      });
      this.world.lights.snap(plan.anchor);
      this.world.markSunShadowDirty();
    } catch (err) {
      // 演出の失敗で遊べなくしない
      console.error('[insertion]', err);
      this.insertion?.dispose();
      this.insertion = null;
      this.restoreFromInsertion();
      this.startMission();
    }
  }

  private updateInsertion(dt: number): void {
    const scene = this.insertion;
    if (!scene) return;
    let done = false;
    let failed = false;
    try {
      this.world.update(dt, scene.anchor);
      done = scene.update(dt);
      this.audioBridge.updateListener(this.camera);
      this.audio.update(dt);
    } catch (err) {
      console.error('[insertion]', err);
      failed = true;
    }
    // 毎フレーム読む。始まりの短い間の押下は、交渉を終えた操作なので捨てる
    const pressed = this.input.consumeAnyPress() && scene.elapsed > INSERTION.skipGuardSec;
    this.input.consumeWheel();
    this.input.consumeMouseDelta();
    this.input.endFrame();
    if (done || pressed || failed) this.finishInsertion(!failed);
  }

  /** タブが裏に回ると描画が止まり、音だけが残るので、演出を終える */
  private onVisibilityChange = (): void => {
    if (document.hidden) this.finishInsertion(true, 0.1);
  };

  /** 最後まで見た・飛ばした・固定が外れた・裏に回った・失敗した、の共通の出口 */
  private finishInsertion(seen: boolean, fadeSec?: number): void {
    const scene = this.insertion;
    if (!scene) return;
    this.insertion = null;
    scene.dispose(fadeSec);
    if (seen) markInsertionSeen(this.insertionKey);
    this.restoreFromInsertion();
    this.startMission();
  }

  /** 演出のために変えたもの（隊員の表示・指示の抑止・押下・カメラ・明かり）を戻す */
  private restoreFromInsertion(): void {
    if (this.squad) this.squad.root.visible = true;
    this.input.suppressSquadShortcuts = false;
    this.input.flushForHandoff();
    this.player.getEyePosition(this.camera.position);
    this.camera.rotation.set(this.player.pitchRad, this.player.yawRad, 0);
    this.player.setBaseFov(getSettings().fov);
    this.world.lights.snap(this.camera.position);
    this.world.markSunShadowDirty();
    // 操作に移る最初の 1 コマは更新より先に描かれるので、手元の銃を構えの位置に置いておく
    this.viewModel.setStyle(this.weapons.weapon.id, this.weapons.weapon.stance);
    this.viewModel.update(1 / 60, false);
  }

  private startMission(): void {
    if (this.insertion) {
      // 演出の途中で直接呼ばれた: 片付けてから 1 回だけ始める
      this.finishInsertion(true);
      return;
    }
    if (this.phase !== 'briefing' && this.phase !== 'negotiation' && this.phase !== 'insertion') return;
    this.pauseMenu.hide();
    this.phase = 'playing';
    this.invalidateStaticFrame();
    // 演出で先に固定していると、固定の変化の通知はもう来ない
    this.wasLockedDuringPlay = this.input.isPointerLocked;
    this.input.allowAutoPointerLock = true;
    this.hud.setPaused(false);
    this.audio.unlock();
    this.briefingScreen.hide();
    this.negotiationPhase.hide();
    window.addEventListener('beforeunload', this.onBeforeUnload);
    this.minimap.setVisible(true);
    this.suspectMission?.setVisible(true);
    this.fortify?.setVisible(true);
    this.squadTour?.setVisible(true);
    this.applyNegotiationOutcome();
    this.applySiegeFatigue();
    if (this.standoff.holding) {
      this.subtitle.show(
        t(
          '膠着中 — 窓越しに睨み合っている。先に撃つか踏み込めば均衡が崩れる',
          'Standoff — both sides watching through the windows. The first shot or the first step inside breaks it',
        ),
        4.5,
      );
    }
    // 交渉中に外部から電気を止められたまま突入なら、容疑者は暗闇に慣れて最初からライトを点けている
    this.flashlights.adapted = !this.power.utility;
    if (this.mode === 'swat') this.beginSwatMission();
    this.world.settleTruckDoors();
    this.refreshPowerChip();
    if (this.daily) recordDailyStart(this.daily.number);
    this.lockPointer();
  }

  /**
   * マウスを固定する。Esc で外した直後はブラウザに拒まれるので、少し待って 1 回だけやり直す。
   * それでもだめなら画面のクリックを待つ（その間は時間を止める）。
   */
  private lockPointer(retry = true): void {
    window.clearTimeout(this.lockRetry);
    if (this.input.isPointerLocked) return;
    const failed = (): void => {
      if (!retry) return;
      this.lockRetry = window.setTimeout(() => {
        if ((this.phase === 'playing' || this.phase === 'insertion') && !this.input.isPointerLocked) this.lockPointer(false);
      }, LOCK_RETRY_MS);
    };
    try {
      void Promise.resolve(this.renderer.domElement.requestPointerLock()).catch(failed);
    } catch {
      failed();
    }
  }

  private idleUntilLocked(): void {
    this.hud.syncPointerPrompt();
    this.input.consumeWheel();
    this.input.consumeMouseDelta();
    this.input.endFrame();
  }

  private pauseGame(): void {
    if (this.phase !== 'playing') return;
    this.phase = 'paused';
    this.invalidateStaticFrame();
    this.input.allowAutoPointerLock = false;
    this.hud.setPaused(true);
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
    this.pauseMenu.open('pause');
  }

  private resumeGame(): void {
    if (this.phase !== 'paused') return;
    this.pauseMenu.hide();
    this.phase = 'playing';
    this.invalidateStaticFrame();
    this.wasLockedDuringPlay = false;
    this.input.allowAutoPointerLock = true;
    this.hud.setPaused(false);
    this.lockPointer();
  }

  private onGlobalKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    if (e.code === 'Escape') {
      if (this.pauseMenu.isOpen && this.pauseMenu.currentMode === 'settings') {
        e.preventDefault();
        this.pauseMenu.hide();
      } else if (this.phase === 'paused') {
        e.preventDefault();
        this.resumeGame();
      } else if (this.phase === 'playing') {
        e.preventDefault();
        this.pauseGame();
      }
    } else if (e.code === 'KeyP') {
      if (this.phase === 'playing') {
        e.preventDefault();
        this.pauseGame();
      } else if (this.phase === 'paused') {
        e.preventDefault();
        this.resumeGame();
      }
    }
  };

  /** プレイ中の誤操作（Ctrl+W 等）によるタブ閉じ・離脱を確認する */
  private onBeforeUnload = (e: BeforeUnloadEvent): void => {
    if (this.phase !== 'playing' && this.phase !== 'paused') return;
    e.preventDefault();
    e.returnValue = '';
  };

  private endMission(failed = false, report?: ResultReport): void {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    this.replay.stop();
    this.invalidateStaticFrame();
    this.input.allowAutoPointerLock = false;
    this.pauseMenu.hide();
    this.hud.setPaused(false);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    this.briefingScreen.hide();
    this.minimap.setVisible(false);
    this.optiwand?.setEquipped(false);
    this.nightVision?.forceOff();
    this.powerChip.style.display = 'none';
    this.powerChipText = '';
    this.suspectMission?.setVisible(false);
    this.fortify?.setVisible(false);
    // 途中まで見たツアーは既読扱い（毎回出ると煩わしいため）
    this.squadTour?.finish();
    this.squadTour = null;
    if (document.pointerLockElement) document.exitPointerLock();

    let finalReport = report;
    let rankForXp: string = failed ? 'D' : (this.roe?.board.rank ?? 'D');
    let scoreForXp: number = this.roe?.board.total ?? 0;

    if (this.mode === 'suspect' && report && this.swatTeam) {
      let aliveCivs = 0;
      let deadCivs = 0;
      for (const c of this.suspectEntities?.hostages.values() ?? []) {
        if (c.alive) aliveCivs++;
        else deadCivs++;
      }
      const suspectScore = computeSuspectScore({
        victory: !failed,
        swatNeutralized: this.swatTeam.kills,
        totalSwat: this.swatTeam.total,
        survivalSec: this.suspectMission?.elapsedSec ?? 0,
        hostagesUnharmed: aliveCivs,
        totalHostages: this.initialHostageCount,
        hostagesKilled: deadCivs,
        trapHits: this.swatTeam.trapKills,
      });
      rankForXp = suspectScore.rank;
      scoreForXp = suspectScore.total;
      finalReport = {
        ...report,
        scoreText: t(
          `総合スコア ${suspectScore.total} / ${suspectScore.maxPossibleScore}`,
          `Total Score ${suspectScore.total} / ${suspectScore.maxPossibleScore}`,
        ),
        rankText: failed ? `FAILED (${suspectScore.rank})` : `RANK ${suspectScore.rank}`,
      };
    }

    // 記録前の進行度でそのモードの「初クリア」かを判定し、記念にシードを自動保存する
    const isFirstClear = !failed && getProgression()[this.mode].clears === 0;
    const reward = recordMissionResult({
      mode: this.mode,
      cleared: !failed,
      rank: rankForXp,
      score: scoreForXp,
      stageId: this.mapId,
    });
    const memorial =
      isFirstClear && this.seedShareInfo
        ? recordFirstClear(this.seedShareInfo, { rank: String(rankForXp), score: scoreForXp })
        : null;
    const verdict = finalReport?.rankText ?? (failed ? 'FAILED' : `RANK ${rankForXp}`);
    this.resultScreen.show(failed, finalReport, reward, memorial, {
      replay: { data: this.replay, title: this.replayTitle, verdict },
      daily: this.daily
        ? {
            challenge: this.daily,
            record: recordDailyResult(this.daily.number, this.dailyOutcome(!failed, rankForXp, scoreForXp)),
            streak: dailyStreak(),
          }
        : undefined,
    });
  }

  private dailyOutcome(cleared: boolean, rank: string, score: number): DailyOutcome {
    const people = this.swatEntities?.civilians.values() ?? this.suspectEntities?.hostages.values() ?? [];
    let hostagesSafe = 0;
    let hostagesLost = 0;
    for (const c of people) {
      if (c.alive) hostagesSafe++;
      else hostagesLost++;
    }
    let captured = 0;
    let neutralized = this.swatTeam?.kills ?? 0;
    let remaining = this.swatTeam ? this.swatTeam.total - neutralized : 0;
    for (const s of this.swatEntities?.suspects.values() ?? []) {
      if (!s.alive) neutralized++;
      else if (s.state === SuspectState.ARRESTED || s.state === SuspectState.SURRENDER) captured++;
      else remaining++;
    }
    return { cleared, rank, score, timeSec: this.simTime, captured, neutralized, remaining, hostagesSafe, hostagesLost };
  }

  /** リプレイ用: 全員の位置と状態 */
  private replayPoses(): ReplayPose[] {
    const suspect = this.mode === 'suspect';
    const p = this.player.position;
    const out: ReplayPose[] = [
      {
        id: 'player',
        side: suspect ? 'suspect' : 'swat',
        label: t('あなた', 'You'),
        isPlayer: true,
        x: p.x,
        y: p.y,
        z: p.z,
        yawRad: this.player.yawRad,
        state: this.player.alive ? ReplayState.Active : ReplayState.Down,
      },
    ];
    const add = (id: string, side: ReplayPose['side'], label: string, body: { px: number; footY: number; pz: number; yawRad: number }, state: ReplayState): void => {
      out.push({ id, side, label, x: body.px, y: body.footY, z: body.pz, yawRad: body.yawRad, state });
    };
    for (const a of this.squad?.allies ?? []) add(a.id, 'swat', a.name, a.body, a.down ? ReplayState.Down : ReplayState.Active);
    for (const h of this.swatTeam?.hunters ?? []) add(h.id, 'swat', h.callsign, h.body, h.alive ? ReplayState.Active : ReplayState.Down);
    let n = 0;
    for (const s of this.swatEntities?.suspects.values() ?? this.suspectEntities?.accomplices.values() ?? []) {
      n++;
      const state = !s.alive
        ? ReplayState.Down
        : s.state === SuspectState.ARRESTED
          ? ReplayState.Secured
          : s.state === SuspectState.SURRENDER
            ? ReplayState.Yielded
            : ReplayState.Active;
      add(s.id, 'suspect', suspect ? t(`仲間 ${n}`, `Accomplice ${n}`) : t(`容疑者 ${n}`, `Suspect ${n}`), s.body, state);
    }
    n = 0;
    for (const c of this.swatEntities?.civilians.values() ?? this.suspectEntities?.hostages.values() ?? []) {
      n++;
      const state = !c.alive
        ? ReplayState.Down
        : c.evacuated
          ? ReplayState.Gone
          : c.state === CivilianState.SECURED
            ? ReplayState.Secured
            : c.state === CivilianState.COMPLY
              ? ReplayState.Yielded
              : ReplayState.Active;
      add(c.id, 'civilian', t(`人質 ${n}`, `Hostage ${n}`), c.body, state);
    }
    return out;
  }

  private update(dt: number): void {
    if (this.phase === 'insertion') {
      this.updateInsertion(dt);
      return;
    }
    if (this.phase === 'briefing' || this.phase === 'negotiation' || this.phase === 'paused') {
      this.input.consumeWheel();
      this.input.consumeMouseDelta();
      this.input.endFrame();
      return;
    }
    if (this.phase === 'ended') {
      this.audio.update(dt);
      this.subtitle.update(dt);
      this.input.endFrame();
      return;
    }
    this.swatTickCount++;
    this.simTime += dt;
    this.roe?.update(dt);
    if (this.standoff.holding) this.standoff.checkEntry(this.assaultPositions());
    this.updatePowerPromise(dt);
    if (this.suspectSelfAid) this.suspectSelfAid.update(dt, this.selfAidTargets());
    this.medkit?.update(dt); // player / weapons より前（移動の上限と射撃禁止を同フレームで効かせる）
    this.player.update(dt);
    this.audioBridge.updateListener(this.camera);
    this.audio.update(dt);
    this.interaction.update(dt);
    this.doors.update(dt);
    this.world.update(dt, this.camera.position);
    this.muzzleLights.update(dt);
    this.optiwand?.update(dt); // フラッシュバンより先（構え切替・射撃抑止の優先順を保つ）
    this.flashbang.update(dt);
    this.tearGas.update(dt);
    this.weapons.update(dt);
    this.updateDarkness(dt);
    this.swatEntities?.update(dt);
    this.suspectEntities?.update(dt);
    this.suspectAlert?.update(dt);
    this.hostageThreat?.update(dt);
    this.doorTraps?.update(dt);
    if (this.swatTeam) this.swatTeam.update(dt);
    else this.squad?.update(dt);
    this.hostageGrab?.update(dt);
    this.allyDirector?.update(dt);
    this.pepper?.update(dt);
    this.tearGasEffect?.update(dt);
    this.fortify?.update(dt);
    this.windowBarricades?.update(dt);
    this.arrest?.update(dt);
    this.doorWork?.update(dt);
    const wandEquipped = Boolean(this.optiwand?.equipped);
    const viewStyle = wandEquipped
      ? 'optiwand'
      : this.flashbang.equipped
        ? this.flashbang.weapon.id
        : this.weapons.weapon.id;
    this.viewModel.setStyle(viewStyle, wandEquipped || this.flashbang.equipped ? undefined : this.weapons.weapon.stance);
    this.viewModel.root.visible = true;
    const reloadP = wandEquipped || this.flashbang.equipped ? null : this.weapons.reloadProgress;
    const wandState = this.optiwand?.equipped
      ? {
          extend: this.optiwand.extendProgress,
          underDoor: this.optiwand.underDoor,
          panYaw: this.optiwand.panYaw,
          panPitch: this.optiwand.panPitch,
        }
      : null;
    const pressedId = this.interaction.pressedProviderId;
    if (pressedId === 'door' || pressedId === 'doorWork' || pressedId === 'suspectDoor') {
      this.viewModel.triggerInteractPulse('doorTap');
    }
    if (this.doors.kickJustStarted) {
      this.viewModel.triggerDoorKick(DOOR_KICK_DURATION_SEC);
    }
    const interactKind = wandEquipped ? null : this.resolveInteractAnim();
    this.viewModel.update(dt, this.player.isMoving, reloadP, this.weapons.reloadFromEmpty, wandState, interactKind);
    this.playReloadCues(reloadP);
    this.syncDynamicShadows();
    this.warningCall?.update(dt);
    this.subtitle.update(dt);
    this.hud.update(dt);
    if (this.pendingReply) {
      this.subtitle.show(this.pendingReply, 1.8);
      this.pendingReply = '';
    }
    this.minimap.update(dt);
    this.replay.update(dt);
    this.mission?.update(dt);
    this.suspectMission?.update(dt);
    if (this.squadTour) {
      this.squadTour.update(dt, this.input.wasPressed('quickOrder') && !this.input.isOrderMenuOpen);
      if (this.squadTour.done) this.squadTour = null;
    }
    this.input.endFrame();
  }

  /** 現在のインタラクト操作に対応する一人称ハンドアニメーション種別を返す。 */
  private resolveInteractAnim(): InteractAnimKind | null {
    if (this.medkit?.using) return 'heal';
    if (this.suspectMission?.isSurrendering) return 'surrender';
    const dw = this.doorWork?.activeWork;
    if (dw === 'c2' || dw === 'disarm') return 'trap';
    if (dw === 'lockpick') return 'lock';
    const hold = this.interaction.activeHold;
    if (!hold) return null;
    if (hold.providerId === 'barricade') return 'barricade';
    if (
      hold.providerId === 'arrest' ||
      hold.providerId === 'secureCivilian' ||
      hold.providerId === 'evidence' ||
      hold.providerId === 'freeAlly' ||
      hold.providerId === 'hostageGrab'
    ) {
      return 'restrain';
    }
    if (hold.providerId === 'suspectDoor' && hold.sec >= 0.2) {
      return this.fortify?.wantsTrap() ? 'trap' : 'lock';
    }
    return null;
  }

  /** リロード進捗の節目で機械音を鳴らす。 */
  private playReloadCues(p: number | null): void {
    const prev = this.lastReloadP;
    this.lastReloadP = p ?? -1;
    if (p === null) return;
    const crossed = (at: number): boolean => prev < at && p >= at;
    if (this.viewModel.hasMagazine) {
      if (crossed(0.2)) this.audio.playReload('out');
      if (crossed(0.66)) this.audio.playReload('in');
      if (this.weapons.reloadFromEmpty && crossed(0.78)) this.audio.playReload('rack');
    } else if (crossed(0.3) || crossed(0.7)) {
      this.audio.playReload('click');
    }
  }

  /** 増援・C2・バリケードなど動的に追加されたルート配下のみ、子要素数が増えたときだけ影フラグを適用する。 */
  private syncDynamicShadows(): void {
    if (this.swatTeam) {
      const n = this.swatTeam.root.children.length;
      if (n !== this.lastSwatChildren) {
        if (n > this.lastSwatChildren) this.applyShadowFlags(this.swatTeam.root);
        this.lastSwatChildren = n;
      }
    }
    if (this.fortify) {
      const n = this.fortify.root.children.length;
      if (n !== this.lastFortifyChildren) {
        if (n > this.lastFortifyChildren) this.applyShadowFlags(this.fortify.root);
        this.lastFortifyChildren = n;
      }
    }
    if (this.squad) {
      const squadN = this.squad.root.children.length;
      if (squadN !== this.lastSquadChildren) {
        if (squadN > this.lastSquadChildren) this.applyShadowFlags(this.squad.root);
        this.lastSquadChildren = squadN;
      }
    }
  }

  /** 不透明メッシュに影の投影/受けを設定する（noShadow 指定メッシュは投影せず受けのみ）。 */
  private applyShadowFlags(root: GFX.Object3D = this.scene): void {
    root.traverse((o) => {
      const m = o as GFX.Mesh;
      if (!m.isMesh || m.userData.shadowSet) return;
      if (m.userData.noShadow) {
        m.castShadow = false;
        m.receiveShadow = true;
        m.userData.shadowSet = true;
        return;
      }
      m.userData.shadowSet = true;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      const opaque = mats.every((x) => !x.transparent && !(x instanceof GFX.MeshBasicMaterial));
      m.receiveShadow = opaque;
      m.castShadow = opaque;
    });
  }

  private invalidateStaticFrame(): void {
    this.staticFrameRendered = false;
  }

  private render(): void {
    if (this.phase === 'insertion') {
      this.staticFrameRendered = false;
      this.postfx.render();
      return;
    }
    const playing = this.phase === 'playing';
    if (!playing) {
      if (this.staticFrameRendered) return;
      this.staticFrameRendered = true;
    } else {
      this.staticFrameRendered = false;
    }
    const inWorld = playing || this.phase === 'paused';
    if (!inWorld) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    this.postfx.render();
    this.renderer.render(this.equipmentScene, this.viewModel.camera, { overlay: true });
    this.optiwand?.render(this.renderer, this.scene);
  }

  /**
   * SWAT モードの突入開始: 交渉の結果から容疑者の警戒度ベースラインを確定し、ドアのブービートラップを仕掛ける。
   * 一度だけ実行する（再開では呼ばれない）。
   */
  private swatMissionBegun = false;

  /** 交渉画面を作る（シナリオの結果 outcome を覚えておき、突入準備の開始時に反映する） */
  private wrapNegotiation(scenario: ReturnType<typeof buildSwatNegotiation> | ReturnType<typeof buildSuspectNegotiation>): NegotiationPhase {
    this.negotiationOutcome = () => scenario.outcome();
    return new NegotiationPhase(document.body, scenario, () => this.beginInsertion(), {
      tick: (step, positive) => this.audio.playNegotiationTick(step, positive),
      resolve: (result) => this.audio.playNegotiationResolve(result),
    });
  }

  /**
   * 交渉の結果をワールドへ反映する（startMission で 1 回）。
   * どちらのモードでも同じ NegotiationOutcome を NegotiationWorld 経由で同じルールで流し込み、
   * モードの違いは「SWAT 側 / 容疑者側」が誰かという窓口の中だけに閉じる。
   */
  private applyNegotiationOutcome(): void {
    if (this.negotiationApplied || !this.negotiationOutcome) return;
    this.negotiationApplied = true;
    const outcome = this.negotiationOutcome();
    applyOutcomeToWorld(outcome, this.negotiationWorld());
    if (this.mode === 'suspect' && outcome.broken) {
      this.swatTeam?.setEntryStyleOverride('dynamic');
    }
  }

  private negotiationWorld(): NegotiationWorld {
    const suspect = this.mode === 'suspect';
    return {
      power: this.power,
      setFatigue: (v) => {
        this.siegeFatigue = v;
      },
      ensureReleased: (id) => {
        const c = this.suspectEntities ? this.suspectEntities.hostages.get(id) : this.swatEntities?.civilians.get(id);
        if (c && c.alive && !c.evacuated && c.evacuate()) this.weapons.removeTarget(c);
      },
      leakIntel: (roomIds) => {
        if (suspect) {
          this.swatTeam?.seedIntelRooms(roomIds);
          return;
        }
        // SWAT モード: 漏れた部屋を偵察済みにし、そこにいる犯人をミニマップに出す
        const now = this.simTime;
        for (const id of roomIds) {
          this.scoutIntel?.markScouted(id, 'player');
          const room = this.rooms.find((r) => r.id === id);
          if (!room) continue;
          for (const s of this.swatEntities?.suspects.values() ?? []) {
            if (!s.alive || this.roomAt(s.body.px, s.body.footY, s.body.pz) !== room) continue;
            this.scoutIntel?.reportContact(id, {
              id: s.id,
              kind: 'suspect',
              armed: s.state !== SuspectState.SURRENDER,
              x: s.body.px,
              y: s.body.footY,
              z: s.body.pz,
              time: now,
            });
          }
        }
      },
      giveSuspectMedkits: (n) => {
        if (suspect) {
          this.medkit?.add(n);
          return;
        }
        this.addSuspectSelfAidKits(n);
      },
      addFortifySlots: (n) => {
        if (!suspect) this.extraDoorTraps += n;
      },
      addPrepBonus: (sec) => {
        if (suspect) return;
        this.prepBonusSec += sec;
        this.extraDoorLocks = Math.floor(this.prepBonusSec / this.siegeCfg.negotiation.prepSecPerLock);
      },
      setBreachBlackout: (v) => {
        this.breachBlackout = v;
      },
      applyMediaCordon: () => {
        if (suspect) return;
        this.mediaCordonActive = true;
        this.negotiationBaseline = Math.max(0, this.negotiationBaseline - 10);
        this.suspectAlert?.setBaseline(this.negotiationBaseline);
        if (this.squad) {
          this.squad.unscoutedReactionMul = this.stageThreat.unscoutedReactionMul * 0.75;
        }
      },
      applyMediaAppeal: () => {
        if (suspect) this.swatTeam?.setMediaScrutiny(true);
      },
      revealHostageRooms: (roomIds) => {
        if (suspect) return;
        const now = this.simTime;
        for (const id of roomIds) {
          this.scoutIntel?.markScouted(id, 'player');
          const room = this.rooms.find((r) => r.id === id);
          if (!room) continue;
          for (const c of this.swatEntities?.civilians.values() ?? []) {
            if (!c.alive || c.evacuated || this.roomAt(c.body.px, c.body.footY, c.body.pz) !== room) continue;
            this.scoutIntel?.reportContact(id, {
              id: c.id,
              kind: 'civilian',
              armed: false,
              x: c.body.px,
              y: c.body.footY,
              z: c.body.pz,
              time: now,
            });
          }
        }
      },
      delayHostageThreat: (sec) => {
        if (!suspect) this.hostageThreat?.setInitialDelay(sec);
      },
    };
  }

  private addSuspectSelfAidKits(n: number): void {
    if (n <= 0) return;
    if (!this.suspectSelfAid) {
      const sa = this.siegeCfg.negotiation.suspectSelfAid;
      this.suspectSelfAid = new SuspectSelfAid({ heal: this.playerMedkitHeal, belowHp: sa.belowHp, quietSec: sa.quietSec });
    }
    this.suspectSelfAid.add(n);
  }

  private *selfAidTargets(): Generator<{ id: string; alive: boolean; hp: number; incapacitated: boolean }> {
    for (const s of this.swatEntities?.suspects.values() ?? []) {
      yield {
        id: s.id,
        alive: s.alive,
        get hp() {
          return s.hp;
        },
        set hp(v: number) {
          s.hp = v;
        },
        incapacitated: s.state === SuspectState.SURRENDER || s.state === SuspectState.ARRESTED,
      };
    }
  }

  /**
   * 交渉で勝ち取った電源の約束（突入開始から N 秒、SWAT 側は電源を落とせない）の時計と、
   * 容疑者モードの敵 SWAT の電源遮断（約束が無ければ突入と同時、約束があれば期限切れのとき）。
   */
  private updatePowerPromise(dt: number): void {
    if (this.mode === 'suspect' && this.swatTeam?.hasStarted && !this.powerLockClockStarted) {
      this.power.startSwatLockClock();
      this.powerLockClockStarted = true;
    }
    if (!this.powerLockClockStarted) return;
    const expired = this.power.tick(dt);
    if (this.mode !== 'suspect') {
      if (expired) this.subtitle.show(t('交渉の約束の時間が過ぎた。配電盤を操作できる', 'The negotiated promise has expired. You can use the breaker now.'), 2.4);
      return;
    }
    if (!this.suspectBreachPowerDone) {
      this.suspectBreachPowerDone = true;
      if (this.breachBlackout && this.power.utility) this.power.setUtility(false, 'breach');
      return;
    }
    if (expired && this.power.utility && Math.random() < this.siegeCfg.negotiation.swatBreachCutChance) {
      this.subtitle.show(t('約束の時間が過ぎた——SWAT が電気を止めにかかる！', 'The promise ran out — SWAT is cutting the power!'), 2.4);
      this.power.setUtility(false, 'breach');
    }
  }

  /** 交渉から電源を操作する窓口（外部の供給だけ。配電盤は現地で操作する） */
  private negotiationPower(): NegotiationPowerCtl {
    return {
      isOn: () => this.power.on,
      utilityOn: () => this.power.utility,
      cutUtility: () => this.power.setUtility(false, 'negotiation'),
      restoreUtility: () => this.power.setUtility(true, 'restore'),
      panelRoom: () => this.panelRoomName,
    };
  }

  private roomAt(x: number, y: number, z: number): RoomDef | null {
    return (
      this.rooms.find(
        (r) =>
          Math.abs((r.floorY ?? 0) - y) < 0.75 && Math.abs(x - r.x) <= r.width / 2 && Math.abs(z - r.z) <= r.depth / 2,
      ) ?? null
    );
  }

  /** 電源が切り替わった: 照明・環境光・配電盤のランプ・HUD を合わせ、プレイ中なら字幕で知らせる */
  private onPowerChange(c: PowerChange): void {
    const playing = this.phase === 'playing';
    this.replay.power(c.on);
    this.world.setPower(c.on, !playing);
    this.scene.environmentIntensity = c.on ? 0.35 : 0.008;
    if (this.scene.fog instanceof GFX.Fog) {
      this.scene.fog.color.copy(this.baseFogColor);
      if (!c.on) this.scene.fog.color.multiplyScalar(0.12);
    }
    this.breakerMesh?.setOn(this.power.breaker);
    this.refreshPowerChip();
    if (!playing) return;
    if (!c.on) {
      const who =
        c.cause === 'breach'
          ? t('SWAT が突入と同時に電源を落とした！', 'SWAT killed the power as they breached!')
          : c.by === 'suspect' && this.mode === 'swat'
            ? t('バチン——照明が落ちた。容疑者がブレーカーを落とした！', 'Clunk — the lights died. A suspect hit the breaker!')
            : t('停電した。', 'The power is out.');
      const hint =
        this.mode === 'swat'
          ? !this.nightVision
            ? this.flashlights.playerLightOn
              ? ''
              : t(' V でライト', ' Press V for your flashlight')
            : this.nightVision.active || this.flashlights.playerLightOn
              ? ''
              : t(' N で暗視装置 / V でライト', ' Press N for NVG / V for flashlight')
          : this.flashlights.playerLightOn
            ? ''
            : t(' V でライト', ' Press V for your flashlight');
      this.subtitle.show(`${who}${hint}`, 3);
    } else {
      this.subtitle.show(t('電気が戻った。', 'The power is back on.'), 2);
    }
  }

  /** 暗視装置の世代（最初から旧世代 Gen1、gadget:nvg 解放で Gen3） */
  private nvgGeneration(): NvgGeneration {
    return nvgGenerationFor(getSwatUnlocks().nvg);
  }

  private syncNightVisionUnlock(): void {
    if (this.mode !== 'swat') return;
    const gen = this.nvgGeneration();
    if (!this.nightVision) {
      this.nightVision = new NightVision({
        postfx: this.postfx,
        scene: this.scene,
        camera: this.camera,
        host: document.body,
        equipmentLights: this.equipLights,
        generation: gen,
        config: this.nvgCfg,
        toggleSound: (on) => this.audio.playNvgToggle(on),
      });
    } else {
      this.nightVision.setGeneration(gen);
    }
  }

  /** パワーチップ等に出す暗視装置の表記 */
  private nvgLabel(): string {
    return this.nightVision?.generation === 'gen3' ? t('暗視', 'NVG') : t('暗視(Gen1)', 'NVG(Gen1)');
  }

  private refreshPowerChip(): void {
    const dark = !this.power.on;
    let text: string;
    if (this.mode === 'swat') {
      const fl = this.flashlights.playerLightOn ? 'ON' : 'OFF';
      if (!this.nightVision) {
        text = dark
          ? t(`🌑 停電中 ・ V ライト ${fl}`, `🌑 POWER OUT · V Light ${fl}`)
          : this.flashlights.playerLightOn
            ? t(`💡 通電中 ・ V ライト ${fl}`, `💡 POWER ON · V Light ${fl}`)
            : '';
      } else {
        const nv = this.nightVision.active ? 'ON' : 'OFF';
        const nl = this.nvgLabel();
        text = dark
          ? t(`🌑 停電中 ・ N ${nl} ${nv} ・ V ライト ${fl}`, `🌑 POWER OUT · N ${nl} ${nv} · V Light ${fl}`)
          : this.nightVision.active || this.flashlights.playerLightOn
            ? t(`💡 通電中 ・ N ${nl} ${nv} ・ V ライト ${fl}`, `💡 POWER ON · N ${nl} ${nv} · V Light ${fl}`)
            : '';
      }
    } else {
      const fl = this.flashlights.playerLightOn ? 'ON' : 'OFF';
      text = dark
        ? t(`🌑 停電中 ・ V ライト ${fl}`, `🌑 POWER OUT · V Flashlight ${fl}`)
        : this.flashlights.playerLightOn
          ? t(`💡 通電中 ・ V ライト ${fl}`, `💡 POWER ON · V Flashlight ${fl}`)
          : '';
    }
    if (text && this.panelRoomName && dark && this.power.utility) {
      text += t(` ・ 配電盤: ${this.panelRoomName}`, ` · Breaker: ${this.panelRoomName}`);
    }
    if (text === this.powerChipText) return;
    this.powerChipText = text;
    this.powerChip.textContent = text;
    this.powerChip.style.display = text ? 'block' : 'none';
    this.powerChip.style.color = dark ? '#ffd24d' : '#c7d6e6';
  }

  /**
   * 停電まわりの毎フレーム処理（容疑者の知覚より先）。
   * ライトと暗視装置の切替、暗視装置の白飛び、SWAT AI の暗視視野、プレイヤーのライトによる目眩まし、
   * 容疑者 AI の配電盤操作、盗聴器の傍受。
   */
  private updateDarkness(dt: number): void {
    const dark = !this.power.on;
    this.flashlights.dark = dark;
    if (this.input.wasPressed('flashlight')) {
      this.flashlights.togglePlayer();
      this.audio.playReload('click');
      this.refreshPowerChip();
    }
    if (this.mode === 'swat' && this.input.wasPressed('nightVision')) {
      if (this.nightVision) {
        this.nightVision.toggle();
        this.refreshPowerChip();
      }
    }
    // 分隊はプレイヤーに合わせる: ライトならライト、暗視装置なら暗視装置
    this.flashlights.allyMode = allyDarkModeFor(this.flashlights.playerLightOn, this.nightVision?.active === true);
    this.flashlights.update(dt);
    const eye = this.player.getEyePosition(this.replyEyeScratch);
    const dir = this.camera.getWorldDirection(this.camDirScratch);
    if (this.nightVision) {
      let glare: number | GlareInfo =
        this.nightVision.level > 0 && dark ? this.flashlights.glareInfo(eye, dir, this.camera) : 0;
      // 旧世代管はオートゲートが無いので、自分のライトの至近の照り返しでも白飛びする
      if (this.nightVision.generation === 'gen1' && this.nightVision.level > 0 && dark && this.flashlights.playerLightOn) {
        const nvc = this.nightVision.config;
        const bounce = selfLightBounce(raycastColliders(this.world.colliders, eye, dir, nvc.selfBounceRange), nvc);
        const gi = typeof glare === 'number' ? { intensity: glare, uvX: 0.5, uvY: 0.5 } : glare;
        if (bounce > gi.intensity) glare = { intensity: bounce, uvX: 0.5, uvY: 0.45 };
      }
      this.nightVision.update(dt, dark, glare);
      // SWAT のレーザーは赤外線: Gen3 暗視装置を装着しているときだけ見える
      if (irLaserVisibleFor(this.nightVision)) this.camera.layers.enable(IR_LASER_LAYER);
      else this.camera.layers.disable(IR_LASER_LAYER);
      // ガス雲は自発光なので、暗視の増幅で白い壁にならないよう装着度とゲインに合わせて絞る
      const nvc = this.nightVision.config;
      this.tearGas.setNightVisionView(this.nightVision.level, this.nightVision.effectiveGain, nvc.gasHaze, nvc.gasOpacity);
      if (dark && this.flashlights.playerLightOn) {
        for (const e of this.equipLights) {
          e.light.intensity = Math.max(e.light.intensity, e.intensity * 0.6);
        }
      }
    } else {
      // 停電中の手元はしっかり暗い（ライトを点ければ少し見える）
      const k = dark ? (this.flashlights.playerLightOn ? 0.6 : 0.08) : 1;
      for (const e of this.equipLights) e.light.intensity = e.intensity * k;
    }
    // 停電中のオプティワンド映像はプレイヤーの暗視装置と同じ世代の暗視画面
    this.optiwand?.setNightMode(dark ? this.nvgCfg[this.nvgGeneration()] : null);
    if (this.swatTeam) {
      // ケミカルライトの光の中に立つと、ライトを点けているのと同じく SWAT の暗視装置に見つかりやすい
      const chemLit = dark && this.flashbang.chemLitAt(eye);
      this.swatTeam.setDarkness(dark, this.flashlights.playerLightOn || chemLit);
      this.dazzleSayCd = Math.max(0, this.dazzleSayCd - dt);
      for (const [id, cd] of this.dazzleCd) this.dazzleCd.set(id, cd - dt);
      if (dark && this.flashlights.playerLightOn) {
        for (const h of this.swatTeam.hunters) {
          if (!h.alive || h.blindLeft > 0 || (this.dazzleCd.get(h.id) ?? 0) > 0) continue;
          const chest = h.body.chestPos();
          const head = { x: chest.x, y: chest.y + 0.35, z: chest.z };
          const f = this.flashlights.playerBeamOn(eye, dir, head);
          if (f < 0.25) continue;
          // 隊員がこちらを向いているとき（暗視装置の対物レンズに光が入る）だけ眩む
          const fx = -Math.sin(h.body.yawRad);
          const fz = -Math.cos(h.body.yawRad);
          const tx = eye.x - head.x;
          const tz = eye.z - head.z;
          const tl = Math.hypot(tx, tz) || 1;
          if ((fx * tx + fz * tz) / tl < 0.4) continue;
          h.onFlashed(0.35 + f * 0.45);
          this.dazzleCd.set(h.id, 5);
          if (this.dazzleSayCd <= 0) {
            this.dazzleSayCd = 6;
            this.subtitle.show(t('SWAT「眩しい——ライトだ！」', 'SWAT: "Bright light — autogating!"'), 1.8);
          }
        }
      }
    }
    // SWAT モード: 警戒した容疑者が配電盤の近くにいれば、ブレーカーを落として暗闇に持ち込む
    if (this.mode === 'swat' && this.breakerMesh && this.power.breaker && !this.aiBreakerDone && this.suspectAlert) {
      const at = this.breakerMesh.frontPoint(0.6);
      const floorY = this.breakerMesh.at.room.floorY ?? 0;
      const near =
        this.suspectAlert.tier >= 2 &&
        [...(this.swatEntities?.suspects.values() ?? [])].some(
          (s) =>
            s.alive &&
            (s.state === SuspectState.BARRICADED || s.state === SuspectState.ALERT) &&
            Math.abs(s.body.footY - floorY) < 1 &&
            Math.hypot(s.body.px - at.x, s.body.pz - at.z) < 4.5,
        );
      this.aiBreakerSec = near ? this.aiBreakerSec + dt : 0;
      if (this.aiBreakerSec >= 2.5) {
        this.aiBreakerDone = true;
        this.power.setBreaker(false, 'suspect');
        this.bus.emit('noise', { pos: { x: at.x, y: this.breakerMesh.at.y, z: at.z }, radius: 7, kind: 'door', source: 'suspect' });
      }
    }
    // 盗聴器: その部屋にいる容疑者はミニマップに映り続ける
    if (this.bugRoom) {
      const r = this.bugRoom;
      for (const s of this.swatEntities?.suspects.values() ?? []) {
        if (!s.alive || s.state === SuspectState.ARRESTED) continue;
        if (this.roomAt(s.body.px, s.body.footY, s.body.pz) !== r) continue;
        const kind = s.state === SuspectState.SURRENDER ? 'unarmed' : 'threat';
        this.recordEnemySighting(s.id, s.body.px, s.body.footY, s.body.pz, kind);
      }
    }
  }
  private beginSwatMission(): void {
    if (this.swatMissionBegun || !this.suspectAlert || !this.doorTraps) return;
    this.swatMissionBegun = true;
    this.suspectAlert.setBaseline(this.negotiationBaseline);
    this.power.startSwatLockClock();
    this.powerLockClockStarted = true;
    if (this.breachBlackout && this.power.utility && this.power.swatCanCut) {
      // 突入プラン: 突入と同時に停電。容疑者は不意を突かれる（ライト無しで始まる）が、異変には気付く
      this.power.setUtility(false, 'breach');
      this.suspectAlert.add('breach', 0.8);
    }
    const nCfg = this.siegeCfg.negotiation;
    if (this.swatEntities) {
      const rawPrepAdd = Math.min(nCfg.prepAmbushMaxAdd, this.prepBonusSec * nCfg.prepAmbushPerSec);
      const prepAdd = this.mediaCordonActive ? Math.max(0, rawPrepAdd * 0.8) : rawPrepAdd;
      this.swatEntities.ambushChanceMul = this.stageThreat.ambushChanceMul * (1 + prepAdd);

      if (this.prepBonusSec >= nCfg.prepAmmoAtSec) {
        for (const s of this.swatEntities.suspects.values()) {
          if (s.alive) s.applyPrepTier('ammo');
        }
      }
      if (this.prepBonusSec >= nCfg.prepWeaponModAtSec) {
        for (const s of this.swatEntities.suspects.values()) {
          if (s.alive) s.applyPrepTier('weapon');
        }
      }
      if (this.prepBonusSec >= nCfg.prepSupplyAtSec) {
        this.addSuspectSelfAidKits(1);
      }
    }
    const windowCount = Math.min(3, Math.floor(this.prepBonusSec / nCfg.prepSecPerWindow));
    if (windowCount > 0 && this.windowBarricades) {
      const priorityPoints: Vec3[] = [];
      for (const s of this.swatEntities?.suspects.values() ?? []) {
        if (s.alive) priorityPoints.push({ x: s.body.px, y: s.body.footY, z: s.body.pz });
      }
      for (const c of this.swatEntities?.civilians.values() ?? []) {
        if (c.alive && !c.evacuated) priorityPoints.push({ x: c.body.px, y: c.body.footY, z: c.body.pz });
      }
      if (this.windowBarricades.boardUp(windowCount, priorityPoints) > 0) {
        this.world.markSunShadowDirty();
      }
    }
    const p = this.player.position;
    if (this.extraDoorLocks > 0) {
      this.lockExtraDoors(this.extraDoorLocks, p);
    }
    const reinforceCount = Math.min(2, Math.floor(this.prepBonusSec / nCfg.prepSecPerReinforce));
    if (reinforceCount > 0) {
      this.reinforceInteriorLockedDoors(reinforceCount, p);
    }
    // 交渉が長引いた分、犯人は罠を増やしている
    // 大きい建物ほど仕掛ける扉の候補が多い（規模の追加枠も警戒度・基礎確率で抽選）
    const n = rigCount(this.squadCfg.doorTrap, this.negotiationBaseline, Math.random, this.stageThreat.trapBonus) + this.extraDoorTraps;
    this.doorTraps.rig(n, { x: p.x, y: p.y, z: p.z });
  }

  /** 交渉が長引いた分、外周ドアとプレイヤー開始位置近傍を除く室内ドアを追加施錠する。 */
  private lockExtraDoors(count: number, start: Vec3): void {
    const exteriorIds = new Set(listExteriorEntries(this.rooms, this.doors.doors).map((e) => e.id));
    const minDist = this.squadCfg.doorTrap.minStartDist;
    const cand = this.doors.doors.filter((d) => {
      if (d.locked || d.angle > 1 || d.targetAngle > 1) return false;
      if (exteriorIds.has(d.id)) return false;
      return Math.hypot(d.centerX - start.x, d.centerZ - start.z) >= minDist || Math.abs(d.sillY - start.y) > 1.2;
    });
    for (let i = 0; i < count && cand.length > 0; i++) {
      const idx = Math.min(cand.length - 1, Math.floor(Math.random() * cand.length));
      const door = cand.splice(idx, 1)[0]!;
      door.locked = true;
    }
  }

  /** 交渉準備が進んだ分、外周ドアを除く室内施錠ドアに補強（閂）を施す（最大 count 枚）。 */
  private reinforceInteriorLockedDoors(count: number, start: Vec3): void {
    const exteriorIds = new Set(listExteriorEntries(this.rooms, this.doors.doors).map((e) => e.id));
    const minDist = this.squadCfg.doorTrap.minStartDist;
    const lockedInterior = this.doors.doors.filter(
      (d) => d.locked && !d.reinforced && d.angle <= 1 && d.targetAngle <= 1 && !exteriorIds.has(d.id),
    );
    const far = lockedInterior.filter(
      (d) => Math.hypot(d.centerX - start.x, d.centerZ - start.z) >= minDist || Math.abs(d.sillY - start.y) > 1.2,
    );
    const near = lockedInterior.filter((d) => !far.includes(d));
    let reinforcedAny = false;
    let left = count;
    while (left > 0 && far.length > 0) {
      const idx = Math.min(far.length - 1, Math.floor(Math.random() * far.length));
      far.splice(idx, 1)[0]!.setReinforced(true);
      reinforcedAny = true;
      left--;
    }
    while (left > 0 && near.length > 0) {
      const idx = Math.min(near.length - 1, Math.floor(Math.random() * near.length));
      near.splice(idx, 1)[0]!.setReinforced(true);
      reinforcedAny = true;
      left--;
    }
    if (reinforcedAny) this.applyShadowFlags(this.doors.root);
  }

  /** SWAT 側（プレイヤー + 生存隊員）の位置。ドアトラップの起爆判定・人質救出の到達判定に使う。 */
  private *swatSidePositions(): Generator<{ x: number; z: number; footY: number }> {
    const p = this.player.position;
    if (this.player.alive) yield { x: p.x, z: p.z, footY: p.y };
    for (const a of this.squad?.allies ?? []) {
      if (!a.down) yield { x: a.body.px, z: a.body.pz, footY: a.body.footY };
    }
  }

  /** 突入側（SWAT モード: プレイヤー + 隊員、容疑者モード: 敵 SWAT）の位置。膠着の突入判定に使う */
  private *assaultPositions(): Generator<{ x: number; z: number; footY: number }> {
    if (!this.swatTeam) {
      yield* this.swatSidePositions();
      return;
    }
    for (const h of this.swatTeam.livingTargets()) yield { x: h.px, z: h.pz, footY: h.footY };
  }

  private standoffBrokenText(reason: StandoffBreakReason): string {
    const suspect = this.mode === 'suspect';
    switch (reason) {
      case 'gunfire':
        return t('銃声 — 膠着が破れた', 'Shots fired — the standoff is broken');
      case 'entry':
        return suspect
          ? t('SWAT が建物に踏み込んできた！', 'SWAT is inside the building!')
          : t('建物内に進入 — 膠着は終わった', 'Entry made — the standoff is over');
      case 'trap':
        return t('爆発 — 膠着が破れた', 'Explosion — the standoff is broken');
      default:
        return suspect
          ? t('突入が始まった！', 'The assault has begun!')
          : t('突入開始 — 膠着は終わった', 'Assault underway — the standoff is over');
    }
  }

  private *suspectPositions(): Generator<{ x: number; z: number; footY: number }> {
    for (const s of this.swatEntities?.suspects.values() ?? []) {
      if (s.alive) yield { x: s.body.px, z: s.body.pz, footY: s.body.footY };
    }
  }

  /** ブービートラップの爆風を受ける者（プレイヤー・隊員・民間人・容疑者）。 */
  private *trapVictims(): Generator<BlastVictim> {
    if (this.player.alive) {
      yield {
        chest: () => {
          const e = this.player.getEyePosition(this.replyEyeScratch);
          return { x: e.x, y: e.y - 0.4, z: e.z };
        },
        hurt: (dmg, from) => {
          const hp = this.player.takeDamage(dmg);
          this.bus.emit('playerHit', { shooter: 'trap', damage: dmg, from, hp });
          this.player.addViewKick(0.06, (Math.random() - 0.5) * 0.08);
          this.subtitle.show(t('ブービートラップの爆風を受けた！', 'Caught in a booby trap blast!'), 1.8);
        },
      };
    }
    if (this.squad) yield* this.squad.trapVictims();
    for (const c of this.swatEntities?.civilians.values() ?? []) {
      if (!c.alive || c.evacuated) continue;
      yield {
        chest: () => {
          const ch = c.body.chestPos();
          return { x: ch.x, y: ch.y, z: ch.z };
        },
        hurt: (dmg) => {
          if (c.damage(dmg)) this.weapons.removeTarget(c);
        },
      };
    }
    for (const s of this.swatEntities?.suspects.values() ?? []) {
      if (!s.alive) continue;
      yield {
        chest: () => {
          const ch = s.body.chestPos();
          return { x: ch.x, y: ch.y, z: ch.z };
        },
        hurt: (dmg, from) => {
          if (s.takeHit(dmg, from)) this.weapons.removeTarget(s);
        },
      };
    }
  }

  /** 人質処刑（容疑者が人質を撃つ）。銃声を鳴らす。スコアは通常の人質死亡と同じ（保護加点を失う）。 */
  private executeHostage(civilianId: string, suspectId: string): void {
    const civ = this.swatEntities?.civilians.get(civilianId);
    const s = this.swatEntities?.suspects.get(suspectId);
    if (!civ) return;
    const chest = civ.body.chestPos();
    const pos: Vec3 = { x: chest.x, y: chest.y, z: chest.z };
    if (civ.damage(9999)) this.weapons.removeTarget(civ);
    this.bus.emit('shotFired', { shooter: suspectId, pos });
    this.bus.emit('noise', { pos, radius: 45, kind: 'gunshot', source: 'suspect' });
    s?.body.showMuzzleFlash(0.08);
  }

  /** ミニマップ用: 人質処刑の脅迫中に人質の位置で脈打つ警告 */
  private minimapPulses(): { x: number; y: number; z: number; progress: number }[] {
    const p = this.hostageThreat?.pulse();
    return p ? [p] : [];
  }

  /** ミニマップの敵赤点: 発見から一定時間で消える（最後の確認位置に残り、徐々に薄くなる） */
  private recordEnemySighting(
    id: string,
    x: number,
    y: number,
    z: number,
    kind: 'threat' | 'civilian' | 'unarmed' = 'threat',
  ): void {
    const now = this.simTime;
    const rec = this.enemySightings.get(id);
    if (rec) {
      rec.x = x;
      rec.y = y;
      rec.z = z;
      rec.t = now;
      rec.kind = kind;
    } else {
      this.enemySightings.set(id, { x, y, z, t: now, kind });
    }
  }

  /** プレイヤーの視界（40m 以内・画面内・視線が通る）か隊員の視線に点が入っているか */
  private sightedByTeam(point: Vec3, eye: Vec3): boolean {
    if (
      Math.hypot(point.x - eye.x, point.z - eye.z) <= 40 &&
      this.player.inCameraView(point) &&
      hasLineOfSight(this.world.colliders, eye, point)
    ) {
      return true;
    }
    return this.squad?.allySeesPoint(point) ?? false;
  }

  /**
   * ミニマップ用: プレイヤー・隊員の視界、オプティワンド（自分・隊員のドア下偵察）の映像に映った
   * 容疑者（赤）・投降者（灰）・民間人/人質（黄）を点で表示する。
   * 見えている間は現在位置を追従し、見失うと最後の確認位置で保持後にフェードする（民間人は薄く残す）。
   */
  /** 容疑者モード: 味方容疑者（緑。死亡・投降・拘束は灰）の位置をミニマップに出す */
  private suspectMinimapAllies(): FloorPlanAllyState[] {
    const out: FloorPlanAllyState[] = [];
    const ents = this.suspectEntities;
    if (!ents) return out;
    let n = 0;
    for (const s of ents.accomplices.values()) {
      n++;
      out.push({
        name: String(n),
        x: s.body.px,
        z: s.body.pz,
        y: s.body.footY,
        yawRad: s.body.yawRad,
        down: !s.alive || s.state === SuspectState.SURRENDER || s.state === SuspectState.ARRESTED,
      });
    }
    return out;
  }

  /** 容疑者モード: 人質・民間人（黄）の位置をミニマップに出す。脱出・死亡した人質は出さない */
  private suspectMinimapHostages(): { x: number; y: number; z: number; kind: 'civilian' }[] {
    const out: { x: number; y: number; z: number; kind: 'civilian' }[] = [];
    for (const h of this.suspectEntities?.hostages.values() ?? []) {
      if (!h.alive || h.evacuated) continue;
      out.push({ x: h.body.px, y: h.body.footY, z: h.body.pz, kind: 'civilian' });
    }
    return out;
  }

  /** 容疑者モード: 「探りを入れる」3 段階目達成後、SWAT の予測突入口をミニマップに表示する（突入完了前まで） */
  private suspectMinimapEntryWaypoints(): FloorPlanWaypoint[] {
    const team = this.swatTeam;
    if (!team || this.swatProbeStage < 3 || team.entryPhase === 'entered') return [];
    return team.predictEntryPortals().map((e) => ({
      x: e.doorX,
      z: e.doorZ,
      y: e.sillY,
      color: '#ff6b6b',
      label: t(`突入口 (${e.cells.join('/')})`, `Entry (${e.cells.join('/')})`),
    }));
  }

  private minimapVisibleEnemies(): { x: number; y: number; z: number; alpha: number; kind: 'threat' | 'civilian' | 'unarmed' }[] {
    const eye = this.player.getEyePosition(this.minimapEyeScratch);
    const wandSeen = new Set<string>();
    if (this.optiwand) for (const c of this.optiwand.visibleContacts()) wandSeen.add(c.id);
    for (const s of this.swatEntities?.suspects.values() ?? []) {
      if (!s.alive || s.state === SuspectState.ARRESTED) {
        this.enemySightings.delete(s.id);
        continue;
      }
      const chest = s.body.chestPos();
      if (wandSeen.has(s.id) || this.sightedByTeam(chest, eye)) {
        const kind = s.state === SuspectState.SURRENDER ? 'unarmed' : 'threat';
        this.recordEnemySighting(s.id, s.body.px, s.body.footY, s.body.pz, kind);
      }
    }
    for (const c of this.swatEntities?.civilians.values() ?? []) {
      if (!c.alive || c.evacuated) {
        this.enemySightings.delete(c.id);
        continue;
      }
      const chest = c.body.chestPos();
      if (wandSeen.has(c.id) || this.sightedByTeam(chest, eye)) {
        this.recordEnemySighting(c.id, c.body.px, c.body.footY, c.body.pz, 'civilian');
      }
    }
    const now = this.simTime;
    const out: { x: number; y: number; z: number; alpha: number; kind: 'threat' | 'civilian' | 'unarmed' }[] = [];
    for (const [id, rec] of this.enemySightings) {
      const age = now - rec.t;
      // 民間人・人質はほとんど動かないので、見失っても最後の確認位置に薄く残す
      if (rec.kind === 'civilian') {
        const alpha = age <= ENEMY_DOT_HOLD_SEC ? 1 : Math.max(CIVILIAN_DOT_MIN_ALPHA, 1 - (age - ENEMY_DOT_HOLD_SEC) / ENEMY_DOT_FADE_SEC);
        out.push({ x: rec.x, y: rec.y, z: rec.z, alpha, kind: rec.kind });
        continue;
      }
      if (age >= ENEMY_DOT_HOLD_SEC + ENEMY_DOT_FADE_SEC) {
        this.enemySightings.delete(id);
        continue;
      }
      const alpha = age <= ENEMY_DOT_HOLD_SEC ? 1 : 1 - (age - ENEMY_DOT_HOLD_SEC) / ENEMY_DOT_FADE_SEC;
      out.push({ x: rec.x, y: rec.y, z: rec.z, alpha, kind: rec.kind });
    }
    return out;
  }

  /** ミニマップ用: 偵察で確認した接触（武装容疑者・民間人・非武装） */
  private minimapContacts(): { x: number; y: number; z: number; kind: 'threat' | 'civilian' | 'unarmed' }[] {
    const out: { x: number; y: number; z: number; kind: 'threat' | 'civilian' | 'unarmed' }[] = [];
    for (const c of this.scoutIntel?.all() ?? []) {
      // 視認した人物は minimapVisibleEnemies の点で表示する。ここは点が消えた後の民間人の記録だけ
      if (c.kind !== 'civilian' || this.enemySightings.has(c.id)) continue;
      out.push({ x: c.x, y: c.y, z: c.z, kind: 'civilian' });
    }
    return out;
  }

  private onResize = (): void => {
    const dpr = window.devicePixelRatio || 1;
    if (Math.abs(dpr - this.lastDpr) > 0.01) {
      this.lastDpr = dpr;
      this.resolution.reset(undefined, getSettings().aoEnabled);
    }
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.viewModel.resize(this.camera.aspect);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.invalidateStaticFrame();
  };

  getDebugInfo(): {
    mapId: string;
    mode: GameMode;
    phase: AppPhase;
    swat?: { id: string; state: string; hp: number; x: number; z: number; y: number }[];
    memory: { geometries: number; textures: number };
    programs: number;
  } {
    return {
      mapId: this.mapId,
      mode: this.mode,
      phase: this.phase,
      swat: this.swatTeam?.hunters.map((h) => ({ id: h.id, state: h.state, hp: h.hp, x: h.body.px, z: h.body.pz, y: h.body.footY })),
      memory: {
        geometries: this.renderer.stats.geometries,
        textures: this.renderer.stats.textures,
      },
      programs: this.renderer.stats.programs,
    };
  }

  destroy(): void {
    delete (window as unknown as { __cqbDebug?: unknown }).__cqbDebug;
    delete (window as unknown as { __cqbStep?: unknown }).__cqbStep;
    delete (window as unknown as { __cqbApp?: unknown }).__cqbApp;
    this.loop.destroy();
    this.insertion?.dispose();
    this.insertion = null;
    window.clearTimeout(this.lockRetry);
    this.replay.dispose();
    this.muzzleLights.dispose();
    this.nightVision?.dispose();
    this.flashlights.dispose();
    this.breaker?.dispose();
    this.breakerMesh?.dispose();
    this.powerChip.remove();
    this.unsubSettings();
    window.removeEventListener('keydown', this.onGlobalKeyDown);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.pauseMenu.dispose();
    this.briefingScreen.dispose();
    this.squadTour?.dispose();
    this.minimap.dispose();
    this.resultScreen.dispose();
    this.scoreHud?.dispose();
    this.mission?.dispose();
    this.suspectMission?.dispose();
    this.allyDirector?.dispose();
    this.swatTeam?.dispose();
    this.roe?.dispose();
    this.standoff.dispose();
    this.hostageGrab?.dispose();
    this.fortify?.dispose();
    this.windowBarricades?.dispose();
    this.suspectAlert?.dispose();
    this.doorTraps?.dispose();
    this.pepper?.dispose();
    this.tearGasEffect?.dispose();
    this.tearGas.dispose();
    this.negotiationPhase.dispose();
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    this.hud.dispose();
    this.optiwand?.dispose();
    this.flashbang.dispose();
    this.flashOverlay.dispose();
    this.squad?.dispose();
    this.viewModel.dispose();
    this.swatEntities?.dispose();
    this.suspectEntities?.dispose();
    this.arrest?.dispose();
    this.doorWork?.dispose();
    this.warningCall?.dispose();
    this.subtitle.dispose();
    this.weapons.dispose();
    this.doors.dispose();
    this.interaction.dispose();
    this.player.dispose();
    this.input.dispose();
    this.audioBridge.dispose();
    this.audio.stopAll();
    this.alertBus?.clear();
    this.bus.clear();
    window.removeEventListener('resize', this.onResize);
    this.world.dispose();
    this.scene.environment = null;
    disposeObject(this.equipmentScene);
    disposeObject(this.scene);
    this.postfx.dispose();
    this.renderer.releaseScene(this.scene);
    this.renderer.releaseScene(this.equipmentScene);
  }
}

