import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDemoEnvironment, runDemoSeed, validateSeedEnvironment} from './seed.js';

const env = process.env;
const seedEnabled = env.MEDICLOUD_SEED_DEMO === 'true' && isDemoEnvironment(env.MEDICLOUD_ENV);
if (seedEnabled) validateSeedEnvironment(env);

const require = createRequire(import.meta.url);
const schema = fileURLToPath(new URL('../../prisma/schema.prisma', import.meta.url));
const prismaCli = join(dirname(require.resolve('prisma/package.json')), 'build', 'index.js');
const migration = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy', '--schema', schema], {
  env,
  stdio: 'inherit',
});
if (migration.error) throw migration.error;
if (migration.status !== 0) process.exit(migration.status ?? 1);
if (seedEnabled) await runDemoSeed(env);
