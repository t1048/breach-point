import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as GFX from '../../src/gfx';
import { describe, expect, it } from 'vitest';
import { DataError, validateGeneratorTemplate } from '../../src/core/DataLoader';
import { DEDICATED_MOTIF_IDS as TYPES_DEDICATED_MOTIF_IDS, type BoxDef, type MotifId } from '../../src/core/types';
import { DEDICATED_MOTIF_IDS as MOTIF_DEDICATED_MOTIF_IDS, motifById, withMotifBias } from '../../src/world/Motif';
import { STAGE_H } from '../../src/world/MotifScenes';
import { buildScenery, SCENERY_PROPS } from '../../src/world/Scenery';
import { WorldBuilder } from '../../src/world/WorldBuilder';
import { buildSafeMinimalModularLayout, generateModularMapWithMeta } from '../../src/world/generator/ModularGenerator';
import {
  computeMetrics,
  doorLeafHeight,
  formatReport,
  generateSample,
  generateSamples,
  HALL_NAME,
  loadTemplate,
  seedList,
  SIZES,
} from './helpers/modularMetrics';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function readRawTemplate(size: 'house_compact' | 'house' | 'embassy'): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(ROOT, `public/data/generators/${size}.json`), 'utf8')) as Record<string, unknown>;
}

function cloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

