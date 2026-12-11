import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BASE_SHIELD_COMBAT,
  BASE_SHIELD_MOBILITY,
  BASE_SWAT_COMBAT,
  BASE_SWAT_MOBILITY,
  SWAT_C2_BEEP_INTERVAL,
  SWAT_C2_BLAST_HALF_ANGLE_DEG,
  SWAT_C2_BLAST_RADIUS,
  SWAT_C2_FUSE_SEC,
  SWAT_C2_MAX_DAMAGE,
  SWAT_C2_PLANT_SEC,
  SWAT_C2_URGENT_AT_SEC,
  SWAT_C2_URGENT_BEEP_INTERVAL,
  SWAT_FLASH_MAX_DIST,
  SWAT_FLASH_MIN_DIST,
  SWAT_DEFAULT_GEAR,
  SWAT_FOOTSTEP_STRIDE_FAST,
  SWAT_FOOTSTEP_STRIDE_NORMAL,
  SWAT_GAS_MAX_DIST,
  SWAT_GAS_MIN_DIST,
  SWAT_HP,
  SWAT_PEPPER_INTERVAL,
  SWAT_PEPPER_RANGE,
  SWAT_RADIO_STAGGER_SEC,
  SWAT_READY_POSE,
  SWAT_RUSH_DURATION_SEC,
  SWAT_RUSH_LOW_HP,
  SWAT_RUSH_RADIUS,
  SWAT_RUSH_SPEED_MAX,
  SWAT_RUSH_SPEED_MIN,
  SWAT_RUSH_TEAM_COOLDOWN,
  SWAT_SHIELD_RUSH_SPEED,
  SWAT_SUPPRESS_END_SEC,
  SWAT_SUPPRESS_INTERVAL,
  SWAT_SUPPRESS_START_SEC,
  SWAT_UNIFORM_COLOR,
  cloneCombatProfile,
  cloneMobilityProfile,
  isShieldRole,
} from '../../src/modes/swat_mode/SwatSquadProfile';
import * as SwatSquadTactics from '../../src/modes/swat_mode/SwatSquadTactics';
import * as EnemySwatTactics from '../../src/modes/suspect_mode/swat/EnemySwatTactics';
import * as EnemySwatProfile from '../../src/modes/suspect_mode/swat/EnemySwatProfile';
import { IR_LASER_LAYER, LASER_MAX_DIST, TacticalOptics, irLaserVisibleFor } from '../../src/ai/shared/TacticalOptics';
import * as SwatTeamModule from '../../src/modes/suspect_mode/SwatTeam';
import type { Collider } from '../../src/world/WorldBuilder';

