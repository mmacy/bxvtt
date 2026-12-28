/**
 * A second bxvtt server for one spec file, with settings or a clock of its own, on `E2E_HOST_KEY_PORT` or
 * `E2E_CLOCK_PORT`.
 *
 * It serves a built client, because Vite proxies only to the suite's own server. In production mode the spec uses the
 * suite's build. In development mode `apps/web/dist` may be older than the source, so such a spec runs only when
 * `E2E_WEB_DIST` names a build.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Actor } from './fixtures';
import { OUTPUT_DIR, PROD, REPO_ROOT } from './env';
import { serverCommand, serverEnv, spawnServer, stopProcess } from './server';

const WEB_DIST = resolve(REPO_ROOT, process.env.E2E_WEB_DIST ?? 'apps/web/dist');

/** Whether there is a build of the client that a second server can serve. */
export const HAS_BUILD =
  (PROD || process.env.E2E_WEB_DIST !== undefined) && existsSync(join(WEB_DIST, 'index.html'));

/** Why a spec with a server of its own skips. */
export const NO_BUILD =
  'A second server serves a built client. In development mode, build one and pass it with E2E_WEB_DIST.';

export interface OwnServer {
  origin: string;
  /** The server's data directory. */
  dataDir: string;
  /** Stops the server and deletes its data. */
  stop: () => Promise<void>;
}

/**
 * Starts a server on a fresh data directory and waits until it answers.
 *
 * @param name - A word for the log file and the data directory.
 * @param port - The port.
 * @param env - Settings beside the suite's own.
 * @param preload - A module that the server's process loads first.
 */
export async function startOwnServer(
  name: string,
  port: number,
  env: Record<string, string> = {},
  preload?: string,
): Promise<OwnServer> {
  const origin = `http://127.0.0.1:${port}`;
  const answers = () =>
    fetch(`${origin}/api/health`).then(
      (response) => response.ok,
      () => null,
    );
  if ((await answers()) !== null)
    throw new Error(`Something already listens on port ${port}. Give the ${name} server a free port.`);
  const dataDir = mkdtempSync(join(tmpdir(), `bxvtt-e2e-${name}-`));
  const logFile = join(OUTPUT_DIR, `server-${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  const [node = process.execPath, ...args] = serverCommand();
  const pid = spawnServer(
    [node, ...(preload === undefined ? [] : ['--import', pathToFileURL(preload).href]), ...args],
    { ...serverEnv(dataDir), BXVTT_PORT: String(port), BXVTT_WEB_DIST: WEB_DIST, ...env },
    logFile,
  );
  const stop = async () => {
    await stopProcess(pid);
    rmSync(dataDir, { recursive: true, force: true });
  };
  const deadline = Date.now() + 60_000;
  while ((await answers()) !== true) {
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`The ${name} server on ${origin} did not start. See ${logFile}.`);
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  return { origin, dataDir, stop };
}

/** A server whose clock a spec moves, together with the clocks of the people's browsers. */
export interface ClockServer extends OwnServer {
  /**
   * Lets time go by on the server and in each person's page, in steps that a heartbeat fits in, so nobody whose page is
   * open seems gone. Call `page.clock.install()` for each page before it opens the game.
   *
   * @param ms - How long.
   * @param people - Everyone with an open page. Those in `busy` keep moving the pointer.
   * @param busy - The people who do something the whole time.
   */
  pass: (ms: number, people: readonly Actor[], busy: readonly Actor[]) => Promise<void>;
}

/** With the 20 seconds between two heartbeats, less than the 30 seconds after which a silent person is away. */
const STEP_MS = 5_000;

/** Starts a server whose clock the spec moves. */
export async function startClockServer(port: number): Promise<ClockServer> {
  const dir = mkdtempSync(join(tmpdir(), 'bxvtt-e2e-clock-file-'));
  const file = join(dir, 'ahead');
  let ahead = 0;
  writeFileSync(file, '0');
  const server = await startOwnServer(
    'clock',
    port,
    { E2E_CLOCK_FILE: file },
    resolve(REPO_ROOT, 'e2e/support/clock-preload.ts'),
  );
  return {
    ...server,
    stop: async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    },
    pass: async (ms, people, busy) => {
      // How far each page's clock is behind the server's before the time passes.
      const behind = async ({ page }: Actor) => Date.now() + ahead - (await page.evaluate(() => Date.now()));
      const before = new Map<Actor, number>();
      for (const person of people) before.set(person, await behind(person));
      for (let left = ms; left > 0; left -= STEP_MS) {
        const step = Math.min(left, STEP_MS);
        // The server goes first. A page moves its clock before it runs the timers that are due, so a heartbeat leaves with
        // both clocks in step. From a page ahead of the server it would report the last input as an earlier one, and the
        // next heartbeat in step would then count as a new input and bring an idle person back.
        ahead += step;
        writeFileSync(file, String(ahead));
        // The server reads the file at most every 10 milliseconds.
        await new Promise((resolveWait) => setTimeout(resolveWait, 20));
        // A page's clock stands still while it moves, so each step makes up the time that the last one lost.
        for (const person of people) {
          const gap = (await behind(person)) - (before.get(person) ?? 0);
          await person.page.clock.fastForward(Math.max(0, gap));
        }
        for (const { page } of busy) {
          // Two places, so the pointer moves each time.
          await page.mouse.move(700, 5);
          await page.mouse.move(705, 6);
        }
        await new Promise((resolveWait) => setTimeout(resolveWait, 100));
      }
    },
  };
}
