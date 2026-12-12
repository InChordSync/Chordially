// deploy.sh against a fake `docker`, `curl` and backup.sh in a temporary stack directory. No real container, image,
// network or volume is touched. Run with: node --test deploy/production/test/
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const DEPLOY = join(here, '..', 'deploy.sh');
const OLD = 'chordially-api:old';
const NEW = 'chordially-api:new';
const GHCR = 'ghcr.io/inchordsync/chordially-api';
const G_OLD = `${GHCR}@sha256:${'a'.repeat(64)}`;
const G_NEW = `${GHCR}@sha256:${'b'.repeat(64)}`;
const G_OLD_TAG = `${GHCR}:${'a'.repeat(40)}`; // how the first deployment was configured: a rollback target in any form

// The fake records every call. The running image starts as OLD (the API in service before the deployment).
const FAKE_DOCKER = `#!/usr/bin/env bash
S="$FAKE_STATE"
echo "$*" >> "$S/calls"
env_image() { sed -n 's/^CHORDIALLY_API_IMAGE=//p' "$FAKE_STACK/.env"; }
case "$1" in
  image)
    if [ "$3" = --format ]; then
      grep -qxF "$5" "$S/images" || exit 1
      if [ -f "$S/repodigests" ]; then cat "$S/repodigests"; else echo "$5"; fi
    else grep -qxF "$3" "$S/images"; fi ;;
  pull)
    echo "$DOCKER_CONFIG" > "$S/pull_config"
    grep -qxF "$2" "$S/pullable" 2>/dev/null || { echo "pull access denied: $2" >&2; exit 1; }
    grep -qxF "$2" "$S/images" || echo "$2" >> "$S/images" ;;
  compose)
    case "$2" in
      run)
        if [ -f "$S/migrate_applies" ]; then echo $(( $(cat "$S/migrations") + $(cat "$S/migrate_applies") )) > "$S/migrations"; fi
        echo "migrate: simulated output" >&2
        exit "$(cat "$S/migrate_exit" 2>/dev/null || echo 0)" ;;
      up)
        img=$(env_image); echo "$img" >> "$S/up_images"
        if grep -qxF "$img" "$S/up_fail" 2>/dev/null; then
          : > "$S/running"; echo "up: simulated start failure for $img" >&2; exit 17
        fi
        echo "$img" > "$S/running"; exit 0 ;;
      logs) echo "logs: simulated" ;;
      *) exit 99 ;;
    esac ;;
  inspect)
    img=$(cat "$S/running" 2>/dev/null); [ -n "$img" ] || exit 1
    h=$(sed -n "s|^$img=||p" "$S/health" 2>/dev/null); echo "\${h:-healthy}" ;;
  exec) cat "$S/migrations" ;;
  *) exit 99 ;;
esac
`;
const FAKE_BACKUP = `#!/usr/bin/env bash
echo "$1" >> "$FAKE_STATE/backups"
sleep "$(cat "$FAKE_STATE/backup_sleep" 2>/dev/null || echo 0)"
exit "$(cat "$FAKE_STATE/backup_exit" 2>/dev/null || echo 0)"
`;

const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