describe('SwatSquadProfile (SWAT mode) immutable base templates & cloning', () => {
  it('freezes all base combat and mobility templates at runtime', () => {
    expect(Object.isFrozen(BASE_SWAT_COMBAT)).toBe(true);
    expect(Object.isFrozen(BASE_SWAT_MOBILITY)).toBe(true);
    expect(Object.isFrozen(BASE_SHIELD_COMBAT)).toBe(true);
    expect(Object.isFrozen(BASE_SHIELD_MOBILITY)).toBe(true);

    expect(() => {
      (BASE_SWAT_COMBAT as { fireInterval: number }).fireInterval = 0.99;
    }).toThrow(TypeError);
    expect(() => {
      (BASE_SHIELD_COMBAT as { shotDamage: number }).shotDamage = 999;
    }).toThrow(TypeError);
    expect(() => {
      (BASE_SWAT_MOBILITY as { flankChance: number }).flankChance = 0;
    }).toThrow(TypeError);
    expect(() => {
      (BASE_SHIELD_MOBILITY as { flankChance: number }).flankChance = 1;
    }).toThrow(TypeError);
  });

  it('defines expected baseline rifleman and shield pointman combat & mobility values', () => {
    expect(BASE_SWAT_COMBAT).toEqual({
      decisionSec: 0.7,
      alertCalmSec: 10,
      hesitateFireSec: 3,
      hesitateRetreatSpeed: 0.8,
      hesitateRetreatMax: 1.5,
      hesitateShakeDeg: 0,
      moveSpeed: 2.0,
      fireInterval: 0.2,
      shotsPerPeek: 4,
      magazineSize: 30,
      reloadSec: 2.2,
      coverSecMin: 0.9,
      coverSecMax: 1.8,
      peekSecMax: 1.4,
      engageRange: 18,
      coverSearchRange: 6,
      coverMargin: 0.45,
      crouchCoverMaxHeight: 1.5,
      flinchSec: 0.35,
      gunshotNoiseRadius: 40,
      shotDamage: 13,
      baseSpreadDeg: 3.2,
    });

    expect(BASE_SHIELD_COMBAT).toEqual({
      ...BASE_SWAT_COMBAT,
      moveSpeed: 1.65,
      fireInterval: 0.32,
      shotsPerPeek: 5,
      magazineSize: 15,
      reloadSec: 1.8,
      coverSecMin: 0.25,
      coverSecMax: 0.5,
      peekSecMax: 2.4,
      coverSearchRange: 0,
      flinchSec: 0.06,
      shotDamage: 9,
      baseSpreadDeg: 2.6,
    });

    expect(BASE_SWAT_MOBILITY).toEqual({
      canOpenDoors: true,
      canUseStairs: true,
      patrolChance: 0,
      patrolIntervalMin: 99,
      patrolIntervalMax: 99,
      patrolSpeedScale: 0.6,
      investigateChance: 1,
      investigateMaxDist: 40,
      investigateSpeedScale: 0.9,
      reinforceOnGunshot: true,
      repositionAfterLostSec: 2.6,
      flankChance: 0.5,
      guardHostageRoom: false,
    });

    expect(BASE_SHIELD_MOBILITY).toEqual({
      ...BASE_SWAT_MOBILITY,
      repositionAfterLostSec: 0.5,
      flankChance: 0,
    });
  });

  it('cloneCombatProfile and cloneMobilityProfile return isolated mutable copies', () => {
    const combatA = cloneCombatProfile(BASE_SWAT_COMBAT);
    const combatB = cloneCombatProfile(BASE_SWAT_COMBAT);
    expect(combatA).toEqual(BASE_SWAT_COMBAT);
    expect(combatA).not.toBe(BASE_SWAT_COMBAT);
    expect(combatA).not.toBe(combatB);
    expect(Object.isFrozen(combatA)).toBe(false);

    combatA.moveSpeed = 3.5;
    combatA.fireInterval = 0.1;
    expect(BASE_SWAT_COMBAT.moveSpeed).toBe(2.0);
    expect(combatB.moveSpeed).toBe(2.0);

    const mobA = cloneMobilityProfile(BASE_SWAT_MOBILITY);
    const mobB = cloneMobilityProfile(BASE_SWAT_MOBILITY);
    expect(mobA).toEqual(BASE_SWAT_MOBILITY);
    expect(mobA).not.toBe(BASE_SWAT_MOBILITY);
    expect(mobA).not.toBe(mobB);
    expect(Object.isFrozen(mobA)).toBe(false);

    mobA.flankChance = 0.9;
    expect(BASE_SWAT_MOBILITY.flankChance).toBe(0.5);
    expect(mobB.flankChance).toBe(0.5);
  });

  it('isShieldRole assigns shield only to index 0 when total >= 2', () => {
    expect(isShieldRole(0, 0)).toBe(false);
    expect(isShieldRole(0, 1)).toBe(false);
    expect(isShieldRole(0, 2)).toBe(true);
    expect(isShieldRole(1, 2)).toBe(false);
    expect(isShieldRole(0, 4)).toBe(true);
    expect(isShieldRole(2, 4)).toBe(false);
    expect(isShieldRole(-1, 4)).toBe(false);
  });

  it('exports all shared SWAT condition, tactical, and presentation constants', () => {
    expect(SWAT_HP).toBe(100);
    expect(SWAT_UNIFORM_COLOR).toBe(0x2b3440);
    expect(SWAT_READY_POSE).toBe('high');

    expect(SWAT_PEPPER_INTERVAL).toBe(0.42);
    expect(SWAT_PEPPER_RANGE).toBe(20);

    expect(SWAT_RUSH_LOW_HP).toBe(40);
    expect(SWAT_RUSH_RADIUS).toBe(7);
    expect(SWAT_RUSH_DURATION_SEC).toBe(3.0);
    expect(SWAT_RUSH_TEAM_COOLDOWN).toBe(14.0);
    expect(SWAT_RUSH_SPEED_MIN).toBe(2.25);
    expect(SWAT_RUSH_SPEED_MAX).toBe(2.45);
    expect(SWAT_SHIELD_RUSH_SPEED).toBe(2.15);

    expect(SWAT_SUPPRESS_START_SEC).toBe(0.35);
    expect(SWAT_SUPPRESS_END_SEC).toBe(3.5);
    expect(SWAT_SUPPRESS_INTERVAL).toBe(0.5);

    expect(SWAT_C2_PLANT_SEC).toBe(0.8);
    expect(SWAT_C2_FUSE_SEC).toBe(1.8);
    expect(SWAT_C2_URGENT_AT_SEC).toBe(1.1);
    expect(SWAT_C2_BEEP_INTERVAL).toBe(0.45);
    expect(SWAT_C2_URGENT_BEEP_INTERVAL).toBe(0.2);
    expect(SWAT_C2_BLAST_RADIUS).toBe(4.5);
    expect(SWAT_C2_BLAST_HALF_ANGLE_DEG).toBe(70);
    expect(SWAT_C2_MAX_DAMAGE).toBe(45);

    // SWAT モードの分隊（squad.json の inventory）と同じ携行数・補充なし
    expect(SWAT_DEFAULT_GEAR).toEqual({ flashbang: 4, gas: 3 });
    expect(SWAT_FLASH_MIN_DIST).toBe(3.2);
    expect(SWAT_FLASH_MAX_DIST).toBe(9);

    expect(SWAT_GAS_MIN_DIST).toBe(2.0);
    expect(SWAT_GAS_MAX_DIST).toBe(13.0);

    expect(SWAT_RADIO_STAGGER_SEC).toBe(1.25);
    expect(SWAT_FOOTSTEP_STRIDE_FAST).toBe(0.85);
    expect(SWAT_FOOTSTEP_STRIDE_NORMAL).toBe(1.05);
  });

  it('SwatSquadTactics exports ballistic, flash, pincer, and C2 tactical planners', () => {
    const v = SwatSquadTactics.computeBallisticVelocity({ x: 0, y: 1.4, z: 6 }, { x: 0, y: 0.2, z: 0 }, 14, 9, 0.2, 0.95);
    expect(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)).toBe(true);
    const coneCos = Math.cos((SWAT_C2_BLAST_HALF_ANGLE_DEG * Math.PI) / 180);
    const blast = SwatSquadTactics.evaluateC2BlastCone(
      { x: 0, y: 1, z: 4 },
      { x: 0, y: 0, z: -1 },
      { x: 0, y: 1, z: 2.5 },
      SWAT_C2_BLAST_RADIUS,
      coneCos,
      SWAT_C2_MAX_DAMAGE,
    );
    expect(blast.inCone).toBe(true);
    expect(blast.damage).toBeGreaterThan(0);
    expect(SwatSquadTactics.shouldUseC2Breach(0.5, 2)).toBe(true);
  });
});

