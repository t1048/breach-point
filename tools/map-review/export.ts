import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import type {
  AIProfile,
  AnyGeneratorTemplate,
  BoxDef,
  DoorConfig,
  MapData,
  MotifId,
  StageEntry,
} from '../../src/core/types.ts';
import type {
  FixedSeedPreset,
  MapReviewBreaker,
  MapReviewBundle,
  MapReviewIssue,
  MapReviewRecord,
  MapReviewStats,
} from './types.ts';

interface CliOptions {
  randomCount: number;
  stageIds: string[];
  extraSeeds: number[];
  outDir: string;
  noFixed: boolean;
  help: boolean;
}

interface GenerationJob {
  id: string;
  kind: 'fixed' | 'random';
  label: string;
  stageId: string;
  stageName: string;
  seed: number;
  explicitGeneratorId?: string;
  explicitMotifId?: MotifId | string;
}

function printUsage(): void {
  console.log(`Usage: node tools/map-review/export.ts [options]

Options:
  --random <n>         Number of random maps per stage (default: 3)
  --stage <id>         Filter to specific stage ID(s) (comma-separated or repeatable)
  --seeds <s1,s2,...>  Additional fixed seeds to generate for each target stage
  --out <dir>          Output directory (default: reports)
  --no-fixed           Skip fixed seeds from tools/map-review/fixed-seeds.json
  -h, --help           Show this help message`);
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    randomCount: 3,
    stageIds: [],
    extraSeeds: [],
    outDir: 'reports',
    noFixed: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--no-fixed') {
      opts.noFixed = true;
      continue;
    }
    if (arg === '--random') {
      const val = argv[++i];
      if (val === undefined) throw new Error('--random requires a number');
      const parsed = Number(val);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw new Error(`--random must be a non-negative integer (got "${val}")`);
      }
      opts.randomCount = parsed;
      continue;
    }
    if (arg === '--stage') {
      const val = argv[++i];
      if (val === undefined) throw new Error('--stage requires a stage ID');
      for (const part of val.split(',')) {
        const trimmed = part.trim();
        if (trimmed && !opts.stageIds.includes(trimmed)) {
          opts.stageIds.push(trimmed);
        }
      }
      continue;
    }
    if (arg === '--seeds') {
      const val = argv[++i];
      if (val === undefined) throw new Error('--seeds requires comma-separated numbers');
      for (const part of val.split(',')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) {
          throw new Error(`--seeds contains invalid number "${trimmed}"`);
        }
        opts.extraSeeds.push(parsed);
      }
      continue;
    }
    if (arg === '--out') {
      const val = argv[++i];
      if (val === undefined || !val.trim()) throw new Error('--out requires a directory path');
      opts.outDir = val.trim();
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return opts;
}

function readJsonFile(filePath: string): unknown {
  const text = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(text) as unknown;
}

