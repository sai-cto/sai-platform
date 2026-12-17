/**
 * The resident portal on this machine, with made-up residents and pretend money:
 *
 *   npm run portal:demo              starts it at http://localhost:3200/resident
 *   npm run portal:demo -- --reset   the same, with fresh data
 *
 * It uses a database of its own (Docker container "sai-portal-db"), never the one in .env.local,
 * so nothing here can touch imported tenant data. Its settings are in .env.portal (made the first
 * time, not committed). To try Stripe's test mode, put RENT_PAYMENTS_PROVIDER=stripe and the two
 * STRIPE_RENT_... test values there.
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import postgres from 'postgres';
import { dropEverything, migrateDatabase } from './lib/db';
import { ROOT } from './lib/env';

const CONTAINER = 'sai-portal-db';
const DB_PORT = '55480';
const DATABASE = 'sai_portal_demo';
const APP_PORT = '3200';
const FILE = path.join(ROOT, '.env.portal');

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function settings(): Record<string, string> {
  if (!fs.existsSync(FILE)) {
    const [owner, app] = [crypto.randomBytes(18).toString('hex'), crypto.randomBytes(18).toString('hex')];
    const at = (user: string, password: string) => `postgres://${user}:${password}@127.0.0.1:${DB_PORT}/${DATABASE}`;
    const values = {
      PORTAL_DB_OWNER_PASSWORD: owner, PORTAL_DB_APP_PASSWORD: app, DATABASE_URL: at('sai_app', app), DATABASE_OWNER_URL: at('sai_owner', owner),
      APP_URL: `http://localhost:${APP_PORT}`, AUTH_DEV_LOGIN: 'true', FILE_STORAGE_DIR: './storage/portal-demo', PAYMENT_PROVIDER: 'mock', LINK_SIGNING_SECRET: crypto.randomBytes(32).toString('hex'),
      RESIDENT_PORTAL_ENVIRONMENT: 'sandbox', RESIDENT_PORTAL_URL: `http://localhost:${APP_PORT}`, RESIDENT_PORTAL_DEMO: 'true', RENT_PAYMENTS_PROVIDER: 'simulator',
    };
    fs.writeFileSync(FILE, `# The resident portal demo (scripts/portal-demo.ts). This machine only, never committed.\n${Object.entries(values).map(([k, v]) => `${k}=${v}`).join('\n')}\n`, { mode: 0o600 });
  }
  return dotenv.parse(fs.readFileSync(FILE));
}

async function startDatabase(env: Record<string, string>): Promise<void> {
  if (!docker('ps', '-a', '--filter', `name=^${CONTAINER}$`, '--format', '{{.Names}}')) {
    docker('run', '-d', '--name', CONTAINER, '-p', `127.0.0.1:${DB_PORT}:5432`, '-e', 'POSTGRES_USER=sai_owner', '-e', `POSTGRES_PASSWORD=${env.PORTAL_DB_OWNER_PASSWORD}`, '-e', `POSTGRES_DB=${DATABASE}`, 'postgres:17-alpine');
  } else {
    docker('start', CONTAINER);
  }
  for (let i = 0; ; i += 1) {
    const sql = postgres(env.DATABASE_OWNER_URL, { max: 1, onnotice: () => {}, connect_timeout: 2 });
    try {
      const [role] = await sql`select 1 from pg_roles where rolname = 'sai_app'`;
      if (!role) await sql.unsafe(`create role sai_app with login nosuperuser nobypassrls nocreatedb nocreaterole password '${env.PORTAL_DB_APP_PASSWORD}'`);
      return;
    } catch (error) {
      if (i >= 30) throw error;
      await new Promise((done) => setTimeout(done, 1000));
    } finally {
      await sql.end();
    }
  }
}

async function main() {
  const env = settings();
  // Set before anything reads the environment, so .env.local (another database) is never used.
  Object.assign(process.env, { STRIPE_RENT_SECRET_KEY: '', STRIPE_RENT_WEBHOOK_SECRET: '', ...env });
  const url = new URL(env.DATABASE_OWNER_URL);
  if (url.hostname !== '127.0.0.1' || url.port !== DB_PORT || url.pathname !== `/${DATABASE}`) throw new Error('.env.portal does not point at the demo database. Delete the file and run this again.');
  await startDatabase(env);

  const { seedAll } = await import('../src/seed/run');
  const { closeDb } = await import('../src/core/db/client');
  const { systemContext } = await import('../src/core/tenancy/system');
  const { demoIsSeeded, seedPortalDemo } = await import('../src/modules/sare/portal/demo');
  if (process.argv.includes('--reset')) await dropEverything(env.DATABASE_OWNER_URL);
  await migrateDatabase(env.DATABASE_OWNER_URL);
  await seedAll({ demoData: true });
  const ctx = await systemContext('sare', 'sandbox');
  if (!(await demoIsSeeded(ctx))) await seedPortalDemo(ctx);
  await closeDb();
  console.log(`\n  Residents: http://localhost:${APP_PORT}/resident\n  Managers:  http://localhost:${APP_PORT}/console/sare/sandbox/app\n`);
  if (process.argv.includes('--seed-only')) return;

  // Emails are printed whole, sign-in codes included: everyone in this database is made up.
  const app = spawn('npx', ['next', 'dev', '-p', APP_PORT], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, EMAIL_CONSOLE_FULL: 'true' } });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => app.kill(signal));
  app.on('exit', (code) => process.exit(code ?? 0));
}

main().catch((error) => {
  console.error('\n✖', error instanceof Error ? error.message : error);
  process.exit(1);
});
