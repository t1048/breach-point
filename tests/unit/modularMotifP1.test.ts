import { describe, expect, it } from 'vitest';
import * as GFX from '../../src/gfx';
import { getLocale, setLocale, tRoomName } from '../../src/core/i18n';
import type { MotifId } from '../../src/core/types';
import {
  dressWithMotif,
  MOTIFS,
  motifById,
  roleOf,
  roomNameCandidates,
  SEEDED_MOTIF_IDS,
  withMotifBias,
  type RoomRole,
} from '../../src/world/Motif';
import { buildScenery, SCENERY_PROPS } from '../../src/world/Scenery';
import { generateModularMapWithMeta } from '../../src/world/generator/ModularGenerator';
import {
  computeMetrics,
  doorLeafHeight,
  generateSample,
  generateSamples,
  HALL_NAME,
  loadTemplate,
  SIZES,
  type SizeId,
} from './helpers/modularMetrics';

const ALL_ROLES: readonly RoomRole[] = [
  'wet',
  'service',
  'circ',
  'private',
  'work',
  'outdoor',
  'approach',
  'secure',
  'social',
  'stair',
];

const ROOF_TERRACE_MOTIFS: ReadonlySet<MotifId> = new Set<MotifId>([
  'office',
  'hospital',
  'bank',
  'datacenter',
  'museum',
  'biolab',
]);

const PROFILE_WEIGHT_MOTIFS: ReadonlySet<MotifId> = new Set<MotifId>([
  'warehouse',
  'diner',
  'bank',
  'datacenter',
  'hospital',
  'office',
  'embassy',
]);

const FACILITY_APPROACH_MOTIFS: ReadonlySet<MotifId> = new Set<MotifId>([
  'hospital',
  'bank',
  'clubhouse',
  'diner',
  'datacenter',
  'warehouse',
  'office',
  'embassy',
  'museum',
  'motel',
  'biolab',
]);

function analyticProfileProb(
  size: SizeId,
  motifId: MotifId,
  pred: (levels: readonly number[]) => boolean,
): number {
  const biased = withMotifBias(loadTemplate(size), motifById(motifId));
  let total = 0;
  let match = 0;
  for (const p of biased.storyProfiles) {
    total += p.weight;
    if (pred(p.levels)) match += p.weight;
  }
  return total > 0 ? match / total : 0;
}

