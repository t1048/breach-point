import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import type { MapData, Vec3 } from '../../src/core/types';
import { applyMissionRoster, indoorFloorArea, missionRoster } from '../../src/rules/MissionRoster';
import {
  SHIELD_COMBAT,
  SWAT_COMBAT,
  findRoomDoors,
  type SwatSpawn,
} from '../../src/modes/suspect_mode/SwatTeam';
import {
  BASE_SHIELD_COMBAT,
  BASE_SHIELD_MOBILITY,
  BASE_SWAT_COMBAT,
  BASE_SWAT_MOBILITY,
  SWAT_DEFAULT_GEAR,
  SWAT_HP,
  SWAT_READY_POSE,
  SWAT_UNIFORM_COLOR,
  cloneCombatProfile,
  cloneMobilityProfile,
  isShieldRole,
} from '../../src/modes/suspect_mode/swat/EnemySwatProfile';
import { evaluateC2BlastCone } from '../../src/modes/suspect_mode/swat/EnemySwatTactics';
import { generateRealMap, makeSingleRoomMap } from './helpers/headlessWorld';
import { createSwatHarness, type SwatHarness } from './helpers/simDriver';

const activeHarnesses: SwatHarness[] = [];
afterEach(() => {
  while (activeHarnesses.length > 0) {
    activeHarnesses.pop()!.dispose();
  }
});

function track(h: SwatHarness): SwatHarness {
  activeHarnesses.push(h);
  return h;
}

function countDynamicLights(root: THREE.Object3D): number {
  let lights = 0;
  root.traverse((obj) => {
    if ((obj as THREE.Light).isLight) lights++;
  });
  return lights;
}

function findOpticsGroups(root: THREE.Object3D): THREE.Object3D[] {
  const found: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj.name === 'tacticalOptics') found.push(obj);
  });
  return found;
}

function hasClothColor(root: THREE.Object3D, hex: number): boolean {
  let found = false;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial && m.color.getHex() === hex) {
          found = true;
        }
      }
    }
  });
  return found;
}

function spawnsFromMap(map: MapData, count: number): SwatSpawn[] {
  if (map.swatSpawns && map.swatSpawns.length >= count) {
    return map.swatSpawns.slice(0, count).map((s) => ({ x: s.x, y: s.y ?? 0, z: s.z }));
  }
  const origin = map.playerSpawn;
  const out: SwatSpawn[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / 2);
    const side = i % 2 === 0 ? -0.75 : 0.75;
    out.push({ x: origin.x + side, y: origin.y ?? 0, z: origin.z + row * 1.1 });
  }
  return out;
}

