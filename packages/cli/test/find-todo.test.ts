// SPEC-0025 `brain find` (REQ-473) and `brain todo` (REQ-477), run on the demo ledger, which
// neither command may change.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EXIT, run } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const TODAY = '2026-12-01';

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

async function brain(...argv: string[]): Promise<Result> {
  let stdout = '';
  let stderr = '';
  const code = await run(['--today', TODAY, ...argv, '--ledger', demo], {
    cwd: demo,
    env: {},
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  });
  return { code, stdout, stderr };
}

async function hashes(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (d: string): Promise<void> => {
    for (const entry of await readdir(d, { withFileTypes: true })) {
      const path = join(d, entry.name);
      if (entry.isDirectory()) await walk(path);
      else
        out.set(
          relative(dir, path),
          createHash('sha256')
            .update(await readFile(path))
            .digest('hex'),
        );
    }
  };
  await walk(dir);
  return out;
}

describe('brain find (REQ-473)', () => {
  it('REQ-473 lists ranked hits with a match and a snippet, and tolerates typos', async () => {
    const r = await brain('find', 'wintr', 'shiping');
    expect(r.code).toBe(EXIT.ok);
    const first = r.stdout.split('\n')[0] ?? '';
    expect(first).toMatch(/^FACT-0001 /);
    expect(first).toContain('fuzzy');
  });

  it('REQ-473 --json prints the query, the total and the hits, and filters apply', async () => {
    const r = await brain('find', 'wintr', 'shiping', '--json');
    expect(r.code).toBe(EXIT.ok);
    const out = JSON.parse(r.stdout) as { query: string; total: number; hits: { id: string }[] };
    expect(out.query).toBe('wintr shiping');
    expect(out.hits[0]?.id).toBe('FACT-0001');
    expect(out.total).toBeGreaterThanOrEqual(out.hits.length);
    const facts = JSON.parse(
      (await brain('find', 'winter', '--type', 'fact', '--json')).stdout,
    ) as {
      hits: { type: string }[];
    };
    expect(facts.hits.length).toBeGreaterThan(0);
    expect(facts.hits.every((h) => h.type === 'fact')).toBe(true);
    const one = JSON.parse((await brain('find', 'winter', '--limit', '1', '--json')).stdout) as {
      hits: unknown[];
    };
    expect(one.hits).toHaveLength(1);
  });

  it('REQ-473 says so when nothing matches, and a bad query, type or limit is a usage error', async () => {
    expect((await brain('find', 'zzqqxxyy')).stdout).toContain('No records match.');
    expect((await brain('find', '   ')).code).toBe(EXIT.usage);
    expect((await brain('find', 'winter', '--type', 'nope')).code).toBe(EXIT.usage);
    expect((await brain('find', 'winter', '--limit', '0')).code).toBe(EXIT.usage);
    expect((await brain('find', 'winter', '--limit', '201')).code).toBe(EXIT.usage);
  });
});

describe('brain todo (REQ-477)', () => {
  it('REQ-477 prints the week list for a person in text, Markdown and JSON', async () => {
    const text = await brain('todo', '--week', '--as', 'maya');
    expect(text.code).toBe(EXIT.ok);
    expect(text.stdout.split('\n')[0]).toBe('To do for maya, week: 2026-12-01 to 2026-12-07');
    expect(text.stdout).toContain('Overdue and stalled');
    const md = await brain('todo', '--week', '--as', 'maya', '--format', 'md');
    expect(md.stdout.startsWith('# To do for maya')).toBe(true);
    expect(md.stdout).toMatch(/^- \[ \] /m);
    const json = JSON.parse(
      (await brain('todo', '--month', '--as', 'maya', '--format', 'json')).stdout,
    ) as { horizon: string; to: string; sections: unknown[] };
    expect(json).toMatchObject({ horizon: 'month', to: '2026-12-30' });
    expect(json.sections).toHaveLength(5);
  });

  it('REQ-477 the day is the default, --all lists every owner, and the list is the same each run', async () => {
    const day = await brain('todo', '--as', 'maya');
    expect(day.stdout.split('\n')[0]).toBe('To do for maya, day: 2026-12-01');
    expect((await brain('todo', '--as', 'maya')).stdout).toBe(day.stdout);
    const all = JSON.parse((await brain('todo', '--all', '--format', 'json')).stdout) as {
      people: { person: string }[];
    };
    expect(all.people.length).toBeGreaterThan(1);
    expect(all.people.map((p) => p.person)).toContain('maya');
  });

  it('REQ-477 two horizons, --as with --all, or a bad format is a usage error', async () => {
    expect((await brain('todo', '--day', '--week', '--as', 'maya')).code).toBe(EXIT.usage);
    expect((await brain('todo', '--all', '--as', 'maya')).code).toBe(EXIT.usage);
    expect((await brain('todo', '--as', 'maya', '--format', 'pdf')).code).toBe(EXIT.usage);
  });

  it('REQ-479 the guide, the README and AGENTS.md describe both commands as read only', async () => {
    const repo = fileURLToPath(new URL('../../../', import.meta.url));
    const guide = await readFile(join(repo, 'docs/guide/workspace.md'), 'utf8');
    expect(guide).toContain('brain find');
    expect(guide).toContain('brain todo --week');
    expect(guide).toContain('Day / Week / Month');
    const readme = await readFile(join(repo, 'README.md'), 'utf8');
    expect(readme).toMatch(/\| Set up and records \|[^\n]*`find`/);
    expect(readme).toMatch(/\| The daily loop \|[^\n]*`todo`/);
    expect(readme).toContain('[SPEC-0025](docs/specs/find-and-todo.md) | Built, spec draft |');
    const agents = await readFile(join(repo, 'AGENTS.md'), 'utf8');
    expect(agents).toMatch(/brain find[\s\S]*brain todo[\s\S]*write nothing/);
  });

  it('REQ-473 REQ-477 neither command changes a file in the ledger', async () => {
    const before = await hashes(demo);
    await brain('find', 'winter');
    await brain('todo', '--month', '--all', '--format', 'md');
    expect(await hashes(demo)).toEqual(before);
  });
});