describe('Phase 1: modular motif structure (1-1 to 1-4)', () => {
  it('T-PW (FB-2): profileWeight is valid, preserves zero-weight profiles, and meets M12 analytic probabilities', () => {
    for (const motif of MOTIFS) {
      for (const [profileId, mult] of Object.entries(motif.profileWeight)) {
        expect(mult, `${motif.id}.${profileId}`).toBeGreaterThan(0);
        expect(mult, `${motif.id}.${profileId}`).toBeLessThanOrEqual(5);
      }
      for (const size of SIZES) {
        const raw = loadTemplate(size);
        const biased = withMotifBias(raw, motif);
        expect(biased.storyProfiles.some((p) => p.weight > 0), `${motif.id}:${size}`).toBe(true);
        for (let i = 0; i < raw.storyProfiles.length; i++) {
          if (raw.storyProfiles[i]!.weight === 0) {
            expect(biased.storyProfiles[i]!.weight, `${motif.id}:${size}:${raw.storyProfiles[i]!.id}`).toBe(0);
          }
        }
      }
    }

    // M12 analytic probability assertions
    for (const m of ['warehouse', 'diner'] as const) {
      for (const sz of ['house_compact', 'house'] as const) {
        expect(analyticProfileProb(sz, m, (lv) => lv.length === 1), `${m}:${sz} flat`).toBeGreaterThanOrEqual(0.55);
      }
    }
    for (const m of ['bank', 'datacenter'] as const) {
      for (const sz of ['house', 'embassy'] as const) {
        expect(analyticProfileProb(sz, m, (lv) => lv.includes(-1)), `${m}:${sz} basement`).toBeGreaterThanOrEqual(0.50);
      }
    }
    for (const m of ['hospital', 'office', 'embassy'] as const) {
      for (const sz of ['house', 'embassy'] as const) {
        expect(analyticProfileProb(sz, m, (lv) => lv.includes(1)), `${m}:${sz} 2F`).toBeGreaterThanOrEqual(0.70);
      }
    }
  });

  it('T-NAME (NAME-1 / NAME-2): dressWithMotif keeps legacy name first per role and every candidate translates to English', () => {
    const prev = getLocale();
    setLocale('en');
    try {
      for (const motif of MOTIFS) {
        for (const role of ALL_ROLES) {
          const cands = roomNameCandidates(motif, role);
          expect(cands.length, `${motif.id}.${role}`).toBeGreaterThan(0);
          for (const name of cands) {
            expect(tRoomName(name), `${motif.id}.${role}:${name}`).not.toBe(name);
          }
        }
      }
      for (const [m, hallName] of Object.entries(HALL_NAME)) {
        if (hallName) expect(tRoomName(hallName), `hall:${m}:${hallName}`).not.toBe(hallName);
      }
    } finally {
      setLocale(prev);
    }

    // NAME-1 on dressWithMotif output
    const tpl = loadTemplate('embassy');
    const leaf = doorLeafHeight();
    for (const motifId of SEEDED_MOTIF_IDS) {
      if (motifId === 'residence') continue;
      const motif = motifById(motifId);
      const { map: raw } = generateModularMapWithMeta(tpl, 1009, 'random_embassy', leaf, motifId);
      const dressed = dressWithMotif(raw, 1009, motifId);
      for (const role of ALL_ROLES) {
        const hasNonRoofRole = raw.rooms.some(
          (r) =>
            roleOf(r.id) === role &&
            !(role === 'outdoor' && (r.floorY ?? 0) > 0.5 && ROOF_TERRACE_MOTIFS.has(motifId)),
        );
        if (!hasNonRoofRole) continue;
        const legacy = roomNameCandidates(motif, role)[0]!;
        const found = dressed.rooms.some((r) => (r.name.replace(/\d+$/, '') || r.name) === legacy);
        expect(found, `${motifId}.${role} missing legacy name "${legacy}"`).toBe(true);
      }
    }
  });

  it('T-DET (DET-1): full modular + motif dressing + scene generation is strictly deterministic', () => {
    const cases: [SizeId, MotifId, number][] = [
      ['house_compact', 'diner', 1009],
      ['house', 'clubhouse', 8928],
      ['embassy', 'hospital', 16847],
      ['embassy', 'bank', 24766],
    ];
    for (const [size, motif, seed] of cases) {
      const a = generateSample(size, motif, seed);
      const b = generateSample(size, motif, seed);
      expect(JSON.stringify(a.map), `${size}:${motif}:${seed}`).toBe(JSON.stringify(b.map));
    }
  });

  it('builds scenery geometry for all new Phase 1 approach props', () => {
    const mat = () => new GFX.MeshStandardMaterial();
    const newProps = [
      'bollard',
      'atm_kiosk',
      'valet_stand',
      'sign_board',
      'generator_unit',
      'flagpole',
      'ice_machine',
    ] as const;
    for (const prop of newProps) {
      expect(SCENERY_PROPS.has(prop), prop).toBe(true);
      const group = buildScenery({ x: 0, z: 0, width: 0.9, depth: 0.65, height: 1.15, prop }, mat);
      expect(group, prop).not.toBeNull();
      expect(group!.children.length, prop).toBeGreaterThanOrEqual(2);
    }
  });

  it('meets all Phase 1 acceptance metrics on seeds=24 (M4, M8, M10, M12, M13, GEN, invariants)', () => {
    const SEEDS = 24;
    const samples = generateSamples({ seeds: SEEDS });
    const report = computeMetrics(samples);

    // M8: floorVariance >= 25% across profileWeight motifs
    let fvDiffer = 0;
    let fvPairs = 0;
    for (const [key, v] of Object.entries(report.floorVariance)) {
      const motifId = key.split(':')[0] as MotifId;
      if (!PROFILE_WEIGHT_MOTIFS.has(motifId)) continue;
      fvDiffer += v.differ;
      fvPairs += v.pairs;
    }
    expect(fvPairs).toBeGreaterThan(0);
    expect(fvDiffer / fvPairs, `M8 floorVariance ${fvDiffer}/${fvPairs}`).toBeGreaterThanOrEqual(0.25);

    // M12: profileMix combined targets
    const sumMix = (keys: string[], field: 'flat' | 'basement' | 'upper') => {
      let num = 0;
      let den = 0;
      for (const k of keys) {
        const e = report.profileMix[k];
        if (!e) continue;
        num += e[field];
        den += e.n;
      }
      return { num, den, rate: den > 0 ? num / den : 0 };
    };
    const flatWD = sumMix(['warehouse:house_compact', 'warehouse:house', 'diner:house_compact', 'diner:house'], 'flat');
    expect(flatWD.rate, `M12 warehouse+diner flat ${flatWD.num}/${flatWD.den}`).toBeGreaterThanOrEqual(0.55);

    const baseBD = sumMix(['bank:house', 'bank:embassy', 'datacenter:house', 'datacenter:embassy'], 'basement');
    expect(baseBD.rate, `M12 bank+datacenter basement ${baseBD.num}/${baseBD.den}`).toBeGreaterThanOrEqual(0.50);

    const upperHOE = sumMix(
      ['hospital:house', 'hospital:embassy', 'office:house', 'office:embassy', 'embassy:embassy'],
      'upper',
    );
    expect(upperHOE.rate, `M12 hospital+office+embassy 2F ${upperHOE.num}/${upperHOE.den}`).toBeGreaterThanOrEqual(0.70);

    // M10: duplicateNames
    expect(report.duplicateNames.embassy.avgMax, 'M10 embassy avgMax').toBeLessThanOrEqual(5.0);
    expect(report.duplicateNames.embassy.worst, 'M10 embassy worst').toBeLessThanOrEqual(8);
    expect(report.duplicateNames.house.avgMax, 'M10 house avgMax').toBeLessThanOrEqual(4.0);

    // M4: signature props in main hall
    const sumSig = (keys: string[]) => {
      let all = 0;
      let total = 0;
      for (const k of keys) {
        const e = report.signature[k];
        if (!e) continue;
        all += e.allInHall;
        total += e.maps;
      }
      return { all, total, rate: total > 0 ? all / total : 0 };
    };
    const clubSig = sumSig(['clubhouse:house_compact', 'clubhouse:house']);
    expect(clubSig.rate, `M4 clubhouse ${clubSig.all}/${clubSig.total}`).toBeGreaterThanOrEqual(18 / 24);

    const bankSig = sumSig(['bank:house', 'bank:embassy']);
    expect(bankSig.rate, `M4 bank ${bankSig.all}/${bankSig.total}`).toBeGreaterThanOrEqual(22 / 24);

    const dinerSig = sumSig(['diner:house_compact', 'diner:house']);
    expect(dinerSig.rate, `M4 diner ${dinerSig.all}/${dinerSig.total}`).toBeGreaterThanOrEqual(18 / 24);

    const hospSig = sumSig(['hospital:house_compact', 'hospital:house', 'hospital:embassy']);
    expect(hospSig.rate, `M4 hospital ${hospSig.all}/${hospSig.total}`).toBeGreaterThanOrEqual(30 / 36);

    // M13: approach props, minSpawnDist, assaultLaneViolations
    for (const [key, ap] of Object.entries(report.approach)) {
      const motifId = key.split(':')[0] as MotifId;
      expect(ap.assaultLaneViolations, `M13 assaultLaneViolations ${key}`).toBe(0);
      // PropClearance の SPAWN_CLEAR と同じく、箱の端からの距離で測る
      expect(ap.minSpawnDist, `M13 minSpawnDist ${key}`).toBeGreaterThanOrEqual(1.4);
      if (FACILITY_APPROACH_MOTIFS.has(motifId)) {
        expect(ap.avgMotifProps, `M13 avgMotifProps ${key}`).toBeGreaterThanOrEqual(1.5);
      }
    }

    // [GEN]: fallbackRate (+1pt) and avgAttemptsUsed (+20%) vs baseline
    expect(report.generation.house_compact.fallbackRate).toBeLessThanOrEqual(0.01);
    expect(report.generation.house.fallbackRate).toBeLessThanOrEqual(0.024);
    expect(report.generation.embassy.fallbackRate).toBeLessThanOrEqual(0.01);
    expect(report.generation.house_compact.avgAttemptsUsed).toBeLessThanOrEqual(1.81 * 1.2);
    expect(report.generation.house.avgAttemptsUsed).toBeLessThanOrEqual(10.83 * 1.2);
    expect(report.generation.embassy.avgAttemptsUsed).toBeLessThanOrEqual(4.32 * 1.2);

    // Invariants
    for (const size of SIZES) {
      expect(report.motifModules[size].violations).toBe(0);
      expect(report.stairs[size].unguardedLength).toBe(0);
      expect(report.stairs[size].flightSideUnguardedLength).toBe(0);
    }
    expect(report.doubleHeight.unguardedLength).toBe(0);
  }, 180_000);
});
