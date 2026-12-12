// The production Compose file as Docker Compose resolves it, with the repository's templates filled with dummy values.
// Needs `docker compose`; skipped where it is missing unless CI is set. Run with: node --test deploy/production/test/
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..');
const hasCompose = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' }).status === 0;
const skip = !hasCompose && !process.env.CI ? 'docker compose is not available' : false;

const apiEnvExample = readFileSync(join(dir, 'api.env.example'), 'utf8');
let root;
let config;

before(() => {
  if (skip) return;
  root = mkdtempSync(join(tmpdir(), 'chordially-compose-'));
  copyFileSync(join(dir, 'compose.yaml'), join(root, 'compose.yaml'));
  mkdirSync(join(root, 'secrets'));
  writeFileSync(join(root, 'secrets', 'postgres_password'), 'dummy\n');
  writeFileSync(join(root, 'api.env'), apiEnvExample.replace(/<[^>\n]+>/g, 'dummy'));
  writeFileSync(
    join(root, '.env'),
    readFileSync(join(dir, 'compose.env.example'), 'utf8')
      .replace(/^CHORDIALLY_API_IMAGE=.*$/m, 'CHORDIALLY_API_IMAGE=chordially-api:test')
      .replace(/^CHORDIALLY_DATA=.*$/m, 'CHORDIALLY_DATA=/srv/data'),
  );
  const r = spawnSync('docker', ['compose', '--profile', 'tools', 'config', '--format', 'json'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  config = JSON.parse(r.stdout);
});
after(() => root && rmSync(root, { recursive: true, force: true }));

describe('production compose.yaml', { skip }, () => {
  it('names its services after their containers, never with a generic name', () => {
    assert.deepEqual(Object.keys(config.services).sort(), [
      'chordially-api',
      'chordially-postgres',
      'migrate',
    ]);
    assert.equal(config.name, 'chordially-production');
    assert.equal(config.services['chordially-api'].container_name, 'chordially-api');
    assert.equal(config.services['chordially-postgres'].container_name, 'chordially-postgres');
  });

  it('gives Chordially no extra DNS alias on any network', () => {
    for (const [name, svc] of Object.entries(config.services)) {
      for (const [net, opts] of Object.entries(svc.networks ?? {})) {
        assert.equal(opts?.aliases, undefined, `${name} declares aliases on ${net}`);
      }
    }
  });

  it('puts only the API on the shared gateway network, and the database on a private one', () => {
    assert.deepEqual(Object.keys(config.services['chordially-api'].networks).sort(), [
      'chordially_db',
      'gateway_net',
    ]);
    assert.deepEqual(Object.keys(config.services['chordially-postgres'].networks), [
      'chordially_db',
    ]);
    assert.deepEqual(Object.keys(config.services.migrate.networks), ['chordially_db']);
    assert.equal(config.networks.chordially_db.internal, true);
    assert.equal(config.networks.chordially_db.name, 'chordially_db');
    assert.equal(config.networks.gateway_net.external, true);
  });

  it('publishes the API on loopback 3100 only, and nothing else', () => {
    assert.deepEqual(
      config.services['chordially-api'].ports.map((p) => [p.host_ip, p.published, p.target]),
      [['127.0.0.1', '3100', 3000]],
    );
    assert.equal(config.services['chordially-postgres'].ports, undefined);
    assert.equal(config.services.migrate.ports, undefined);
  });

  it('waits for a healthy database before the API and migrations', () => {
    for (const s of ['chordially-api', 'migrate']) {
      assert.deepEqual(Object.keys(config.services[s].depends_on), ['chordially-postgres']);
      assert.equal(
        config.services[s].depends_on['chordially-postgres'].condition,
        'service_healthy',
      );
    }
    assert.deepEqual(config.services.migrate.profiles, ['tools']);
  });

  it('runs migrations with exactly the API image, from the one CHORDIALLY_API_IMAGE variable, never built here', () => {
    const api = config.services['chordially-api'];
    assert.equal(api.image, 'chordially-api:test');
    assert.equal(config.services.migrate.image, api.image);
    assert.equal(api.build, undefined);
    assert.equal(config.services.migrate.build, undefined);
    assert.doesNotMatch(readFileSync(join(dir, 'compose.yaml'), 'utf8'), /^\s*build:/m);
  });

  it('documents the GHCR image pinned by full commit SHA, never latest', () => {
    const example = /^CHORDIALLY_API_IMAGE=(.*)$/m.exec(
      readFileSync(join(dir, 'compose.env.example'), 'utf8'),
    )[1];
    assert.match(example, /^ghcr\.io\/inchordsync\/chordially-api:<full-40-character-commit-sha>$/);
    assert.doesNotMatch(example, /latest/);
  });

  it('connects the API to the database by its service name', () => {
    const line = /^DATABASE_URL=(.*)$/m.exec(apiEnvExample)[1].replace('<db-password>', 'x');
    const url = new URL(line);
    assert.equal(url.hostname, 'chordially-postgres');
    assert.equal(url.port, '5432');
    assert.equal(url.pathname, '/chordially');
    assert.match(
      config.services['chordially-api'].environment.DATABASE_URL,
      /@chordially-postgres:5432\//,
    );
  });

  it('keeps the production settings, persistence, limits and hardening', () => {
    const api = config.services['chordially-api'];
    const pg = config.services['chordially-postgres'];
    assert.equal(api.environment.NODE_ENV, 'production');
    assert.equal(api.environment.CONTENT_ENVIRONMENT, 'production');
    assert.equal(api.environment.CONTENT_PRODUCTION_RELEASES, 'enabled');
    assert.equal(api.environment.STORE, 'prisma');
    assert.equal(api.environment.PORT, '3000');
    assert.deepEqual(api.cap_drop, ['ALL']);
    assert.deepEqual(api.security_opt, ['no-new-privileges:true']);
    assert.ok(api.healthcheck.test.join(' ').includes('/v1/health/ready'));
    assert.equal(pg.image, 'postgres:16-alpine');
    assert.equal(pg.environment.POSTGRES_DB, 'chordially');
    assert.deepEqual(
      pg.volumes.map((v) => [v.source, v.target]),
      [['/srv/data/volumes/chordially/postgres', '/var/lib/postgresql/data']],
    );
    for (const s of [api, pg]) {
      assert.equal(s.mem_limit, '536870912');
      assert.equal(s.cpus, 1);
      assert.deepEqual(s.logging, {
        driver: 'json-file',
        options: { 'max-file': '5', 'max-size': '10m' },
      });
    }
  });
});
