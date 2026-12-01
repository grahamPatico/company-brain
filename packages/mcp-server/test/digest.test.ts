import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { stringifyRecord } from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, DIGEST_URI, TOOL_NAMES } from '../src/index.js';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
// The built CLI, as CI runs it after pnpm build.
const cliBin = fileURLToPath(new URL('../../cli/dist/bin.js', import.meta.url));
const TODAY = '2026-11-30';

let cwd: string;
let root: string;
let client: Client;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'brain-mcp-digest-'));
  root = join(cwd, 'ledger');
  await mkdir(join(root, 'work'), { recursive: true });
  await writeFile(
    join(root, 'config.yaml'),
    'owners:\n  - handle: ana\n    wip_cap: 1\n  - handle: ben\n    wip_cap: 3\n',
  );
  const item = (id: string, extra: Record<string, unknown>): string =>
    stringifyRecord(
      {
        id,
        type: 'work_item',
        title: `Work ${id}`,
        owner: 'ana',
        status: 'ready',
        kind: 'task',
        created: '2026-11-01',
        updated: '2026-11-01',
        next_action: 'do it',
        due: '2026-12-20',
        risk_class: 'standard',
        checker: 'ben',
        ...extra,
      },
      '',
    );
  await writeFile(join(root, 'work/WI-0001.md'), item('WI-0001', { due: '2026-11-25' }));
  await writeFile(join(root, 'work/WI-0002.md'), item('WI-0002', { status: 'proposed' }));
  const server = createServer({ ledgerRoot: root, today: TODAY });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});

afterEach(async () => {
  await client.close();
  await rm(cwd, { recursive: true, force: true });
});

describe('ledger://digest', () => {
  it('REQ-283 returns the same text as brain digest with no person filter', async () => {
    const cli = spawnSync(process.execPath, [cliBin, '--today', TODAY, 'digest'], {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '' },
    });
    expect(cli.status).toBe(0);
    const stdout = cli.stdout;
    const { contents } = await client.readResource({ uri: DIGEST_URI });
    expect(contents[0]).toMatchObject({ mimeType: 'text/plain', text: stdout });
    expect(stdout).toContain('Late (1)');
    // The folder name only: no absolute local path reaches the agent.
    expect(JSON.stringify(contents[0])).not.toContain(cwd);
  });

  it('REQ-283 the tool list stays at three and nothing over MCP writes a review or metrics', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toContain(DIGEST_URI);
    await expect(client.listPrompts()).rejects.toThrow();
    await client.readResource({ uri: DIGEST_URI });
    expect(await readdir(root)).not.toContain('metrics.jsonl');
    expect(await readdir(root)).not.toContain('reviews');
    for (const name of await readdir(srcDir)) {
      const text = await readFile(join(srcDir, name), 'utf8');
      expect(text).not.toMatch(/prepareReview|recordMetrics|reviewPage/);
    }
  });
});
