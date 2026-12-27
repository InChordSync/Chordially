// Shared pieces of the local demo: paths, the demo database's identity, secrets and one-time codes.
import { createHmac, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const LOCAL = join(ROOT, '.local');
export const CONFIG_FILE = join(ROOT, '.env.demo.local');
export const COMPOSE_FILE = join(ROOT, 'deploy', 'demo', 'compose.yml');

/**
 * The names one demo owns. `DEMO_INSTANCE` in .env.demo.local gives a second checkout on the same machine
 * its own Compose project, container, volume, database and sign-in cookie. Empty keeps the plain names.
 */
export function demoNames(instance = '') {
  if (!/^[a-z0-9]{0,20}$/.test(instance))
    throw new Error('DEMO_INSTANCE must be up to 20 lowercase letters and digits');
  const dash = instance && `-${instance}`;
  const under = instance && `_${instance}`;
  return {
    name: `chordially_demo${under}`,
    user: 'chordially_demo',
    host: '127.0.0.1',
    project: `chordially-demo${dash}`,
    container: `chordially-demo${dash}-postgres`,
    volume: `chordially-demo${dash}-pgdata`,
    cookie: `chordially_demo${under}_rt`,
    label: 'com.chordially.demo',
  };
}

export const ACCOUNTS = {
  admin: 'demo-admin@chordially.test',
  editor: 'demo-editor@chordially.test',
  finance: 'demo-finance@chordially.test',
  learner1: 'demo-learner1@chordially.test',
  learner2: 'demo-learner2@chordially.test',
};

export const PRICES = { mathematics: '2.5', chemistry: '3' };

const DEFAULTS = {
  DEMO_API_PORT: '3300',
  DEMO_WEB_PORT: '4300',
  DEMO_STUDIO_PORT: '4301',
  DEMO_DB_PORT: '55432',
  DEMO_INSTANCE: '',
  STELLAR_TREASURY_PUBLIC_KEY: '',
};

/** Local configuration. Only the keys above are read, so nothing else in the file can reach the apps. */
export function readConfig(file = CONFIG_FILE) {
  const given = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  const out = {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) out[key] = given[key]?.trim() || fallback;
  for (const key of Object.keys(DEFAULTS).filter((k) => k.endsWith('_PORT'))) {
    const port = Number(out[key]);
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error(`${key} must be a port between 1024 and 65535`);
  }
  return out;
}

/** The only database this checkout's demo ever touches. */
export const DB = demoNames(readConfig().DEMO_INSTANCE);

// Each named instance keeps its own secrets, builds, logs and process records, so switching never mixes them.
const suffix = DB.project.slice('chordially-demo'.length);
export const STATE = join(LOCAL, `demo${suffix}`);
export const SECRETS_FILE = join(STATE, 'secrets.json');
export const CREDENTIALS_FILE = join(LOCAL, `demo-credentials${suffix}.txt`);

export const databaseUrl = (config, password) =>
  `postgresql://${DB.user}:${password}@${DB.host}:${config.DEMO_DB_PORT}/${DB.name}?schema=public`;

/** Refuses anything but the isolated, loopback demo database. Called before every write or destructive step. */
export function assertDemoDatabase(url, env = process.env, db = DB) {
  if (env.NODE_ENV === 'production')
    throw new Error('Refusing to run the demo with NODE_ENV=production');
  const u = new URL(url);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))
    throw new Error(`Refusing: the database host ${u.hostname} is not this machine`);
  if (u.pathname !== `/${db.name}` || u.username !== db.user)
    throw new Error(`Refusing: only the ${db.name} database, owned by ${db.user}, may be used`);
}

const random = (bytes = 18) => randomBytes(bytes).toString('base64url');

export function writePrivate(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, text, { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** Generated once and kept: a second run never rotates a password or a key. */
export function loadSecrets(file = SECRETS_FILE) {
  const secrets = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  secrets.dbPassword ??= random();
  secrets.tokenSecret ??= random(48);
  secrets.passwords ??= {};
  for (const who of Object.keys(ACCOUNTS)) secrets.passwords[who] ??= random();
  secrets.totp ??= {};
  writePrivate(file, `${JSON.stringify(secrets, null, 2)}\n`);
  return secrets;
}

export const saveSecrets = (secrets, file = SECRETS_FILE) =>
  writePrivate(file, `${JSON.stringify(secrets, null, 2)}\n`);

/** RFC 6238 (SHA-1, 30 seconds, 6 digits): what an authenticator app computes from the same secret. */
export function totpCode(base32, atMs = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const key = [];
  for (const ch of base32.replace(/=+$/, '').toUpperCase()) {
    value = ((value << 5) | alphabet.indexOf(ch)) & 0xffffff;
    bits += 5;
    if (bits >= 8) {
      key.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 30_000)));
  const mac = createHmac('sha1', Buffer.from(key)).update(counter).digest();
  const offset = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1e6).padStart(6, '0');
}
