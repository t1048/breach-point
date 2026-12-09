import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  _resetProgressionCacheForTest,
  calculateMissionXp,
  getAllowedMotifsForStage,
  getEffectiveSuspectLoadout,
  getEffectiveSwatLoadout,
  getNextUnlockPreview,
  getProgression,
  getStageUnlockLevel,
  getSuspectUnlocks,
  getSwatUnlocks,
  isStageUnlocked,
  isSuspectModeUnlocked,
  isUnlockAll,
  LEVEL_XP_THRESHOLDS,
  levelForXp,
  LV1_SMALL_MOTIFS,
  MAX_PROGRESSION_LEVEL,
  UNLOCK_ROADMAP,
  unlockLevel,
  PROGRESSION_STORAGE_KEY,
  recordMissionResult,
  resetProgression,
  setUnlockAll,
  subscribeProgression,
  SWAT_AUTO_CUT_POWER_LEVEL,
  updateSquadMemberLoadout,
  updateSuspectLoadout,
  updateSwatLoadout,
  xpProgressInLevel,
} from '../../src/rules/Progression';
import {
  calcSurvivalBonus,
  calcSuspectRank,
  computeSuspectScore,
  SUSPECT_SCORE_POINTS,
  SuspectScoreBoard,
} from '../../src/rules/SuspectScore';

function installMockStorage(search = ''): Map<string, string> {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => {
      store.clear();
    },
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
  };
  (globalThis as unknown as { window?: unknown }).window = {
    localStorage: mockLocalStorage,
    location: { origin: 'https://t1048.github.io', pathname: '/breach-point/', search },
  };
  return store;
}

