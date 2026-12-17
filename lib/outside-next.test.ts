import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The layer rule of 02 §4: the worker and the scripts run outside Next. Importing the session, even through a shared
// file of lib/data, brings in next/navigation, which fails on load there: no mail, no seed, and no other test says so.
const fileOf = (name: string) =>
  [`${name}.ts`, `${name}.tsx`, `${name}/index.ts`, name].find((path) => /\.tsx?$/.test(path) && existsSync(path));

function reaches(entry: string): string[] {
  const from = new Map<string, string | null>([[entry, null]]);
  for (const file of from.keys()) {
    const source = readFileSync(file, 'utf8');
    for (const [, clause = '', name = ''] of source.matchAll(/^import\s+([^;]*?)\s*(?:from\s+)?'([^']+)';/gm)) {
      if (clause.startsWith('type ')) continue;
      if (name.startsWith('next/')) {
        const path = [name];
        for (let at: string | null | undefined = file; at; at = from.get(at)) path.push(at);
        return path.reverse();
      }
      const path = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? join(dirname(file), name) : null;
      const next = path ? fileOf(path) : undefined;
      if (next && !from.has(next)) from.set(next, file);
    }
  }
  return [];
}

const scripts = readdirSync('scripts').filter((name) => name.endsWith('.ts'));

describe('what runs outside Next', () => {
  it.each(['worker/index.ts', ...scripts.map((name) => `scripts/${name}`)])('%s never reaches next/*', (entry) => {
    expect(reaches(entry)).toEqual([]);
  });
});
