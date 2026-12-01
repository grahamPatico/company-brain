import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

// SPEC-0013: the open core pledge and the tests that guard its boundary.

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const pledge = (): string => read('docs/open-core.md');

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage']);

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const dirsIn = (path: string): string[] =>
  readdirSync(join(root, path)).filter(
    (name) => !name.startsWith('.') && statSync(join(root, path, name)).isDirectory(),
  );

const packages = (): string[] => dirsIn('packages');
const plugins = (): string[] => dirsIn('plugins');

/** Source files of the core: package sources and public assets, and every plugin file. */
function coreSources(): string[] {
  const files: string[] = [];
  for (const pkg of packages()) {
    walk(join(root, 'packages', pkg, 'src'), files);
    walk(join(root, 'packages', pkg, 'public'), files);
  }
  walk(join(root, 'plugins'), files);
  return files;
}

const CODE_EXT = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.sh', '.py']);
const isCode = (file: string): boolean => CODE_EXT.has(extname(file));
const rel = (file: string): string => relative(root, file);

/**
 * Remote hosts the core may name, each with a reason (REQ-194). The workspace binds to 127.0.0.1
 * only (REQ-150). Four entries are the hosts of `brain import` (SPEC-0023, draft), which runs
 * only when a person runs it. Adding an entry is a visible change to the open core promise, needs
 * a reason here, and the pledge must name the host (checked below).
 */
const ALLOWED_REMOTE_HOSTS: Readonly<Record<string, string>> = {
  'api.github.com':
    'SPEC-0023 (draft): brain import github reads open issues, only when a person runs it with a connector configured',
  'api.notion.com':
    'SPEC-0023 (draft): brain import notion reads pages, only when a person runs it with a connector configured',
  'github.com': 'SPEC-0023 (draft): the issue URL written into an Import section; never requested',
  'www.notion.so':
    'SPEC-0023 (draft): the page URL written into an Import section; never requested',
  'www.w3.org':
    'SPEC-0026 (draft): the SVG namespace name charts.js passes to createElementNS; an identifier, never requested',
};

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0']);

/** Literal http(s) URLs with a literal host name (not a template such as `${host}`). */
function remoteHosts(text: string): string[] {
  const hosts: string[] = [];
  for (const match of text.matchAll(/https?:\/\/([a-z0-9][a-z0-9.-]*|\[[0-9a-f:]+\])/gi)) {
    const host = (match[1] ?? '').toLowerCase();
    if (!LOCAL_HOSTS.has(host) && !(host in ALLOWED_REMOTE_HOSTS)) hosts.push(host);
  }
  return hosts;
}

describe('the open core pledge', () => {
  it('REQ-191 names every package under packages/ and every plugin under plugins/', () => {
    const text = pledge();
    expect(text).toContain('Apache-2.0, forever');
    expect(packages().length).toBeGreaterThan(0);
    for (const pkg of packages()) {
      expect(text, `pledge does not name packages/${pkg}`).toContain(`\`packages/${pkg}\``);
    }
    expect(plugins().length).toBeGreaterThan(0);
    for (const plugin of plugins()) {
      expect(text, `pledge does not name plugins/${plugin}`).toContain(`\`plugins/${plugin}\``);
    }
  });

  it('REQ-191 lists the core as the spec does and says no seat caps, flags, keys or phone-home', () => {
    const text = pledge();
    for (const item of [
      'the ledger format and its schemas',
      'gates G1 to G6 and any gate added later',
      'the `brain` CLI',
      'the MCP server, read and propose only',
      'the local workspace, `brain app`',
      'the agent kit',
      'the guides and the docs builder',
      'when they are built: a connector SDK',
    ]) {
      expect(text).toContain(item);
    }
    expect(text).toContain('No seat caps, no feature flags, no license keys and no phone-home.');
  });

  it('REQ-191 states the eight rules in the spec order and numbering', () => {
    const spec = read('docs/specs/open-core.md');
    const rules = (text: string): string[] =>
      [...text.matchAll(/^(\d)\. \*\*(.+?)\*\*/gm)].map((m) => `${m[1] ?? ''}. ${m[2] ?? ''}`);
    const specRules = rules(
      spec.slice(spec.indexOf('## The rules that keep the core trustworthy')),
    );
    const pledgeRules = rules(pledge().slice(pledge().indexOf('## The rules')));
    expect(specRules).toHaveLength(8);
    expect(pledgeRules.slice(0, 8)).toEqual(specRules.slice(0, 8));
  });

  it('REQ-192 a proposed decision record, a proposed ADR and a governance section exist', () => {
    const dec = read('ledger/decisions/DEC-0010.md');
    const front = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(dec);
    expect(front).not.toBeNull();
    const data = parseYaml(front?.[1] ?? '') as Record<string, unknown>;
    expect(data).toMatchObject({ id: 'DEC-0010', type: 'decision', status: 'proposed' });
    expect(front?.[2]).toContain('docs/adr/0006-open-core.md');
    expect(front?.[2]).toContain('docs/open-core.md');

    const adr = read('docs/adr/0006-open-core.md');
    expect(adr).toMatch(/^- Status: Proposed$/m);
    expect(adr).toContain('Ledger record: DEC-0010');
    expect(adr).toContain('## Options considered');
    expect(adr).toMatch(/All open, with paid support only/);
    expect(adr).toMatch(/Open core/);
    expect(adr).toMatch(/Source-available/);
    expect(adr).toContain('## Decision');

    const governance = read('GOVERNANCE.md');
    const start = governance.indexOf('## Changing the open core rules');
    expect(start).toBeGreaterThan(-1);
    const section = governance.slice(start, governance.indexOf('\n## ', start + 3));
    expect(section).toContain('docs/open-core.md');
    expect(section).toContain('superseding decision record');
    expect(section).toContain('30 days');
    expect(section).toMatch(/never applies to versions already released/);
  });
});

