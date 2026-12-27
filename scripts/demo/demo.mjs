// pnpm demo:up | demo:status | demo:down | demo:reset | demo:code. A local Testnet demo, never a deployment.
import { execFileSync, spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statfsSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createConnection } from 'node:net';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  ACCOUNTS,
  COMPOSE_FILE,
  CONFIG_FILE,
  CREDENTIALS_FILE,
  DB,
  LOCAL,
  ROOT,
  SECRETS_FILE,
  STATE,
  assertDemoDatabase,
  databaseUrl,
  loadSecrets,
  readConfig,
  saveSecrets,
  totpCode,
  writePrivate,
} from './lib.mjs';
import { UNITS, prepareContent } from './content.mjs';
import { seed } from './seed.mjs';

const say = (line) => console.log(line);
const run = (cmd, args, options = {}) =>
  execFileSync(cmd, args, { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], ...options });
const read = (cmd, args) =>
  execFileSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
const tryRead = (cmd, args) => {
  try {
    return read(cmd, args);
  } catch {
    return '';
  }
};

const urls = (c) => ({
  api: `http://localhost:${c.DEMO_API_PORT}`,
  web: `http://localhost:${c.DEMO_WEB_PORT}/app/`,
  studio: `http://localhost:${c.DEMO_STUDIO_PORT}/`,
});

const compose = (config, secrets, ...args) =>
  run('docker', ['compose', '-f', COMPOSE_FILE, ...args], {
    env: {
      ...process.env,
      DEMO_DB_PASSWORD: secrets.dbPassword,
      DEMO_DB_PORT: config.DEMO_DB_PORT,
      DEMO_PROJECT: DB.project,
      DEMO_CONTAINER: DB.container,
      DEMO_VOLUME: DB.volume,
      DEMO_DB_NAME: DB.name,
    },
  });

/**
 * The container of this name, if there is one: whether it is a demo database, and which checkout made it.
 * Another checkout's container is never started, stopped, reset or recreated from here.
 */
function container() {
  const [demo, file] = tryRead('docker', [
    'inspect',
    '-f',
    `{{index .Config.Labels "${DB.label}"}}|{{index .Config.Labels "com.docker.compose.project.config_files"}}`,
    DB.container,
  ]).split('|');
  if (demo === undefined || file === undefined) return null;
  return { demo: demo === 'true', ours: demo === 'true' && file === COMPOSE_FILE, file };
}

const foreign = ({ file }) =>
  `The container ${DB.container} belongs to another checkout (${file}). ` +
  `Set DEMO_INSTANCE and free ports in ${CONFIG_FILE}`;

const busy = (port) =>
  new Promise((resolve) => {
    const socket = createConnection({ port: Number(port), host: 'localhost' });
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });

const pidFile = (name) => join(STATE, `${name}.json`);
/** The recorded process, only if it is still ours: a reused process id is never signalled. */
function running(name) {
  if (!existsSync(pidFile(name))) return null;
  const { pid, marker } = JSON.parse(readFileSync(pidFile(name), 'utf8'));
  return tryRead('ps', ['-p', String(pid), '-o', 'command=']).includes(marker) ? pid : null;
}

async function start(name, { args, env, cwd, port, marker }) {
  if (running(name)) return say(`  ${name}: already running`);
  if (await busy(port))
    throw new Error(
      `Port ${port} (${name}) is used by another program. Stop it, or change the port in ${CONFIG_FILE}`,
    );
  const log = openSync(join(STATE, `${name}.log`), 'a', 0o600);
  const child = spawn(process.execPath, args, {
    cwd,
    detached: true,
    stdio: ['ignore', log, log],
    // Only what is listed reaches the app: nothing from this shell's environment can point it elsewhere.
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
  });
  child.unref();
  writePrivate(pidFile(name), JSON.stringify({ pid: child.pid, marker }));
  say(`  ${name}: started`);
}

