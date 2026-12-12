// scripts/select-publish-commit.sh with real local git repositories and a fake `gh`.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'scripts',
  'select-publish-commit.sh',
);
const REPO = 'InChordSync/Chordially';
const git = (cwd, ...a) => {
  const r = spawnSync('git', a, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.test',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.test',
    },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

let root;
let remote;
let bin;
let onDevelop;
let tip;
let offDevelop;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'chordially-select-'));
  remote = join(root, 'remote.git');
  const work = join(root, 'work');
  mkdirSync(work);
  git(work, 'init', '-q', '-b', 'develop');
  writeFileSync(join(work, 'a'), '1');
  git(work, 'add', 'a');
  git(work, 'commit', '-q', '-m', 'one');
  onDevelop = git(work, 'rev-parse', 'HEAD');
  writeFileSync(join(work, 'a'), '2');
  git(work, 'commit', '-q', '-am', 'two');
  tip = git(work, 'rev-parse', 'HEAD');
  git(work, 'checkout', '-q', '-b', 'feature');
  writeFileSync(join(work, 'b'), '3');
  git(work, 'add', 'b');
  git(work, 'commit', '-q', '-m', 'feature only');
  offDevelop = git(work, 'rev-parse', 'HEAD');
  git(work, 'checkout', '-q', 'develop');
  git(root, 'clone', '-q', '--bare', work, remote);
  bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env bash
echo "$*" >> "$FAKE_GH_LOG"
for need in "head_sha=$EXPECT_SHA" "event=push" "branch=develop" "status=success"; do
  [[ "$*" == *"$need"* ]] || { echo "CI query lacks $need" >&2; exit 1; }
done
echo "$CI_COUNT"
`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
});
after(() => rmSync(root, { recursive: true, force: true }));

function run(env, { ci = 1 } = {}) {
  // Like the runner's checkout (fetch-depth: 0): every branch's commits are present, so only the ancestry check keeps a
  // feature-branch commit out.
  const dir = mkdtempSync(join(root, 'ws-'));
  git(root, 'clone', '-q', remote, dir);
  const out = join(dir, 'out');
  writeFileSync(out, '');
  const sha = env.RUN_SHA ?? env.INPUT_SHA ?? '';
  const r = spawnSync('bash', [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: process.env.HOME,
      GITHUB_REPOSITORY: REPO,
      GITHUB_OUTPUT: out,
      REMOTE_URL: remote,
      FAKE_GH_LOG: join(dir, 'gh.log'),
      EXPECT_SHA: sha,
      CI_COUNT: String(ci),
      GH_TOKEN: 'x',
      ...env,
    },
  });
  return {
    code: r.status,
    err: r.stderr,
    out: readFileSync(out, 'utf8'),
    ghLog: () => {
      try {
        return readFileSync(join(dir, 'gh.log'), 'utf8');
      } catch {
        return '';
      }
    },
  };
}

const runEvent = (o = {}) => ({
  EVENT: 'workflow_run',
  GITHUB_SHA: tip,
  GITHUB_REF: 'refs/heads/develop',
  RUN_SHA: tip,
  RUN_CONCLUSION: 'success',
  RUN_EVENT: 'push',
  RUN_BRANCH: 'develop',
  RUN_REPO: REPO,
  ...o,
});
const dispatch = (o = {}) => ({
  EVENT: 'workflow_dispatch',
  GITHUB_SHA: tip,
  GITHUB_REF: 'refs/heads/develop',
  INPUT_SHA: onDevelop,
  ...o,
});

describe('scripts/select-publish-commit.sh', () => {
  it('chooses the commit of a successful CI push run on develop, with its short SHA', () => {
    const r = run(runEvent());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, `sha=${tip}\nshort=${tip.slice(0, 7)}\n`);
    assert.match(r.ghLog(), /event=push/);
  });

  for (const [what, env, msg] of [
    [
      'a cancelled CI run',
      runEvent({ RUN_CONCLUSION: 'cancelled' }),
      /CI did not succeed \(cancelled\)/,
    ],
    ['a failed CI run', runEvent({ RUN_CONCLUSION: 'failure' }), /CI did not succeed \(failure\)/],
    ['a skipped CI run', runEvent({ RUN_CONCLUSION: 'skipped' }), /CI did not succeed/],
    [
      'a pull_request CI run',
      runEvent({ RUN_EVENT: 'pull_request' }),
      /only CI runs for a push to develop/,
    ],
    [
      'a run on another branch',
      runEvent({ RUN_BRANCH: 'feature' }),
      /only CI runs for a push to develop/,
    ],
    [
      'a run from a fork',
      runEvent({ RUN_REPO: 'someone/Chordially' }),
      /only CI runs for a push to develop/,
    ],
    ['a commit that is no longer the tip', runEvent({ RUN_SHA: onDevelop }), /no longer the tip/],
    [
      'a short or malformed SHA',
      runEvent({ RUN_SHA: 'abc1234', GITHUB_SHA: 'abc1234' }),
      /not a full lower-case commit SHA/,
    ],
    [
      'an upper-case SHA',
      runEvent({ RUN_SHA: tip.toUpperCase(), GITHUB_SHA: tip.toUpperCase() }),
      /not a full lower-case commit SHA/,
    ],
    ['an unsupported event', { ...runEvent(), EVENT: 'push' }, /unsupported event/],
  ]) {
    it(`refuses ${what}`, () => {
      const r = run(env);
      assert.notEqual(r.code, 0);
      assert.match(r.err, msg);
      assert.equal(r.out, '', 'nothing is chosen');
    });
  }

  it('refuses a green run for which GitHub has no CI push run on develop', () => {
    const r = run(runEvent(), { ci: 0 });
    assert.notEqual(r.code, 0);
    assert.match(r.err, /no successful CI push run on develop/);
    assert.equal(r.out, '');
  });

  it('accepts a manual run from develop for an older commit of develop', () => {
    const r = run(dispatch());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, `sha=${onDevelop}\nshort=${onDevelop.slice(0, 7)}\n`);
  });

  it('refuses a manual run from any other ref', () => {
    const r = run(dispatch({ GITHUB_REF: 'refs/heads/feature' }));
    assert.notEqual(r.code, 0);
    assert.match(r.err, /run this workflow from develop/);
    assert.equal(r.ghLog(), '', 'nothing was queried');
  });

  it('refuses a manual run from a tag or pull request ref', () => {
    assert.notEqual(run(dispatch({ GITHUB_REF: 'refs/tags/v1' })).code, 0);
    assert.notEqual(run(dispatch({ GITHUB_REF: 'refs/pull/1/merge' })).code, 0);
  });

  it('refuses a manual run for a commit that is not on develop', () => {
    const r = run(dispatch({ INPUT_SHA: offDevelop }));
    assert.notEqual(r.code, 0);
    assert.match(r.err, /is not on develop/);
  });

  it('refuses a manual run for an unknown commit', () => {
    const r = run(dispatch({ INPUT_SHA: 'f'.repeat(40) }));
    assert.notEqual(r.code, 0);
    assert.match(r.err, /not on develop/);
  });

  it('refuses a manual run whose commit has no successful CI push run', () => {
    const r = run(dispatch(), { ci: 0 });
    assert.notEqual(r.code, 0);
    assert.match(r.err, /no successful CI push run on develop/);
  });

  it('refuses a manual run with an injected value in the SHA input', () => {
    const r = run(dispatch({ INPUT_SHA: `${onDevelop}; echo pwned > /tmp/pwned` }));
    assert.notEqual(r.code, 0);
    assert.match(r.err, /not a full lower-case commit SHA/);
  });
});
