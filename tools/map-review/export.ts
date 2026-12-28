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
  RoomDef,
  SiegeConfig,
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

type Rect = { x0: number; z0: number; x1: number; z1: number };

/** 盾の検査に使うゲーム側の関数（ssrLoadModule で読む） */
interface SiegeDeps {
  applySiegeDressing: (map: MapData, cfg: SiegeConfig['dressing']) => MapData;
  assignSiegePosts: (map: MapData, cfg: SiegeConfig['dressing']) => MapData;
  SIEGE_SHIELD_PROPS: ReadonlySet<string>;
  applyMissionRoster: (map: MapData) => MapData;
  motifById: (id: MotifId) => { props: { counter: string; tall: string; misc: string } };
  rectOf: (r: RoomDef) => Rect;
  xzOf: (b: BoxDef) => Rect;
  sameFloor: (a: number, b: number) => boolean;
  blocked: (covers: readonly BoxDef[], box: BoxDef, map: MapData, gap: number) => boolean;
  roomOpenings: (map: MapData, rect: Rect, y: number) => MapData['doors'];
  roomReach: (room: Rect, blockers: readonly Rect[], doors: MapData['doors']) => { unreached: number; labels: number[] };
}

/** 盾の寸法（幅・厚み・高さ）と、材質を建物から決めるときの系統。設計 siege-dressing.md §2.2・§2.3 */
const SIEGE_SHIELDS: Readonly<Record<string, readonly [number, number, number, 'counter' | 'tall' | 'misc']>> = {
  tipped_table: [1.6, 0.45, 0.94, 'counter'],
  tipped_desk: [1.4, 0.45, 0.94, 'counter'],
  tipped_low_table: [1.2, 0.4, 0.94, 'counter'],
  shoved_sofa: [1.8, 0.8, 0.94, 'misc'],
  stacked_chairs: [1.2, 0.6, 0.94, 'misc'],
  toppled_shelf: [1.6, 0.5, 1.2, 'tall'],
  stacked_boxes: [1.2, 0.6, 1.2, 'misc'],
  propped_mattress: [1.4, 0.3, 1.9, 'misc'],
};
/** 盾に替えてよい元の家具。これ以外の数が変わったら違反（機内の座席は固定なので除く） */
const SIEGE_MOVABLE = new Set([
  'table', 'dining_table', 'conf_table', 'banquet_table', 'desk', 'exec_desk', 'comm_desk', 'low_table', 'coffee_table',
  'sofa', 'shelf', 'bookshelf', 'metal_rack', 'tool_shelf', 'file_cabinet', 'chair', 'crates',
]);

const rectDist = (r: Rect, x: number, z: number): number =>
  Math.hypot(Math.max(r.x0 - x, 0, x - r.x1), Math.max(r.z0 - z, 0, z - r.z1));
const hit = (a: Rect, b: Rect, pad = 0): boolean =>
  a.x0 - pad < b.x1 - 1e-4 && b.x0 < a.x1 + pad - 1e-4 && a.z0 - pad < b.z1 - 1e-4 && b.z0 < a.z1 + pad - 1e-4;

function countProps(covers: readonly BoxDef[], keep: (prop: string) => boolean): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of covers) if (keep(c.prop ?? '')) out.set(c.prop ?? '', (out.get(c.prop ?? '') ?? 0) + 1);
  return out;
}

