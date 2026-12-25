// The local demo seed (scripts/demo) run against the real application, over HTTP.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepareContent } from '../../../scripts/demo/content.mjs';
import { ACCOUNTS, loadSecrets } from '../../../scripts/demo/lib.mjs';
import { seed } from '../../../scripts/demo/seed.mjs';
import { createApp } from '../src/create-app';
import { testConfig } from './helpers';

describe('local demo seed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demo-seed-'));
  const secrets = loadSecrets(join(dir, 'secrets.json'));
  const log: string[] = [];
  let app: NestExpressApplication;
  let api = '';

  beforeAll(async () => {
    app = await createApp(
      testConfig({
        CONTENT_SEED_DIR: prepareContent(join(dir, 'content')).join(','),
        CONTENT_ENVIRONMENT: 'production',
        ACTIVE_UNIT_ID: 'mathematics.linear-equations',
        BOOTSTRAP_ADMIN_EMAIL: ACCOUNTS.admin,
        BOOTSTRAP_ADMIN_PASSWORD: secrets.passwords['admin'] as string,
      }),
    );
    await app.listen(0, '127.0.0.1');
    api = await app.getUrl();
  }, 60_000);
  afterAll(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const run = () => seed({ api, secrets, log: (l) => void log.push(l) });
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const res = await fetch(api + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json().catch(() => null)) as never };
  };

  it('creates the accounts, publishes the subjects and prices them', async () => {
    const catalog = await run();
    const summary = catalog.subjects.map((s) => [
      s.subjectId,
      s.accessMode,
      s.priceUsdc,
      s.units.length,
    ]);
    expect(summary).toEqual(
      expect.arrayContaining([
        ['mathematics', 'paid', expect.stringMatching(/^2\.50*$/), 2],
        ['chemistry', 'paid', expect.stringMatching(/^3(\.0+)?$/), 2],
        ['english', 'free', null, 1],
      ]),
    );
    expect(log.filter((l) => l.startsWith('created'))).toHaveLength(4);
  });

  it('changes nothing when run again', async () => {
    log.length = 0;
    await run();
    expect(log).toEqual([]);
  });

  it('leaves each learner signed in normally, with no wallet, no subject and no payment', async () => {
    for (const who of ['learner1', 'learner2'] as const) {
      const login = await call('POST', '/v1/auth/login', undefined, {
        email: ACCOUNTS[who],
        password: secrets.passwords[who],
      });
      expect(login.status).toBe(200);
      const token = (login.body as { token: string }).token;
      const me = await call('GET', '/v1/commerce/me', token);
      expect(me.body).toMatchObject({ wallet: null, entitlements: [] });
      for (const unit of [
        'mathematics/mathematics.linear-equations',
        'chemistry/chemistry.atomic-structure',
      ])
        expect((await call('GET', `/v1/content/${unit}/manifest`, token)).status).toBe(403);
    }
  });
});
