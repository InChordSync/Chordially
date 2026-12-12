// Structural guarantees of .github/workflows/publish-image.yml that GitHub only enforces at run time. Syntax and
// expressions are checked by actionlint in CI; this pins the security-relevant shape so a refactor cannot loosen it.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const text = readFileSync(join(root, '.github', 'workflows', 'publish-image.yml'), 'utf8');
const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
const section = (name) => {
  const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z-]+:\\n|(?![\\s\\S]))`, 'm').exec(text);
  assert.ok(m, `job ${name} exists`);
  return m[1];
};
const verify = section('verify');
const publish = section('publish');

describe('publish-image.yml', () => {
  it('starts only from the CI workflow on develop, or a manual run', () => {
    assert.match(
      text,
      /workflow_run:\n\s+workflows: \[CI\]\n\s+types: \[completed\]\n\s+branches: \[develop\]/,
    );
    assert.match(ci, /^name: CI$/m);
    assert.doesNotMatch(text, /^\s{2}(push|pull_request|pull_request_target|schedule):/m);
  });

  it('skips (not fails) everything but a successful CI push on develop of this repository at the tip', () => {
    const cond = /if: >-\n([\s\S]*?)\n {4}runs-on/.exec(verify)?.[1] ?? '';
    for (const part of [
      "github.event_name == 'workflow_dispatch'",
      "github.event.workflow_run.conclusion == 'success'",
      "github.event.workflow_run.event == 'push'",
      "github.event.workflow_run.head_branch == 'develop'",
      'github.event.workflow_run.head_repository.full_name == github.repository',
      'github.event.workflow_run.head_sha == github.sha',
    ]) {
      assert.ok(cond.includes(part), `verify's condition contains ${part}`);
    }
  });

  it('gives package permissions only to the publishing job, which needs verify', () => {
    assert.match(text, /^permissions:\n {2}contents: read\n/m);
    assert.doesNotMatch(verify, /packages:|id-token:|attestations:/);
    assert.match(verify, /permissions:\n\s+contents: read\n\s+actions: read/);
    assert.match(publish, /needs: verify/);
    assert.match(publish, /packages: write/);
    assert.equal((text.match(/packages: write/g) ?? []).length, 1);
  });

  it('runs scripts from the default branch in verify and builds only the commit that verify chose', () => {
    assert.match(verify, /ref: \$\{\{ github\.sha \}\}/);
    assert.match(verify, /run: bash scripts\/select-publish-commit\.sh/);
    assert.match(publish, /ref: \$\{\{ needs\.verify\.outputs\.sha \}\}/);
    assert.match(publish, /run: bash scripts\/verify-published-image\.sh/);
    assert.doesNotMatch(
      text,
      /\$\{\{\s*github\.event\.workflow_run\.(head_commit|head_branch|display_title|pull_requests)[^}]*\}\}\s*\n\s+run:/,
    );
  });

  it('never interpolates event data into a shell script', () => {
    for (const run of text.matchAll(
      /^\s+run: \|?\n?([\s\S]*?)(?=^\s{6}- |^\s{2}\w|(?![\s\S]))/gm,
    )) {
      assert.doesNotMatch(run[1], /\$\{\{/, 'a run: block contains an expression');
    }
  });

  it('pushes only commit tags, no latest, and attests the build digest', () => {
    assert.match(publish, /\$\{\{ env\.IMAGE \}\}:\$\{\{ needs\.verify\.outputs\.sha \}\}/);
    assert.match(publish, /\$\{\{ env\.IMAGE \}\}:\$\{\{ needs\.verify\.outputs\.short \}\}/);
    assert.doesNotMatch(text, /:latest|type=ref|type=raw|flavor/);
    assert.match(publish, /subject-digest: \$\{\{ steps\.build\.outputs\.digest \}\}/);
  });

  it('pins every action in both workflows to a full commit SHA', () => {
    for (const [name, content] of [
      ['publish-image.yml', text],
      ['ci.yml', ci],
    ]) {
      for (const m of content.matchAll(/^\s+- uses: (\S+)|^\s+uses: (\S+)/gm)) {
        const ref = m[1] ?? m[2];
        assert.match(ref, /@[0-9a-f]{40}$/, `${name}: ${ref} is not pinned to a commit SHA`);
      }
    }
  });

  it('is linted by actionlint in CI', () => {
    assert.match(ci, /actionlint/);
    assert.match(ci, /sha256sum -c -/);
  });
});
