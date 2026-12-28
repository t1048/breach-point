import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** 作業の手引きが古いと、存在しないファイルを探して迷う。書いてある場所に実物があることを確かめる */
describe('AGENTS.md の Layout', () => {
  const layout = /## Layout\n([\s\S]*?)\n## /.exec(fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8').replaceAll('\r\n', '\n'))![1]!;
  const rows = layout.split('\n').filter((l) => l.startsWith('- '));

  it.each(rows.map((row) => [/^- `([^`]+)`/.exec(row)![1]!, row] as const))('%s', (head, row) => {
    expect(fs.existsSync(path.join(ROOT, head)), head).toBe(true);
    if (!head.endsWith('/')) return;
    const names = [...row.matchAll(/`([\w./-]+\.(?:ts|json))`/g)].map((m) => m[1]!);
    const files = fs.readdirSync(path.join(ROOT, head), { recursive: true }).map((f) => String(f).replaceAll('\\', '/'));
    const missing = names.filter((n) => !fs.existsSync(path.join(ROOT, n)) && !files.some((f) => f === n || f.endsWith(`/${n}`)));
    expect(missing).toEqual([]);
  });
});
