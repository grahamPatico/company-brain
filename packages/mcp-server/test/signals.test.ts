// SPEC-0027 (draft) in the MCP server: ledger_get is an open, a zero-hit ledger_query is a
// search, and a refused ledger_propose is a gate refusal (REQ-491). Still exactly three tools,
// and no tool reads, clears or writes signals (REQ-497). The demo ledger is copied to
// `<tmp>/ledger`, so the signal file lands in `<tmp>/.brain`.
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSignals } from '@company-brain/ledger';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, TOOL_NAMES } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
let dir: string;
let root: string;
let client: Client;

beforeEach(async () => {
  vi.stubEnv('BRAIN_NO_SIGNALS', '0');
  dir = await mkdtemp(join(tmpdir(), 'brain-mcp-signals-'));
  root = join(dir, 'ledger');
  await cp(demo, root, { recursive: true });
  const server = createServer({ ledgerRoot: root, today: '2026-12-01' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});
afterEach(async () => {
  await client.close();
  await rm(dir, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>) {
  return (await client.callTool({ name, arguments: args })) as {
    content: { text?: string }[];
    isError?: boolean;
  };
}

describe('MCP hooks (REQ-491)', () => {
  it('REQ-491 ledger_get records an open; a missing id records nothing', async () => {
    expect((await call('ledger_get', { id: 'FACT-0001' })).isError ?? false).toBe(false);
    await call('ledger_get', { id: 'FACT-0999' });
    const events = await readSignals(root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'record_open', source: 'mcp', id: 'FACT-0001' });
  });

  it('REQ-491 a zero-hit ledger_query with a query is recorded; a text filter is not', async () => {
    const out = await call('ledger_query', { query: 'qzxv wpqj mrkl' });
    expect(JSON.parse(out.content[0]?.text ?? '{}')).toMatchObject({ total: 0 });
    await call('ledger_query', { query: 'winter' });
    await call('ledger_query', { text: 'qzxv wpqj mrkl' });
    const events = await readSignals(root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'search_zero',
      source: 'mcp',
      query: 'qzxv wpqj mrkl',
    });
  });

  it('REQ-491 a refused ledger_propose records the gate only, and the reply is unchanged', async () => {
    const out = await call('ledger_propose', {
      type: 'work_item',
      fields: {
        title: 'A task with ghp_abcdefghijklmnop1234',
        owner: 'nobody-here',
        kind: 'task',
        next_action: 'x',
        due: '2026-12-30',
        risk_class: 'low',
        checker: 'sam',
      },
    });
    expect(out.isError).toBe(true);
    expect(out.content[0]?.text).toMatch(/^Refused: .*G1/s);
    const events = await readSignals(root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'gate_refusal', source: 'mcp', gate: 'G1' });
    expect(JSON.stringify(events)).not.toMatch(/ghp_|nobody/);
  });

  it('REQ-491 with BRAIN_NO_SIGNALS=1 nothing is recorded', async () => {
    vi.stubEnv('BRAIN_NO_SIGNALS', '1');
    await call('ledger_get', { id: 'FACT-0001' });
    await call('ledger_query', { query: 'qzxv wpqj mrkl' });
    expect(await readSignals(root)).toEqual([]);
  });
});

describe('MCP safety (REQ-497)', () => {
  it('REQ-497 still lists exactly three tools, none about signals', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect(tools).toHaveLength(3);
    expect(JSON.stringify(tools)).not.toMatch(/signal|flag/i);
  });
});
