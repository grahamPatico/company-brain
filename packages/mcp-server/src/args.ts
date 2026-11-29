import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

/**
 * Work out the ledger folder from `--ledger <dir>` (or `-l`), then the BRAIN_LEDGER variable,
 * then `./ledger`, resolved against `cwd`.
 */
export function resolveLedgerRoot(
  argv: readonly string[],
  env: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd(),
): string {
  const { values } = parseArgs({
    args: [...argv],
    options: { ledger: { type: 'string', short: 'l' } },
  });
  return resolve(cwd, values.ledger ?? env.BRAIN_LEDGER ?? 'ledger');
}