/** 盾を置く前（staged）と後（map）を比べ、設計 siege-dressing.md §9 の C1・C2・C4〜C7 を調べる */
function checkSiegeDressing(staged: MapData, map: MapData, cfg: SiegeConfig['dressing'], deps: SiegeDeps): MapReviewIssue[] {
  const issues: MapReviewIssue[] = [];
  const add = (severity: MapReviewIssue['severity'], code: string, message: string, room?: RoomDef): void => {
    issues.push({ severity, code, message, ...(room ? { roomId: room.id, floorY: room.floorY ?? 0 } : {}) });
  };
  const info = map.dressing;
  if (!info) return issues;

  // C1: 決定性と冪等
  const key = (m: MapData): string => JSON.stringify([m.covers, m.dressing]);
  if (key(deps.applySiegeDressing(staged, cfg)) !== key(map)) add('error', 'SIEGE_NONDETERMINISTIC', 'Dressing the same map twice gave different results.');
  if (key(deps.applySiegeDressing(map, cfg)) !== key(map)) add('error', 'SIEGE_NONDETERMINISTIC', 'Dressing a dressed map changed it.');

  // C2: 間取りと人物は同じ参照のまま
  for (const k of ['rooms', 'doors', 'walls', 'windows', 'floors', 'stairs', 'items', 'vehicles', 'entryPoints', 'allies', 'playerSpawn', 'entities'] as const) {
    if (staged[k] !== map[k]) add('error', 'SIEGE_LAYOUT_CHANGED', `Field "${k}" was replaced.`);
  }

  const shields = map.covers.filter((c) => deps.SIEGE_SHIELD_PROPS.has(c.prop ?? ''));
  const people = [...staged.entities, ...deps.applyMissionRoster(staged).entities];
  const roomOf = (b: BoxDef): RoomDef | undefined =>
    map.rooms
      .filter((r) => deps.sameFloor(r.floorY ?? 0, b.y ?? 0) && rectDist(deps.rectOf(r), b.x, b.z) === 0)
      .sort((a, b2) => a.width * a.depth - b2.width * b2.depth)[0];
  const sourceMaterials = new Set(staged.covers.map((c) => c.material));
  const dressedRooms = new Set<RoomDef>();

  /** 部屋の中の、床から 0.3〜1.6m にかかる壁 */
  const innerWalls = (room: RoomDef): Rect[] => {
    const r = deps.rectOf(room);
    const area = { x0: r.x0 + 0.32, z0: r.z0 + 0.32, x1: r.x1 - 0.32, z1: r.z1 - 0.32 };
    const y = room.floorY ?? 0;
    return map.walls
      .filter((w) => (w.y ?? 0) < y + 1.6 && (w.y ?? 0) + w.height > y + 0.3 && hit(deps.xzOf(w), area))
      .map((w) => deps.xzOf(w))
      .map((w) => ({ x0: Math.max(w.x0, area.x0), z0: Math.max(w.z0, area.z0), x1: Math.min(w.x1, area.x1), z1: Math.min(w.z1, area.z1) }));
  };

  for (const s of shields) {
    const room = roomOf(s);
    const label = `${s.prop} (${s.x}, ${s.z})`;
    const [w, d, h, family] = SIEGE_SHIELDS[s.prop!]!;
    const yaw = s.yaw ?? 0;
    const material = s.material;
    const materialOk =
      material !== undefined &&
      (material === 'metal' || material === (map.motif && map.motif !== 'residence' ? deps.motifById(map.motif).props[family] : 'wood') || sourceMaterials.has(material));
    if (s.width > w || s.depth !== d || s.height !== h || ![0, 90, 180, 270].includes(yaw) || !materialOk) {
      add('error', 'SIEGE_LAYOUT_CHANGED', `Shield ${label} has a wrong size, yaw or material (${String(material)}).`, room);
    }
    if (!room || room.outdoor) {
      add('error', 'SIEGE_BLOCKS_PATH', `Shield ${label} is not inside an indoor room.`);
      continue;
    }
    dressedRooms.add(room);

    // C4: 扉の前・隙間・裏に立てること
    const r = deps.xzOf(s);
    const rr = deps.rectOf(room);
    const gaps = [r.x0 - rr.x0, rr.x1 - r.x1, r.z0 - rr.z0, rr.z1 - r.z1].map((g) => g - 0.12);
    const others = map.covers.filter((c) => c !== s);
    if (gaps.some((g) => g < -1e-6 || (g > 0.5 + 1e-6 && g < 0.9 - 1e-6))) add('error', 'SIEGE_BLOCKS_PATH', `Shield ${label} leaves a half-open gap to a wall.`, room);
    if (deps.blocked(others, s, staged, 0.9)) add('error', 'SIEGE_BLOCKS_PATH', `Shield ${label} is too close to furniture, a doorway or stairs.`, room);
    const walls = innerWalls(room);
    if (walls.some((b) => hit(r, b, 0.9))) add('error', 'SIEGE_BLOCKS_PATH', `Shield ${label} is too close to a wall inside the room.`, room);
    if (s.prop !== 'propped_mattress') {
      const a = (yaw * Math.PI) / 180;
      const px = s.x - Math.sin(a) * (s.depth / 2 + 0.45);
      const pz = s.z - Math.cos(a) * (s.depth / 2 + 0.45);
      const solid = [...map.covers.filter((c) => deps.sameFloor(c.y ?? 0, room.floorY ?? 0)).map((c) => deps.xzOf(c)), ...walls];
      if (solid.some((b) => rectDist(b, px, pz) < 0.32 - 1e-6)) add('error', 'SIEGE_BLOCKS_PATH', `No room to stand behind shield ${label}.`, room);
    }

    // C5: 人物との重なり（編成後の位置も）
    for (const p of people) {
      if (deps.sameFloor(p.y ?? 0, s.y ?? 0) && rectDist(r, p.x, p.z) < 0.45 - 1e-6) add('error', 'SIEGE_OVERLAPS_PERSON', `Shield ${label} overlaps ${p.id}.`, room);
    }
  }

  // C4: 盾を入れる前につながっていた開口が、入れた後もつながる
  for (const room of dressedRooms) {
    const rect = deps.rectOf(room);
    const y = room.floorY ?? 0;
    const doors = [...deps.roomOpenings(staged, rect, y)];
    const feet: Rect[] = [];
    for (const st of map.stairs) {
      const low = deps.sameFloor(st.y ?? 0, y);
      if (!low && !deps.sameFloor((st.y ?? 0) + st.steps * st.rise, y)) continue;
      const foot = deps.xzOf({ x: st.x, z: st.z, width: st.width, depth: st.steps * st.run, height: 1, yaw: st.yaw });
      if (!hit(foot, rect)) continue;
      feet.push(foot);
      const a = (st.yaw * Math.PI) / 180;
      const reach = ((st.steps * st.run) / 2 + 0.4) * (low ? 1 : -1);
      const x = st.x + Math.sin(a) * reach;
      const z = st.z + Math.cos(a) * reach;
      if (rectDist(rect, x, z) === 0) doors.push({ id: st.id, x, z, yaw: 0, locked: false, maxAngle: 0 });
    }
    const fixed = [...innerWalls(room), ...feet];
    const reach = (covers: readonly BoxDef[]): { unreached: number; labels: number[] } =>
      deps.roomReach(rect, [...covers.filter((c) => deps.sameFloor(c.y ?? 0, y)).map((c) => deps.xzOf(c)), ...fixed], doors);
    const before = reach(staged.covers);
    const after = reach(map.covers);
    const cut = before.labels.some((l, i) => l >= 0 && (after.labels[i]! < 0 || before.labels.some((m, j) => m === l && after.labels[j] !== after.labels[i])));
    if (cut) add('error', 'SIEGE_BLOCKS_PATH', 'Shields cut off a doorway, arch or stairs in this room.', room);
    if (after.unreached > before.unreached) add('error', 'SIEGE_BLOCKS_PATH', 'Shields create a pocket nobody can walk into.', room);
  }

  // C6: 数
  const count = info.formations.length;
  const range = cfg.formations[map.id.includes('small') || map.id.includes('compact') ? 'small' : map.id.includes('embassy') ? 'large' : 'medium'];
  if (count > info.target || info.target < range.min || info.target > range.max) add('error', 'SIEGE_COUNT', `${count} formations for a target of ${info.target}.`);
  if (count < 2) add('warning', 'SIEGE_FEW', `Only ${count} formation(s) were placed.`);
  if (info.entryRoomId === null) add('warning', 'SIEGE_NO_ENTRY', 'No formation faces the main entrance.');

  // C7: 動かさない什器と建物の目玉
  const fixed = (prop: string): boolean =>
    !deps.SIEGE_SHIELD_PROPS.has(prop) && (!SIEGE_MOVABLE.has(prop) || (map.motif === 'air_force_one' && (prop === 'sofa' || prop === 'chair')));
  const before = countProps(staged.covers, fixed);
  const after = countProps(map.covers, fixed);
  for (const [prop, n] of before) if (after.get(prop) !== n) add('error', 'SIEGE_FIXED_REMOVED', `"${prop}" went from ${n} to ${after.get(prop) ?? 0}.`);
  const isBanquet = (prop: string): boolean => prop === 'banquet_table';
  if (countProps(staged.covers, isBanquet).size > countProps(map.covers, isBanquet).size) add('error', 'SIEGE_FIXED_REMOVED', 'The last banquet table was removed.');
  return issues;
}