describe('Suspect-Mode Enemy SWAT Contracts', () => {
  it('S1 (F1.4/F1.5): SwatTeam officers wear dark navy SWAT uniform 0x2b3440 and spawn with HP 100', () => {
    const map = makeSingleRoomMap();
    const h = track(
      createSwatHarness({
        map,
        spawns: spawnsFromMap(map, 4),
        count: 4,
        playerPos: { x: 0, y: 0, z: 0 },
      }),
    );

    expect(hasClothColor(h.team.root, SWAT_UNIFORM_COLOR)).toBe(true);
    expect(hasClothColor(h.team.root, 0x2b3440)).toBe(true);
    expect(hasClothColor(h.team.root, 0x8ea878)).toBe(false);
    expect(h.team.aliveCount).toBe(4);
    expect(h.team.hunters).toHaveLength(4);
    for (const hunter of h.team.hunters) {
      expect(hunter.hp).toBe(SWAT_HP);
      expect(hunter.alive).toBe(true);
      expect(hunter.body.getReadyPose()).toBe(SWAT_READY_POSE);
    }
  });

  it('S2 (F1.6): EnemySwatProfile templates are immutable and clone helpers isolate SWAT_COMBAT / SHIELD_COMBAT', () => {
    expect(Object.isFrozen(BASE_SWAT_COMBAT)).toBe(true);
    expect(Object.isFrozen(BASE_SHIELD_COMBAT)).toBe(true);
    expect(Object.isFrozen(BASE_SWAT_MOBILITY)).toBe(true);
    expect(Object.isFrozen(BASE_SHIELD_MOBILITY)).toBe(true);

    const combatCopy = cloneCombatProfile(BASE_SWAT_COMBAT);
    combatCopy.fireInterval = 9.99;
    expect(BASE_SWAT_COMBAT.fireInterval).toBeCloseTo(0.2, 2);
    expect(SWAT_COMBAT).toEqual(BASE_SWAT_COMBAT);
    expect(SWAT_COMBAT).not.toBe(BASE_SWAT_COMBAT);
    expect(SWAT_COMBAT.magazineSize).toBe(30);
    expect(SWAT_COMBAT.engageRange).toBe(18);
    expect(SHIELD_COMBAT).toEqual(BASE_SHIELD_COMBAT);
    expect(SHIELD_COMBAT).not.toBe(BASE_SHIELD_COMBAT);
    expect(SHIELD_COMBAT.magazineSize).toBe(15);
    expect(SHIELD_COMBAT.coverSearchRange).toBe(0);

    const mobCopy = cloneMobilityProfile(BASE_SWAT_MOBILITY);
    mobCopy.flankChance = 0.99;
    expect(BASE_SWAT_MOBILITY.flankChance).toBeCloseTo(0.5, 2);
  });

  it('S3 (B3.5): Enemy SWAT default gear matches squad.json inventory without resupply', () => {
    const squad = JSON.parse(readFileSync('public/data/squad.json', 'utf8')) as {
      inventory: { flashbang: number; gas: number };
    };
    expect(SWAT_DEFAULT_GEAR).toEqual({
      flashbang: squad.inventory.flashbang,
      gas: squad.inventory.gas,
    });
  });

  it('S4 (C7): SwatTeam uniform, HP, TacticalOptics count & zero dynamic lights on house_compact#101', () => {
    const map = generateRealMap('house_compact', 101);
    const h = track(
      createSwatHarness({
        map,
        spawns: spawnsFromMap(map, 4),
        count: 4,
        playerPos: { x: 0, y: 0, z: 0 },
      }),
    );
    h.step(0.3, 0.05);

    expect(hasClothColor(h.team.root, 0x2b3440)).toBe(true);
    const swatOptics = findOpticsGroups(h.team.root);
    expect(swatOptics).toHaveLength(4);
    for (const g of swatOptics) {
      expect(countDynamicLights(g)).toBe(0);
    }
    expect(h.team.aliveCount).toBe(4);
    for (const hunter of h.team.hunters) {
      expect(countDynamicLights(hunter.body.group)).toBe(0);
      expect(hunter.hp).toBe(100);
    }
  });

  it('S5 (C8): SwatTeam roster, shield role & combat defaults on house#202', () => {
    const map = applyMissionRoster(generateRealMap('house', 202));
    const h = track(
      createSwatHarness({
        map,
        spawns: spawnsFromMap(map, 4),
        count: 4,
        playerPos: { x: 0, y: 0, z: 0 },
      }),
    );
    h.step(0.3, 0.05);

    expect(h.team.aliveCount).toBe(4);
    expect(isShieldRole(0, 4)).toBe(true);
    expect(isShieldRole(1, 4)).toBe(false);
    expect(isShieldRole(0, 1)).toBe(false);
    expect(h.team.hunters[0]!.shielded).toBe(true);
    expect(h.team.hunters[0]!.body.hasShield).toBe(true);
    expect(h.team.hunters[1]!.shielded).toBe(false);
    expect(h.team.hunters[1]!.body.hasShield).toBe(false);

    expect(h.team.combatProfile.shotDamage).toBe(SWAT_COMBAT.shotDamage);
    expect(h.team.shieldCombatProfile.shotDamage).toBe(SHIELD_COMBAT.shotDamage);
    expect(hasClothColor(h.team.root, SWAT_UNIFORM_COLOR)).toBe(true);
  });

  it('S6 (Scenario 6): SwatTeam roster, uniform, shield blocking & TacticalOptics on house_compact#101', () => {
    const baseMap = applyMissionRoster(generateRealMap('house_compact', 101));
    const rosterSpec = missionRoster(indoorFloorArea(baseMap.rooms));
    const officerCount = Math.max(4, baseMap.swatSpawns?.length ?? rosterSpec.swat - 1);

    const h = track(
      createSwatHarness({
        map: baseMap,
        spawns: spawnsFromMap(baseMap, officerCount),
        count: officerCount,
        playerPos: { x: 0, y: 0, z: 0 },
      }),
    );
    h.step(0.4, 0.05);

    expect(h.team.aliveCount).toBe(officerCount);
    for (const hunter of h.team.hunters) {
      expect(hunter.hp).toBe(SWAT_HP);
    }
    expect(hasClothColor(h.team.root, SWAT_UNIFORM_COLOR)).toBe(true);

    const h0 = h.team.hunters[0]!;
    const chest0 = h0.body.chestPos();
    const fx0 = -Math.sin(h0.body.yawRad);
    const fz0 = -Math.cos(h0.body.yawRad);
    const front0: Vec3 = { x: chest0.x + fx0 * 4, y: chest0.y, z: chest0.z + fz0 * 4 };
    const back0: Vec3 = { x: chest0.x - fx0 * 4, y: chest0.y, z: chest0.z - fz0 * 4 };
    expect(h0.shieldBlocks(front0, chest0)).toBe(true);
    expect(h0.shieldBlocks(back0, chest0)).toBe(false);

    const h1 = h.team.hunters[1]!;
    const chest1 = h1.body.chestPos();
    const fx1 = -Math.sin(h1.body.yawRad);
    const fz1 = -Math.cos(h1.body.yawRad);
    expect(h1.shieldBlocks({ x: chest1.x + fx1 * 4, y: chest1.y, z: chest1.z + fz1 * 4 }, chest1)).toBe(false);

    const swatOptics = findOpticsGroups(h.team.root);
    expect(swatOptics).toHaveLength(officerCount);
    for (const g of swatOptics) {
      expect(countDynamicLights(g)).toBe(0);
    }
  });

  it('S7 (Scenario 7): SwatTeam tactical capability, optics & zero dynamic lights on house#303', () => {
    const baseMap = applyMissionRoster(generateRealMap('house', 303));
    const h = track(
      createSwatHarness({
        map: baseMap,
        spawns: spawnsFromMap(baseMap, 4),
        count: 4,
        playerPos: { x: 0, y: 0, z: 0 },
        startAssault: true,
      }),
    );
    h.step(0.5, 0.05);

    expect(SWAT_COMBAT.magazineSize).toBe(30);
    expect(SWAT_COMBAT.engageRange).toBe(18);
    expect(SHIELD_COMBAT.magazineSize).toBe(15);
    expect(SHIELD_COMBAT.coverSearchRange).toBe(0);
    expect(h.flashbang).toBeDefined();

    const swatOptics = findOpticsGroups(h.team.root);
    expect(swatOptics).toHaveLength(4);
    for (const g of swatOptics) {
      expect(countDynamicLights(g)).toBe(0);
    }
    expect(hasClothColor(h.team.root, 0x2b3440)).toBe(true);

    const roomDoors = findRoomDoors(baseMap.rooms[0]!, h.hw.doorSystem.doors);
    expect(Array.isArray(roomDoors)).toBe(true);

    const coneCos = Math.cos((70 * Math.PI) / 180);
    const blast = evaluateC2BlastCone({ x: 0, y: 1, z: 4 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 2 }, 4.5, coneCos, 45);
    expect(blast.inCone).toBe(true);
    expect(blast.damage).toBeGreaterThan(0);
  });
});