/** 指定モードを「指定レベルに到達した直後」の XP に設定する（他モードはそのまま）。 */
function setLevel(mode: 'swat' | 'suspect', level: number): void {
  const xp = LEVEL_XP_THRESHOLDS[level - 1]!;
  const cur = JSON.parse(JSON.stringify(getProgression()));
  cur[mode].xp = xp;
  (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage.setItem(
    PROGRESSION_STORAGE_KEY,
    JSON.stringify(cur),
  );
  _resetProgressionCacheForTest();
  expect(getProgression()[mode].level).toBe(level);
}

describe('Progression (SWAT & Suspect independent Lv.1-12)', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = installMockStorage();
    _resetProgressionCacheForTest();
  });

  afterEach(() => {
    _resetProgressionCacheForTest();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('starts at Lv.1 for both modes and persists XP/level independently to localStorage', () => {
    const initial = getProgression();
    expect(initial.swat.level).toBe(1);
    expect(initial.swat.xp).toBe(0);
    expect(initial.suspect.level).toBe(1);
    expect(initial.suspect.xp).toBe(0);
    expect(initial.unlockAll).toBe(false);
    expect(isSuspectModeUnlocked()).toBe(false);

    // 1st SWAT clear (D rank = 100 + 10 = 110 XP -> reaches Lv.2 at 100 XP)
    const r1 = recordMissionResult({ mode: 'swat', cleared: true, rank: 'D', score: 120, stageId: 'random_small' });
    expect(r1.xpGained).toBe(110);
    expect(r1.prevLevel).toBe(1);
    expect(r1.newLevel).toBe(2);
    expect(r1.leveledUp).toBe(true);
    expect(r1.unlockedItems.some((u) => u.id === 'mode:suspect')).toBe(true);

    // SWAT leveled up, Suspect remains Lv.1 / 0 XP, but Suspect mode is now unlocked
    expect(getProgression().swat.level).toBe(2);
    expect(getProgression().suspect.level).toBe(1);
    expect(getProgression().suspect.xp).toBe(0);
    expect(isSuspectModeUnlocked()).toBe(true);

    // Reload from localStorage cache-free
    _resetProgressionCacheForTest();
    const reloaded = getProgression();
    expect(store.has(PROGRESSION_STORAGE_KEY)).toBe(true);
    expect(reloaded.swat.xp).toBe(110);
    expect(reloaded.swat.level).toBe(2);
    expect(reloaded.swat.clears).toBe(1);
    expect(reloaded.swat.bestRank).toBe('D');
    expect(reloaded.suspect.level).toBe(1);
  });

  it('accumulates XP across clears and failures up to the max level, one level per mission', () => {
    expect(levelForXp(0)).toBe(1);
    for (let i = 1; i < LEVEL_XP_THRESHOLDS.length; i++) {
      expect(levelForXp(LEVEL_XP_THRESHOLDS[i]!)).toBe(i + 1);
      expect(levelForXp(LEVEL_XP_THRESHOLDS[i]! - 1)).toBe(i);
    }
    expect(levelForXp(999_999)).toBe(MAX_PROGRESSION_LEVEL);

    // Failure gives participation XP + capped score bonus
    expect(calculateMissionXp({ mode: 'swat', cleared: false, rank: 'D', score: 0 })).toBe(25);
    expect(calculateMissionXp({ mode: 'swat', cleared: false, rank: 'D', score: 250 })).toBe(35);
    expect(calculateMissionXp({ mode: 'swat', cleared: false, rank: 'D', score: 5000 })).toBe(45);

    // Clear with S rank on large map: 100 + 80 + 60 = 240 XP
    expect(calculateMissionXp({ mode: 'suspect', cleared: true, rank: 'S', score: 400, stageId: 'random_embassy' })).toBe(240);

    // A single mission never grants more than one level (excess XP is dropped)
    recordMissionResult({ mode: 'suspect', cleared: false, rank: 'D', score: 5000 }); // 45
    recordMissionResult({ mode: 'suspect', cleared: false, rank: 'D', score: 5000 }); // 90
    const first = recordMissionResult({ mode: 'suspect', cleared: true, rank: 'S', score: 300, stageId: 'random_embassy' });
    expect(first.newLevel).toBe(2);
    expect(first.newXp).toBe(LEVEL_XP_THRESHOLDS[2] - 1);
    expect(first.xpGained).toBe(LEVEL_XP_THRESHOLDS[2] - 1 - 90); // 240 raw -> capped

    let guard = 0;
    let prevLevel = getProgression().suspect.level;
    while (getProgression().suspect.level < MAX_PROGRESSION_LEVEL && guard++ < 200) {
      const r = recordMissionResult({ mode: 'suspect', cleared: true, rank: 'S', score: 300, stageId: 'random_embassy' });
      expect(r.newLevel - r.prevLevel).toBeLessThanOrEqual(1);
      expect(r.newLevel).toBeGreaterThanOrEqual(prevLevel);
      prevLevel = r.newLevel;
    }
    // Pacing: even with S-rank large-map clears it takes a while to max out
    expect(guard).toBeGreaterThanOrEqual(12);
    expect(getProgression().suspect.level).toBe(MAX_PROGRESSION_LEVEL);
    expect(getProgression().suspect.bestRank).toBe('S');
    expect(getProgression().swat.level).toBe(1);

    const atMax = recordMissionResult({ mode: 'suspect', cleared: true, rank: 'A', score: 300 });
    expect(atMax.nextLevelXp).toBeNull();
    expect(atMax.xpGained).toBe(155); // no cap at max level

    const progBar = xpProgressInLevel(getProgression().suspect.xp);
    expect(progBar.isMax).toBe(true);
    expect(progBar.ratio).toBe(1);
    expect(getNextUnlockPreview('suspect')).toEqual([]);
  });

  it('roadmap unlocks at most two items per level and every entry has a description', () => {
    for (const mode of ['swat', 'suspect'] as const) {
      for (let lv = 2; lv <= MAX_PROGRESSION_LEVEL; lv++) {
        const n = UNLOCK_ROADMAP.filter((e) => e.mode === mode && e.level === lv).length;
        expect(n, `${mode} Lv.${lv}`).toBeGreaterThanOrEqual(1);
        expect(n, `${mode} Lv.${lv}`).toBeLessThanOrEqual(2);
      }
    }
    for (const e of UNLOCK_ROADMAP) {
      expect(e.level).toBeGreaterThanOrEqual(2);
      expect(e.level).toBeLessThanOrEqual(MAX_PROGRESSION_LEVEL);
      expect(e.descJa.length).toBeGreaterThan(0);
      expect(e.descEn.length).toBeGreaterThan(0);
    }
    // Shield member requires squad loadout customization to be selectable
    expect(unlockLevel('swat', 'squad:shield')).toBeGreaterThanOrEqual(unlockLevel('swat', 'squad:loadout'));
  });

  it('supports unlockAll toggle, URL flag, subscribers, and resetProgression()', () => {
    let notifications = 0;
    const unsub = subscribeProgression(() => {
      notifications++;
    });

    recordMissionResult({ mode: 'swat', cleared: true, rank: 'A', score: 200 });
    expect(notifications).toBe(1);
    expect(isUnlockAll()).toBe(false);

    setUnlockAll(true);
    expect(notifications).toBe(2);
    expect(isUnlockAll()).toBe(true);
    expect(isSuspectModeUnlocked()).toBe(true);
    expect(isStageUnlocked('swat', 'random_embassy')).toBe(true);
    expect(getSwatUnlocks().weapons.shotgun).toBe(true);
    expect(getSwatUnlocks().nvg).toBe(true);
    expect(getSuspectUnlocks().fortify.archOneWayBarricade).toBe(true);

    // Reset clears XP, levels, loadouts, and unlockAll
    resetProgression();
    expect(notifications).toBe(3);
    const afterReset = getProgression();
    expect(afterReset.unlockAll).toBe(false);
    expect(afterReset.swat.xp).toBe(0);
    expect(afterReset.swat.level).toBe(1);
    expect(afterReset.suspect.xp).toBe(0);
    expect(afterReset.suspect.level).toBe(1);
    expect(isSuspectModeUnlocked()).toBe(false);

    unsub();

    // Tolerates corrupted JSON in localStorage
    store.set(PROGRESSION_STORAGE_KEY, '{invalid-json');
    _resetProgressionCacheForTest();
    expect(getProgression().swat.level).toBe(1);
  });
});

