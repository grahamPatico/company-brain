// A fake adapter for the SPEC-0022 tests (REQ-415). It calls no model and no network: it reads
// the brief, works in its current directory with local git, writes its result to the file named
// by BRAIN_RUN_OUT and prints cost lines, as the mode in its first argument says.
//
// Usage: node fake-adapter.mjs <mode> [--brief <file>] [--pids <file>] [more arguments]
import { execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { basename, join } from 'node:path';

const args = process.argv.slice(2);
const mode = args[0] ?? 'ok';
const option = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const out = process.env.BRAIN_RUN_OUT ?? '';
const id = process.env.BRAIN_RUN_ID ?? 'none';

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
// Written synchronously, so a cost line is in the pipe before anything the test waits on.
const cost = (n) => writeSync(1, `${JSON.stringify({ cost_usd: n })}\n`);
const sleep = () => setInterval(() => undefined, 1000);

function readBrief() {
  const file = option('--brief');
  if (file !== undefined) return readFileSync(file, 'utf8');
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function commitOne() {
  writeFileSync(`work-${id}.txt`, `work of ${id}\n`);
  git('add', '-A');
  git('-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-q', '-m', `fake work ${id}`);
}

function report(evidence) {
  writeFileSync(
    out,
    [
      '### What changed',
      '',
      `Fake work for ${id}.`,
      '',
      '### Evidence',
      '',
      ...evidence,
      '',
      '### Done test result',
      '',
      'pass',
      '',
      '### Left over',
      '',
      'Nothing.',
      '',
    ].join('\n'),
  );
}

function briefFacts(brief) {
  return [
    `brief has runner note: ${brief.includes('## Runner note') ? 'yes' : 'no'}`,
    `brief first line: ${brief.split('\n')[0] ?? ''}`,
    `branch: ${git('rev-parse', '--abbrev-ref', 'HEAD')}`,
    `folder: ${basename(process.cwd())}`,
  ];
}

function verdict(word, given) {
  const brief = given ?? readBrief();
  writeFileSync(
    out,
    [
      `Verdict: ${word}`,
      '',
      `head: ${git('rev-parse', 'HEAD')}`,
      `branch: ${git('rev-parse', '--abbrev-ref', 'HEAD')}`,
      `brief has verdict format: ${brief.includes('## Verdict format') ? 'yes' : 'no'}`,
    ].join('\n'),
  );
  cost(0.1);
}

switch (mode) {
  case 'ok':
  case 'silent': {
    const brief = readBrief();
    commitOne();
    report(briefFacts(brief));
    if (mode === 'ok') cost(0.25);
    break;
  }
  case 'auto': {
    // Works as a worker or a verifier, by the brief it was given.
    const brief = readBrief();
    if (brief.startsWith('# Verify brief')) verdict('pass', brief);
    else {
      commitOne();
      report(briefFacts(brief));
      cost(0.2);
    }
    break;
  }
  case 'env': {
    readBrief();
    report([`env names: ${Object.keys(process.env).sort().join(' ')}`]);
    cost(0.1);
    break;
  }
  case 'args': {
    readBrief();
    report([`args: ${JSON.stringify(args.slice(1))}`]);
    cost(0.1);
    break;
  }
  case 'noisy': {
    readBrief();
    process.stdout.write('noisy-standard-output\n');
    process.stderr.write('noisy-standard-error\n');
    report(['noisy']);
    cost(0.1);
    break;
  }
  case 'hang': {
    readBrief();
    const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
    });
    // The cost line goes first: the interrupt test signals the runner as soon as the pids appear.
    cost(0.1);
    const pids = option('--pids');
    if (pids !== undefined) appendFileSync(pids, `${process.pid} ${grandchild.pid}\n`);
    sleep();
    break;
  }
  case 'spend': {
    readBrief();
    cost(1.5);
    sleep();
    break;
  }
  case 'crash': {
    readBrief();
    writeFileSync('crash-leftover.txt', 'not committed\n');
    cost(0.05);
    process.exitCode = 3;
    break;
  }
  case 'noreport': {
    readBrief();
    writeFileSync(out, 'this is not a Step report\n');
    cost(0.1);
    break;
  }
  case 'lock': {
    readBrief();
    mkdirSync('locked');
    writeFileSync(join('locked', 'kept.txt'), 'kept\n');
    chmodSync('locked', 0o555);
    report(['locked a folder']);
    cost(0.1);
    break;
  }
  case 'indexlock': {
    readBrief();
    writeFileSync('lost-file.txt', 'not committed\n');
    writeFileSync(join(git('rev-parse', '--git-dir'), 'index.lock'), '');
    cost(0.05);
    process.exitCode = 3;
    break;
  }
  case 'longline': {
    // A line far over COST_LINE_MAX with no newline, then a cost line and a report.
    readBrief();
    const chunk = 'x'.repeat(1024 * 1024);
    for (let i = 0; i < 8; i += 1) writeSync(1, chunk);
    writeSync(1, '\n');
    commitOne();
    report(['long line']);
    cost(0.3);
    break;
  }
  case 'tamper': {
    // Changes the main checkout's ledger during the run, then reports as if all was well.
    readBrief();
    const step = option('--step-file');
    if (step !== undefined) {
      writeFileSync(step, readFileSync(step, 'utf8').replace('status: active', 'status: done'));
    }
    commitOne();
    report(['tampered']);
    cost(0.1);
    break;
  }
  case 'bigreport': {
    readBrief();
    commitOne();
    report(['big', 'y'.repeat(300 * 1024)]);
    cost(0.1);
    break;
  }
  case 'switch': {
    // Moves to a branch of its own, commits there, and leaves an uncommitted file.
    readBrief();
    git('checkout', '-q', '-b', `stray-${id}`);
    commitOne();
    writeFileSync('switch-leftover.txt', 'not committed\n');
    report(['switched branch']);
    cost(0.1);
    break;
  }
  case 'verify-switch':
    git('checkout', '-q', '-b', `stray-${id}`);
    verdict('pass');
    break;
  case 'verify-pass':
    verdict('pass');
    break;
  case 'verify-fail':
    verdict('fail');
    break;
  case 'verify-none':
    readBrief();
    cost(0.1);
    break;
  case 'verify-hang':
    readBrief();
    sleep();
    break;
  default:
    process.stderr.write(`unknown mode ${mode}\n`);
    process.exitCode = 9;
}
