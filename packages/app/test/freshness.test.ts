import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLedger, loadLedger } from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { workspaceState } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const appJs = fileURLToPath(new URL('../public/app.js', import.meta.url));
const TODAY = '2026-11-30';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'brain-app-fresh-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

interface State {
  issues: { id?: string }[];
  warnings: { id?: string; gate: string; text: string }[];
}

/** The body of one function in app.js, from its declaration to the next top-level function. */
function fnBody(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  const end = source.indexOf('\nfunction ', start + 1);
  return source.slice(start, end === -1 ? undefined : end);
}

describe('workspace warnings', () => {
  it('REQ-265 the state gains warnings from checkWarnings and issues stay problems only', async () => {
    await cp(demo, root, { recursive: true });
    const ledger = await loadLedger(root);
    const state = workspaceState(ledger, 'maya', TODAY) as State;
    expect(state.issues).toHaveLength(checkLedger(ledger, TODAY).length);
    // The demo project's spec has no approved_on, so the scope lock cannot run (REQ-261).
    expect(state.warnings).toEqual([
      {
        id: 'WI-0009',
        gate: 'scope',
        text: expect.stringMatching(/^\[scope lock\] WI-0009 .*has no approved_on/) as string,
      },
    ]);
  });

  it('REQ-265 the warnings list is empty when nothing is due, so Today has no section', async () => {
    await writeFile(join(root, 'config.yaml'), 'owners:\n  - handle: maya\n    wip_cap: 2\n');
    const state = workspaceState(await loadLedger(root), 'maya', TODAY) as State;
    expect(state.warnings).toEqual([]);
    const body = fnBody(await readFile(appJs, 'utf8'), 'needsALook');
    expect(body).toContain('if (!warnings.length) return null;');
  });

  it('REQ-265 Today shows Needs a look for the person, counts the rest, and says Warning in words', async () => {
    const source = await readFile(appJs, 'utf8');
    const body = fnBody(source, 'needsALook');
    expect(body).toContain("'Needs a look'");
    expect(body).toContain('rec.person === person');
    expect(body).toContain("tag('Warning', 'warn')");
    expect(body).toContain('link(w.id');
    expect(body).toContain("on other people's records");
    // No button is added, and record text never goes in as HTML (REQ-151).
    expect(body).not.toContain("'button'");
    expect(body).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
    expect(fnBody(source, 'viewToday')).toContain('needsALook()');
  });

  it('REQ-265 the record view shows a record warnings under its problems, escaped', async () => {
    const body = fnBody(await readFile(appJs, 'utf8'), 'viewRecord');
    const problems = body.indexOf("{ class: 'notice bad' }");
    const warnings = body.indexOf("h('strong', {}, 'Warning: ')");
    expect(problems).toBeGreaterThan(-1);
    expect(warnings).toBeGreaterThan(problems);
    expect(body).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  });
});
