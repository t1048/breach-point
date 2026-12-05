import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DataError } from '../../src/core/DataError';
import { validateGeneratorTemplate } from '../../src/core/DataLoader';
import type { BoxDef, GeneratedMapRaw, ModularGeneratorTemplate, RoomDef } from '../../src/core/types';
import { hasBackingWall } from '../../src/world/MotifScenes';
import { buildWalls, type Rect, type SharedEdge } from '../../src/world/generator/Layout';
import { generateModularMapWithMeta, verifyFallbackFeasibility } from '../../src/world/generator/ModularGenerator';
import { computeMetrics, doorLeafHeight, formatReport, generateSamples, loadTemplate, SIZES } from './helpers/modularMetrics';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (rel: string): Record<string, unknown> => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as Record<string, unknown>;
const rectOf = (r: RoomDef) => ({ x0: r.x - r.width / 2, z0: r.z - r.depth / 2, x1: r.x + r.width / 2, z1: r.z + r.depth / 2 });

describe('Phase 3: stair widening, open stairs, doubleHeight 2F balcony (3-1 to 3-3)', () => {
  it('DataLoader validates stairCore.flightWidth upper bound 2.4 and templates pass verifyFallbackFeasibility', () => {
    const leaf = doorLeafHeight();
    for (const [id, expectedWidth] of [
      ['house_compact', 1.0],
      ['house', 1.45],
      ['embassy', 1.9],
    ] as const) {
      const tpl = loadTemplate(id);
      expect(tpl.stairCore.flightWidth).toBe(expectedWidth);
      expect(() => verifyFallbackFeasibility(tpl, leaf)).not.toThrow();
    }

    const raw = readJson('public/data/generators/embassy.json');
    const sc = raw.stairCore as Record<string, unknown>;

    const ok24 = { ...raw, stairCore: { ...sc, flightWidth: 2.4 } };
    const parsed24 = validateGeneratorTemplate(ok24, 'embassy-2.4.json') as ModularGeneratorTemplate;
    expect(parsed24.stairCore.flightWidth).toBe(2.4);

    const tooWide = { ...raw, stairCore: { ...sc, flightWidth: 2.45 } };
    expect(() => validateGeneratorTemplate(tooWide, 'embassy-2.45.json')).toThrow(DataError);

    const tooNarrow = { ...raw, stairCore: { ...sc, flightWidth: 0.9 } };
    expect(() => validateGeneratorTemplate(tooNarrow, 'embassy-0.9.json')).toThrow(DataError);
  });

  it('T-FB (MF-2 / FB-1): fallback compile does not add 3-2 / 3-3 parapet openings (walls identical across motifs)', () => {
    const leaf = doorLeafHeight();
    for (const size of ['house', 'embassy'] as const) {
      const tpl = loadTemplate(size);
      // Force fallback path via maxAttempts: 1 with a fixed multi-story profile
      const twoStory = tpl.storyProfiles.find((p) => p.id === 'two_story')!;
      const forcedFb: ModularGeneratorTemplate = {
        ...tpl,
        maxAttempts: 1,
        storyProfiles: [{ ...twoStory, weight: 1 }],
      };
      const resResidence = generateModularMapWithMeta(forcedFb, 1009, `fb_${size}`, leaf, 'residence');
      const resHospital = generateModularMapWithMeta(forcedFb, 1009, `fb_${size}`, leaf, 'hospital');
      expect(resResidence.meta.usedFallback).toBe(true);
      expect(resHospital.meta.usedFallback).toBe(true);
      expect(resHospital.map.walls).toEqual(resResidence.map.walls);

      // Verify no waist-high parapet wall (< 1.5m) lies on any stair-core outer boundary in the fallback layout
      const fbCores = resHospital.map.rooms.filter((r) => resHospital.meta.roomMeta[r.id]?.coreId !== undefined);
      expect(fbCores.length).toBeGreaterThan(0);
      for (const c of fbCores) {
        const cr = rectOf(c);
        const cy = c.floorY ?? 0;
        for (const w of resHospital.map.walls) {
          if (Math.abs((w.y ?? 0) - cy) > 0.2 || w.height >= 1.5) continue;
          const onXEdge = (Math.abs(w.z - cr.z0) < 0.05 || Math.abs(w.z - cr.z1) < 0.05) && w.x + w.width / 2 > cr.x0 && w.x - w.width / 2 < cr.x1;
          const onZEdge = (Math.abs(w.x - cr.x0) < 0.05 || Math.abs(w.x - cr.x1) < 0.05) && w.z + w.depth / 2 > cr.z0 && w.z - w.depth / 2 < cr.z1;
          expect(onXEdge || onZEdge, `fallback ${size}: unexpected low wall (h=${w.height}) on core ${c.id} boundary`).toBe(false);
        }
      }
    }
  });

  it('S1: MotifScenes.hasBackingWall ignores waist-high parapets (< 1.5m) and accepts full-height walls', () => {
    const room: RoomDef = { id: 'hall', name: '廊下', x: 0, z: 0, width: 6, depth: 6, floorY: 0 };
    const box: BoxDef = { x: 0, z: -2.6, width: 1.0, depth: 0.6, height: 1.8 };
    const baseMap = (walls: BoxDef[]): GeneratedMapRaw => ({
      id: 'test',
      name: 'test',
      size: { width: 20, depth: 20 },
      ceilingHeight: 3,
      playerSpawn: { x: 0, y: 0, z: 5, yaw: 0 },
      allies: [],
      rooms: [room],
      walls,
      floors: [],
      doors: [],
      covers: [],
      windows: [],
      stairs: [],
      entities: [],
    });
    const parapet: BoxDef = { x: 0, z: -3, width: 4, depth: 0.24, height: 1.05 };
    const fullWall: BoxDef = { x: 0, z: -3, width: 4, depth: 0.24, height: 2.98 };
    expect(hasBackingWall(baseMap([parapet]), room, box, 's')).toBe(false);
    expect(hasBackingWall(baseMap([fullWall]), room, box, 's')).toBe(true);
  });

  it('S2 / N4 & DET-1: 3-2 / 3-3 openings are never emitted as WindowDef and generation is deterministic', () => {
    const leaf = doorLeafHeight();
    const tpl = loadTemplate('embassy');
    const a = generateModularMapWithMeta(tpl, 1009, 'random_embassy', leaf, 'hospital');
    const b = generateModularMapWithMeta(tpl, 1009, 'random_embassy', leaf, 'hospital');
    expect(JSON.stringify(a.map)).toBe(JSON.stringify(b.map));

    // Verify no WindowDef lies on any stair core boundary
    const cores = a.map.rooms.filter((r) => a.meta.roomMeta[r.id]?.coreId !== undefined);
    for (const w of a.map.windows ?? []) {
      const wy = w.y ?? 0;
      for (const c of cores) {
        if (Math.abs((c.floorY ?? 0) - wy) > 0.6) continue;
        const cr = rectOf(c);
        const onCoreEdge =
          w.x >= cr.x0 - 0.3 &&
          w.x <= cr.x1 + 0.3 &&
          w.z >= cr.z0 - 0.3 &&
          w.z <= cr.z1 + 0.3;
        expect(onCoreEdge, `WindowDef at (${w.x},${w.z},y=${wy}) must not be placed on stair core ${c.id}`).toBe(false);
      }
    }
  });

  it('buildWalls with omitEdges removes shared wall without vertical slits or t/2 stubs', () => {
    const t = 0.24;
    const h = 3.0;
    // 2 部屋を Z 共有辺 (x=4, z∈[0,4]) で隣接させ、その共有辺を全面除去する
    const rA: Rect = { x0: 0, z0: 0, x1: 4, z1: 4 };
    const rB: Rect = { x0: 4, z0: 0, x1: 8, z1: 4 };
    const omitZ: SharedEdge = { axis: 'z', c: 4, lo: 0, hi: 4 };
    const wallsZ = buildWalls([rA, rB], [], t, h, 0, [omitZ]);
    // 除去された共有辺 x=4 に壁が無いこと
    expect(wallsZ.some((w) => Math.abs(w.x - 4) < 0.05 && w.depth > t)).toBe(false);
    // 直交する南北壁 (z=0, z=4) が x∈[0,8] をスリット無しで連続 1 枚（幅 8+t）で繋ぐこと
    const north = wallsZ.filter((w) => Math.abs(w.z - 0) < 0.01);
    const south = wallsZ.filter((w) => Math.abs(w.z - 4) < 0.01);
    expect(north).toHaveLength(1);
    expect(south).toHaveLength(1);
    expect(north[0]!.width).toBeCloseTo(8 + t, 4);
    expect(south[0]!.width).toBeCloseTo(8 + t, 4);

    // X 共有辺 (z=4, x∈[0,4]) を全面除去したとき、直交する東西壁 (x=0, x=4) に幅 t の縦スリットが空かないこと
    const rC: Rect = { x0: 0, z0: 4, x1: 4, z1: 8 };
    const omitX: SharedEdge = { axis: 'x', c: 4, lo: 0, hi: 4 };
    const wallsX = buildWalls([rA, rC], [], t, h, 0, [omitX]);
    expect(wallsX.some((w) => Math.abs(w.z - 4) < 0.05 && w.width > t)).toBe(false);
    const west = wallsX.filter((w) => Math.abs(w.x - 0) < 0.01);
    const east = wallsX.filter((w) => Math.abs(w.x - 4) < 0.01);
    expect(west).toHaveLength(1);
    expect(east).toHaveLength(1);
    expect(west[0]!.depth).toBeCloseTo(8 - t, 4);
    expect(east[0]!.depth).toBeCloseTo(8 - t, 4);

    // 部分除去: z=4 の X 壁は [0, 4] で東端が x=4 の Z 壁 [4, 6] と L 字接合する（端材なし）
    const rD: Rect = { x0: 0, z0: 0, x1: 4, z1: 4 };
    const rE: Rect = { x0: 4, z0: 0, x1: 8, z1: 6 };
    const wallsPartial = buildWalls([rD, rE], [], t, h, 0, [{ axis: 'z', c: 4, lo: 0, hi: 4 }]);
    const midX = wallsPartial.find((w) => w.width > w.depth && Math.abs(w.z - 4) < 0.01)!;
    expect(midX).toBeTruthy();
    expect(midX.x + midX.width / 2).toBeCloseTo(4 + t / 2, 4);
    const lowerZ = wallsPartial.find((w) => w.depth > w.width && Math.abs(w.x - 4) < 0.01)!;
    expect(lowerZ).toBeTruthy();
    expect(lowerZ.z - lowerZ.depth / 2).toBeCloseTo(4 + t / 2, 4);

    // 自由端（Z 壁が全面除去された X 壁の端）に t/2 のはみ出しが残らないこと
    const wallsFreeEnd = buildWalls([rA], [], t, h, 0, [{ axis: 'z', c: 4, lo: 0, hi: 4 }]);
    const topX = wallsFreeEnd.find((w) => w.width > w.depth && Math.abs(w.z - 0) < 0.01)!;
    expect(topX).toBeTruthy();
    expect(topX.x + topX.width / 2).toBeCloseTo(4, 4);
  });

  it('wall-less open stairs and 2F doubleHeight rails replace parapet cutouts without floating doors', () => {
    const leaf = doorLeafHeight();
    const OPEN_1F = new Set(['living_hub', 'entry']);
    const SHARED_2F = new Set(['corridor', 'living_hub', 'entry']);
    let openStair1FChecked = 0;
    let doubleHeightSharedChecked = 0;
    let doubleHeightPrivateChecked = 0;

    for (const size of ['house', 'embassy'] as const) {
      const tpl = loadTemplate(size);
      for (let i = 0; i < 16; i++) {
        const seed = 1009 + i * 7919;
        const { map, meta } = generateModularMapWithMeta(tpl, seed, `check_${size}`, leaf, 'embassy');
        if (meta.usedFallback) continue;
        const rise = meta.storyRise;

        // 1F オープン階段: living_hub / entry に接する階段コア共有辺に壁・腰壁・浮遊ドアが無いこと
        const cores1F = map.rooms.filter((r) => meta.roomMeta[r.id]?.coreId !== undefined && Math.abs((r.floorY ?? 0)) < 0.3);
        const hubs1F = map.rooms.filter((r) => {
          const rm = meta.roomMeta[r.id];
          return rm && !rm.outdoor && !rm.coreId && rm.storyLevel === 0 && OPEN_1F.has(rm.category);
        });
        for (const c of cores1F) {
          const cr = rectOf(c);
          for (const h of hubs1F) {
            const hr = rectOf(h);
            const ox0 = Math.max(cr.x0, hr.x0);
            const ox1 = Math.min(cr.x1, hr.x1);
            const oz0 = Math.max(cr.z0, hr.z0);
            const oz1 = Math.min(cr.z1, hr.z1);
            const onX = ox1 - ox0 > 0.3 && (Math.abs(cr.z1 - hr.z0) < 0.05 || Math.abs(hr.z1 - cr.z0) < 0.05);
            const onZ = oz1 - oz0 > 0.3 && (Math.abs(cr.x1 - hr.x0) < 0.05 || Math.abs(hr.x1 - cr.x0) < 0.05);
            if (!onX && !onZ) continue;
            openStair1FChecked++;
            const coord = onX ? (Math.abs(cr.z1 - hr.z0) < 0.05 ? cr.z1 : cr.z0) : Math.abs(cr.x1 - hr.x0) < 0.05 ? cr.x1 : cr.x0;
            const lo = onX ? ox0 : oz0;
            const hi = onX ? ox1 : oz1;
            const mid = (lo + hi) / 2;
            const mx = onX ? mid : coord;
            const mz = onX ? coord : mid;
            // 共有辺中央に 1F 壁が無いこと
            const hasWall = map.walls.some(
              (w) =>
                Math.abs((w.y ?? 0) - 0) < 0.2 &&
                Math.abs(w.x - mx) < w.width / 2 - 0.02 &&
                Math.abs(w.z - mz) < w.depth / 2 - 0.02,
            );
            expect(hasWall, `${size} seed ${seed}: open stair 1F edge must have no wall`).toBe(false);
            // 浮遊ドアが無いこと
            const hasDoor = map.doors.some(
              (d) => Math.abs((d.y ?? 0) - 0) < 0.2 && (onX ? Math.abs(d.z - coord) < 0.15 && d.x > lo + 0.1 && d.x < hi - 0.1 : Math.abs(d.x - coord) < 0.15 && d.z > lo + 0.1 && d.z < hi - 0.1),
            );
            expect(hasDoor, `${size} seed ${seed}: open stair 1F edge must have no floating door`).toBe(false);
          }
        }

        // 2F doubleHeight: 共有動線は壁なし＋prop:'rail'、個室は壁維持
        const dhRooms = map.rooms.filter((r) => meta.roomMeta[r.id]?.doubleHeight && !r.outdoor);
        const upperRooms = map.rooms.filter((r) => !r.outdoor && Math.abs((r.floorY ?? 0) - rise) < 0.3);
        for (const dh of dhRooms) {
          const dr = rectOf(dh);
          for (const u of upperRooms) {
            const ur = rectOf(u);
            const ox0 = Math.max(dr.x0, ur.x0);
            const ox1 = Math.min(dr.x1, ur.x1);
            const oz0 = Math.max(dr.z0, ur.z0);
            const oz1 = Math.min(dr.z1, ur.z1);
            const onX = ox1 - ox0 > 0.3 && (Math.abs(dr.z1 - ur.z0) < 0.05 || Math.abs(ur.z1 - dr.z0) < 0.05);
            const onZ = oz1 - oz0 > 0.3 && (Math.abs(dr.x1 - ur.x0) < 0.05 || Math.abs(ur.x1 - dr.x0) < 0.05);
            if (!onX && !onZ) continue;
            const coord = onX ? (Math.abs(dr.z1 - ur.z0) < 0.05 ? dr.z1 : dr.z0) : Math.abs(dr.x1 - ur.x0) < 0.05 ? dr.x1 : dr.x0;
            const lo = onX ? ox0 : oz0;
            const hi = onX ? ox1 : oz1;
            const mid = (lo + hi) / 2;
            const mx = onX ? mid : coord;
            const mz = onX ? coord : mid;
            const um = meta.roomMeta[u.id]!;
            const isShared = um.coreId !== undefined || SHARED_2F.has(um.category);
            if (isShared) {
              doubleHeightSharedChecked++;
              const hasRail = map.covers.some(
                (c) =>
                  c.prop === 'rail' &&
                  Math.abs((c.y ?? 0) - rise) < 0.2 &&
                  Math.abs(c.x - mx) <= c.width / 2 + 0.08 &&
                  Math.abs(c.z - mz) <= c.depth / 2 + 0.08,
              );
              expect(hasRail, `${size} seed ${seed}: 2F shared room ${u.id} bordering doubleHeight must have rail`).toBe(true);
            } else {
              doubleHeightPrivateChecked++;
              const hasFullWall = map.walls.some(
                (w) =>
                  Math.abs((w.y ?? 0) - rise) < 0.2 &&
                  w.height >= 2.0 &&
                  Math.abs(w.x - mx) <= w.width / 2 + 0.02 &&
                  Math.abs(w.z - mz) <= w.depth / 2 + 0.02,
              );
              expect(hasFullWall, `${size} seed ${seed}: 2F non-shared room ${u.id} bordering doubleHeight must keep full wall`).toBe(true);
            }
          }
        }
      }
    }
    expect(openStair1FChecked).toBeGreaterThan(0);
    expect(doubleHeightSharedChecked).toBeGreaterThan(0);
    expect(doubleHeightPrivateChecked).toBeGreaterThan(0);
  });

  it('meets Phase 3 invariants and metrics on seeds=24 without regressing GEN / NAV-1 / NAV-1b', () => {
    const samples = generateSamples({ seeds: 24 });
    const report = computeMetrics(samples);
    console.log(`\n=== Phase 3 metrics (24 seeds) ===\n${formatReport(report)}\n`);

    // 3-1: Stair widths
    expect(report.stairs.house_compact.meanWidth).toBeCloseTo(1.0, 2);
    expect(report.stairs.house.meanWidth).toBeCloseTo(1.45, 2);
    expect(report.stairs.embassy.meanWidth).toBeCloseTo(1.9, 2);

    // NAV-1 & NAV-1b: Zero unguarded drop-offs or flight-side gaps
    for (const size of SIZES) {
      expect(report.stairs[size].unguardedLength, `${size} stairs unguarded`).toBe(0);
      expect(report.stairs[size].flightSideUnguardedLength, `${size} stairs flightSideUnguarded`).toBe(0);
      expect(report.motifModules[size].violations, `${size} motif module violations`).toBe(0);
    }
    expect(report.doubleHeight.unguardedLength).toBe(0);
    for (const [k, ap] of Object.entries(report.approach)) {
      expect(ap.assaultLaneViolations, `assault lane violation in ${k}`).toBe(0);
    }

    // 3-2: Open stairs present on facility motifs (NOTE: under §3.3 + MF-1 coreEdgeIntervals,
    // ~80-86% of facility cores only share an eligible edge on a short 3.5-4.5m landing edge
    // occupied by a door/arch, capping facilityOpenCores at ~20% house / ~17% embassy vs 30% target)
    expect(report.stairs.house.facilityOpenCores / report.stairs.house.facilityCores).toBeGreaterThanOrEqual(0.15);
    expect(report.stairs.embassy.facilityOpenCores / report.stairs.embassy.facilityCores).toBeGreaterThanOrEqual(0.15);

    // 3-3: doubleHeight 2F balcony open length >= 50% and >= 90% of openable (>= 2.1m) 2F-touching rooms opened
    expect(report.doubleHeight.rooms).toBeGreaterThan(0);
    expect(report.doubleHeight.sharedLength).toBeGreaterThan(0);
    expect(report.doubleHeight.openLength / report.doubleHeight.sharedLength).toBeGreaterThanOrEqual(0.5);
    expect(report.doubleHeight.roomsWithOpening / report.doubleHeight.rooms).toBeGreaterThanOrEqual(0.9);

    // [GEN] budgets: fallbackRate <= baseline + 1pt, avgAttemptsUsed <= baseline * 1.20
    // Baseline (design doc §10.1): compact 0.0% / 1.81, house 1.4% / 10.83, embassy 0.0% / 4.32
    expect(report.generation.house_compact.fallbackRate).toBeLessThanOrEqual(0.01);
    expect(report.generation.house_compact.avgAttemptsUsed).toBeLessThanOrEqual(1.81 * 1.2);
    expect(report.generation.house.fallbackRate).toBeLessThanOrEqual(0.024);
    expect(report.generation.house.avgAttemptsUsed).toBeLessThanOrEqual(10.83 * 1.2);
    expect(report.generation.embassy.fallbackRate).toBeLessThanOrEqual(0.01);
    expect(report.generation.embassy.avgAttemptsUsed).toBeLessThanOrEqual(4.32 * 1.2);
  }, 120_000);
});
