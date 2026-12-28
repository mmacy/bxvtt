import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { BXAPI_URL, REPO_ROOT } from './env';
import { expect, test } from './fixtures';
import { HAS_BUILD, NO_BUILD } from './own-server';
import { serverCommand, serverEnv, spawnServer, stopProcess } from './server';

/** Runs the spec against a separate copy of the adventures. */
export function campaignServer(defaultPort: number, prepare: (dir: string) => void) {
  test.skip(!HAS_BUILD, NO_BUILD);
  const port = Number(process.env.E2E_HOST_KEY_PORT ?? defaultPort);
  const origin = `http://127.0.0.1:${port}`;
  let pid: number | undefined;
  let dir: string;
  test.beforeAll(async () => {
    dir = test.info().outputPath('server');
    const samples = join(dir, 'adventures');
    prepare(samples);
    const health = () =>
      fetch(origin + '/api/health').then(
        (r) => r.ok,
        () => false,
      );
    expect(await health()).toBe(false);
    pid = spawnServer(
      serverCommand(),
      {
        ...serverEnv(dir),
        BXVTT_PORT: String(port),
        BXVTT_WEB_DIST: resolve(REPO_ROOT, process.env.E2E_WEB_DIST ?? 'apps/web/dist'),
        BXVTT_ADVENTURES_DIR: samples,
      },
      test.info().outputPath('server.log'),
    );
    await expect.poll(health, { timeout: 20000 }).toBe(true);
  });

  test.afterAll(async () => {
    if (!pid) return;
    await stopProcess(pid);
    execFileSync(process.execPath, [resolve(REPO_ROOT, 'scripts/purge-bxapi.mjs'), dir], {
      env: { ...process.env, BXAPI_URL },
      stdio: 'inherit',
    });
  });
  return origin;
}
