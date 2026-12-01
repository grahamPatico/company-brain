// SPEC-0025 ranked search through ledger_query (REQ-474), on the demo ledger. The server still
// has exactly three tools.
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, SEARCH_QUERY_MAX_LIMIT, TOOL_NAMES } from '../src/index.js';

const demo = fileURLToPath(new URL('../../../examples/demo/ledger', import.meta.url));
let client: Client;

beforeAll(async () => {
  const server = createServer({ ledgerRoot: demo, today: '2026-12-01' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});
afterAll(async () => {
  await client.close();
});

async function query(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = (await client.callTool({ name: 'ledger_query', arguments: args })) as {
    content: { text?: string }[];
    isError?: boolean;
  };
  expect(result.isError ?? false).toBe(false);
  return JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>;
}

describe('ledger_query with a query (REQ-474)', () => {
  it('REQ-474 still lists exactly three tools', async () => {
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(3);
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
    const schema = tools.find((t) => t.name === 'ledger_query')?.inputSchema as {
      properties: Record<string, unknown>;
    };
    expect(schema.properties).toHaveProperty('query');
    expect(schema.properties).toHaveProperty('limit');
  });

  it('REQ-474 a query returns ranked hits with a match, a snippet and the trust note', async () => {
    const out = await query({ query: 'wintr shiping' });
    const hits = out.hits as { id: string; match: string; snippet: string; fuzzy: boolean }[];
    expect(out.query).toBe('wintr shiping');
    expect(hits[0]).toMatchObject({ id: 'FACT-0001', fuzzy: true });
    expect(typeof out.trust).toBe('string');
    expect(out.total).toBeGreaterThanOrEqual(hits.length);
  });

  it('REQ-474 the filters and the limit apply, and the limit is capped', async () => {
    const facts = await query({ query: 'winter', type: 'fact', limit: 1 });
    const hits = facts.hits as { type: string }[];
    expect(hits).toHaveLength(1);
    expect(hits[0]?.type).toBe('fact');
    const many = await query({ query: 'the', limit: 500 });
    expect((many.hits as unknown[]).length).toBeLessThanOrEqual(SEARCH_QUERY_MAX_LIMIT);
  });

  it('REQ-474 without a query the old text filter still works', async () => {
    const out = await query({ text: 'winter' });
    expect(out).not.toHaveProperty('hits');
    expect(out.total).toBeGreaterThan(0);
  });
});
