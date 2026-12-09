import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/create-app';
import { newProfile, testConfig } from './helpers';

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((a) => a.close()));
});

async function boot(over: Record<string, string> = {}) {
  const lines: string[] = [];
  const app = await createApp(testConfig(over), undefined, (l) => lines.push(l));
  await app.init();
  open.push(app);
  return { lines, http: () => request(app.getHttpServer()) };
}

describe('observability baseline (R0-B)', () => {
  it('gives every response a request id, and keeps a well-formed one the caller sent', async () => {
    const { http } = await boot();
    const a = await http().get('/v1/health');
    expect(a.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      (await http().get('/v1/health').set('x-request-id', 'trace-abc-12345')).headers[
        'x-request-id'
      ],
    ).toBe('trace-abc-12345');
    expect(
      (await http().get('/v1/health').set('x-request-id', 'bad id with spaces')).headers[
        'x-request-id'
      ],
    ).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('writes one structured line per request with the route template, status and duration', async () => {
    const { http, lines } = await boot();
    await http().get('/v1/health');
    await new Promise((r) => setTimeout(r, 20));
    const entry = JSON.parse(lines.at(-1) as string);
    expect(entry).toMatchObject({ level: 'info', msg: 'request', method: 'GET', status: 200 });
    expect(entry.route).toContain('health');
    expect(typeof entry.durationMs).toBe('number');
  });
  it('never logs tokens, query strings, bodies or identifiers', async () => {
    const { http, lines } = await boot();
    const p = await newProfile(http);
    await http()
      .get(`/v1/progress?secret=querysecret`)
      .set({ Authorization: `Bearer ${p.token}` });
    await http().post('/v1/staff/login').send({ email: 'a@b.test', password: 'hunter2-hunter2' });
    await new Promise((r) => setTimeout(r, 20));
    const all = lines.join('\n');
    for (const secret of [
      p.token,
      'querysecret',
      'hunter2-hunter2',
      p.profileId,
      p.deviceId,
      'a@b.test',
    ])
      expect(all).not.toContain(secret);
  });
  it('labels metrics by route template, so identifiers cannot blow up the labels', async () => {
    const { http } = await boot({ METRICS_TOKEN: 'm'.repeat(32) });
    await http().get('/v1/studio/subjects/anything-one');
    await http().get('/v1/studio/subjects/anything-two');
    const text = (
      await http()
        .get('/metrics')
        .set({ Authorization: `Bearer ${'m'.repeat(32)}` })
    ).text;
    expect(text).toContain(
      'http_requests_total{method="GET",route="/v1/studio/subjects/:subjectId"',
    );
    expect(text).not.toContain('anything-one');
    expect(text).toContain('http_request_duration_seconds_count');
  });
  it('metrics: 404 when not configured, 401 without or with the wrong token', async () => {
    expect((await (await boot()).http().get('/metrics')).status).toBe(404);
    const { http } = await boot({ METRICS_TOKEN: 'm'.repeat(32) });
    expect((await http().get('/metrics')).status).toBe(401);
    expect((await http().get('/metrics').set({ Authorization: 'Bearer wrong' })).status).toBe(401);
    expect(
      (
        await http()
          .get('/metrics')
          .set({ Authorization: `Bearer ${'m'.repeat(32)}` })
      ).status,
    ).toBe(200);
  });
});