function fixture({
  previous = OLD,
  images = [OLD, NEW],
  health = {},
  migrations = 9,
  ...state
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'chordially-deploy-'));
  roots.push(root);
  const stack = join(root, 'stack');
  const bin = join(root, 'bin');
  const fake = join(root, 'state');
  for (const d of [stack, bin, fake, join(stack, 'data')]) mkdirSync(d);
  cpSync(DEPLOY, join(stack, 'deploy.sh'));
  writeFileSync(join(stack, 'backup.sh'), FAKE_BACKUP);
  writeFileSync(join(bin, 'docker'), FAKE_DOCKER);
  writeFileSync(join(bin, 'curl'), '#!/usr/bin/env bash\necho \'{"status":"ready"}\'\n');
  for (const f of ['deploy.sh', 'backup.sh']) chmodSync(join(stack, f), 0o755);
  for (const f of ['docker', 'curl']) chmodSync(join(bin, f), 0o755);
  writeFileSync(
    join(stack, '.env'),
    `CHORDIALLY_API_IMAGE=${previous}\nCHORDIALLY_DATA=/srv/data\n`,
  );
  writeFileSync(join(stack, 'data', 'PG_VERSION'), '16\n'); // stands in for the database's persistent data
  writeFileSync(join(fake, 'images'), images.join('\n') + '\n');
  writeFileSync(join(fake, 'running'), previous ? `${previous}\n` : '');
  writeFileSync(join(fake, 'migrations'), `${migrations}\n`);
  writeFileSync(join(fake, 'calls'), '');
  writeFileSync(
    join(fake, 'health'),
    Object.entries(health)
      .map(([img, h]) => `${img}=${h}\n`)
      .join(''),
  );
  for (const [k, v] of Object.entries(state))
    writeFileSync(join(fake, k), Array.isArray(v) ? v.join('\n') + '\n' : `${v}\n`);
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_STATE: fake,
    FAKE_STACK: stack,
    DEPLOY_HEALTH_TIMEOUT: '2',
    DEPLOY_HEALTH_INTERVAL: '0.2',
  };
  delete env.DOCKER_CONFIG; // each test says which registry login the pull uses
  const read = (f) => (existsSync(join(fake, f)) ? readFileSync(join(fake, f), 'utf8') : '');
  return {
    stack,
    state: fake,
    env,
    args: (...a) => [join(stack, 'deploy.sh'), ...a],
    configured: () =>
      /^CHORDIALLY_API_IMAGE=(.*)$/m.exec(readFileSync(join(stack, '.env'), 'utf8'))[1],
    running: () => read('running').trim(),
    calls: () => read('calls').trim().split('\n').filter(Boolean),
    ups: () => read('up_images').trim().split('\n').filter(Boolean),
    backups: () => read('backups').trim().split('\n').filter(Boolean),
    locked: () => existsSync(join(stack, '.deploy.lock')),
    data: () => readFileSync(join(stack, 'data', 'PG_VERSION'), 'utf8'),
  };
}

function run(f, ...args) {
  const r = spawnSync('bash', f.args(...args), { env: f.env, encoding: 'utf8', timeout: 30_000 });
  return {
    code: r.status,
    out: r.stdout,
    err: r.stderr,
    result: /RESULT=(.*)$/m.exec(r.stdout)?.[1] ?? '',
  };
}

// Whatever happens, a deployment never stops, removes or recreates the database, its data or any volume.
function assertDatabaseUntouched(f) {
  for (const call of f.calls()) {
    assert.doesNotMatch(
      call,
      /\b(down|volume|prune|stop|kill|rm)\b(?! migrate)/,
      `unexpected docker call: ${call}`,
    );
    assert.doesNotMatch(call, /(^|\s)-v(\s|$)|--volumes/, `unexpected docker call: ${call}`);
    if (call.startsWith('compose up')) assert.equal(call, 'compose up -d --no-deps chordially-api');
  }
  assert.equal(f.data(), '16\n');
  assert.equal(f.locked(), false, 'the lock is released');
}

