import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JOB_NAMES } from '@/lib/schemas/jobs';

// The layer rule of 02 §4: the worker and the scripts run outside Next. Importing the session, even through a shared
// file of lib/data, brings in next/navigation, which fails on load there: no mail, no seed, and no other test says so.
const fileOf = (name: string) =>
  [`${name}.ts`, `${name}.tsx`, `${name}/index.ts`, name].find((path) => /\.tsx?$/.test(path) && existsSync(path));

// Every file an entry reaches, with the one that imports it, and the packages they name; a path to next/* ends it.
function walk(entry: string): { from: Map<string, string | null>; packages: Set<string>; next: string[] } {
  const from = new Map<string, string | null>([[entry, null]]);
  const packages = new Set<string>();
  for (const file of from.keys()) {
    const source = readFileSync(file, 'utf8');
    for (const [, clause = '', name = ''] of source.matchAll(/^import\s+([^;]*?)\s*(?:from\s+)?'([^']+)';/gm)) {
      if (clause.startsWith('type ')) continue;
      if (name.startsWith('next/')) {
        const path = [name];
        for (let at: string | null | undefined = file; at; at = from.get(at)) path.push(at);
        return { from, packages, next: path.reverse() };
      }
      const path = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? join(dirname(file), name) : null;
      if (!path) packages.add(name);
      const next = path ? fileOf(path) : undefined;
      if (next && !from.has(next)) from.set(next, file);
    }
  }
  return { from, packages, next: [] };
}

const scripts = readdirSync('scripts').filter((name) => name.endsWith('.ts'));

describe('what runs outside Next', () => {
  it.each(['worker/index.ts', ...scripts.map((name) => `scripts/${name}`)])('%s never reaches next/*', (entry) => {
    expect(walk(entry).next).toEqual([]);
  });
});

// M20c: the edge service holds the rules and the shapes, and nothing else of ours: no model, no key, no adapter.
describe('the edge service', () => {
  it('reaches only the schemas, the rules, zod and the runtime of Cloudflare', () => {
    const { from, packages } = walk('edge/index.ts');
    expect([...from.keys()].filter((file) => !/^(edge|lib\/schemas|lib\/domain)\//.test(file))).toEqual([]);
    expect([...packages].sort()).toEqual(['cloudflare:workers', 'zod']);
  });
});

// A compute job with no branch of its own in the worker falls through to the last one, the live sweep, and that runs
// in its place without a word.
describe('the worker', () => {
  it('has a branch for every compute job', () => {
    const source = readFileSync('worker/jobs/compute.ts', 'utf8');
    const named = new Set([...source.matchAll(/job\.name === '(\w+)'/g)].map(([, name]) => name));
    expect(JOB_NAMES.compute.filter((name) => !named.has(name))).toEqual(['liveSweep']);
  });
});
