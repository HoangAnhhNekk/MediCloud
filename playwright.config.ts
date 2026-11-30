import {randomBytes} from 'node:crypto';
import {defineConfig} from '@playwright/test';

const mode = process.env.MEDICLOUD_ENV;
function isLocalDatabase() {
  try {
    const url = new URL(process.env.DATABASE_URL ?? '');
    return ['postgres:', 'postgresql:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

if (process.env.MEDICLOUD_TEST_DEMO !== 'true' || (mode !== 'demo' && mode !== 'development') || !isLocalDatabase()) {
  throw new Error('E2E requires MEDICLOUD_TEST_DEMO=true and a disposable local PostgreSQL database in demo/development mode');
}

const api = 'http://127.0.0.1:54009';
const actorSecret = randomBytes(32).toString('hex');
const portalEnv = {
  MEDICLOUD_ENV: mode,
  NEXT_TELEMETRY_DISABLED: '1',
  CLINICAL_API_BASE_URL: api,
  BFF_ACTOR_SIGNING_SECRET: actorSecret,
  PORTAL_SESSION_SECRET: randomBytes(32).toString('hex'),
};

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 45_000,
  use: {channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL},
  webServer: [
    {
      name: 'Clinical API',
      command: 'node apps/clinical-api/dist/server.js',
      url: `${api}/v1/health`,
      env: {HOST: '127.0.0.1', PORT: '54009', MEDICLOUD_ENV: mode, BFF_ACTOR_SIGNING_SECRET: actorSecret, REDIS_URL: ''},
    },
    {
      name: 'Patient Portal',
      command: 'node node_modules/next/dist/bin/next start apps/patient-portal -H 127.0.0.1 -p 53000',
      url: 'http://127.0.0.1:53000/login',
      env: {...portalEnv, NEXT_PUBLIC_PORTAL_ROLE: 'patient'},
    },
    {
      name: 'Staff Portal',
      command: 'node node_modules/next/dist/bin/next start apps/patient-portal -H 127.0.0.1 -p 53001',
      url: 'http://127.0.0.1:53001/login',
      env: {...portalEnv, NEXT_PUBLIC_PORTAL_ROLE: 'staff'},
    },
  ],
});
