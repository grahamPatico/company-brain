import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';
import { recordFile, stringifyRecord, TYPE_INFO, type RecordType } from '../src/index.js';

export const TODAY = '2026-11-29';

export interface TempLedger {
  root: string;
  write: (data: Record<string, unknown>, body?: string) => Promise<string>;
  writeRaw: (file: string, text: string) => Promise<void>;
  cleanup: () => Promise<void>;
}

export async function tempLedger(
  owners: { handle: string; wip_cap: number }[] = [
    { handle: 'alice', wip_cap: 2 },
    { handle: 'bob', wip_cap: 3 },
  ],
): Promise<TempLedger> {
  const root = await mkdtemp(join(tmpdir(), 'brain-ledger-'));
  await writeFile(join(root, 'config.yaml'), stringify({ owners, default_wip_cap: 3 }));
  const writeRaw = async (file: string, text: string): Promise<void> => {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), text);
  };
  return {
    root,
    writeRaw,
    write: async (data, body = '') => {
      const type = data.type as RecordType;
      const file = recordFile(type, data.id as string);
      await writeRaw(file, stringifyRecord(data, body));
      return file;
    },
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

const dates = { created: TODAY, updated: TODAY };

export function goal(
  id = 'GOAL-0001',
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    type: 'goal',
    title: 'Ship the thing',
    owner: 'alice',
    status: 'active',
    metric: 'it ships',
    target_date: '2026-12-31',
    review_date: '2026-12-15',
    ...dates,
    ...extra,
  };
}

export function workItem(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    type: 'work_item',
    title: `Work ${id}`,
    owner: 'alice',
    status: 'ready',
    kind: 'task',
    next_action: 'start it',
    due: '2026-12-10',
    risk_class: 'standard',
    checker: 'bob',
    ...dates,
    ...extra,
  };
}

export function spec(id: string, workItemId: string, status = 'approved'): Record<string, unknown> {
  return {
    id,
    type: 'spec',
    title: `Spec ${id}`,
    owner: 'alice',
    status,
    work_item: workItemId,
    in_order_to: 'learn something',
    done_test: 'a test passes',
    ...dates,
  };
}

export function folderOf(type: RecordType): string {
  return TYPE_INFO[type].folder;
}
