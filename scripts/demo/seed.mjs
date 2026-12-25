// Seeds demo accounts and prices through the same HTTP routes people use: no database writes and no special doors.
// Every step checks before it creates, so running it again changes nothing. It never links a wallet, grants a
// subject or records a payment.
import { ACCOUNTS, PRICES, totpCode } from './lib.mjs';
import { UNITS } from './content.mjs';

export async function seed({
  api,
  secrets,
  save = () => {},
  log = () => {},
  wait = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const call = async (method, path, token, body) => {
    const res = await fetch(api + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  };
  const must = (r, what, ...ok) => {
    if (!ok.includes(r.status)) throw new Error(`${what}: HTTP ${r.status} ${r.body?.title ?? ''}`);
    return r.body;
  };
  const staffLogin = (who) =>
    call('POST', '/v1/staff/login', null, {
      email: ACCOUNTS[who],
      password: secrets.passwords[who],
    });

  /** A staff session with MFA complete, enrolling the authenticator the first time. */
  async function staffSession(who) {
    const login = must(await staffLogin(who), `${who} sign-in`, 200);
    const token = login.sessionToken;
    if (login.mfa === 'enrol_required') {
      const { secret } = must(
        await call('POST', '/v1/staff/mfa/enrol', token),
        `${who} MFA enrolment`,
        200,
      );
      secrets.totp[who] = secret;
      save(secrets);
      must(
        await call('POST', '/v1/staff/mfa/enrol/confirm', token, { code: totpCode(secret) }),
        `${who} MFA confirmation`,
        204,
      );
      return token;
    }
    const secret = secrets.totp[who];
    if (!secret)
      throw new Error(
        `${who} has MFA enrolled but its secret is not in .local: run pnpm demo:reset`,
      );
    let r = await call('POST', '/v1/staff/mfa/verify', token, { code: totpCode(secret) });
    if (r.status === 403) {
      // A code works once. If this one was just used, the next one is at most 30 seconds away.
      await wait(30_000 - (Date.now() % 30_000) + 500);
      r = await call('POST', '/v1/staff/mfa/verify', token, { code: totpCode(secret) });
    }
    must(r, `${who} MFA`, 204);
    return token;
  }

  const catalog = async () => must(await call('GET', '/v1/commerce/catalog'), 'catalogue', 200);
  const priced = (c) =>
    Object.keys(PRICES).every((id) =>
      c.subjects.some((s) => s.subjectId === id && s.accessMode === 'paid'),
    );

  for (const who of ['learner1', 'learner2']) {
    const r = await call('POST', '/v1/auth/register', null, {
      email: ACCOUNTS[who],
      password: secrets.passwords[who],
    });
    if (r.status !== 409) {
      must(r, `register ${who}`, 201);
      log(`created ${ACCOUNTS[who]}`);
    }
  }

  if (!secrets.staffReady || !priced(await catalog())) {
    let admin;
    for (const [who, role] of [
      ['editor', 'editor'],
      ['finance', 'finance'],
    ]) {
      if ((await staffLogin(who)).status === 401) {
        admin ??= await staffSession('admin');
        const staff = must(
          await call('POST', '/v1/console/staff', admin, {
            email: ACCOUNTS[who],
            password: secrets.passwords[who],
            reason: 'local demo seed',
          }),
          `create ${who}`,
          201,
        );
        must(
          await call('POST', `/v1/console/staff/${staff.id}/assignments`, admin, {
            role,
            subjectId: '*',
            reason: 'local demo seed',
          }),
          `assign ${role}`,
          201,
        );
        log(`created ${ACCOUNTS[who]} (${role})`);
      }
    }
    await staffSession('editor');
    const finance = await staffSession('finance');
    const { subjects } = must(
      await call('GET', '/v1/studio/pricing', finance),
      'pricing list',
      200,
    );
    for (const [id, priceUsdc] of Object.entries(PRICES)) {
      const s = subjects.find((x) => x.subjectId === id);
      if (!s) throw new Error(`subject ${id} has no release to price`);
      // Only a subject nobody has priced yet: a price changed in Studio afterwards is left alone.
      if (s.updatedAt) continue;
      must(
        await call('PUT', `/v1/studio/subjects/${id}/pricing`, finance, {
          accessMode: 'paid',
          priceUsdc,
          reason: 'local demo seed',
        }),
        `price ${id}`,
        200,
      );
      log(`priced ${id} at ${priceUsdc} USDC`);
    }
    secrets.staffReady = true;
    save(secrets);
  }

  const final = await catalog();
  for (const u of UNITS)
    if (
      !final.subjects.some(
        (s) => s.subjectId === u.subjectId && s.units.some((x) => x.unitId === u.unitId),
      )
    )
      throw new Error(`${u.unitId} is not published`);
  return final;
}
