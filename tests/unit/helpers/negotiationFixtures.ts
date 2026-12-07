import type { SwatModeCivilian } from '../../../src/modes/swat_mode/SwatModeCivilian';
import type { EnemySuspect } from '../../../src/modes/swat_mode/EnemySuspect';
import { DEFAULT_SIEGE } from '../../../src/core/DataLoader';
import type { SiegeNegotiationConfig } from '../../../src/core/types';
import {
  buildSuspectNegotiation,
  buildSwatNegotiation,
  type NegotiationPowerCtl,
} from '../../../src/modes/PreAssaultNegotiation';
import { PowerGrid } from '../../../src/rules/Power';
import type { SuspectNegotiationCardId, SwatNegotiationCardId } from '../../../src/rules/Progression';

export const NEG_CFG: SiegeNegotiationConfig = DEFAULT_SIEGE.negotiation;

/** 交渉用の最小の容疑者 */
export const fakeSuspect = (id: string, morale = 40): EnemySuspect & { moraleLog: number[] } => {
  const s = {
    id,
    alive: true,
    state: 'BARRICADED',
    friendly: false,
    morale: { value: morale },
    moraleLog: [] as number[],
    body: { px: 0, pz: 0, footY: 0 },
    adjustMorale(d: number) {
      s.morale.value = Math.max(0, Math.min(100, s.morale.value + d));
      s.moraleLog.push(d);
    },
    forceSurrender: () => true,
  };
  return s as unknown as EnemySuspect & { moraleLog: number[] };
};

export const fakeHostages = (n: number): SwatModeCivilian[] => Array.from({ length: n }, (_, i) => ({ id: `h${i}` }) as unknown as Civilian);

export type TestPowerCtl = NegotiationPowerCtl & { grid: PowerGrid; blackout: boolean; breachBlackout(): boolean; setBreachBlackout(v: boolean): void };

export function powerCtl(grid = new PowerGrid()): TestPowerCtl {
  const ctl: TestPowerCtl = {
    grid,
    blackout: false,
    isOn: () => grid.on,
    utilityOn: () => grid.utility,
    cutUtility: () => grid.setUtility(false, 'negotiation'),
    restoreUtility: () => grid.setUtility(true, 'restore'),
    panelRoom: () => 'Kitchen',
    breachBlackout: () => ctl.blackout,
    setBreachBlackout: (v: boolean) => {
      ctl.blackout = v;
    },
  };
  return ctl;
}

export interface SuspectFixtureOpts {
  hostages?: number;
  fatigue?: number;
  cutAtStart?: boolean;
  allies?: EnemySuspect[];
  cfg?: SiegeNegotiationConfig;
  prep?: number;
  swatCount?: number;
  swatIntel?: {
    stage1(): string;
    stage2(): string;
    stage3(): string;
  };
  onProbeStage?: (stage: 1 | 2 | 3) => void;
  unlocked?: Partial<Record<SuspectNegotiationCardId, boolean>>;
}

export function suspectFixture(o: SuspectFixtureOpts = {}) {
  const power = powerCtl();
  if (o.cutAtStart) power.cutUtility();
  const hostages = fakeHostages(o.hostages ?? 2);
  const initialSwat = o.swatCount ?? 5;
  const st = { fatigue: o.fatigue ?? 55, prep: o.prep ?? 60, medkits: 0, scouted: false, broken: false, withdrawn: 0 };
  const scenario = buildSuspectNegotiation({
    cfg: o.cfg ?? NEG_CFG,
    hostages: () => hostages,
    releaseHostage: (c) => {
      hostages.splice(hostages.indexOf(c), 1);
    },
    addPrep: (sec) => {
      st.prep += sec;
    },
    breakdown: () => {
      st.broken = true;
    },
    prepSec: () => st.prep,
    medkitCount: () => st.medkits,
    medkitSpec: () => ({ holdSec: 3, heal: 40, tradeCount: 1 }),
    withdrawSwat: () => {
      st.withdrawn++;
      return true;
    },
    swatCount: () => initialSwat - st.withdrawn,
    allies: () => o.allies ?? [],
    fatigue: () => st.fatigue,
    setFatigue: (v) => {
      st.fatigue = Math.max(0, Math.min(100, v));
    },
    supplyFatigue: () => 15,
    powerCutFatigue: () => 10,
    siegeHour: () => 6,
    fatigueTier: () => 0,
    markScouted: () => {
      st.scouted = true;
    },
    clearScouted: () => {
      st.scouted = false;
    },
    leakRoomIds: () => ['living'],
    swatIntel: o.swatIntel,
    onProbeStage: o.onProbeStage,
    unlockedCards: o.unlocked,
    power,
  });
  const opt = (id: string) => scenario.options.find((x) => x.id === id)!;
  return { scenario, power, hostages, st, opt };
}

export interface SwatFixtureOpts {
  hostages?: number;
  fatigue?: number;
  cutAtStart?: boolean;
  suspects?: EnemySuspect[];
  cfg?: SiegeNegotiationConfig;
  unlocked?: Partial<Record<SwatNegotiationCardId, boolean>>;
  autoCutPower?: boolean;
  roomName?: (s: EnemySuspect) => string;
  roomIdOf?: (s: EnemySuspect) => string | null;
}

export function swatFixture(o: SwatFixtureOpts = {}) {
  const power = powerCtl();
  if (o.cutAtStart) power.cutUtility();
  const hostages = fakeHostages(o.hostages ?? 2);
  const st = { fatigue: o.fatigue ?? 55, planted: false, executed: [] as string[] };
  const suspects = o.suspects ?? [fakeSuspect('s1')];
  const scenario = buildSwatNegotiation({
    cfg: o.cfg ?? NEG_CFG,
    suspects: () => suspects,
    hostages: () => hostages,
    releaseHostage: (c) => {
      hostages.splice(hostages.indexOf(c), 1);
    },
    executeHostage: (c) => {
      st.executed.push(c.id);
      hostages.splice(hostages.indexOf(c), 1);
    },
    roomName: (s) => (o.roomName ? o.roomName(s as EnemySuspect) : 'Living'),
    roomIdOf: (s) => (o.roomIdOf ? o.roomIdOf(s as EnemySuspect) : 'living'),
    fatigue: () => st.fatigue,
    setFatigue: (v) => {
      st.fatigue = Math.max(0, Math.min(100, v));
    },
    supplyFatigue: () => 15,
    powerCutFatigue: () => 10,
    siegeHour: () => 6,
    fatigueTier: () => 1,
    unlockedCards: o.unlocked,
    autoCutPower: o.autoCutPower,
    power,
    bug: {
      plant: () => {
        st.planted = true;
        return 'Living';
      },
      planted: () => st.planted,
    },
  });
  const opt = (id: string) => scenario.options.find((x) => x.id === id)!;
  return { scenario, power, hostages, st, opt, suspects };
}