/** C8: ミッション開始時の編成のあと、容疑者を盾の裏へ移した結果を調べる。count = 移した人数 */
function checkSiegePosts(map: MapData, cfg: SiegeConfig['dressing'], deps: SiegeDeps): { count: number; issues: MapReviewIssue[] } {
  const issues: MapReviewIssue[] = [];
  const bad = (message: string): void => void issues.push({ severity: 'error', code: 'SIEGE_POST_INVALID', message });
  const before = deps.applyMissionRoster(map);
  const after = deps.assignSiegePosts(before, cfg);
  if (JSON.stringify(deps.assignSiegePosts(after, cfg)) !== JSON.stringify(after)) bad('Assigning posts twice changed the map.');
  if (before.covers !== after.covers || before.entities.length !== after.entities.length) bad('Covers or the number of people changed.');
  const roomIdAt = (p: { x: number; z: number; y?: number }): string | undefined =>
    map.rooms
      .filter((r) => deps.sameFloor(r.floorY ?? 0, p.y ?? 0) && rectDist(deps.rectOf(r), p.x, p.z) === 0)
      .sort((a, b) => a.width * a.depth - b.width * b.depth)[0]?.id;
  let count = 0;
  after.entities.forEach((e, i) => {
    const old = before.entities[i]!;
    if (!e.post) {
      if (e !== old) bad(`${e.id} changed without a post.`);
      return;
    }
    count++;
    if (e.type !== 'suspect' || e.id !== old.id || e.profile !== old.profile || e.hp !== old.hp || e.y !== old.y || roomIdAt(e) !== roomIdAt(old)) {
      bad(`${e.id} is not the same suspect in the same room.`);
    }
    // 盾が敵側（正面）にあり、向きも合っている
    const { nx, nz, crouch } = e.post;
    const yaw = ((e.yaw ?? 0) * Math.PI) / 180;
    const solid = map.covers.filter((c) => deps.sameFloor(c.y ?? 0, e.y ?? 0));
    const shield = solid.some(
      (c) => deps.SIEGE_SHIELD_PROPS.has(c.prop ?? '') && c.height < 1 === crouch && rectDist(deps.xzOf(c), e.x + nx * 0.6, e.z + nz * 0.6) === 0,
    );
    if (!shield || -Math.sin(yaw) * nx - Math.cos(yaw) * nz < 0.99) bad(`${e.id} is not facing the enemy behind a shield.`);
    for (const c of solid) if (rectDist(deps.xzOf(c), e.x, e.z) < 0.28) bad(`${e.id} stands inside ${String(c.prop)}.`);
    after.entities.forEach((o, j) => {
      if (j !== i && deps.sameFloor(o.y ?? 0, e.y ?? 0) && Math.hypot(o.x - e.x, o.z - e.z) < 0.7 - 1e-6) bad(`${e.id} is too close to ${o.id}.`);
    });
  });
  const suspects = after.entities.filter((e) => e.type === 'suspect').length;
  if (count > Math.ceil(suspects * cfg.postShare)) bad(`${count} of ${suspects} suspects have posts.`);
  if (count === 0) issues.push({ severity: 'warning', code: 'SIEGE_NO_POST', message: 'No suspect holds a post behind a shield.' });
  return { count, issues };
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
      validateSiege: (raw: unknown, source?: string) => SiegeConfig;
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

    const stagingMod = (await server.ssrLoadModule('/src/world/EntryStaging.ts')) as {
      applyEntryStaging: (map: MapData, cfg: SiegeConfig['entry']) => MapData;
    };
    const siegeDeps = {
      ...(await server.ssrLoadModule('/src/world/PropClearance.ts')),
      ...(await server.ssrLoadModule('/src/world/SiegeDressing.ts')),
      ...(await server.ssrLoadModule('/src/rules/MissionRoster.ts')),
      ...(await server.ssrLoadModule('/src/world/Motif.ts')),
    } as unknown as SiegeDeps;

    // 1. Load & validate core data
    const siege = dataLoader.validateSiege(readJsonFile(path.join(dataDir, 'siege.json')), 'siege.json');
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
        // ゲームの読み込み（DataLoader.loadStageMap）と同じく、待機エリアと立てこもりの盾までかけて調べる
        const staged = stagingMod.applyEntryStaging(dataLoader.validateMap(rawMap, `generator:${tpl.id}#${job.seed}`), siege.entry);
        const map = siegeDeps.applySiegeDressing(staged, siege.dressing);
        dataLoader.validateCrossReferences(map, aiProfiles);

        const { stats, issues } = analyzerMod.analyzeGeneratedMap(map);
        issues.push(...checkSiegeDressing(staged, map, siege.dressing, siegeDeps));
        const posts = checkSiegePosts(map, siege.dressing, siegeDeps);
        issues.push(...posts.issues);
        stats.siegePostCount = posts.count;
        stats.siegeFormationCount = map.dressing?.formations.length ?? 0;
        stats.siegeTarget = map.dressing?.target ?? 0;
        stats.siegePropCount = map.covers.filter((c) => siegeDeps.SIEGE_SHIELD_PROPS.has(c.prop ?? '')).length;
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
  const counts = bundle.records.flatMap((r) => r.stats?.siegeFormationCount ?? []).sort((a, b) => a - b);
  const siegeIssues = new Map<string, number>();
  for (const r of bundle.records) for (const x of r.issues) if (x.code.startsWith('SIEGE_')) siegeIssues.set(x.code, (siegeIssues.get(x.code) ?? 0) + 1);
  const sum = (key: 'siegePropCount' | 'siegePostCount'): number => bundle.records.reduce((n, r) => n + (r.stats?.[key] ?? 0), 0);
  console.log(
    `[map-review] siege formations min/median/max: ${counts[0] ?? 0}/${counts[Math.floor(counts.length / 2)] ?? 0}/${counts[counts.length - 1] ?? 0}, shields: ${sum('siegePropCount')}, suspects at posts: ${sum('siegePostCount')}, issues: ${[...siegeIssues].map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`,
  );
  console.log(`[map-review] JSON: ${jsonOutPath}`);
  console.log(`[map-review] HTML: ${htmlOutPath}`);
}

main().catch((err) => {
  console.error('[map-review] Fatal error:', err);
  process.exitCode = 1;
});