describe('EnemySwatProfile & EnemySwatTactics (Suspect mode) independent templates & tactics', () => {
  it('freezes all EnemySwatProfile base templates and returns isolated copies', () => {
    expect(Object.isFrozen(EnemySwatProfile.BASE_SWAT_COMBAT)).toBe(true);
    expect(Object.isFrozen(EnemySwatProfile.BASE_SWAT_MOBILITY)).toBe(true);
    expect(Object.isFrozen(EnemySwatProfile.BASE_SHIELD_COMBAT)).toBe(true);
    expect(Object.isFrozen(EnemySwatProfile.BASE_SHIELD_MOBILITY)).toBe(true);

    const combatCopy = EnemySwatProfile.cloneCombatProfile(EnemySwatProfile.BASE_SWAT_COMBAT);
    expect(combatCopy).toEqual(EnemySwatProfile.BASE_SWAT_COMBAT);
    expect(combatCopy).not.toBe(EnemySwatProfile.BASE_SWAT_COMBAT);
    combatCopy.moveSpeed = 4.2;
    expect(EnemySwatProfile.BASE_SWAT_COMBAT.moveSpeed).toBe(2.0);

    const mobCopy = EnemySwatProfile.cloneMobilityProfile(EnemySwatProfile.BASE_SWAT_MOBILITY);
    expect(mobCopy).toEqual(EnemySwatProfile.BASE_SWAT_MOBILITY);
    expect(mobCopy).not.toBe(EnemySwatProfile.BASE_SWAT_MOBILITY);
    mobCopy.flankChance = 0.9;
    expect(EnemySwatProfile.BASE_SWAT_MOBILITY.flankChance).toBe(0.5);
  });

  it('defines Suspect-mode SWAT condition, shield role, gear, and tactical planners', () => {
    expect(EnemySwatProfile.SWAT_HP).toBe(100);
    expect(EnemySwatProfile.SWAT_UNIFORM_COLOR).toBe(0x2b3440);
    expect(EnemySwatProfile.SWAT_READY_POSE).toBe('high');
    expect(EnemySwatProfile.SWAT_DEFAULT_GEAR).toEqual({ flashbang: 4, gas: 3 });
    expect(EnemySwatProfile.isShieldRole(0, 4)).toBe(true);
    expect(EnemySwatProfile.isShieldRole(1, 4)).toBe(false);
    expect(EnemySwatProfile.isShieldRole(0, 1)).toBe(false);

    const coneCos = Math.cos((EnemySwatProfile.SWAT_C2_BLAST_HALF_ANGLE_DEG * Math.PI) / 180);
    const blast = EnemySwatTactics.evaluateC2BlastCone(
      { x: 0, y: 1, z: 4 },
      { x: 0, y: 0, z: -1 },
      { x: 0, y: 1, z: 2.5 },
      EnemySwatProfile.SWAT_C2_BLAST_RADIUS,
      coneCos,
      EnemySwatProfile.SWAT_C2_MAX_DAMAGE,
    );
    expect(blast.inCone).toBe(true);
    expect(blast.damage).toBeGreaterThan(0);
    expect(EnemySwatTactics.shouldUseC2Breach(0.5, 2)).toBe(true);
  });
});