describe('deploy.sh', () => {
  it('deploys a healthy image and keeps it configured', () => {
    const f = fixture();
    const r = run(f, NEW);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.result, `deployed image=${NEW}`);
    assert.equal(f.configured(), NEW);
    assert.equal(f.running(), NEW);
    assert.deepEqual(f.backups(), ['pre-deploy']);
    assert.deepEqual(f.ups(), [NEW]);
    assert.ok(!f.calls().some((c) => c.startsWith('compose run')), 'no migration unless asked');
    assertDatabaseUntouched(f);
  });

  it('runs approved migrations before replacing the API', () => {
    const f = fixture({ migrate_applies: 1 });
    const r = run(f, NEW, '--apply-migrations');
    assert.equal(r.code, 0, r.err);
    const calls = f.calls();
    assert.ok(
      calls.indexOf('compose run --rm migrate') <
        calls.indexOf('compose up -d --no-deps chordially-api'),
    );
    assert.equal(f.configured(), NEW);
    assertDatabaseUntouched(f);
  });

  it('on a migration failure keeps the old API, restores the image and reports applied migrations', () => {
    const f = fixture({ migrate_exit: 42, migrate_applies: 1 });
    const r = run(f, NEW, '--apply-migrations');
    assert.equal(r.code, 42, 'the migration exit status is preserved');
    assert.equal(r.result, `migration_failed image=${OLD}`);
    assert.match(r.err, /migration failed \(status 42\)/);
    assert.match(r.err, /migrate: simulated output/, 'the real error stays visible');
    assert.match(r.err, /1 migration\(s\) were applied and are NOT reversed/);
    assert.equal(f.configured(), OLD);
    assert.equal(f.running(), OLD, 'the old API keeps running');
    assert.deepEqual(f.ups(), [], 'the API container is never touched');
    assertDatabaseUntouched(f);
  });

  it('says so when a failed migration changed nothing', () => {
    const f = fixture({ migrate_exit: 1 });
    const r = run(f, NEW, '--apply-migrations');
    assert.equal(r.code, 1);
    assert.match(r.err, /no migration was applied; the schema is unchanged/);
    assert.equal(f.configured(), OLD);
  });

  it('on a container start failure returns the previous image to service', () => {
    const f = fixture({ up_fail: [NEW] });
    const r = run(f, NEW);
    assert.equal(r.code, 17, 'the compose exit status is preserved');
    assert.equal(r.result, `start_failed rollback=ok image=${OLD}`);
    assert.match(r.err, /simulated start failure/);
    assert.equal(f.configured(), OLD);
    assert.equal(f.running(), OLD);
    assert.deepEqual(f.ups(), [NEW, OLD]);
    assertDatabaseUntouched(f);
  });

  it('on a health-check timeout returns to the previous image', () => {
    const f = fixture({ health: { [NEW]: 'starting' } });
    const r = run(f, NEW);
    assert.equal(r.code, 124);
    assert.equal(r.result, `health_timeout rollback=ok image=${OLD}`);
    assert.equal(f.configured(), OLD);
    assert.equal(f.running(), OLD);
    assertDatabaseUntouched(f);
  });

  it('on an unhealthy API returns to the previous image', () => {
    const f = fixture({ health: { [NEW]: 'unhealthy' } });
    const r = run(f, NEW);
    assert.equal(r.code, 125);
    assert.equal(r.result, `unhealthy rollback=ok image=${OLD}`);
    assert.equal(f.configured(), OLD);
    assert.equal(f.running(), OLD);
    assertDatabaseUntouched(f);
  });

  it('reports a failed rollback, keeps the original status and configures the last good image', () => {
    const f = fixture({ health: { [NEW]: 'unhealthy', [OLD]: 'unhealthy' } });
    const r = run(f, NEW);
    assert.equal(r.code, 125, 'the original failure status, not the rollback one');
    assert.equal(r.result, `unhealthy rollback=failed image=${OLD}`);
    assert.match(r.err, /ROLLBACK FAILED/);
    assert.equal(f.configured(), OLD);
    assertDatabaseUntouched(f);
  });

  it('refuses before changing anything when the previous image is missing', () => {
    const f = fixture({ images: [NEW] });
    const r = run(f, NEW);
    assert.equal(r.code, 2);
    assert.equal(r.result, 'refused');
    assert.match(r.err, /previous image chordially-api:old is not on this host/);
    assert.equal(f.configured(), OLD);
    assert.deepEqual(f.backups(), []);
    assert.deepEqual(f.ups(), []);
    assertDatabaseUntouched(f);
  });

  it('refuses before changing anything when the new image is missing', () => {
    const f = fixture({ images: [OLD] });
    const r = run(f, NEW);
    assert.equal(r.code, 2);
    assert.equal(f.configured(), OLD);
    assert.deepEqual(f.ups(), []);
  });

  it('stops before any change when the backup fails, with its status', () => {
    const f = fixture({ backup_exit: 5 });
    const r = run(f, NEW);
    assert.equal(r.code, 5);
    assert.equal(r.result, 'backup_failed');
    assert.equal(f.configured(), OLD);
    assert.deepEqual(f.ups(), []);
  });

  it('refuses while another deployment holds the lock, and leaves that lock alone', () => {
    const f = fixture();
    mkdirSync(join(f.stack, '.deploy.lock'));
    writeFileSync(join(f.stack, '.deploy.lock', 'pid'), '4242\n');
    const r = run(f, NEW);
    assert.equal(r.code, 3);
    assert.equal(r.result, 'locked');
    assert.match(r.err, /pid 4242/);
    assert.equal(f.configured(), OLD);
    assert.deepEqual(f.backups(), []);
    assert.ok(
      existsSync(join(f.stack, '.deploy.lock', 'pid')),
      "the other deployment's lock is kept",
    );
  });

  it('lets exactly one of two simultaneous deployments run', async () => {
    const f = fixture({ backup_sleep: 1 });
    const start = () =>
      new Promise((resolve) => {
        const p = spawn('bash', f.args(NEW), { env: f.env });
        let out = '';
        p.stdout.on('data', (d) => (out += d));
        p.on('close', (code) => resolve({ code, out }));
      });
    const results = await Promise.all([start(), start()]);
    assert.deepEqual(results.map((x) => x.code).sort(), [0, 3]);
    assert.deepEqual(f.backups(), ['pre-deploy'], 'only one deployment did anything');
    assert.equal(f.configured(), NEW);
    assertDatabaseUntouched(f);
  });

  it('never overwrites an image someone else configured meanwhile', () => {
    // The new API fails; before the rollback, .env is changed by hand (simulated through the fake docker's logs call).
    const f = fixture({ health: { [NEW]: 'unhealthy' } });
    writeFileSync(
      join(f.env.PATH.split(':')[0], 'docker'),
      FAKE_DOCKER.replace(
        'logs) echo "logs: simulated" ;;',
        'logs) sed -i.bak "s/^CHORDIALLY_API_IMAGE=.*/CHORDIALLY_API_IMAGE=chordially-api:manual/" "$FAKE_STACK/.env" ;;',
      ),
    );
    const r = run(f, NEW);
    assert.equal(r.code, 125);
    assert.equal(r.result, 'unhealthy rollback=skipped image=chordially-api:manual');
    assert.equal(f.configured(), 'chordially-api:manual');
  });

  it('restores the configured image when interrupted, and returns the old API to service', async () => {
    const f = fixture({ health: { [NEW]: 'starting' } });
    f.env.DEPLOY_HEALTH_TIMEOUT = '30';
    const p = spawn('bash', f.args(NEW), { env: f.env });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    // Wait until the new API was started, then stop the deployment.
    for (let i = 0; i < 100 && !f.ups().includes(NEW); i++)
      await new Promise((r) => setTimeout(r, 50));
    p.kill('SIGTERM');
    const code = await new Promise((resolve) => p.on('close', resolve));
    assert.equal(code, 143);
    assert.match(out, /RESULT=interrupted rollback=ok image=chordially-api:old/);
    assert.equal(f.configured(), OLD);
    assert.equal(f.running(), OLD);
    assertDatabaseUntouched(f);
  });

  it('with no previous image, reports that nothing could be rolled back', () => {
    const f = fixture({ previous: '', health: { [NEW]: 'unhealthy' } });
    const r = run(f, NEW);
    assert.equal(r.code, 125);
    assert.equal(r.result, `unhealthy rollback=none image=${NEW}`);
    assertDatabaseUntouched(f);
  });

  it('rejects bad arguments without touching anything', () => {
    const f = fixture();
    assert.equal(run(f).code, 2);
    assert.equal(run(f, NEW, '--force').code, 2);
    assert.equal(run(f, 'bad image;rm').code, 2);
    assert.equal(f.configured(), OLD);
    assert.deepEqual(f.calls(), []);
  });
});