async function healthy(url, name, seconds = 90) {
  for (let i = 0; i < seconds; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    if (!running(name)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${name} did not become healthy: see ${join(STATE, `${name}.log`)}`);
}

const viteBin = (app) =>
  join(
    dirname(createRequire(join(ROOT, 'apps', app, 'package.json')).resolve('vite/package.json')),
    'bin',
    'vite.js',
  );

async function treasuryStatus(key) {
  if (!key)
    return 'not set: checkout is closed. Add STELLAR_TREASURY_PUBLIC_KEY to .env.demo.local';
  if (!/^G[A-Z2-7]{55}$/.test(key)) return 'not a public key: checkout is closed';
  try {
    const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${key}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return `${key} does not exist on Testnet yet`;
    const issuer = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
    const ok = (await res.json()).balances?.some(
      (b) => b.asset_code === 'USDC' && b.asset_issuer === issuer,
    );
    return ok
      ? `${key} (Testnet, trusts USDC)`
      : `${key} has no Testnet USDC trustline: payments to it will fail`;
  } catch {
    return `${key} (not checked: Horizon is unreachable)`;
  }
}

function writeCredentials(config, secrets) {
  const u = urls(config);
  const line = (who, label) =>
    `${label.padEnd(14)} ${ACCOUNTS[who].padEnd(32)} ${secrets.passwords[who]}`;
  writePrivate(
    CREDENTIALS_FILE,
    [
      'Chordially local demo. Local use only; do not commit or share.',
      '',
      `Learner app  ${u.web}`,
      `Studio       ${u.studio}`,
      '',
      line('learner1', 'Learner 1'),
      line('learner2', 'Learner 2'),
      line('editor', 'Studio editor'),
      line('finance', 'Finance'),
      line('admin', 'Admin'),
      '',
      'Staff sign-in asks for a one-time code. Run `pnpm demo:code finance` (or editor, admin),',
      'or add the secret to an authenticator app:',
      ...['editor', 'finance', 'admin']
        .filter((w) => secrets.totp[w])
        .map((w) => `  ${w.padEnd(8)} ${secrets.totp[w]}`),
      '',
    ].join('\n'),
  );
}

function preflight() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Refusing to run the demo with NODE_ENV=production');
  if (Number(process.versions.node.split('.')[0]) < 22)
    throw new Error('Node 22 or newer is required');
  if (!tryRead('docker', ['info', '--format', '{{.ServerVersion}}']))
    throw new Error('Docker is not running');
  if (!tryRead('docker', ['compose', 'version'])) throw new Error('Docker Compose is required');
  const disk = statfsSync(ROOT);
  const freeGb = (disk.bavail * disk.bsize) / 1e9;
  if (freeGb < 3)
    throw new Error(
      `Only ${freeGb.toFixed(1)} GB of disk is free; free at least 3 GB yourself and retry`,
    );
  if (freeGb < 30) say(`  warning: only ${freeGb.toFixed(0)} GB of disk is free`);
}

async function up() {
  say('Checking prerequisites');
  preflight();
  if (!existsSync(CONFIG_FILE)) copyFileSync(join(ROOT, '.env.demo.example'), CONFIG_FILE);
  const config = readConfig();
  mkdirSync(STATE, { recursive: true, mode: 0o700 });
  const secrets = loadSecrets();
  const u = urls(config);
  const url = databaseUrl(config, secrets.dbPassword);
  assertDemoDatabase(url);

  const found = container();
  const up = tryRead('docker', ['inspect', '-f', '{{.State.Running}}', DB.container]) === 'true';
  if (found && !found.demo)
    throw new Error(
      `A container named ${DB.container} exists but is not this demo's. Refusing to touch it`,
    );
  if (found && !found.ours) throw new Error(foreign(found));
  if (!up && (await busy(config.DEMO_DB_PORT)))
    throw new Error(`Port ${config.DEMO_DB_PORT} is used by another program`);
  say('Starting the demo database');
  compose(config, secrets, 'up', '-d', '--wait');

  const already = ['api', 'web', 'studio'].every((n) => running(n));
  if (!already) {
    say('Building (stop with `pnpm demo:down` first to pick up code changes)');
    run('pnpm', [
      'exec',
      'turbo',
      'run',
      'build',
      '--filter=@chordially/api^...',
      '--filter=@chordially/web^...',
      '--filter=@chordially/staff^...',
    ]);
    run('pnpm', ['--filter', '@chordially/api', 'run', 'build']);
    const units = UNITS.map(({ subjectId, unitId }) => ({ subjectId, unitId }));
    run(
      process.execPath,
      [
        viteBin('web'),
        'build',
        '--outDir',
        join(STATE, 'web'),
        '--emptyOutDir',
        '--logLevel',
        'warn',
      ],
      {
        cwd: join(ROOT, 'apps', 'web'),
        env: {
          ...process.env,
          VITE_SUBJECTS: JSON.stringify(units),
          VITE_SUBJECT_ID: 'mathematics',
          VITE_UNIT_ID: units[0].unitId,
        },
      },
    );
    run(
      process.execPath,
      [
        viteBin('staff'),
        'build',
        '--outDir',
        join(STATE, 'studio'),
        '--emptyOutDir',
        '--logLevel',
        'warn',
      ],
      {
        cwd: join(ROOT, 'apps', 'staff'),
        env: {
          ...process.env,
          VITE_STUDIO_SUBJECTS: 'mathematics,chemistry,english',
          VITE_DEFAULT_SUBJECT_ID: 'mathematics',
        },
      },
    );
  }

  say('Applying migrations');
  run('pnpm', ['--filter', '@chordially/api', 'exec', 'prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url },
  });

  say('Starting the applications');
  const content = prepareContent();
  await start('api', {
    args: [join(ROOT, 'apps', 'api', 'dist', 'main.js'), '--chordially-demo'],
    cwd: join(ROOT, 'apps', 'api'),
    port: config.DEMO_API_PORT,
    marker: '--chordially-demo',
    env: {
      NODE_ENV: 'development',
      STORE: 'prisma',
      PORT: config.DEMO_API_PORT,
      DATABASE_URL: url,
      TOKEN_SECRET: secrets.tokenSecret,
      // Cookies ignore ports: without its own name, another Chordially on localhost replaces this one's sign-in.
      ACCOUNT_COOKIE_NAME: DB.cookie,
      CORS_ORIGINS: `http://localhost:${config.DEMO_WEB_PORT},http://localhost:${config.DEMO_STUDIO_PORT}`,
      BOOTSTRAP_ADMIN_EMAIL: ACCOUNTS.admin,
      BOOTSTRAP_ADMIN_PASSWORD: secrets.passwords.admin,
      CONTENT_SEED_DIR: content.join(','),
      ACTIVE_SUBJECT_ID: 'mathematics',
      ACTIVE_UNIT_ID: UNITS[0].unitId,
      RATE_LIMIT_PER_MINUTE: '5000',
      PROFILE_RATE_LIMIT_PER_MINUTE: '1000',
      STELLAR_TREASURY_PUBLIC_KEY: config.STELLAR_TREASURY_PUBLIC_KEY,
    },
  });
  await healthy(`${u.api}/v1/health/ready`, 'api');

  say('Seeding accounts and prices');
  const catalog = await seed({ api: u.api, secrets, save: saveSecrets, log: (l) => say(`  ${l}`) });
  writeCredentials(config, secrets);

  for (const [name, app, port] of [
    ['web', 'web', config.DEMO_WEB_PORT],
    ['studio', 'staff', config.DEMO_STUDIO_PORT],
  ]) {
    const out = join(STATE, name);
    await start(name, {
      args: [viteBin(app), 'preview', '--outDir', out, '--port', port, '--strictPort'],
      cwd: join(ROOT, 'apps', app),
      port,
      marker: out,
      env: { WEB_API_URL: u.api, STAFF_API_URL: u.api },
    });
  }
  await healthy(u.web, 'web');
  await healthy(u.studio, 'studio');

  say('\nThe demo is ready');
  for (const s of catalog.subjects)
    say(
      `  ${s.subjectId.padEnd(12)} ${s.accessMode === 'paid' ? `${s.priceUsdc} USDC` : 'free'} (${s.units.length} units)`,
    );
  say(`  Treasury     ${await treasuryStatus(config.STELLAR_TREASURY_PUBLIC_KEY)}`);
  say(`  Learner app  ${u.web}\n  Studio       ${u.studio}\n  API          ${u.api}`);
  say(`  Credentials  ${CREDENTIALS_FILE}`);
}

async function status() {
  const config = readConfig();
  const u = urls(config);
  say(
    `database  ${tryRead('docker', ['inspect', '-f', '{{.State.Status}} ({{.State.Health.Status}})', DB.container]) || 'not created'}`,
  );
  for (const [name, url] of [
    ['api', `${u.api}/v1/health/ready`],
    ['web', u.web],
    ['studio', u.studio],
  ]) {
    let http = 'unreachable';
    try {
      http = (await fetch(url, { signal: AbortSignal.timeout(3000) })).ok ? 'healthy' : 'unhealthy';
    } catch {
      /* stays unreachable */
    }
    say(`${name.padEnd(9)} ${running(name) ? 'running' : 'stopped'}, ${http}  ${url}`);
  }
  say(`treasury  ${await treasuryStatus(config.STELLAR_TREASURY_PUBLIC_KEY)}`);
  say(`credentials ${existsSync(CREDENTIALS_FILE) ? CREDENTIALS_FILE : 'not generated yet'}`);
}

function stopApps() {
  for (const name of ['studio', 'web', 'api']) {
    const pid = running(name);
    if (pid) {
      process.kill(pid, 'SIGTERM');
      say(`  ${name}: stopped`);
    }
    rmSync(pidFile(name), { force: true });
  }
}

/** Stops the apps and the database container. The data volume stays. */
function down() {
  stopApps();
  const found = container();
  if (found && !found.ours && found.demo) say(`  database: left alone. ${foreign(found)}`);
  if (found?.ours) {
    run('docker', ['stop', DB.container]);
    say('  database: stopped (data kept)');
  }
}

async function reset() {
  const config = readConfig();
  const secrets = loadSecrets();
  assertDemoDatabase(databaseUrl(config, secrets.dbPassword));
  const found = container();
  if (!found?.demo)
    throw new Error(
      'The demo database container was not found. Run `pnpm demo:up` first; nothing was changed',
    );
  if (!found.ours) throw new Error(`${foreign(found)}; nothing was changed`);
  say(
    `This deletes every account, answer and purchase record in the ${DB.name} database, and nothing else.`,
  );
  let confirmed = process.argv.includes(`--confirm=${DB.name}`);
  if (!confirmed && process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    confirmed = (await rl.question(`Type ${DB.name} to continue: `)).trim() === DB.name;
    rl.close();
  }
  if (!confirmed)
    throw new Error(`Not confirmed; nothing was changed (or pass --confirm=${DB.name})`);
  stopApps();
  compose(config, secrets, 'up', '-d', '--wait');
  const psql = (...args) => ['exec', DB.container, ...args];
  const backup = join(
    LOCAL,
    'backups',
    `${DB.name}-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`,
  );
  writePrivate(
    backup,
    execFileSync('docker', psql('pg_dump', '-U', DB.user, '-d', DB.name), {
      maxBuffer: 1 << 29,
    }).toString(),
  );
  say(`  backup written to ${backup}`);
  for (const sql of [`DROP DATABASE ${DB.name} WITH (FORCE)`, `CREATE DATABASE ${DB.name}`])
    run(
      'docker',
      psql('psql', '-U', DB.user, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', sql),
    );
  // The database password belongs to the volume and stays; accounts and their secrets are generated afresh.
  saveSecrets({ dbPassword: secrets.dbPassword }, SECRETS_FILE);
  rmSync(CREDENTIALS_FILE, { force: true });
  say('Reset. Run `pnpm demo:up`, and clear the site data for the learner app in your browser.');
}

function code() {
  const who = process.argv[3];
  const secret = who && loadSecrets().totp[who];
  if (!secret) throw new Error('Usage: pnpm demo:code editor|finance|admin (after pnpm demo:up)');
  say(`${totpCode(secret)}  (${30 - (Math.floor(Date.now() / 1000) % 30)}s left)`);
}

const commands = { up, status, down, reset, code };
const command = commands[process.argv[2]];
try {
  if (!command)
    throw new Error(`Usage: node scripts/demo/demo.mjs ${Object.keys(commands).join('|')}`);
  await command();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