describe('TacticalOptics zero-dynamic-light invariant & behavior', () => {
  it('contains zero dynamic lights and uses additive MeshBasicMaterial with depthWrite=false', () => {
    const optics = new TacticalOptics();
    let lightCount = 0;
    const meshes: THREE.Mesh[] = [];
    optics.group.traverse((obj) => {
      if ((obj as THREE.Light).isLight) lightCount++;
      if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
    });
    expect(lightCount).toBe(0);
    expect(meshes).toHaveLength(3);
    for (const mesh of meshes) {
      expect(mesh.material).toBeInstanceOf(THREE.MeshBasicMaterial);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      expect(mat.blending).toBe(THREE.AdditiveBlending);
      expect(mat.depthWrite).toBe(false);
      expect(mat.transparent).toBe(true);
    }
    optics.dispose();
  });

  it('IR laser lives on its own layer: invisible to the naked eye, visible only through worn Gen3 NVG', () => {
    const optics = new TacticalOptics();
    const eye = new THREE.Camera();
    for (const m of [optics.laserMesh, optics.dotMesh, optics.coneMesh]) {
      expect(m.layers.isEnabled(IR_LASER_LAYER)).toBe(true);
      expect(m.layers.test(eye.layers)).toBe(false);
    }
    expect(irLaserVisibleFor(null)).toBe(false);
    expect(irLaserVisibleFor({ generation: 'gen1', level: 1 })).toBe(false);
    expect(irLaserVisibleFor({ generation: 'gen3', level: 0 })).toBe(false);
    expect(irLaserVisibleFor({ generation: 'gen3', level: 1 })).toBe(true);
    eye.layers.enable(IR_LASER_LAYER);
    expect(optics.laserMesh.layers.test(eye.layers)).toBe(true);
    optics.dispose();
  });

  it('updates laser and impact dot on open space vs wall hit, keeps the flashlight cone hidden, and hides/disposes cleanly', () => {
    const parent = new THREE.Group();
    const optics = new TacticalOptics();
    parent.add(optics.group);
    expect(optics.group.visible).toBe(false);
    expect(optics.coneMesh.visible).toBe(false);

    // Open space: full laser length, no impact dot. Flashlight cone stays hidden.
    optics.update({ x: 0, y: 1.4, z: 0 }, { x: 0, y: 0, z: -1 }, []);
    expect(optics.group.visible).toBe(true);
    expect(optics.laserMesh.visible).toBe(true);
    expect(optics.laserMesh.scale.z).toBeCloseTo(LASER_MAX_DIST, 3);
    expect(optics.dotMesh.visible).toBe(false);
    expect(optics.coneMesh.visible).toBe(false);

    // Wall at z = -5: laser clipped to 5m, impact dot visible near z = -4.985
    const wall: Collider = {
      kind: 'wall',
      aabb: new THREE.Box3(new THREE.Vector3(-4, 0, -5.2), new THREE.Vector3(4, 3, -5.0)),
    };
    optics.update({ x: 0, y: 1.4, z: 0 }, { x: 0, y: 0, z: -1 }, [wall]);
    expect(optics.laserMesh.scale.z).toBeCloseTo(5.0, 2);
    expect(optics.dotMesh.visible).toBe(true);
    expect(optics.dotMesh.position.z).toBeCloseTo(-4.985, 2);
    expect(optics.coneMesh.visible).toBe(false);

    // Zero-length direction hides optics safely
    optics.update({ x: 0, y: 1.4, z: 0 }, { x: 0, y: 0, z: 0 }, [wall]);
    expect(optics.group.visible).toBe(false);

    // Explicit hide() & dispose()
    optics.update({ x: 0, y: 1.4, z: 0 }, { x: 0, y: 0, z: -1 }, []);
    optics.hide();
    expect(optics.group.visible).toBe(false);
    expect(optics.laserMesh.visible).toBe(false);
    expect(optics.dotMesh.visible).toBe(false);
    expect(optics.coneMesh.visible).toBe(false);

    optics.dispose();
    expect(optics.group.parent).toBeNull();
  });
});

