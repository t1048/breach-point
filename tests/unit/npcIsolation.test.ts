import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC_ROOT = path.join(REPO_ROOT, 'src');
const MODES_DIR = path.join(SRC_ROOT, 'modes');
const SWAT_MODE_DIR = path.join(MODES_DIR, 'swat_mode');
const SUSPECT_MODE_DIR = path.join(MODES_DIR, 'suspect_mode');
const AI_DIR = path.join(SRC_ROOT, 'ai');
const AI_SHARED_DIR = path.join(AI_DIR, 'shared');

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results.sort();
}

/**
 * Strip `//` and `/* *\/` comments while keeping string literals intact
 * so commented-out imports are ignored and string contents are preserved.
 */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = source[i]!;
        out += c;
        i++;
        if (c === '\\' && i < n) {
          out += source[i]!;
          i++;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && source[i] !== '\n' && source[i] !== '\r') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      out += ' ';
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

function extractModuleSpecifiers(source: string): string[] {
  const clean = stripComments(source);
  const specifiers: string[] = [];

  const staticImportRe =
    /(?:^|[;\n\r{}])\s*import\s+(?:type\s+)?(?:[A-Za-z0-9_$,*\s{}\n\r]+?\s+from\s+)?['"]([^'"]+)['"]/g;
  const staticExportRe =
    /(?:^|[;\n\r{}])\s*export\s+(?:type\s+)?(?:\*(?:\s+as\s+[A-Za-z0-9_$]+)?|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/g;
  const dynamicImportRe = /\bimport\s*\(\s*['"]([^'"]+)['"]/g;

  for (const re of [staticImportRe, staticExportRe, dynamicImportRe]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(clean)) !== null) {
      specifiers.push(m[1]!);
    }
  }

  return specifiers;
}

function isInsideDir(targetPath: string, dirPath: string): boolean {
  const normTarget = path.resolve(targetPath);
  const normDir = path.resolve(dirPath);
  return normTarget === normDir || normTarget.startsWith(normDir + path.sep);
}

function findViolations(files: readonly string[], forbiddenDir: string): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const specs = extractModuleSpecifiers(content);
    for (const spec of specs) {
      if (!spec.startsWith('.')) continue;
      const resolved = path.resolve(path.dirname(file), spec);
      if (isInsideDir(resolved, forbiddenDir)) {
        const relFile = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
        violations.push(`${relFile} -> ${spec}`);
      }
    }
  }
  return violations;
}

describe('NPC architecture isolation invariants', () => {
  it('Invariant 1: src/modes/swat_mode/** has ZERO imports resolving into src/modes/suspect_mode/**', () => {
    const files = walkTsFiles(SWAT_MODE_DIR);
    expect(files.length).toBeGreaterThan(0);
    expect(findViolations(files, SUSPECT_MODE_DIR)).toEqual([]);
  });

  it('Invariant 2: src/modes/suspect_mode/** has ZERO imports resolving into src/modes/swat_mode/**', () => {
    const files = walkTsFiles(SUSPECT_MODE_DIR);
    expect(files.length).toBeGreaterThan(0);
    expect(findViolations(files, SWAT_MODE_DIR)).toEqual([]);
  });

  it('Invariant 3: src/ai/shared/** has ZERO imports resolving into src/modes/**', () => {
    const files = walkTsFiles(AI_SHARED_DIR);
    expect(files.length).toBeGreaterThan(0);
    expect(findViolations(files, MODES_DIR)).toEqual([]);
  });

  it('Invariant 4: src/ai/ contains ONLY src/ai/shared/ (zero direct files or other subdirectories)', () => {
    expect(fs.existsSync(AI_DIR)).toBe(true);
    const entries = fs.readdirSync(AI_DIR, { withFileTypes: true }).map((e) => ({
      name: e.name,
      isDir: e.isDirectory(),
    }));
    expect(entries).toEqual([{ name: 'shared', isDir: true }]);
    expect(walkTsFiles(AI_SHARED_DIR).length).toBeGreaterThan(0);
  });
});