describe('the repository is all Apache-2.0', () => {
  it('REQ-193 every package.json under packages/ and the plugin manifest say Apache-2.0', () => {
    for (const pkg of packages()) {
      const manifest = JSON.parse(read(`packages/${pkg}/package.json`)) as { license?: string };
      expect(manifest.license, `packages/${pkg}/package.json`).toBe('Apache-2.0');
    }
    for (const plugin of plugins()) {
      const manifest = JSON.parse(read(`plugins/${plugin}/.claude-plugin/plugin.json`)) as {
        license?: string;
      };
      expect(manifest.license, `plugins/${plugin}`).toBe('Apache-2.0');
    }
    const top = JSON.parse(read('package.json')) as { license?: string };
    if (top.license !== undefined) expect(top.license).toBe('Apache-2.0');
  });

  it('REQ-193 LICENSE is Apache 2.0 and there is no second license file', () => {
    const license = read('LICENSE');
    expect(license).toContain('Apache License');
    expect(license).toContain('Version 2.0, January 2004');
    const licenseFiles = walk(root).filter((file) =>
      /^(LICEN[CS]E|COPYING)/i.test(file.slice(file.lastIndexOf('/') + 1)),
    );
    expect(licenseFiles.map(rel)).toEqual(['LICENSE']);
  });

  it('REQ-193 has no folder named ee or enterprise', () => {
    const found: string[] = [];
    const visit = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (SKIP_DIRS.has(name)) continue;
        const full = join(dir, name);
        if (!statSync(full).isDirectory()) continue;
        if (/^(ee|enterprise)$/i.test(name)) found.push(rel(full));
        visit(full);
      }
    };
    visit(root);
    expect(found).toEqual([]);
  });

  it('REQ-193 no source under packages/ or plugins/ checks a license key, plan, seat or payment', () => {
    const paidCheck =
      /license[ _-]?key|\bseats?\b|seat[_ ]?(count|limit|cap)|\bmax_?seats\b|entitlement|\bbilling\b|\bpayments?\b|\bstripe\b|paywall|\bpremium\b|\bis_?paid\b|\bpaid_?(plan|tier|feature)|\bplan_?(tier|level|name)\b|\bpricing_?tier\b|\btrial_?(days|ends|expires)|\benterprise\b|\bfeature_?flags?\b/i;
    const files = coreSources();
    expect(files.length).toBeGreaterThan(0);
    const hits: string[] = [];
    for (const file of files) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (paidCheck.test(line)) hits.push(`${rel(file)}:${String(i + 1)}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });
});

describe('no phone-home', () => {
  it('REQ-194 the allow list of remote hosts is explicit, with a reason for each entry', () => {
    // The read-in connectors of SPEC-0023, which run only when a person asks (REQ-417), and the
    // SVG namespace name of SPEC-0026, which is an identifier and never requested.
    expect(Object.keys(ALLOWED_REMOTE_HOSTS).sort()).toEqual([
      'api.github.com',
      'api.notion.com',
      'github.com',
      'www.notion.so',
      'www.w3.org',
    ]);
    for (const reason of Object.values(ALLOWED_REMOTE_HOSTS)) {
      expect(reason).toMatch(/SPEC-0023|SPEC-0026/);
    }
  });

  it('REQ-194 no core source imports an outbound network client', () => {
    const outbound =
      /from\s+['"](node:)?(https|net|tls|dgram|http2)['"]|require\(\s*['"](node:)?(https|net|tls|dgram|http2)['"]|['"](undici|axios|node-fetch|got|ws|request|superagent)['"]/;
    const hits: string[] = [];
    for (const file of coreSources().filter(isCode)) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          // A type-only import (for example `import type { AddressInfo } from 'node:net'`) sends nothing.
          if (/^\s*import\s+type\b/.test(line)) return;
          if (outbound.test(line)) hits.push(`${rel(file)}:${String(i + 1)}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it('REQ-194 node:http is used only to serve, never to send a request', () => {
    const hits: string[] = [];
    for (const file of coreSources().filter(isCode)) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(
        /\b(https?\.(request|get)|\brequest\s*\(|new\s+(WebSocket|EventSource|XMLHttpRequest)\b|navigator\.sendBeacon|net\.connect|createConnection)/g,
      )) {
        hits.push(`${rel(file)}: ${match[0]}`);
      }
      if (/from\s+['"]node:http['"]/.test(text)) {
        const named = /import\s*\{([^}]*)\}\s*from\s*['"]node:http['"]/.exec(text)?.[1] ?? '';
        for (const name of named.split(',').map((n) => n.trim().replace(/^type\s+/, ''))) {
          if (/^(request|get|Agent|ClientRequest)\b/.test(name)) hits.push(`${rel(file)}: ${name}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('REQ-194 every fetch in the core goes to a same-origin path, never a remote host', () => {
    const hits: string[] = [];
    for (const file of coreSources().filter(isCode)) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/\bfetch\s*\(\s*([^,)]*)/g)) {
        const arg = (match[1] ?? '').trim();
        const literal = /^['"`]/.test(arg);
        if (literal && !/^['"`]\//.test(arg)) hits.push(`${rel(file)}: fetch(${arg}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('REQ-194 no core code or server config names a remote host', () => {
    const files = [
      ...coreSources().filter(isCode),
      ...plugins()
        .map((p) => join(root, 'plugins', p, '.mcp.json'))
        .filter(existsSync),
    ];
    const hits: string[] = [];
    for (const file of files) {
      for (const host of remoteHosts(readFileSync(file, 'utf8')))
        hits.push(`${rel(file)}: ${host}`);
    }
    expect(hits).toEqual([]);
  });

  it('REQ-194 the pledge says so in plain words', () => {
    const text = pledge();
    expect(text).toContain('## No phone-home, in plain words');
    expect(text).toContain('The core does not call home.');
    expect(text).toContain('127.0.0.1');
    expect(text).toMatch(/allow list[^.]*\. Today it holds five:/);
    // Every allowed host is named in the pledge, so the list and the words cannot drift apart.
    const allowed = Object.keys(ALLOWED_REMOTE_HOSTS);
    expect(text).toContain(
      `Today it holds ${['none', 'one', 'two', 'three', 'four', 'five'][allowed.length] ?? String(allowed.length)}:`,
    );
    for (const host of allowed) expect(text, host).toContain(`\`${host}\``);
  });
});

describe('the interest list', () => {
  it('REQ-199 the pledge explains how the interest list works', () => {
    const text = pledge();
    const start = text.indexOf('## How the interest list works');
    expect(start).toBeGreaterThan(-1);
    const section = text.slice(start);
    expect(section).toContain('`design-partner`');
    expect(section).toContain('within 7 days');
    expect(section).toContain('costs nothing and promises nothing');
    expect(section).toContain('at least 5 design partner conversations');
    expect(section).toContain('decision record');
    expect(section).toContain('FACT');
    expect(section).toContain('`own_account`');
    expect(section).toContain('no personal data');
  });

  it('REQ-199 a work item or routine in the ledger owns the weekly look at the list', () => {
    const text = pledge();
    const section = text.slice(text.indexOf('## How the interest list works'));
    const owners = [...section.matchAll(/\bWI-\d{4,}\b/g)].map((m) => m[0]);
    expect(owners.length).toBeGreaterThan(0);
    for (const id of owners) {
      const file = join(root, 'ledger/work', `${id}.md`);
      expect(existsSync(file), `${id} is not in ledger/work`).toBe(true);
      const record = readFileSync(file, 'utf8');
      expect(record).toMatch(/design[ -]partner/i);
      expect(record).toMatch(/^owner: \S+/m);
    }
  });
});