describe('SwatTeam backwards-compatible re-exports', () => {
  it('re-exports every extracted tactical planner and constant by identity', () => {
    expect(SwatTeamModule.isIndoorPoint).toBe(EnemySwatTactics.isIndoorPoint);
    expect(SwatTeamModule.listExteriorEntries).toBe(EnemySwatTactics.listExteriorEntries);
    expect(SwatTeamModule.entryRouteDest).toBe(EnemySwatTactics.entryRouteDest);
    expect(SwatTeamModule.computeBallisticVelocity).toBe(EnemySwatTactics.computeBallisticVelocity);
    expect(SwatTeamModule.planDoorwayFlashThrow).toBe(EnemySwatTactics.planDoorwayFlashThrow);
    expect(SwatTeamModule.planWindowFlashThrow).toBe(EnemySwatTactics.planWindowFlashThrow);
    expect(SwatTeamModule.raycastWallXZ).toBe(EnemySwatTactics.raycastWallXZ);
    expect(SwatTeamModule.planWallBankFlashThrow).toBe(EnemySwatTactics.planWallBankFlashThrow);
    expect(SwatTeamModule.planFlashThrow).toBe(EnemySwatTactics.planFlashThrow);
    expect(SwatTeamModule.filterReachableExteriorEntries).toBe(EnemySwatTactics.filterReachableExteriorEntries);
    expect(SwatTeamModule.assignCellPortals).toBe(EnemySwatTactics.assignCellPortals);
    expect(SwatTeamModule.buildStackSlotPortal).toBe(EnemySwatTactics.buildStackSlotPortal);
    expect(SwatTeamModule.selectPinningCell).toBe(EnemySwatTactics.selectPinningCell);
    expect(SwatTeamModule.findRoomDoors).toBe(EnemySwatTactics.findRoomDoors);
    expect(SwatTeamModule.planPincerFlankGoal).toBe(EnemySwatTactics.planPincerFlankGoal);
    expect(SwatTeamModule.C2_PRESSURE_THRESHOLD).toBe(EnemySwatTactics.C2_PRESSURE_THRESHOLD);
    expect(SwatTeamModule.C2_MIN_LOCKED_DOORS).toBe(EnemySwatTactics.C2_MIN_LOCKED_DOORS);
    expect(SwatTeamModule.C2_BLAST_RADIUS).toBe(EnemySwatTactics.C2_BLAST_RADIUS);
    expect(SwatTeamModule.shouldUseC2Breach).toBe(EnemySwatTactics.shouldUseC2Breach);
    expect(SwatTeamModule.computeC2Standoff).toBe(EnemySwatTactics.computeC2Standoff);
    expect(SwatTeamModule.evaluateC2BlastCone).toBe(EnemySwatTactics.evaluateC2BlastCone);
    expect(SwatTeamModule.RADIO_STAGGER_SEC).toBe(EnemySwatProfile.SWAT_RADIO_STAGGER_SEC);
  });

  it('initializes SWAT_COMBAT and SHIELD_COMBAT from EnemySwatProfile base templates without aliasing BASE_*', () => {
    expect(SwatTeamModule.SWAT_COMBAT).toEqual(EnemySwatProfile.BASE_SWAT_COMBAT);
    expect(SwatTeamModule.SWAT_COMBAT).not.toBe(EnemySwatProfile.BASE_SWAT_COMBAT);
    expect(SwatTeamModule.SHIELD_COMBAT).toEqual(EnemySwatProfile.BASE_SHIELD_COMBAT);
    expect(SwatTeamModule.SHIELD_COMBAT).not.toBe(EnemySwatProfile.BASE_SHIELD_COMBAT);
  });
});
