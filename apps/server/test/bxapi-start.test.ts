import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { findRepoRoot } from '../src/config';

/**
 * The start of the bxvtt-bxapi image, `deploy/bxapi-start.py`, and `deploy/bxvtt-backup.py`, run as plain scripts
 * against the two bxapi releases that a host's update goes between. `BXAPI_BIN` names the `bxapi` command of the release
 * in `.bxapi-version`, and `BXAPI_PREVIOUS_BIN` names the one of bxapi 0.25.1. CI sets both. Without them the tests that
 * need them don't run.
 */
const { BXAPI_BIN = '', BXAPI_PREVIOUS_BIN = '' } = process.env;
if (process.env.CI !== undefined && (BXAPI_BIN === '' || BXAPI_PREVIOUS_BIN === ''))
  throw new Error('CI sets BXAPI_BIN and BXAPI_PREVIOUS_BIN for this test.');

const deploy = join(findRepoRoot(), 'deploy');
const version = readFileSync(join(findRepoRoot(), '.bxapi-version'), 'utf8').trim().slice(1);
const key = 'test-referee-key-for-bxvtt';
const LEGACY = 'bxapi.db';
const OLD = 'bxapi-layout-5.db';
const NEW = 'bxapi-layout-6.db';

const freePort = async (): Promise<number> => {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  await once(probe, 'close');
  if (typeof address !== 'object' || address === null) throw new Error('The system gave no port.');
  return address.port;
};

let root = '';
/** A directory whose `bxapi` is the command under test, for the start script's `PATH`. */
let bin = '';
const running = new Set<Service>();

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'bxapi-start-'));
  bin = join(root, 'bin');
  mkdirSync(bin);
  if (BXAPI_BIN !== '') symlinkSync(BXAPI_BIN, join(bin, 'bxapi'));
});

