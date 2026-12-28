import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BXAPI_URL, REPO_ROOT } from './env';
import { expect, test } from './fixtures';
import { HAS_BUILD, NO_BUILD } from './own-server';
import { serverEnv, spawnServer, stopProcess } from './server';

/** Starts a server with campaigns on for this spec and removes its games after the last test. */
export function campaignServer(defaultPort: number, prepare?: (dir: string) => void) {
  test.skip(!HAS_BUILD, NO_BUILD);
  const port = Number(process.env.E2E_HOST_KEY_PORT ?? defaultPort);
  const origin = `http://127.0.0.1:${port}`;
  let pid: number | undefined;
  let dir: string;
  test.beforeAll(async () => {
    dir = test.info().outputPath('server');
    const samples = prepare ? join(dir, 'adventures') : resolve(REPO_ROOT, 'adventures');
    prepare?.(samples);
    const health = () =>
      fetch(origin + '/api/health').then(
        (r) => r.ok,
        () => false,
      );
    expect(await health()).toBe(false);
    pid = spawnServer(
      [
        process.execPath,
        '--import',
        'tsx',
        '--experimental-test-module-mocks',
        '--input-type=module',
        '-e',
        `
    import {mock} from 'node:test';
    mock.module('./apps/server/src/campaigns/switch.ts',{namedExports:{CAMPAIGNS_ENABLED:true}});
    await import('./apps/server/src/main.ts');
  `,
      ],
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
    const db = new DatabaseSync(join(dir, 'bxvtt.db'), { readOnly: true });
    const resources = db
      .prepare(
        `SELECT 'campaigns' AS kind, id FROM campaigns
      UNION ALL SELECT 'adventures', id FROM personal_adventures`,
      )
      .all();
    db.close();
    for (const { kind, id } of resources) {
      const response = await fetch(`${BXAPI_URL}/v1/${kind}/${id}`, { method: 'DELETE' });
      expect([204, 404]).toContain(response.status);
    }
  });

  return origin;
}
