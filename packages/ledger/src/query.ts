import type { RecordType } from './schemas.js';
import type { Ledger, LedgerRecord } from './store.js';

export interface RecordQuery {
  type?: RecordType;
  status?: string;
  owner?: string;
  /** Case-insensitive text match over the title, the body and string field values. */
  text?: string;
}

/** Filter records. Results are sorted by id so output is stable. */
export function queryRecords(ledger: Ledger, query: RecordQuery = {}): LedgerRecord[] {
  const needle = query.text?.toLowerCase();
  return ledger.records
    .filter((r) => query.type === undefined || r.type === query.type)
    .filter((r) => query.status === undefined || r.data.status === query.status)
    .filter((r) => query.owner === undefined || r.data.owner === query.owner)
    .filter((r) => {
      if (needle === undefined || needle.length === 0) return true;
      const values = Object.values(r.data).filter((v): v is string => typeof v === 'string');
      return [...values, r.body].some((v) => v.toLowerCase().includes(needle));
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