afterEach(async () => {
  for (const service of running) await service.stop();
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A new data directory. */
const dataDirectory = (): string => mkdtempSync(join(root, 'data-'));

/** bxvtt 0.28.0 records an empty list when it converts a file before anyone plays. */
const emptyLegacy = (data: string) => {
  const legacy = new DatabaseSync(join(data, LEGACY));
  legacy.exec('PRAGMA journal_mode = WAL; CREATE TABLE characters (name TEXT); PRAGMA user_version = 4');
  legacy.close();
  writeFileSync(join(data, `${OLD}.converted-from.json`), JSON.stringify({ rows: [] }));
};

/** The files with an old name that a start set aside. */
const setAside = (data: string): string[] =>
  readdirSync(data).filter((name) => /^bxapi-layout-6-until-\d{8}T\d{6}Z\.db$/.test(name));

/** A bxapi process that a test started. */
class Service {
  log = '';
  private constructor(
    private readonly child: ChildProcess,
    private readonly port: number,
  ) {
    for (const stream of [child.stdout, child.stderr])
      stream?.on('data', (chunk: Buffer) => (this.log += chunk.toString()));
  }

  /** Start bxapi 0.25.1 directly or this release through the image's start script. */
  static async start(
    data: string,
    release: 'previous' | 'current',
    name = release === 'previous' ? OLD : NEW,
  ): Promise<Service> {
    const port = await freePort();
    const [command, args, path] =
      release === 'previous'
        ? [BXAPI_PREVIOUS_BIN, [], process.env.PATH]
        : ['python3', [join(deploy, 'bxapi-start.py')], `${bin}:${process.env.PATH}`];
    const child = spawn(command, args, {
      env: {
        ...process.env,
        PATH: path,
        PYTHONDONTWRITEBYTECODE: '1',
        BXAPI_PORT: String(port),
        BXAPI_DATABASE: join(data, name),
        BXAPI_API_KEYS: JSON.stringify([{ client: 'bxvtt', key, role: 'referee' }]),
        BXAPI_RATE_LIMIT_PER_MINUTE: '0',
      },
    });
    const service = new Service(child, port);
    running.add(service);
    for (let attempt = 0; attempt < 300; attempt += 1) {
      if (child.exitCode !== null) throw new Error(`bxapi stopped with ${child.exitCode}: ${service.log}`);
      try {
        if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return service;
      } catch {
        // It isn't listening yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`bxapi didn't answer: ${service.log}`);
  }

  async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
    running.delete(this);
    if (this.child.exitCode !== null) return;
    this.child.kill(signal);
    await once(this.child, 'exit');
  }

  /** Sends a request, and fails unless bxapi accepts it. */
  async call<T = Record<string, unknown>>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const response = await fetch(`http://127.0.0.1:${this.port}/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return (await response.json()) as T;
  }

  /** Creates a character, and returns its ID. */
  async newCharacter(name: string): Promise<string> {
    const { id } = await this.call<{ id: string }>('POST', '/characters', {
      name,
      class_id: 'fighter',
      alignment: 'neutral',
    });
    return id;
  }

  async names(): Promise<string[]> {
    const { items } = await this.call<{ items: { name: string }[] }>('GET', '/characters');
    return items.map((item) => item.name).sort();
  }
}

/** Runs the start script, which should stop by itself. */
const startFails = (data: string, name = NEW) =>
  spawnSync('python3', [join(deploy, 'bxapi-start.py')], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      PYTHONDONTWRITEBYTECODE: '1',
      BXAPI_PORT: '0',
      BXAPI_DATABASE: join(data, name),
      BXAPI_ALLOW_ANONYMOUS: 'true',
    },
    encoding: 'utf8',
    timeout: 30_000,
  });

/** Runs the backup as the installed units do, and returns the names of the files in the copy it made. */
const backup = (data: string, files = [OLD, NEW]): string[] => {
  const dest = mkdtempSync(join(root, 'backups-'));
  const run = spawnSync(
    'python3',
    [
      join(deploy, 'bxvtt-backup.py'),
      '--dest',
      dest,
      join(data, 'bxvtt.db'),
      ...files.map((name) => join(data, name)),
    ],
    { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, encoding: 'utf8' },
  );
  if (run.status !== 0) throw new Error(run.stderr);
  const [copy] = readdirSync(dest);
  return copy === undefined ? [] : readdirSync(join(dest, copy)).sort();
};

describe('a backup that fails', () => {
  it('leaves no copy that counts as the newest, so the next run copies again', () => {
    const data = mkdtempSync(join(root, 'data-'));
    const dest = mkdtempSync(join(root, 'backups-'));
    const run = () =>
      spawnSync(
        'python3',
        [join(deploy, 'bxvtt-backup.py'), '--dest', dest, join(data, 'bxvtt.db'), join(data, OLD)],
        { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, encoding: 'utf8' },
      );
    const good = (name: string) => {
      const db = new DatabaseSync(join(data, name));
      db.exec('CREATE TABLE games (id TEXT)');
      db.close();
    };
    good('bxvtt.db');
    // The first database is copied before SQLite fails on the second, as it does when the disk is full.
    writeFileSync(join(data, OLD), 'x'.repeat(8192));
    // A run that was killed two hours ago left its files, and another run has just started.
    const [stale, busy] = ['.20260101T000000Z.partial', '.20260101T020000Z.partial'];
    for (const name of [stale, busy]) mkdirSync(join(dest, name));
    const old = new Date(Date.now() - 2 * 3_600_000);
    utimesSync(join(dest, stale), old, old);
    const failed = run();
    expect(failed.status).toBe(1);
    // The journal has one line with the cause, and no traceback.
    expect(failed.stderr).toMatch(
      /^bxvtt-backup: the backup failed, .*: bxapi-layout-5\.db: file is not a database\n$/,
    );
    expect(readdirSync(dest)).toEqual([busy]);

    rmSync(join(data, OLD));
    good(OLD);
    const again = run();
    expect(again.stderr).toBe('');
    expect(again.status).toBe(0);
    const [copy, ...others] = readdirSync(dest).filter((name) => name !== busy);
    expect(others).toEqual([]);
    expect(copy).toMatch(/^\d{8}T\d{6}Z$/);
    expect(readdirSync(join(dest, copy ?? '')).sort()).toEqual([OLD, 'bxvtt.db']);
  });
});

describe.skipIf(BXAPI_BIN === '' || BXAPI_PREVIOUS_BIN === '')('the start of the bxapi image', () => {
  it('starts on a new server, and starts again', async () => {
    expect(readFileSync(join(deploy, 'bxapi.Dockerfile'), 'utf8')).toContain(`BXAPI_DATABASE=/data/${NEW}`);
    const data = dataDirectory();
    expect(backup(data)).toEqual([]);
    const first = await Service.start(data, 'current');
    await first.newCharacter('Wren');
    await first.stop();
    const second = await Service.start(data, 'current');
    expect(await second.names()).toEqual(['Wren']);
    await second.stop();
    expect(readdirSync(data).filter((name) => !name.endsWith('-shm') && !name.endsWith('-wal'))).toEqual([
      NEW,
    ]);
    expect(backup(data)).toEqual([NEW]);
    expect(backup(data, [LEGACY])).toEqual([NEW]);
  });

  it('recovers when the first start leaves an empty database', async () => {
    const data = dataDirectory();
    writeFileSync(join(data, NEW), '');
    const service = await Service.start(data, 'current');
    await service.newCharacter('Wren');
    expect(await service.names()).toEqual(['Wren']);
  });

  it('refuses an empty destination beside the database from bxapi 0.24.0', () => {
    const data = dataDirectory();
    emptyLegacy(data);
    writeFileSync(join(data, NEW), '');
    const { status, stdout } = startFails(data);
    expect(status).toBe(1);
    expect(stdout).toContain('has layout 0');
    expect(statSync(join(data, NEW)).size).toBe(0);
  });

  it('stops with upgrade steps when only the database from bxapi 0.24.0 exists', () => {
    const data = dataDirectory();
    const legacy = new DatabaseSync(join(data, LEGACY));
    legacy.exec('PRAGMA journal_mode = WAL; CREATE TABLE sessions (id TEXT); PRAGMA user_version = 4');
    legacy.close();
    const original = readFileSync(join(data, LEGACY));
    const { status, stdout } = startFails(data);
    expect(readdirSync(data)).toEqual([LEGACY]);
    expect(backup(data, [LEGACY])).toEqual([LEGACY]);
    expect(backup(data)).toEqual([LEGACY]);
    expect(status).toBe(1);
    expect(stdout).toContain('Run bxvtt 0.28.0 once with bxapi 0.25.1');
    expect(readFileSync(join(data, LEGACY)).equals(original)).toBe(true);
    expect(existsSync(join(data, OLD))).toBe(false);
    expect(existsSync(join(data, NEW))).toBe(false);
  });

  it('stops and backs up both files after play on bxapi 0.24.0 since the layout 5 conversion', async () => {
    const data = dataDirectory();
    emptyLegacy(data);
    await (await Service.start(data, 'previous')).stop();
    expect(backup(data)).toEqual([OLD]);
    const legacy = new DatabaseSync(join(data, LEGACY));
    legacy.exec("INSERT INTO characters VALUES ('Bree')");
    legacy.close();
    const originals = [LEGACY, OLD, `${OLD}.converted-from.json`];
    const contents = () => originals.map((name) => readFileSync(join(data, name)));
    const before = contents();
    const files = readdirSync(data);
    const { status, stdout } = startFails(data);
    expect(readdirSync(data)).toEqual(files);
    expect(backup(data)).toEqual([OLD, LEGACY]);
    expect(backup(data, [LEGACY])).toEqual([OLD, LEGACY]);
    expect(status).toBe(1);
    expect(stdout).toContain('bxapi.db has new game data since conversion');
    expect(stdout).toContain('Run bxvtt 0.28.0 once with bxapi 0.25.1');
    expect(contents()).toEqual(before);
    expect(readdirSync(data).some((name) => name.startsWith(NEW))).toBe(false);
  });

  it.each([
    ['games.db', false],
    [LEGACY, false],
    ['games.db', true],
  ] as const)('preserves a custom layout 5 file %s with an older copy present %s', async (name, stale) => {
    const data = dataDirectory();
    if (stale) {
      const older = await Service.start(data, 'previous');
      await older.newCharacter('Stale');
      await older.stop();
    }
    const live = await Service.start(data, 'previous', name);
    await live.newCharacter('Live');
    await live.stop('SIGKILL');
    const original = readFileSync(join(data, name));
    const log = readFileSync(join(data, name + '-wal'));
    const { status, stdout } = startFails(data, name);
    expect(status).toBe(1);
    expect(stdout).toContain(`${name} has layout 5`);
    expect(stdout).toContain('empty data directory');
    expect(stdout).toContain(OLD);
    expect(stdout).toContain(`BXAPI_DATABASE=/data/${NEW}`);
    expect(stdout).not.toContain('0.28.0');
    expect(existsSync(join(data, NEW))).toBe(false);
    expect(readFileSync(join(data, name))).toEqual(original);
    expect(readFileSync(join(data, name + '-wal'))).toEqual(log);

    // Follow the instructions with the live file and its logs.
    const fresh = dataDirectory();
    for (const suffix of ['', '-wal', '-shm'])
      copyFileSync(join(data, name + suffix), join(fresh, OLD + suffix));
    const upgraded = await Service.start(fresh, 'current');
    expect(await upgraded.names()).toEqual(['Live']);
  });

  it('continues a game and restores its save after a stable image update from bxvtt 0.28.0', async () => {
    const data = dataDirectory();
    const before = await Service.start(data, 'previous');
    expect(await before.call('GET', '/meta')).toMatchObject({ api_version: '0.25.1' });
    const wren = await before.newCharacter('Wren');
    const document = JSON.parse(
      readFileSync(join(findRepoRoot(), 'apps/server/test/fixtures/toll-house.adventure.json'), 'utf8'),
    ) as unknown;
    const { id: adventure } = await before.call<{ id: string }>('POST', '/adventures', document);
    const { id: session } = await before.call<{ id: string }>('POST', '/sessions', {
      adventure_id: adventure,
      character_ids: [wren],
      seed: 5,
    });
    const rest = { command_type: 'rest', kind: 'day' };
    expect(await before.call('POST', `/sessions/${session}/commands`, rest)).toMatchObject({
      accepted: true,
    });
    const { id: save } = await before.call<{ id: string }>('POST', `/sessions/${session}/saves`, {});
    await before.stop();
    const old = readFileSync(join(data, OLD));
    const previous = new DatabaseSync(join(data, OLD), { readOnly: true });
    expect(previous.prepare('PRAGMA user_version').get()).toEqual({ user_version: 5 });
    previous.close();
    // A host that upgraded before still has bxapi.db. The installed units pass that name to the new image.
    emptyLegacy(data);
    const legacy = readFileSync(join(data, LEGACY));
    expect(backup(data, [LEGACY])).toEqual([OLD]);
    expect(backup(data)).toEqual([OLD]);

    const after = await Service.start(data, 'current');
    expect(readFileSync(join(data, LEGACY))).toEqual(legacy);
    expect(await after.call('GET', '/meta')).toMatchObject({ api_version: version, client: 'bxvtt' });
    const database = new DatabaseSync(join(data, NEW), { readOnly: true });
    expect(database.prepare('PRAGMA user_version').get()).toEqual({ user_version: 6 });
    database.close();
    expect(readFileSync(join(data, OLD)).equals(old)).toBe(true);
    const view = await after.call<{ party: { name: string }[] }>('GET', `/sessions/${session}/view`);
    expect(view.party.map((member) => member.name)).toEqual(['Wren']);
    expect(await after.call('GET', `/sessions/${session}`)).toMatchObject({ revision: 1 });
    expect(await after.call('POST', `/sessions/${session}/commands`, rest)).toMatchObject({ accepted: true });
    const restored = await after.call<{ id: string }>('POST', `/saves/${save}/restore`, {});
    expect(await after.call('POST', `/sessions/${restored.id}/commands`, rest)).toMatchObject({
      accepted: true,
    });
    expect(await after.call('GET', `/characters/${wren}`)).toMatchObject({ name: 'Wren' });
    await after.call('POST', '/sessions', { adventure_id: adventure, character_ids: [wren] });
    await after.newCharacter('Odo');
    await after.stop();
    expect(readFileSync(join(data, OLD)).equals(old)).toBe(true);
    expect(backup(data, [LEGACY])).toEqual([NEW]);
    expect(backup(data)).toEqual([NEW]);

    const again = await Service.start(data, 'current');
    expect(await again.names()).toEqual(['Odo', 'Wren']);
    expect(again.log).not.toContain('converting');
    await again.stop();
    // A copy of the directory gives the old file another time.
    utimesSync(join(data, OLD), new Date(), new Date());
    expect(backup(data)).toEqual([NEW]);
    const copied = await Service.start(data, 'current');
    expect(await copied.names()).toEqual(['Odo', 'Wren']);
    expect(copied.log).not.toContain('converting');
  });

  it('converts again after a return to bxapi 0.25.1, and only when somebody played there', async () => {
    const data = dataDirectory();
    const play = async (release: 'previous' | 'current', name: string | null): Promise<string[]> => {
      const service = await Service.start(data, release);
      if (name !== null) await service.newCharacter(name);
      const names = await service.names();
      await service.stop();
      return names;
    };
    await play('previous', 'Wren');
    expect(await play('current', 'Odo')).toEqual(['Odo', 'Wren']);

    expect(await play('previous', null)).toEqual(['Wren']);
    expect(await play('current', null)).toEqual(['Odo', 'Wren']);
    expect(setAside(data)).toEqual([]);

    expect(await play('previous', 'Bree')).toEqual(['Bree', 'Wren']);
    expect(backup(data)).toEqual([OLD, NEW]);
    expect(backup(data, [LEGACY])).toEqual([OLD, NEW]);
    expect(await play('current', null)).toEqual(['Bree', 'Wren']);
    const [aside, ...more] = setAside(data);
    expect(more).toEqual([]);
    // What people played on the newer release is still in the file that was set aside.
    const kept = new DatabaseSync(join(data, aside ?? ''));
    expect(
      kept
        .prepare('SELECT name FROM characters ORDER BY name')
        .all()
        .map((row) => row.name),
    ).toEqual(['Odo', 'Wren']);
    kept.close();
    expect(await play('current', null)).toEqual(['Bree', 'Wren']);
    expect(setAside(data)).toEqual([aside]);
  });

  it('preserves the last play in the database itself before renaming it', async () => {
    const data = dataDirectory();
    await (await Service.start(data, 'previous')).stop();
    const current = await Service.start(data, 'current');
    await current.newCharacter('Odo');
    await current.stop('SIGKILL');
    expect(statSync(join(data, NEW + '-wal')).size).toBeGreaterThan(0);
    const rollback = await Service.start(data, 'previous');
    await rollback.newCharacter('Bree');
    await rollback.stop();
    const next = await Service.start(data, 'current');
    expect(await next.names()).toEqual(['Bree']);

    // A stop between renames can leave the database without its log.
    const [saved] = setAside(data);
    const alone = join(dataDirectory(), NEW);
    copyFileSync(join(data, saved ?? ''), alone);
    const db = new DatabaseSync(alone, { readOnly: true });
    expect(db.prepare('SELECT name FROM characters').all()).toEqual([{ name: 'Odo' }]);
    db.close();
  });

  it.each(['missing', 'damaged'])(
    'keeps layout 6 with a %s record and detects later play on layout 5',
    async (record) => {
      const data = dataDirectory();
      if (record === 'damaged') await (await Service.start(data, 'previous')).stop();
      const current = await Service.start(data, 'current');
      await current.newCharacter('Odo');
      await current.stop();
      if (record === 'damaged') writeFileSync(join(data, `${NEW}.converted-from.json`), '{"stat":');
      const previous = await Service.start(data, 'previous');
      await previous.newCharacter('Wren');
      await previous.stop();
      expect(backup(data)).toEqual([OLD, NEW]);
      const kept = await Service.start(data, 'current');
      expect(await kept.names()).toEqual(['Odo']);
      expect(kept.log).toContain('Check bxapi-layout-5.db');
      await kept.stop();
      expect(backup(data)).toEqual([NEW]);

      const rollback = await Service.start(data, 'previous');
      await rollback.newCharacter('Bree');
      await rollback.stop();
      expect(backup(data)).toEqual([OLD, NEW]);
      const next = await Service.start(data, 'current');
      expect(await next.names()).toEqual(['Bree', 'Wren']);
      expect(setAside(data)).toHaveLength(1);
    },
  );

  it('goes on with the converted file when nobody played on bxapi 0.25.1, however that file changed', async () => {
    const data = dataDirectory();
    const removeOld = () => {
      for (const suffix of ['', '-wal', '-shm']) rmSync(join(data, OLD + suffix), { force: true });
    };
    // A server that is killed leaves what it stored in its write-ahead log.
    const before = await Service.start(data, 'previous');
    await before.newCharacter('Wren');
    await before.stop('SIGKILL');
    expect(statSync(join(data, `${OLD}-wal`)).size).toBeGreaterThan(0);
    const after = await Service.start(data, 'current');
    await after.newCharacter('Odo');
    await after.stop();

    const goesOn = async () => {
      expect(backup(data)).toEqual([NEW]);
      const service = await Service.start(data, 'current');
      expect(await service.names()).toEqual(['Odo', 'Wren']);
      await service.stop();
      expect(setAside(data)).toEqual([]);
    };
    // bxapi 0.25.1 moves the log into the file.
    await (await Service.start(data, 'previous')).stop();
    await goesOn();
    // The host deleted the old file, and bxapi 0.25.1 makes an empty one.
    removeOld();
    await goesOn();
    await (await Service.start(data, 'previous')).stop();
    await goesOn();
    removeOld();
    writeFileSync(join(data, OLD), 'not a database');
    await goesOn();
  });

  it('sees another file of the same size and time, and converts once when two containers start', async () => {
    const data = dataDirectory();
    const before = await Service.start(data, 'previous');
    await before.newCharacter('Wren');
    await before.stop();
    await (await Service.start(data, 'current')).stop();
    const { size, atime, mtime } = statSync(join(data, OLD));
    const file = new DatabaseSync(join(data, OLD));
    file.exec("UPDATE characters SET name = 'Bree'; PRAGMA wal_checkpoint(TRUNCATE)");
    file.close();
    utimesSync(join(data, OLD), atime, mtime);
    expect(statSync(join(data, OLD)).size).toBe(size);

    const both = await Promise.all([Service.start(data, 'current'), Service.start(data, 'current')]);
    for (const service of both) expect(await service.names()).toEqual(['Bree']);
    expect(both.filter((service) => service.log.includes('converting'))).toHaveLength(1);
    expect(setAside(data)).toHaveLength(1);
  });

  it('stops when an empty file occupies the destination beside a game', async () => {
    const data = dataDirectory();
    const before = await Service.start(data, 'previous');
    await before.newCharacter('Wren');
    await before.stop();
    const original = readFileSync(join(data, OLD));
    writeFileSync(join(data, NEW), '');
    const { status, stdout } = startFails(data);
    expect(status).toBe(1);
    expect(stdout).toContain('Fix the error above');
    expect(statSync(join(data, NEW)).size).toBe(0);
    expect(readFileSync(join(data, OLD)).equals(original)).toBe(true);
  });

  it('never opens an empty file beside an old one that it can’t convert', async () => {
    const data = dataDirectory();
    const file = new DatabaseSync(join(data, OLD));
    file.exec('CREATE TABLE sessions (id TEXT); PRAGMA user_version = 3');
    file.close();
    const old = readFileSync(join(data, OLD));
    for (let run = 0; run < 2; run += 1) {
      // Each timeout leaves a partial database and its journal.
      const partial = join(data, `.bxapi-convert-${run}.tmp`);
      writeFileSync(partial, 'unfinished');
      writeFileSync(partial + '-journal', 'unfinished');
      const { status, stderr, stdout } = startFails(data);
      expect(existsSync(partial)).toBe(false);
      expect(existsSync(partial + '-journal')).toBe(false);
      expect(readdirSync(data).filter((name) => name.includes('-until-'))).toEqual([]);
      expect(status).toBe(1);
      expect(stderr).toContain('table layout version 3');
      expect(stdout).toContain("the conversion failed, so bxapi doesn't start");
      expect(stdout).toContain('Fix the error above and restart the container');
      expect(existsSync(join(data, NEW))).toBe(false);
    }
    expect(readFileSync(join(data, OLD)).equals(old)).toBe(true);
  });

  it('converts a restored layout 5 backup without attaching a stale log', async () => {
    const data = dataDirectory();
    const before = await Service.start(data, 'previous');
    await before.newCharacter('Wren');
    await before.stop();
    copyFileSync(join(data, OLD), join(data, 'copy.db'));
    const after = await Service.start(data, 'current');
    await after.newCharacter('Odo');
    await after.stop();
    for (const suffix of ['', '-wal', '-shm']) rmSync(join(data, NEW + suffix), { force: true });
    copyFileSync(join(data, 'copy.db'), join(data, OLD));
    // A log that outlived its database file never joins the new one.
    writeFileSync(join(data, `${NEW}-wal`), 'left behind');
    const restored = await Service.start(data, 'current');
    expect(await restored.names()).toEqual(['Wren']);
  });
});