describe('Map size, motif, weapon, vest, squad, negotiation, and fortify unlock gates', () => {
  beforeEach(() => {
    installMockStorage();
    _resetProgressionCacheForTest();
  });

  afterEach(() => {
    _resetProgressionCacheForTest();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('gates map sizes and small-map motifs by mode level', () => {
    expect(getStageUnlockLevel('random_small')).toBe(1);
    const houseLv = getStageUnlockLevel('random_house');
    const embassyLv = getStageUnlockLevel('random_embassy');
    expect(houseLv).toBeGreaterThan(2);
    expect(embassyLv).toBe(MAX_PROGRESSION_LEVEL);

    // Lv.1 SWAT: only random_small, restricted to residence & japanese_house
    expect(isStageUnlocked('swat', 'random_small')).toBe(true);
    expect(isStageUnlocked('swat', 'random_house')).toBe(false);
    expect(isStageUnlocked('swat', 'random_embassy')).toBe(false);
    expect(getAllowedMotifsForStage('swat', 'random_small')).toEqual(LV1_SMALL_MOTIFS);

    // Lv.2 SWAT (first clear): all small motifs unlocked, medium still locked
    recordMissionResult({ mode: 'swat', cleared: true, rank: 'D', score: 100 });
    expect(getProgression().swat.level).toBe(2);
    expect(getAllowedMotifsForStage('swat', 'random_small')).toBeUndefined();
    expect(isStageUnlocked('swat', 'random_house')).toBe(false);

    setLevel('swat', houseLv - 1);
    expect(isStageUnlocked('swat', 'random_house')).toBe(false);
    setLevel('swat', houseLv);
    expect(isStageUnlocked('swat', 'random_house')).toBe(true);
    expect(isStageUnlocked('swat', 'random_embassy')).toBe(false);
    expect(isStageUnlocked('suspect', 'random_house')).toBe(false);

    setLevel('swat', embassyLv);
    expect(isStageUnlocked('swat', 'random_embassy')).toBe(true);
  });

  it('lets auto-negotiation cut the power from SWAT Lv.3, without announcing it', () => {
    expect(SWAT_AUTO_CUT_POWER_LEVEL).toBe(3);
    expect(getSwatUnlocks().autoCutPower).toBe(false);
    setLevel('swat', 2);
    expect(getSwatUnlocks().autoCutPower).toBe(false);
    setLevel('swat', 3);
    expect(getSwatUnlocks().autoCutPower).toBe(true);
    // 告知しない: 解放ロードマップ（レベルアップ通知・解放一覧）には載せない
    expect(UNLOCK_ROADMAP.some((e) => e.mode === 'swat' && /auto|cut_power/i.test(e.id))).toBe(false);
  });

  it('gates SWAT weapons, vests, stealth entry, gadgets, squad loadouts, and negotiation cards', () => {
    // Lv.1
    let u = getSwatUnlocks();
    expect(u.weapons).toEqual({ rifle: true, smg: false, suppressed_rifle: false, shotgun: false });
    expect(u.vests).toEqual({ light: false, standard: true, heavy: false });
    expect(u.stealthEntry).toBe(false);
    expect(u.teargas).toBe(false);
    expect(u.optiwand).toBe(false);
    expect(u.nvg).toBe(false);
    expect(u.c2Breach).toBe(false);
    expect(u.shieldMember).toBe(false);
    expect(u.squadLoadoutCustom).toBe(false);
    expect(u.squadGadgetCustom).toBe(false);
    expect(u.negotiationCards).toEqual({
      trust: true,
      comfort_items: true,
      proof_of_life: false,
      release_hostage: true,
      persuade_surrender: true,
      bug: false,
      intel: false,
      ultimatum: false,
      media_cordon: false,
    });

    // Attempt to equip locked gear at Lv.1 -> effective loadout clamps to safe Lv.1 defaults
    updateSwatLoadout({ primaryWeapon: 'shotgun', vest: 'heavy' });
    updateSquadMemberLoadout(0, { weapon: 'shield', vest: 'heavy', flashbangs: 3, gas: 2 });
    let eff = getEffectiveSwatLoadout();
    expect(eff.primaryWeapon).toBe('rifle');
    expect(eff.vest).toBe('standard');
    expect(eff.squad[0]).toEqual({ weapon: 'rifle', vest: 'standard', flashbangs: 1, gas: 0 });

    // Lv.2 (first clear) only opens Suspect mode + motifs; gear stays locked
    const r2 = recordMissionResult({ mode: 'swat', cleared: true, rank: 'D', score: 100 });
    expect(r2.unlockedItems.map((i) => i.id).sort()).toEqual(['mode:suspect', 'motifs:small_all']);
    u = getSwatUnlocks();
    expect(u.weapons.smg).toBe(false);
    expect(u.optiwand).toBe(false);

    // Each gate flips exactly at its roadmap level
    const gates: [string, (x: ReturnType<typeof getSwatUnlocks>) => boolean][] = [
      ['weapon:smg', (x) => x.weapons.smg],
      ['gadget:optiwand', (x) => x.optiwand],
      ['vest:light', (x) => x.vests.light],
      ['gadget:teargas', (x) => x.teargas],
      ['neg:intel', (x) => x.negotiationCards.intel],
      ['neg:intel', (x) => x.negotiationCards.bug],
      ['weapon:suppressed_rifle', (x) => x.weapons.suppressed_rifle],
      ['entry:stealth', (x) => x.stealthEntry],
      ['gadget:nvg', (x) => x.nvg],
      ['neg:proof_of_life', (x) => x.negotiationCards.proof_of_life],
      ['breach:c2', (x) => x.c2Breach],
      ['neg:ultimatum', (x) => x.negotiationCards.ultimatum],
      ['squad:loadout', (x) => x.squadLoadoutCustom],
      ['squad:shield', (x) => x.shieldMember],
      ['weapon:shotgun', (x) => x.weapons.shotgun],
      ['neg:media', (x) => x.negotiationCards.media_cordon],
      ['vest:heavy', (x) => x.vests.heavy],
      ['squad:gadgets', (x) => x.squadGadgetCustom],
    ];
    for (const [id, get] of gates) {
      const lv = unlockLevel('swat', id);
      setLevel('swat', lv - 1);
      expect(get(getSwatUnlocks()), `${id} before Lv.${lv}`).toBe(false);
      setLevel('swat', lv);
      expect(get(getSwatUnlocks()), `${id} at Lv.${lv}`).toBe(true);
    }

    // Shield & custom gear available but heavy / gadget custom still locked
    setLevel('swat', unlockLevel('swat', 'squad:shield'));
    eff = getEffectiveSwatLoadout();
    expect(eff.squad[0].weapon).toBe('shield');
    expect(eff.squad[0].vest).toBe('standard');
    expect(eff.squad[0].flashbangs).toBe(1);
    expect(eff.squad[0].gas).toBe(1);

    setLevel('swat', MAX_PROGRESSION_LEVEL);
    eff = getEffectiveSwatLoadout();
    expect(eff.primaryWeapon).toBe('shotgun');
    expect(eff.vest).toBe('heavy');
    expect(eff.squad[0]).toEqual({ weapon: 'shield', vest: 'heavy', flashbangs: 3, gas: 2 });
  });

  it('gates Suspect weapons, vests, ally policy, fortify options, and negotiation cards', () => {
    // Lv.1
    let u = getSuspectUnlocks();
    expect(u.weapons).toEqual({
      machine_pistol: true,
      suspect_smg: false,
      suspect_shotgun: false,
      suspect_ar: false,
    });
    expect(u.vests).toEqual({ none: true, light: false, standard: false, heavy: false });
    expect(u.allyPolicyCustom).toBe(false);
    expect(u.fortify).toEqual({
      doorLock: true,
      windowBarricade: false,
      doorTrap: false,
      archPlankBarricade: false,
      archOneWayBarricade: false,
    });
    expect(u.negotiationCards).toEqual({
      stall: true,
      supplies: true,
      comfort_items: true,
      trade_medkit: true,
      demand_meds: false,
      trade_time: true,
      keep_power: false,
      sweep: false,
      probe: false,
      rally: true,
      threaten: false,
      media_appeal: false,
    });

    updateSuspectLoadout({ primaryWeapon: 'suspect_ar', vest: 'heavy', allyPolicy: 'fortify' });
    expect(getEffectiveSuspectLoadout()).toEqual({
      primaryWeapon: 'machine_pistol',
      vest: 'none',
      allyPolicy: 'balanced',
    });

    const gates: [string, (x: ReturnType<typeof getSuspectUnlocks>) => boolean][] = [
      ['fortify:window', (x) => x.fortify.windowBarricade],
      ['weapon:suspect_smg', (x) => x.weapons.suspect_smg],
      ['neg:keep_power', (x) => x.negotiationCards.keep_power],
      ['neg:probe', (x) => x.negotiationCards.probe],
      ['neg:probe', (x) => x.negotiationCards.sweep],
      ['vest:light', (x) => x.vests.light],
      ['vest:standard', (x) => x.vests.standard],
      ['fortify:trap', (x) => x.fortify.doorTrap],
      ['weapon:suspect_shotgun', (x) => x.weapons.suspect_shotgun],
      ['ally:policy', (x) => x.allyPolicyCustom],
      ['neg:threaten', (x) => x.negotiationCards.threaten],
      ['fortify:arch_plank', (x) => x.fortify.archPlankBarricade],
      ['neg:demand_meds', (x) => x.negotiationCards.demand_meds],
      ['weapon:suspect_ar', (x) => x.weapons.suspect_ar],
      ['neg:media', (x) => x.negotiationCards.media_appeal],
      ['vest:heavy', (x) => x.vests.heavy],
      ['fortify:arch_oneway', (x) => x.fortify.archOneWayBarricade],
      ['stage:random_embassy', (x) => x.stages.random_embassy],
    ];
    for (const [id, get] of gates) {
      const lv = unlockLevel('suspect', id);
      setLevel('suspect', lv - 1);
      expect(get(getSuspectUnlocks()), `${id} before Lv.${lv}`).toBe(false);
      setLevel('suspect', lv);
      expect(get(getSuspectUnlocks()), `${id} at Lv.${lv}`).toBe(true);
    }

    setLevel('suspect', MAX_PROGRESSION_LEVEL);
    expect(getEffectiveSuspectLoadout()).toEqual({
      primaryWeapon: 'suspect_ar',
      vest: 'heavy',
      allyPolicy: 'fortify',
    });
  });
});

describe('SuspectScore calculation and rank thresholds', () => {
  it('computes survival bonus with 5s intervals capped at 60', () => {
    expect(calcSurvivalBonus(0)).toBe(0);
    expect(calcSurvivalBonus(4.9)).toBe(0);
    expect(calcSurvivalBonus(5)).toBe(1);
    expect(calcSurvivalBonus(125)).toBe(25);
    expect(calcSurvivalBonus(300)).toBe(60);
    expect(calcSurvivalBonus(999)).toBe(60);
  });

  it('enforces S/A/B/C/D rank thresholds (S requires victory and >= 0.8 ratio)', () => {
    expect(calcSuspectRank(400, 500, true)).toBe('S');
    expect(calcSuspectRank(400, 500, false)).toBe('A'); // Cannot get S without siege victory
    expect(calcSuspectRank(300, 500, false)).toBe('A'); // 0.60
    expect(calcSuspectRank(200, 500, false)).toBe('B'); // 0.40
    expect(calcSuspectRank(100, 500, false)).toBe('C'); // 0.20
    expect(calcSuspectRank(99, 500, false)).toBe('D'); // < 0.20
  });

  it('computes SuspectScoreSummary and matches SuspectScoreBoard accumulation', () => {
    const summary = computeSuspectScore({
      victory: true,
      swatNeutralized: 4,
      totalSwat: 4,
      survivalSec: 150, // +30
      hostagesUnharmed: 2,
      totalHostages: 2,
      hostagesKilled: 1, // -80
      trapHits: 2, // +80
    });

    const expectedTotal =
      SUSPECT_SCORE_POINTS.siegeVictory +
      4 * SUSPECT_SCORE_POINTS.swatNeutralized +
      2 * SUSPECT_SCORE_POINTS.trapHit +
      2 * SUSPECT_SCORE_POINTS.hostageUnharmed +
      30 +
      SUSPECT_SCORE_POINTS.hostageKilled;

    expect(summary.total).toBe(expectedTotal);
    expect(summary.maxPossibleScore).toBe(4 * 60 + 2 * 35 + 150 + 30); // 490
    expect(summary.rank).toBe('S');

    const board = new SuspectScoreBoard(4, 2);
    board.add('siegeVictory', 'siege', 150);
    for (let i = 0; i < 4; i++) board.add('swatNeutralized', `swat-${i}`, 30 + i * 20);
    board.add('trapHit', 'trap-1', 40);
    board.add('trapHit', 'trap-2', 80);
    board.add('hostageUnharmed', 'h-1', 150);
    board.add('hostageUnharmed', 'h-2', 150);
    board.addSurvivalBonus(150);
    board.add('hostageKilled', 'h-3', 90);

    expect(board.total).toBe(expectedTotal);
    expect(board.count('trapHit')).toBe(2);
    expect(board.count('swatNeutralized')).toBe(4);
    expect(board.rank).toBe('S');
  });
});

describe('Weapon filtering for slot-1 progression safety', () => {
  it('restricts primary weapons to only the selected weapon ID', async () => {
    const { swatWeapons, suspectWeapons } = await import('../../src/modes/suspect_mode/SuspectMode');
    const mockDefs = [
      { id: 'rifle', name: 'カービン', category: 'primary', slot: 1, faction: 'swat' },
      { id: 'smg', name: 'SMG', category: 'primary', slot: 1, faction: 'swat' },
      { id: 'shotgun', name: 'ショットガン', category: 'primary', slot: 1, faction: 'swat' },
      { id: 'pepperball', name: 'ペッパー', category: 'nonlethal', slot: 2, faction: 'swat' },
      { id: 'machine_pistol', name: '拳銃', category: 'primary', slot: 1, faction: 'suspect', reserveMagazines: 3 },
      { id: 'suspect_shotgun', name: 'SG', category: 'primary', slot: 1, faction: 'suspect', reserveMagazines: 3 },
    ] as never;

    const swatList = swatWeapons(mockDefs, 'rifle');
    expect(swatList.filter((w) => w.category === 'primary').map((w) => w.id)).toEqual(['rifle']);
    expect(swatList.some((w) => w.id === 'pepperball')).toBe(true);

    const suspectList = suspectWeapons(mockDefs, 5, 'machine_pistol');
    expect(suspectList.map((w) => w.id)).toEqual(['machine_pistol']);
    expect(suspectList[0]!.reserveMagazines).toBe(5);
  });

  it('keeps the always-carried sidearm in both modes while narrowing the primary', async () => {
    const { swatWeapons, suspectWeapons } = await import('../../src/modes/suspect_mode/SuspectMode');
    const mockDefs = [
      { id: 'rifle', name: 'カービン', category: 'primary', slot: 1, faction: 'swat' },
      { id: 'smg', name: 'SMG', category: 'primary', slot: 1, faction: 'swat' },
      { id: 'pistol', name: '拳銃', category: 'secondary', slot: 2, faction: 'swat' },
      { id: 'pepperball', name: 'ペッパー', category: 'nonlethal', slot: 2 },
      { id: 'machine_pistol', name: '改造拳銃', category: 'primary', slot: 1, faction: 'suspect', reserveMagazines: 3 },
      { id: 'suspect_smg', name: 'SMG', category: 'primary', slot: 1, faction: 'suspect', reserveMagazines: 3 },
      { id: 'suspect_pistol', name: '拳銃', category: 'secondary', slot: 2, faction: 'suspect', reserveMagazines: 3 },
    ] as never;
    expect(swatWeapons(mockDefs, 'smg').map((w) => w.id)).toEqual(['smg', 'pistol', 'pepperball']);
    expect(suspectWeapons(mockDefs, undefined, 'suspect_smg').map((w) => w.id)).toEqual(['suspect_smg', 'suspect_pistol']);
  });
});
