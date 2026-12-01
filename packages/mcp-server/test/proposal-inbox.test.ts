import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  acceptProposed,
  approveProposal,
  checkLedger,
  diffProposal,
  findRecord,
  listProposals,
  listProposedInPlace,
  loadLedger,
  rejectProposal,
} from '@company-brain/ledger';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, TOOL_NAMES } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
const srcDir = fileURLToPath(new URL('../src/', import.meta.url));
const agentsMd = fileURLToPath(new URL('../../../AGENTS.md', import.meta.url));
const TODAY = '2026-11-30';

let root: string;
let client: Client;

async function propose(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = (await client.callTool({ name: 'ledger_propose', arguments: args })) as {
    isError?: boolean;
    content: { text: string }[];
  };
  const text = result.content[0]?.text ?? '';
  expect(result.isError, text).not.toBe(true);
  return JSON.parse(text) as Record<string, unknown>;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'brain-inbox-mcp-'));
  await cp(demo, root, { recursive: true });
  // Start from an empty inbox: the demo ships example proposals.
  await rm(join(root, 'proposals'), { recursive: true, force: true });
  const server = createServer({ ledgerRoot: root, today: TODAY });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});
afterEach(async () => {
  await client.close();
  await rm(root, { recursive: true, force: true });
});

describe('agents still only propose (SPEC-0015)', () => {
  it('REQ-231 ledger_propose takes an author label and the tool list is unchanged', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    const value = await propose({
      id: 'FACT-0001',
      fields: { title: 'Winter lights ship within 3 business days' },
      author: 'support agent',
    });
    const text = await readFile(join(root, String(value.file)), 'utf8');
    expect(text.split('\n')[1]).toBe('# proposed-by: support agent');
    const [entry] = await listProposals(await loadLedger(root), TODAY);
    expect(entry?.author).toBe('support agent');
    const plain = await propose({ id: 'FACT-0001', fields: { title: 'Plain' } });
    const list = await listProposals(await loadLedger(root), TODAY);
    expect(list.find((p) => p.file === plain.file)?.author).toBe('unknown');
  });

  it('REQ-242 has no approve, reject or apply tool, resource or prompt, and does not import them', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['ledger_get', 'ledger_propose', 'ledger_query'].sort(),
    );
    for (const tool of tools) expect(tool.name).not.toMatch(/approve|reject|apply|archive/);
    const { resources } = await client.listResources();
    const { resourceTemplates } = await client.listResourceTemplates();
    const uris = [
      ...resources.map((r) => r.uri),
      ...resourceTemplates.map((r) => r.uriTemplate),
    ].join(' ');
    expect(uris).not.toMatch(/approve|reject|apply|archive|proposal/);
    await expect(client.listPrompts()).rejects.toThrow();
    for (const name of await readdir(srcDir)) {
      const text = await readFile(join(srcDir, name), 'utf8');
      expect(text).not.toMatch(/approveProposal|rejectProposal|acceptProposed|rejectProposed/);
    }
    const agents = await readFile(agentsMd, 'utf8');
    expect(agents).toMatch(/never run `brain approve` or `brain reject`/);
  });
});

describe('the WI-0023 done test, end to end', () => {
  it('REQ-247 sends a new step, a step report and a fact update through MCP, approves two and rejects one', async () => {
    const factBefore = await readFile(join(root, 'facts/FACT-0001.md'), 'utf8');
    const step = await readFile(join(root, 'work/WI-0012.md'), 'utf8');
    const stepBody = step.slice(step.indexOf('---', 4) + 4).trimStart();

    // 1. A new step under the project WI-0009, written in place with status proposed.
    const newStep = await propose({
      type: 'work_item',
      fields: {
        title: 'Record a short fitting video for the helmet mount',
        owner: 'maya',
        kind: 'task',
        goal: 'GOAL-0001',
        parent: 'WI-0009',
        step: 5,
        spec: 'SPEC-0002',
        next_action: 'Film the helmet mount being fitted',
        due: '2026-12-05',
        risk_class: 'standard',
        checker: 'sam',
        done_test: 'A video under 90 seconds shows every helmet mount step',
        estimate_minutes: 60,
      },
      author: 'planner agent',
    });
    expect(newStep.kind).toBe('new_record');
    // 2. A step report on WI-0012, which was sent back.
    const report = await propose({
      id: 'WI-0012',
      fields: {},
      body: `${stepBody.trimEnd()}\n\n## Step report ${TODAY}\n\n### What changed\n\nRetook the helmet mount photo in daylight.\n\n### Evidence\n\nThe new photo is 2000 pixels wide and the clamp is clear.\n\n### Done test result (as claimed)\n\npass\n\n### Left over\n\nNothing.\n`,
      author: 'photo worker agent',
    });
    // 3. A fact update.
    const fact = await propose({
      id: 'FACT-0001',
      fields: { title: 'Winter lights ship within 3 business days', source_date: '2026-11-28' },
      author: 'support agent',
    });

    // All three are in the inbox.
    const ledger = await loadLedger(root);
    const waiting = await listProposals(ledger, TODAY);
    expect(waiting.map((p) => p.file).sort()).toEqual([fact.file, report.file].sort());
    expect(listProposedInPlace(ledger, TODAY).map((i) => i.id)).toEqual([newStep.id]);
    const reportDiff = await diffProposal(ledger, String(report.file));
    expect(reportDiff.body.headings).toContain(`Step report ${TODAY}`);

    // Two approved, one rejected, through the library.
    await approveProposal(root, String(report.file), 'maya', {
      today: TODAY,
      digest: reportDiff.digest,
    });
    await acceptProposed(root, String(newStep.id), 'maya', { today: TODAY });
    await rejectProposal(root, String(fact.file), 'maya', 'The new terms are not signed yet', {
      today: TODAY,
    });

    const after = await loadLedger(root);
    expect(findRecord(after, 'WI-0012')?.body).toContain(`## Step report ${TODAY}`);
    expect(findRecord(after, String(newStep.id))?.data.status).toBe('ready');
    expect(await readFile(join(root, 'facts/FACT-0001.md'), 'utf8')).toBe(factBefore);
    expect(await listProposals(after, TODAY)).toEqual([]);
    expect(listProposedInPlace(after, TODAY)).toEqual([]);
    // The two proposal files are in the archive with their outcomes. The new step was written
    // in place, so its trail is the Accepted section in the record itself (REQ-238).
    const archive = (await readdir(join(root, 'proposals/archive'))).sort();
    expect(archive).toEqual(['FACT-0001-1.md', 'WI-0012-1.md']);
    expect(await readFile(join(root, 'proposals/archive/WI-0012-1.md'), 'utf8')).toContain(
      '# outcome: approved',
    );
    expect(await readFile(join(root, 'proposals/archive/FACT-0001-1.md'), 'utf8')).toContain(
      '# outcome: rejected',
    );
    expect(findRecord(after, String(newStep.id))?.body).toContain(`## Accepted ${TODAY}`);
    expect(checkLedger(after, TODAY)).toEqual([]);
  });
});