describe('Phase 2: allowedMotifs, hospital bed_ward, clubhouse mini-stage (2-1 to 2-3)', () => {
  it('keeps DEDICATED_MOTIF_IDS identical between types.ts and Motif.ts', () => {
    expect(MOTIF_DEDICATED_MOTIF_IDS).toBe(TYPES_DEDICATED_MOTIF_IDS);
    expect([...MOTIF_DEDICATED_MOTIF_IDS].sort()).toEqual(['air_force_one', 'cargo_ship', 'cruise_liner', 'ferry', 'hotel', 'supermarket']);
  });

  it('validates allowedMotifs and subRoomLayout in DataLoader (positive & negative cases)', () => {
    const house = loadTemplate('house');
    const embassy = loadTemplate('embassy');
    expect(house.modules.length).toBeLessThanOrEqual(32);
    expect(embassy.modules.length).toBeLessThanOrEqual(32);
    const houseWard = house.modules.find((m) => m.id === 'bed_ward');
    const embassyWard = embassy.modules.find((m) => m.id === 'bed_ward');
    expect(houseWard?.allowedMotifs).toEqual(['hospital']);
    expect(houseWard?.subRoomLayout).toBe('double_loaded');
    expect(embassyWard?.allowedMotifs).toEqual(['hospital']);
    expect(embassyWard?.subRoomLayout).toBe('double_loaded');

    const base = readRawTemplate('house');
    const expectReject = (mutate: (raw: Record<string, unknown>) => void, label: string): void => {
      const copy = cloneJson(base);
      mutate(copy);
      expect(() => validateGeneratorTemplate(copy, `test:${label}`), label).toThrow(DataError);
    };

    const wardOf = (raw: Record<string, unknown>): Record<string, unknown> =>
      (raw.modules as Record<string, unknown>[]).find((m) => m.id === 'bed_ward')!;

    // Empty allowedMotifs
    expectReject((raw) => {
      wardOf(raw).allowedMotifs = [];
    }, 'empty allowedMotifs');

    // Unknown motif ID
    expectReject((raw) => {
      wardOf(raw).allowedMotifs = ['nonexistent_motif'];
    }, 'unknown motif');

    // Dedicated motif IDs
    for (const dm of ['air_force_one', 'supermarket', 'cargo_ship']) {
      expectReject((raw) => {
        wardOf(raw).allowedMotifs = [dm];
      }, `dedicated motif ${dm}`);
    }

    // Duplicate motif ID
    expectReject((raw) => {
      wardOf(raw).allowedMotifs = ['hospital', 'hospital'];
    }, 'duplicate motif');

    // minCount > 0 with allowedMotifs (MOT-2)
    expectReject((raw) => {
      wardOf(raw).minCount = 1;
    }, 'minCount > 0');

    // entry / stair_core with allowedMotifs (MOT-2)
    expectReject((raw) => {
      const entry = (raw.modules as Record<string, unknown>[]).find((m) => m.category === 'entry')!;
      entry.minCount = 0;
      entry.allowedMotifs = ['hospital'];
    }, 'entry with allowedMotifs');

    expectReject((raw) => {
      const core = (raw.modules as Record<string, unknown>[]).find((m) => m.category === 'stair_core')!;
      core.minCount = 0;
      core.allowedMotifs = ['hospital'];
    }, 'stair_core with allowedMotifs');

    // fallbackModuleId with allowedMotifs (MOT-2)
    expectReject((raw) => {
      const fb = (raw.modules as Record<string, unknown>[]).find((m) => m.id === raw.fallbackModuleId)!;
      fb.minCount = 0;
      fb.allowedMotifs = ['hospital'];
    }, 'fallbackModuleId with allowedMotifs');

    // V-6 re-check on non-motif-restricted modules only:
    // If every B1 general indoor module has allowedMotifs, validation must fail.
    expectReject((raw) => {
      for (const m of raw.modules as Record<string, unknown>[]) {
        const levels = m.allowedLevels as number[];
        if (
          levels.includes(-1) &&
          !m.outdoor &&
          m.category !== 'stair_core' &&
          m.category !== 'corridor'
        ) {
          m.minCount = 0;
          m.allowedMotifs = ['hospital'];
        }
      }
    }, 'V-6 non-1F level only has motif-restricted general modules');

    // Invalid subRoomLayout
    expectReject((raw) => {
      wardOf(raw).subRoomLayout = 'circular';
    }, 'invalid subRoomLayout');

    // double_loaded with < 3 subRooms
    expectReject((raw) => {
      const w = wardOf(raw);
      w.subRooms = (w.subRooms as unknown[]).slice(0, 2);
    }, 'double_loaded with < 3 subRooms');
  });

  it('MOT-1: withMotifBias zeroes weight and clears allowedLevels for disallowed motifs while preserving module count', () => {
    const house = loadTemplate('house');
    const hosp = withMotifBias(house, motifById('hospital'));
    const bank = withMotifBias(house, motifById('bank'));
    expect(hosp.modules.length).toBe(house.modules.length);
    expect(bank.modules.length).toBe(house.modules.length);

    const hospWard = hosp.modules.find((m) => m.id === 'bed_ward')!;
    const bankWard = bank.modules.find((m) => m.id === 'bed_ward')!;
    expect(hospWard.weight).toBeGreaterThan(0);
    expect(hospWard.allowedLevels.length).toBeGreaterThan(0);
    expect(bankWard.weight).toBe(0);
    expect(bankWard.allowedLevels).toEqual([]);

    // Synthetic check: even when all generic non-1F general rooms have weight 0,
    // a disallowed motif-only module must never be picked on non-1F fallback.
    const synth = cloneJson(readRawTemplate('house_compact'));
    const mods = synth.modules as Record<string, unknown>[];
    for (const m of mods) {
      if (
        (m.allowedLevels as number[]).includes(1) &&
        !m.outdoor &&
        m.category !== 'stair_core' &&
        m.category !== 'corridor'
      ) {
        m.weight = 0;
      }
    }
    mods.push({
      id: 'hosp_only_2f',
      name: '病院専用室',
      category: 'wing_private',
      allowedLevels: [1],
      minCount: 0,
      maxCount: 2,
      weight: 50,
      width: { min: 4, max: 5 },
      depth: { min: 4, max: 5 },
      exteriorRequirement: 'interior_ok',
      roofStyle: 'stackable',
      doubleHeightChance: 0,
      private: false,
      spawnWeight: 1,
      furniture: [],
      allowedMotifs: ['hospital'],
    });
    const validated = validateGeneratorTemplate(synth, 'synth:mot1');
    if (validated.type !== 'modular') throw new Error('expected modular');
    const leaf = doorLeafHeight();
    for (const seed of seedList(8, 2003)) {
      const { meta } = generateModularMapWithMeta(validated, seed, 'random_small', leaf, 'office');
      const used = Object.values(meta.roomMeta).map((r) => r.moduleDefId);
      expect(used).not.toContain('hosp_only_2f');
    }
  });

  it('T-FB (FB-1): buildSafeMinimalModularLayout is invariant to allowedMotifs modules', () => {
    for (const size of ['house', 'embassy'] as const) {
      const tpl = loadTemplate(size);
      const stripped = { ...tpl, modules: tpl.modules.filter((m) => !m.allowedMotifs) };
      for (const profile of tpl.storyProfiles) {
        if (profile.weight <= 0) continue;
        const a = buildSafeMinimalModularLayout(tpl, profile);
        const b = buildSafeMinimalModularLayout(stripped, profile);
        expect(JSON.stringify(a), `${size}:${profile.id}`).toBe(JSON.stringify(b));
      }
    }
  });

  it('builds scenery geometry for new Phase 2 stage props (mic_stand, speaker)', () => {
    const mat = () => new GFX.MeshStandardMaterial();
    for (const prop of ['mic_stand', 'speaker'] as const) {
      expect(SCENERY_PROPS.has(prop), prop).toBe(true);
      const g = buildScenery({ x: 0, z: 0, width: 0.5, depth: 0.5, height: 1.2, prop }, mat);
      expect(g, prop).not.toBeNull();
      expect(g!.children.length, prop).toBeGreaterThanOrEqual(2);
    }
  });

  it('WorldBuilder.buildFloorSlabs renders raised stage box with topMat on all faces and no ceiling-under', () => {
    const stageDef: BoxDef = { x: 0, z: 0, y: 0, width: 4, depth: 2.2, height: STAGE_H, material: 'wood' };
    const map = {
      id: 'test_stage_wb',
      name: 'test',
      motif: 'clubhouse' as MotifId,
      ceilingHeight: 3.2,
      storyHeight: 3.2,
      floor: { width: 20, depth: 20 },
      playerSpawn: { x: 0, y: 0, z: 8, yaw: 0 },
      allies: [],
      walls: [],
      doors: [],
      windows: [],
      covers: [],
      entities: [],
      rooms: [
        { id: 'hall_1F_0', name: 'メインラウンジ', x: 0, z: 0, width: 10, depth: 10, floorY: 0, ceilingY: 3.2 },
        { id: 'cellar_B1_0', name: '地下倉庫', x: 0, z: 0, width: 10, depth: 10, floorY: -3.2, ceilingY: 0 },
      ],
      floors: [stageDef],
      stairs: [],
      items: [],
    };
    const texCache = new Map<string, GFX.Texture>();
    const namedTex = (n: string): GFX.Texture => {
      let t = texCache.get(n);
      if (!t) {
        t = new GFX.Texture();
        t.name = n;
        texCache.set(n, t);
      }
      return t;
    };
    const stubTextures = {
      get: (n: string) => namedTex(n),
      getDecal: (k: string) => namedTex(`decal:${k}`),
      getDerivedMaps: () => ({ bumpMap: namedTex('bump'), roughnessMap: namedTex('rough') }),
    } as unknown as ConstructorParameters<typeof WorldBuilder>[1];

    const rayTex = (wb: WorldBuilder, from: GFX.Vector3, dir: GFX.Vector3): string | undefined => {
      wb.root.updateMatrixWorld(true);
      const ray = new GFX.Raycaster(from, dir.normalize(), 0, 10);
      const meshes: GFX.Object3D[] = [];
      wb.root.traverse((o) => {
        const m = o as GFX.Mesh;
        if (m.isMesh && (m.material as GFX.MeshStandardMaterial).map) meshes.push(m);
      });
      const hit = ray.intersectObjects(meshes, false)[0];
      return ((hit?.object as GFX.Mesh | undefined)?.material as GFX.MeshStandardMaterial | undefined)?.map?.name;
    };

    const wbStage = new WorldBuilder(map, stubTextures);
    let underCount = 0;
    wbStage.root.traverse((o) => {
      if (o instanceof GFX.Mesh && o.name === 'ceiling-under') underCount++;
    });
    expect(underCount).toBe(0);
    // Both top face and side face of raised stage box must use 'wood' (topMat), not basement ceiling 'concrete'
    expect(rayTex(wbStage, new GFX.Vector3(0, 1.0, 0), new GFX.Vector3(0, -1, 0))).toBe('wood');
    expect(rayTex(wbStage, new GFX.Vector3(0, 0.18, 2.5), new GFX.Vector3(0, 0, -1))).toBe('wood');
    expect(rayTex(wbStage, new GFX.Vector3(3.0, 0.18, 0), new GFX.Vector3(-1, 0, 0))).toBe('wood');
    wbStage.dispose();
  });

  it('T-STAGE (NAV-2): clubhouse mini-stage satisfies height, prop elevation, cover clearance, and person clearance', () => {
    const leaf = doorLeafHeight();
    let checkedStages = 0;
    for (const size of ['house', 'embassy'] as const) {
      for (const seed of seedList(16, 1009)) {
        const s = generateSample(size, 'clubhouse', seed, leaf);
        const hallName = HALL_NAME.clubhouse!;
        const hall = s.map.rooms.find((r) => (r.name.replace(/\d+$/, '') || r.name) === hallName && !r.outdoor);
        if (!hall) continue;
        const hy = hall.floorY ?? 0;
        const hx0 = hall.x - hall.width / 2;
        const hx1 = hall.x + hall.width / 2;
        const hz0 = hall.z - hall.depth / 2;
        const hz1 = hall.z + hall.depth / 2;
        const stageBoxes = (s.map.floors ?? []).filter((f) => {
          const top = (f.y ?? 0) + f.height;
          return top - hy >= 0.28 && top - hy <= 0.45 && f.x >= hx0 && f.x <= hx1 && f.z >= hz0 && f.z <= hz1;
        });
        if (stageBoxes.length === 0) continue;
        checkedStages++;
        const st = stageBoxes[0]!;
        const top = (st.y ?? 0) + st.height;
        expect(top - hy).toBeGreaterThanOrEqual(0.3);
        expect(top - hy).toBeLessThanOrEqual(0.4);
        expect(top - hy).toBeLessThan(0.45);
        expect(st.material).toBe('wood');

        const sr = {
          x0: st.x - st.width / 2,
          z0: st.z - st.depth / 2,
          x1: st.x + st.width / 2,
          z1: st.z + st.depth / 2,
        };

        // On-stage props sit at hy + STAGE_H
        const onStage = s.map.covers.filter(
          (c) => (c.prop === 'mic_stand' || c.prop === 'speaker') && c.x >= sr.x0 && c.x <= sr.x1 && c.z >= sr.z0 && c.z <= sr.z1,
        );
        expect(onStage.length, `${size}:${seed} on-stage props`).toBeGreaterThanOrEqual(2);
        for (const p of onStage) {
          expect(Math.abs((p.y ?? 0) - top), `${size}:${seed} ${p.prop} y`).toBeLessThan(0.02);
        }

        // No floor-level cover overlaps stageRect
        for (const c of s.map.covers) {
          if (Math.abs((c.y ?? 0) - hy) >= 0.2) continue;
          const yaw = (((c.yaw ?? 0) % 180) + 180) % 180;
          const swap = Math.abs(yaw - 90) < 1;
          const cw = swap ? c.depth : c.width;
          const cd = swap ? c.width : c.depth;
          const cr = { x0: c.x - cw / 2, z0: c.z - cd / 2, x1: c.x + cw / 2, z1: c.z + cd / 2 };
          const overlaps = cr.x0 < sr.x1 - 1e-4 && cr.x1 > sr.x0 + 1e-4 && cr.z0 < sr.z1 - 1e-4 && cr.z1 > sr.z0 + 1e-4;
          expect(overlaps, `${size}:${seed} floor cover ${c.prop} buried in stage`).toBe(false);
        }

        // No person inside stageRect (+0.4m)
        const persons = [
          { x: s.map.playerSpawn.x, y: s.map.playerSpawn.y, z: s.map.playerSpawn.z },
          ...s.map.allies.map((a) => ({ x: a.x, y: a.y ?? 0, z: a.z })),
          ...s.map.entities.map((e) => ({ x: e.x, y: e.y ?? 0, z: e.z })),
        ];
        for (const p of persons) {
          if (Math.abs(p.y - hy) >= 0.6) continue;
          const insidePad = p.x >= sr.x0 - 0.4 && p.x <= sr.x1 + 0.4 && p.z >= sr.z0 - 0.4 && p.z <= sr.z1 + 0.4;
          expect(insidePad, `${size}:${seed} person inside stage+0.4m`).toBe(false);
        }
      }
    }
    expect(checkedStages).toBeGreaterThanOrEqual(5);
  }, 60_000);

  it('meets all Phase 2 acceptance metrics on seeds=24 (M1, M3, M4, M7, GEN, invariants)', () => {
    const SEEDS = 24;
    const samples = generateSamples({ seeds: SEEDS });
    const report = computeMetrics(samples);
    console.log(`\n=== Phase 2 metrics (${SEEDS} seeds) ===\n${formatReport(report)}\n`);

    // M1: hospitalWard.bySize mapsWithWard3 on house + embassy >= 50%
    const hwMaps = report.hospitalWard.bySize.house.maps + report.hospitalWard.bySize.embassy.maps;
    const hwWard3 = report.hospitalWard.bySize.house.mapsWithWard3 + report.hospitalWard.bySize.embassy.mapsWithWard3;
    expect(hwMaps).toBeGreaterThan(0);
    expect(hwWard3 / hwMaps, `M1 mapsWithWard3 ${hwWard3}/${hwMaps}`).toBeGreaterThanOrEqual(0.5);

    // M3: clubhouseStage withStage >= 0.8 * eligibleMaps
    expect(report.clubhouseStage.eligibleMaps).toBeGreaterThan(0);
    expect(
      report.clubhouseStage.withStage,
      `M3 clubhouseStage ${report.clubhouseStage.withStage}/${report.clubhouseStage.eligibleMaps}`,
    ).toBeGreaterThanOrEqual(Math.ceil(0.8 * report.clubhouseStage.eligibleMaps));

    // M4: no regression on clubhouse piano + bar
    const clubH = report.signature['clubhouse:house_compact']!;
    const clubM = report.signature['clubhouse:house']!;
    expect((clubH.allInHall + clubM.allInHall) / (clubH.maps + clubM.maps)).toBeGreaterThanOrEqual(18 / 24);

    // M7: defs >= 1 on house & embassy, >= 50% of hospital maps have bed_ward, violations === 0
    expect(report.motifModules.house.defs).toBeGreaterThanOrEqual(1);
    expect(report.motifModules.embassy.defs).toBeGreaterThanOrEqual(1);
    for (const size of SIZES) expect(report.motifModules[size].violations).toBe(0);
    const hospMaps = samples.filter((s) => s.motif === 'hospital' && (s.size === 'house' || s.size === 'embassy'));
    const hospWithWard = hospMaps.filter((s) =>
      Object.values(s.meta.roomMeta).some((rm) => rm.moduleDefId === 'bed_ward'),
    ).length;
    expect(hospWithWard / hospMaps.length, `M7 hospital with bed_ward ${hospWithWard}/${hospMaps.length}`).toBeGreaterThanOrEqual(0.5);

    // [GEN]: fallbackRate (+1pt) and avgAttemptsUsed (+20%) vs baseline
    expect(report.generation.house_compact.fallbackRate).toBeLessThanOrEqual(0.01);
    expect(report.generation.house.fallbackRate).toBeLessThanOrEqual(0.024);
    expect(report.generation.embassy.fallbackRate).toBeLessThanOrEqual(0.01);
    expect(report.generation.house_compact.avgAttemptsUsed).toBeLessThanOrEqual(1.81 * 1.2);
    expect(report.generation.house.avgAttemptsUsed).toBeLessThanOrEqual(10.83 * 1.2);
    expect(report.generation.embassy.avgAttemptsUsed).toBeLessThanOrEqual(4.32 * 1.2);

    // Invariants
    for (const size of SIZES) {
      expect(report.stairs[size].unguardedLength).toBe(0);
      expect(report.stairs[size].flightSideUnguardedLength).toBe(0);
    }
    expect(report.doubleHeight.unguardedLength).toBe(0);
    for (const [k, ap] of Object.entries(report.approach)) {
      expect(ap.assaultLaneViolations, `assaultLaneViolations ${k}`).toBe(0);
    }
  }, 180_000);
});