function normalizeAssetPath(ref: string): string {
  return ref.replace(/^\.\//, '').replace(/^\//, '');
}

function escapeScriptContent(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}

function escapeJsonForScriptTag(json: string): string {
  return json.replace(/<\/script/gi, '<\\/script');
}

function inlineViewerAssets(
  html: string,
  cssAssets: Map<string, string>,
  jsChunks: Map<string, string>,
): string {
  let result = html;

  // Remove modulepreload links since all chunks are inlined
  result = result.replace(/<link\b[^>]*rel=["']modulepreload["'][^>]*>\s*/gi, '');

  // Inline <link rel="stylesheet" href="...">
  result = result.replace(/<link\b([^>]*)>/gi, (fullMatch, attrs: string) => {
    if (!/\brel=["']stylesheet["']/i.test(attrs)) return fullMatch;
    const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
    if (!hrefMatch) return fullMatch;
    const key = normalizeAssetPath(hrefMatch[1]!);
    const css = cssAssets.get(key);
    if (css === undefined) return fullMatch;
    return `<style>\n${css}\n</style>`;
  });

  // Inline <script ... src="..."></script>
  result = result.replace(
    /<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)><\/script>/gi,
    (fullMatch, beforeSrc: string, src: string, afterSrc: string) => {
      const key = normalizeAssetPath(src);
      const js = jsChunks.get(key);
      if (js === undefined) return fullMatch;
      const combinedAttrs = `${beforeSrc} ${afterSrc}`
        .replace(/\bcrossorigin(?:=["'][^"']*["'])?/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      const attrPrefix = combinedAttrs ? ` ${combinedAttrs}` : '';
      return `<script${attrPrefix}>\n${escapeScriptContent(js)}\n</script>`;
    },
  );

  return result;
}

async function buildSelfContainedViewerHtml(
  projectRoot: string,
  bundle: MapReviewBundle,
): Promise<string> {
  const viewerRoot = path.resolve(projectRoot, 'tools/map-review/viewer');
  if (!fs.existsSync(path.join(viewerRoot, 'index.html'))) {
    throw new Error(`Viewer entrypoint not found: ${path.join(viewerRoot, 'index.html')}`);
  }

  const buildResult = await build({
    root: viewerRoot,
    base: './',
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      rolldownOptions: {
        output: {
          codeSplitting: false,
        },
      },
    },
  });

  const outputs = (Array.isArray(buildResult) ? buildResult : [buildResult]).flatMap(
    (item) => ('output' in item ? item.output : []),
  );

  let htmlSource: string | undefined;
  const cssAssets = new Map<string, string>();
  const jsChunks = new Map<string, string>();

  for (const item of outputs) {
    if (item.type === 'asset') {
      const sourceText =
        typeof item.source === 'string'
          ? item.source
          : Buffer.from(item.source).toString('utf8');
      if (item.fileName.endsWith('.html')) {
        htmlSource = sourceText;
      } else if (item.fileName.endsWith('.css')) {
        cssAssets.set(normalizeAssetPath(item.fileName), sourceText);
      }
    } else if (item.type === 'chunk') {
      jsChunks.set(normalizeAssetPath(item.fileName), item.code);
    }
  }

  if (!htmlSource) {
    throw new Error('Vite build did not produce an HTML output for the viewer');
  }

  const inlinedHtml = inlineViewerAssets(htmlSource, cssAssets, jsChunks);
  const safePayload = escapeJsonForScriptTag(JSON.stringify(bundle));

  if (!inlinedHtml.includes('__MAP_REVIEW_PAYLOAD__')) {
    throw new Error('Viewer HTML does not contain __MAP_REVIEW_PAYLOAD__ placeholder');
  }

  return inlinedHtml.replace('__MAP_REVIEW_PAYLOAD__', () => safePayload);
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(scriptDir, '../..');
  const dataDir = path.join(projectRoot, 'public', 'data');
  const outDir = path.resolve(opts.outDir);

  const totalStart = performance.now();
  const server = await createServer({
    root: projectRoot,
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true },
    optimizeDeps: { noDiscovery: true },
  });

  let bundle: MapReviewBundle;
  try {
    const dataLoader = (await server.ssrLoadModule('/src/core/DataLoader.ts')) as {
      validateStages: (raw: unknown, source?: string) => StageEntry[];
      validateDoorConfig: (raw: unknown, source?: string) => DoorConfig;
      validateAIProfiles: (raw: unknown, source?: string) => AIProfile[];
      validateGeneratorTemplate: (raw: unknown, source?: string) => AnyGeneratorTemplate;
      validateGeneratorReferences: (tpl: AnyGeneratorTemplate, profiles: AIProfile[]) => void;
      validateMap: (raw: unknown, source?: string) => MapData;
      validateCrossReferences: (map: MapData, profiles: AIProfile[]) => void;
      modularDoorLeafHeight: (doorConfig: DoorConfig | undefined) => number;
      verifyModularFallback: (tpl: AnyGeneratorTemplate & { type: 'modular' }, doorLeafHeight: number) => void;
    };

    const generatorMod = (await server.ssrLoadModule('/src/world/generator/index.ts')) as {
      generateMap: (
        template: AnyGeneratorTemplate,
        seed: number,
        mapId: string,
        doorLeafHeight?: number,
        motifId?: MotifId,
      ) => unknown;
      pickStageVariant: (
        stage: StageEntry,
        seed: number,
        allowedMotifs?: readonly string[],
      ) => { generator: string; motif?: MotifId };
      normalizeSeed: (seed: number) => number;
      randomSeed: () => number;
    };

    const analyzerMod = (await server.ssrLoadModule('/tools/map-review/analyzer.ts')) as {
      analyzeGeneratedMap: (map: MapData) => { stats: MapReviewStats; issues: MapReviewIssue[] };
    };

    const breakerMod = (await server.ssrLoadModule('/src/world/BreakerPanel.ts')) as {
      findPanelPlacement: (
        layout: {
          rooms: MapData['rooms'];
          doors: MapData['doors'];
          windows: MapData['windows'];
          colliders: Array<{
            kind: 'wall' | 'cover';
            aabb: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
          }>;
        },
        seed?: number,
      ) => {
        x: number;
        y: number;
        z: number;
        nx: number;
        nz: number;
        room: MapData['rooms'][number];
      } | null;
    };

    const worldBuilderMod = (await server.ssrLoadModule('/src/world/WorldBuilder.ts')) as {
      boxToAABB: (def: BoxDef) => {
        min: { x: number; y: number; z: number };
        max: { x: number; y: number; z: number };
      };
    };

    // 1. Load & validate core data
    const stages = dataLoader.validateStages(
      readJsonFile(path.join(dataDir, 'stages.json')),
      'stages.json',
    );
    const doors = dataLoader.validateDoorConfig(
      readJsonFile(path.join(dataDir, 'doors.json')),
      'doors.json',
    );
    const doorLeafHeight = dataLoader.modularDoorLeafHeight(doors);
    const aiProfiles = dataLoader.validateAIProfiles(
      readJsonFile(path.join(dataDir, 'ai_profiles.json')),
      'ai_profiles.json',
    );

    const generatorsDir = path.join(dataDir, 'generators');
    const generatorFiles = fs
      .readdirSync(generatorsDir)
      .filter((f) => f.endsWith('.json'))
      .sort();
    const templates = new Map<string, AnyGeneratorTemplate>();
    for (const file of generatorFiles) {
      const tpl = dataLoader.validateGeneratorTemplate(
        readJsonFile(path.join(generatorsDir, file)),
        `generators/${file}`,
      );
      dataLoader.validateGeneratorReferences(tpl, aiProfiles);
      if (tpl.type === 'modular') {
        dataLoader.verifyModularFallback(tpl, doorLeafHeight);
      }
      templates.set(tpl.id, tpl);
    }

    const stageMap = new Map(stages.map((s) => [s.id, s]));
    if (opts.stageIds.length > 0) {
      for (const id of opts.stageIds) {
        if (!stageMap.has(id)) {
          throw new Error(`Unknown stage ID "${id}". Available: ${stages.map((s) => s.id).join(', ')}`);
        }
      }
    }
    const targetStages =
      opts.stageIds.length > 0
        ? stages.filter((s) => opts.stageIds.includes(s.id))
        : stages;
    const targetStageIdSet = new Set(targetStages.map((s) => s.id));

    // 2. Build generation job list
    const jobs: GenerationJob[] = [];

    if (!opts.noFixed) {
      const fixedSeedsPath = path.join(scriptDir, 'fixed-seeds.json');
      const presets = readJsonFile(fixedSeedsPath) as FixedSeedPreset[];
      presets.forEach((preset, idx) => {
        if (!targetStageIdSet.has(preset.stageId)) return;
        const stage = stageMap.get(preset.stageId);
        const normSeed = generatorMod.normalizeSeed(preset.seed);
        jobs.push({
          id: `fixed-${idx + 1}-${preset.stageId}-${normSeed}`,
          kind: 'fixed',
          label: preset.label,
          stageId: preset.stageId,
          stageName: stage?.name ?? preset.stageId,
          seed: normSeed,
          explicitGeneratorId: preset.generatorId,
          explicitMotifId: preset.motifId,
        });
      });
    }

    for (const stage of targetStages) {
      for (const rawSeed of opts.extraSeeds) {
        const normSeed = generatorMod.normalizeSeed(rawSeed);
        jobs.push({
          id: `seed-${stage.id}-${normSeed}`,
          kind: 'fixed',
          label: `指定シード (${normSeed})`,
          stageId: stage.id,
          stageName: stage.name,
          seed: normSeed,
        });
      }
    }

    for (const stage of targetStages) {
      for (let i = 0; i < opts.randomCount; i++) {
        const seed = generatorMod.randomSeed();
        jobs.push({
          id: `random-${stage.id}-${i + 1}-${seed}`,
          kind: 'random',
          label: `ランダム #${i + 1} (${seed})`,
          stageId: stage.id,
          stageName: stage.name,
          seed,
        });
      }
    }

    console.log(
      `[map-review] Generating ${jobs.length} map(s) across ${targetStages.length} stage(s)...`,
    );

    // 3. Execute batch generation
    const records: MapReviewRecord[] = [];
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i]!;
      const t0 = performance.now();
      let resolvedGeneratorId = job.explicitGeneratorId;
      let resolvedMotifId = job.explicitMotifId;

      try {
        const stage = stageMap.get(job.stageId);
        if (!stage) {
          throw new Error(`Stage "${job.stageId}" not found in stages.json`);
        }

        if (!resolvedGeneratorId) {
          const picked = generatorMod.pickStageVariant(stage, job.seed);
          resolvedGeneratorId = picked.generator;
          if (resolvedMotifId === undefined) {
            resolvedMotifId = picked.motif;
          }
        }

        const tpl = templates.get(resolvedGeneratorId);
        if (!tpl) {
          throw new Error(`Generator template "${resolvedGeneratorId}" not found`);
        }

        const rawMap = generatorMod.generateMap(
          tpl,
          job.seed,
          stage.id,
          doorLeafHeight,
          resolvedMotifId as MotifId | undefined,
        );
        const map = dataLoader.validateMap(rawMap, `generator:${tpl.id}#${job.seed}`);
        dataLoader.validateCrossReferences(map, aiProfiles);

        const { stats, issues } = analyzerMod.analyzeGeneratedMap(map);
        const status: MapReviewRecord['status'] = issues.some((x) => x.severity === 'error')
          ? 'error'
          : issues.some((x) => x.severity === 'warning')
            ? 'warning'
            : 'ok';

        let breaker: MapReviewBreaker | null | undefined;
        if (status !== 'error') {
          const colliders = [
            ...map.walls.map((w) => ({ kind: 'wall' as const, aabb: worldBuilderMod.boxToAABB(w) })),
            ...map.covers.map((c) => ({ kind: 'cover' as const, aabb: worldBuilderMod.boxToAABB(c) })),
          ];
          const panel = breakerMod.findPanelPlacement(
            { rooms: map.rooms, doors: map.doors, windows: map.windows, colliders },
            job.seed,
          );
          breaker = panel
            ? {
                x: panel.x,
                y: panel.y,
                z: panel.z,
                floorY: panel.room.floorY ?? 0,
                roomId: panel.room.id,
                roomName: panel.room.name,
              }
            : null;
        }

        const durationMs = Math.round((performance.now() - t0) * 100) / 100;
        const record: MapReviewRecord = {
          id: job.id,
          kind: job.kind,
          label: job.label,
          stageId: job.stageId,
          stageName: job.stageName,
          generatorId: resolvedGeneratorId,
          ...(resolvedMotifId !== undefined ? { motifId: resolvedMotifId } : {}),
          seed: job.seed,
          status,
          durationMs,
          map,
          stats,
          issues,
          ...(breaker !== undefined ? { breaker } : {}),
        };
        records.push(record);
        console.log(
          `  [${i + 1}/${jobs.length}] ${status.toUpperCase()} ${job.stageId} / ${resolvedGeneratorId}${resolvedMotifId ? ` (${resolvedMotifId})` : ''} #${job.seed} - ${durationMs}ms (issues: ${issues.length})`,
        );
      } catch (err) {
        const durationMs = Math.round((performance.now() - t0) * 100) / 100;
        const errorMessage = err instanceof Error ? err.message : String(err);
        const errorStack = err instanceof Error ? err.stack : undefined;
        records.push({
          id: job.id,
          kind: job.kind,
          label: job.label,
          stageId: job.stageId,
          stageName: job.stageName,
          generatorId: resolvedGeneratorId ?? stageMap.get(job.stageId)?.generator ?? 'unknown',
          ...(resolvedMotifId !== undefined ? { motifId: resolvedMotifId } : {}),
          seed: job.seed,
          status: 'error',
          durationMs,
          issues: [
            {
              severity: 'error',
              code: 'GENERATION_EXCEPTION',
              message: errorMessage,
            },
          ],
          errorMessage,
          ...(errorStack !== undefined ? { errorStack } : {}),
        });
        console.error(
          `  [${i + 1}/${jobs.length}] ERROR ${job.stageId} / ${resolvedGeneratorId ?? '?'} #${job.seed} - ${errorMessage}`,
        );
      }
    }

    bundle = {
      version: 1,
      generatedAt: new Date().toISOString(),
      records,
    };
  } finally {
    await server.close();
  }

  // 4. Write outputs
  fs.mkdirSync(outDir, { recursive: true });
  const jsonOutPath = path.join(outDir, 'map-review-data.json');
  fs.writeFileSync(jsonOutPath, JSON.stringify(bundle), 'utf8');

  const htmlOutPath = path.join(outDir, 'map-review.html');
  const htmlContent = await buildSelfContainedViewerHtml(projectRoot, bundle);
  fs.writeFileSync(htmlOutPath, htmlContent, 'utf8');

  const okCount = bundle.records.filter((r) => r.status === 'ok').length;
  const warnCount = bundle.records.filter((r) => r.status === 'warning').length;
  const errCount = bundle.records.filter((r) => r.status === 'error').length;
  const totalMs = Math.round((performance.now() - totalStart) * 100) / 100;

  console.log(
    `[map-review] Done in ${totalMs}ms | ok: ${okCount}, warning: ${warnCount}, error: ${errCount}`,
  );
  console.log(`[map-review] JSON: ${jsonOutPath}`);
  console.log(`[map-review] HTML: ${htmlOutPath}`);
}

main().catch((err) => {
  console.error('[map-review] Fatal error:', err);
  process.exitCode = 1;
});