describe('deploy.sh with images from GHCR', () => {
  it('pulls the digest first, then deploys it through the usual steps', () => {
    const f = fixture({ previous: G_OLD, images: [G_OLD], pullable: [G_NEW], migrate_applies: 1 });
    const r = run(f, G_NEW, '--apply-migrations');
    assert.equal(r.code, 0, r.err);
    assert.equal(r.result, `deployed image=${G_NEW}`);
    const calls = f.calls();
    const pull = calls.indexOf(`pull ${G_NEW}`);
    assert.ok(pull >= 0);
    assert.ok(pull < calls.indexOf('compose run --rm migrate'), 'pulled before the migration');
    assert.ok(
      pull < calls.indexOf('compose up -d --no-deps chordially-api'),
      'pulled before the API is replaced',
    );
    assert.equal(f.configured(), G_NEW);
    assert.equal(f.running(), G_NEW);
    assertDatabaseUntouched(f);
  });

  it('pulls with its own registry login in ./docker-config by default, and honours a deliberate override', () => {
    const f = fixture({ previous: G_OLD, images: [G_OLD], pullable: [G_NEW] });
    assert.equal(run(f, G_NEW).code, 0);
    assert.equal(
      readFileSync(join(f.state, 'pull_config'), 'utf8').trim(),
      join(f.stack, 'docker-config'),
    );
    const g = fixture({ previous: G_OLD, images: [G_OLD], pullable: [G_NEW] });
    g.env.DOCKER_CONFIG = '/somewhere/else';
    assert.equal(run(g, G_NEW).code, 0);
    assert.equal(readFileSync(join(g.state, 'pull_config'), 'utf8').trim(), '/somewhere/else');
  });

  it('refuses without changing anything when the image cannot be pulled', () => {
    const f = fixture({ previous: G_OLD, images: [G_OLD] });
    const r = run(f, G_NEW);
    assert.equal(r.code, 2);
    assert.equal(r.result, 'refused');
    assert.match(r.err, /could not pull/);
    assert.match(r.err, /pull access denied/, 'the registry error stays visible');
    assert.equal(f.configured(), G_OLD);
    assert.equal(f.running(), G_OLD);
    assert.deepEqual(f.backups(), []);
    assert.deepEqual(f.ups(), []);
    assertDatabaseUntouched(f);
  });

  it('refuses a pulled image that does not report the requested digest', () => {
    const f = fixture({
      previous: G_OLD,
      images: [G_OLD],
      pullable: [G_NEW],
      repodigests: [`${GHCR}@sha256:${'e'.repeat(64)}`],
    });
    const r = run(f, G_NEW);
    assert.equal(r.code, 2);
    assert.match(r.err, /does not report the digest/);
    assert.equal(f.configured(), G_OLD);
    assert.deepEqual(f.backups(), []);
    assert.deepEqual(f.ups(), []);
    assertDatabaseUntouched(f);
  });

  for (const [what, ref] of [
    ['latest', `${GHCR}:latest`],
    ['no tag or digest', GHCR],
    ['the full commit SHA tag (tags can be moved)', `${GHCR}:${'b'.repeat(40)}`],
    ['a short commit SHA tag', `${GHCR}:${'b'.repeat(7)}`],
    ['a branch tag', `${GHCR}:develop`],
    ['a tag together with a digest', `${GHCR}:${'b'.repeat(40)}@sha256:${'b'.repeat(64)}`],
    ['another repository by digest', `ghcr.io/other/chordially-api@sha256:${'b'.repeat(64)}`],
    [
      'another registry by digest of the same name',
      `docker.io/inchordsync/chordially-api@sha256:${'b'.repeat(64)}`,
    ],
    ['a digest that is too short', `${GHCR}@sha256:${'b'.repeat(63)}`],
    ['a digest that is too long', `${GHCR}@sha256:${'b'.repeat(65)}`],
    ['an upper-case digest', `${GHCR}@sha256:${'B'.repeat(64)}`],
    ['a non-hex digest', `${GHCR}@sha256:${'g'.repeat(64)}`],
    ['another digest algorithm', `${GHCR}@sha512:${'b'.repeat(64)}`],
    ['a local name without a tag', 'chordially-api'],
    ['a local latest', 'chordially-api:latest'],
  ]) {
    it(`refuses ${what} before touching anything`, () => {
      const f = fixture({ previous: G_OLD, images: [G_OLD, ref], pullable: [ref] });
      const r = run(f, ref);
      assert.equal(r.code, 2);
      assert.match(r.err, /not an immutable image reference/);
      assert.equal(f.configured(), G_OLD);
      assert.deepEqual(f.calls(), [], 'no Docker call at all');
      assert.equal(f.locked(), false);
    });
  }

  it('rolls back to the previous image, recorded as a tag, when the new digest is unhealthy', () => {
    const f = fixture({
      previous: G_OLD_TAG,
      images: [G_OLD_TAG],
      pullable: [G_NEW],
      health: { [G_NEW]: 'unhealthy' },
    });
    const r = run(f, G_NEW);
    assert.equal(r.code, 125);
    assert.equal(r.result, `unhealthy rollback=ok image=${G_OLD_TAG}`);
    assert.equal(f.configured(), G_OLD_TAG);
    assert.equal(f.running(), G_OLD_TAG);
    assertDatabaseUntouched(f);
  });

  it('rolls back to the previous digest when the new one is unhealthy', () => {
    const f = fixture({
      previous: G_OLD,
      images: [G_OLD],
      pullable: [G_NEW],
      health: { [G_NEW]: 'unhealthy' },
    });
    const r = run(f, G_NEW);
    assert.equal(r.code, 125);
    assert.equal(f.configured(), G_OLD);
    assert.equal(f.running(), G_OLD);
  });

  it('keeps the previous image configured and running when the migration of the new digest fails', () => {
    const f = fixture({ previous: G_OLD, images: [G_OLD], pullable: [G_NEW], migrate_exit: 3 });
    const r = run(f, G_NEW, '--apply-migrations');
    assert.equal(r.code, 3);
    assert.equal(f.configured(), G_OLD);
    assert.equal(f.running(), G_OLD);
    assert.deepEqual(f.ups(), []);
    assertDatabaseUntouched(f);
  });

  it('refuses when the previous image is no longer on the host, even though the new digest pulled', () => {
    const f = fixture({ previous: G_OLD_TAG, images: [], pullable: [G_NEW] });
    const r = run(f, G_NEW);
    assert.equal(r.code, 2);
    assert.match(r.err, /previous image .* is not on this host/);
    assert.equal(f.configured(), G_OLD_TAG);
    assert.deepEqual(f.ups(), []);
  });
});
