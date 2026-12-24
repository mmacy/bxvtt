import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMAND_TIME_LIMIT_MS } from '@bxvtt/shared/protocol';
import type { Clock } from './util';
import { SYSTEM_CLOCK } from './util';

/** Limits for one kind of request from one network address: `capacity` requests per `windowMs`. */
export interface RateLimit {
  capacity: number;
  windowMs: number;
}

/**
 * The proxy on this machine whose word the server takes for a visitor's address:
 *
 * - `cloudflare`: `cloudflared`. The address is `CF-Connecting-IP`, or the last entry of `X-Forwarded-For` without it.
 * - `x-forwarded-for`: a reverse proxy that adds each visitor's address to `X-Forwarded-For`. The address is the last
 *   entry.
 */
export type TrustedProxy = 'cloudflare' | 'x-forwarded-for';

/** The server's settings. {@link loadConfig} reads them from the environment. */
export interface Config {
  /** Address to listen on. */
  host: string;
  /** Port to listen on. 0 picks a free port. */
  port: number;
  /** Directory for the SQLite database. */
  dataDir: string;
  /** Base URL of bxapi. */
  bxapiUrl: string;
  /** A bxapi key with the referee role, or `null` for a bxapi in anonymous mode. */
  bxapiKey: string | null;
  /** The key a user must present to create a table, or `null` when anyone may. */
  hostKey: string | null;
  /** Extra origins that may open the WebSocket. */
  publicOrigins: string[];
  /**
   * The proxy that the host named, or `null` for none. Without one, the server ignores every forwarded address, because
   * nothing in a request says which proxy sent it and which of its headers the visitor wrote.
   */
  trustedProxy: TrustedProxy | null;
  /** Directory of the built web client, or `null` when it isn't built. */
  webDist: string | null;
  /** Directory of the sample adventure documents. */
  adventuresDir: string;
  /** pino log level, such as `info` or `silent`. */
  logLevel: string;
  /** Whether users may pass `seed` when they roll abilities or create characters. For tests and development. */
  allowCharacterSeeds: boolean;
  /**
   * Whether users may pass `seed` when they start a game with no referee or roll its ready-made characters. For tests. A
   * person who chooses the seed can play the same game twice and know what comes.
   */
  allowGameSeeds: boolean;
  /**
   * Whether the server throws when a message to a game with no referee holds referee data. For tests. Without it, the
   * server logs an error and sends nothing.
   */
  throwOnRefereeData: boolean;
  /**
   * The clock that decides who is away from a game with no referee, and that limits how fast a socket sends messages.
   * A test passes one that it moves by hand.
   */
  clock: Clock;
  /**
   * Rate limits. `createUser`, `join`, `failedAuth`, `failedHostKey`, and `returnLinks` count requests per network
   * address (an IPv6 address counts by its /64 prefix). `returnLinks` counts only links that don't work there, and
   * counts each user's sign-ins with a link. `userWrites` counts every request that changes something,
   * `userPosts` counts feed posts and new annotations, `rosterOffers` counts the offers and withdrawals that write a
   * feed line during a game, and `characterChecks` counts character checks and
   * starting rolls (hit points and gold), per user.
   */
  rateLimits: {
    createUser: RateLimit;
    join: RateLimit;
    failedAuth: RateLimit;
    failedHostKey: RateLimit;
    userWrites: RateLimit;
    userPosts: RateLimit;
    rosterOffers: RateLimit;
    characterChecks: RateLimit;
    rejoin: RateLimit;
    rejoinPolls: RateLimit;
    returnLinks: RateLimit;
    visitorReads: RateLimit;
  };
  /** How long a rejoin request waits for a referee, in milliseconds. */
  rejoinTtlMs: number;
  /** How long a rejoin request lasts without a poll from the visitor before it counts as abandoned. */
  rejoinAbandonMs: number;
  /** How long an approved rejoin request waits for the visitor to claim it before the approval lapses. */
  rejoinClaimMs: number;
  /** Caps on what one user or table can store, so nobody can fill the disk of bxvtt or bxapi. */
  quotas: Quotas;
  /** How long a bxapi request may take before the server gives up, in milliseconds. */
  bxapiTimeoutMs: number;
}

/** Caps on stored data and open connections. */
export interface Quotas {
  /** Most tables one user may create. */
  tablesPerUser: number;
  /** Most stored characters one user may have. */
  charactersPerUser: number;
  /** Most saves a table may have, not counting autosaves, which the server prunes. */
  savesPerTable: number;
  /** Most adventures a table may upload. */
  adventuresPerTable: number;
  /** Most adventures of their own one user may keep. */
  adventuresPerUser: number;
  /** Most browsers where one user may be signed in. Signing in at another signs out the one unused longest. */
  signInsPerUser: number;
  /** Most return links one user may have. Making another ends the oldest. */
  returnLinksPerUser: number;
  /** Most annotations a table may have on all levels together. */
  annotationsPerTable: number;
  /** Most open WebSocket connections one user may have to one table. */
  connectionsPerUser: number;
  /** Most WebSocket connections one address may hold open before they authenticate. */
  pendingSocketsPerAddress: number;
  /** Most bytes the rules cache holds. */
  rulesCacheBytes: number;
}

/** The default quotas. */
export const DEFAULT_QUOTAS: Quotas = {
  tablesPerUser: 50,
  charactersPerUser: 200,
  savesPerTable: 100,
  adventuresPerTable: 20,
  adventuresPerUser: 20,
  signInsPerUser: 20,
  returnLinksPerUser: 10,
  annotationsPerTable: 20_000,
  connectionsPerUser: 10,
  pendingSocketsPerAddress: 20,
  rulesCacheBytes: 32 * 1024 * 1024,
};

/** The default bxapi URL. Development scripts set `BXAPI_URL` to the development bxapi instead. */
export const DEFAULT_BXAPI_URL = 'http://127.0.0.1:8640';

/**
 * Finds the repository root: the nearest directory above this module whose `package.json` declares workspaces.
 *
 * @returns The repository root, or the current directory when none is found.
 */
export function findRepoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      try {
        const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { workspaces?: unknown };
        if (parsed.workspaces !== undefined) return dir;
      } catch {
        // Keep looking above a manifest that isn't JSON.
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
}

/**
 * Reads the server's settings from environment variables. Relative paths resolve against the repository root.
 *
 * @param env - The environment, usually `process.env`.
 * @returns The settings.
 * @throws Error when a setting has a value the server can't use. The message names the variable.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const root = findRepoRoot();
  const path = (value: string) => (isAbsolute(value) ? value : resolve(root, value));
  const port = Number(env.BXVTT_PORT ?? 8660);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('BXVTT_PORT must be an integer from 0 to 65535.');
  }
  const bxapiUrl = (env.BXAPI_URL ?? DEFAULT_BXAPI_URL).replace(/\/$/, '');
  try {
    new URL(bxapiUrl);
  } catch {
    throw new Error('BXAPI_URL must be an absolute URL, such as http://127.0.0.1:8651.');
  }
  const publicOrigins = (env.BXVTT_PUBLIC_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter((origin) => origin !== '');
  for (const origin of publicOrigins) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error('BXVTT_PUBLIC_ORIGINS must list origins such as https://table.example.');
    }
    if (parsed.origin !== origin) {
      throw new Error('BXVTT_PUBLIC_ORIGINS must list origins with no path, such as https://table.example.');
    }
  }
  const trustedProxy = nonEmpty(env.BXVTT_TRUSTED_PROXY);
  if (trustedProxy !== null && trustedProxy !== 'cloudflare' && trustedProxy !== 'x-forwarded-for') {
    throw new Error('BXVTT_TRUSTED_PROXY must be cloudflare or x-forwarded-for.');
  }
  const webDist = path(env.BXVTT_WEB_DIST ?? 'apps/web/dist');
  // Automated tests create users and send commands far faster than people do.
  const relax = env.BXVTT_RELAX_LIMITS === 'true' ? 100 : 1;
  return {
    host: env.BXVTT_HOST ?? '127.0.0.1',
    port,
    dataDir: path(env.BXVTT_DATA_DIR ?? '.data'),
    bxapiUrl,
    bxapiKey: nonEmpty(env.BXAPI_KEY),
    hostKey: nonEmpty(env.BXVTT_HOST_KEY),
    publicOrigins,
    trustedProxy,
    webDist: existsSync(join(webDist, 'index.html')) ? webDist : null,
    adventuresDir: path(env.BXVTT_ADVENTURES_DIR ?? 'adventures'),
    logLevel: env.BXVTT_LOG_LEVEL ?? 'info',
    allowCharacterSeeds: env.BXVTT_ALLOW_CHARACTER_SEEDS === 'true',
    allowGameSeeds: env.BXVTT_ALLOW_GAME_SEEDS === 'true',
    throwOnRefereeData: false,
    clock: SYSTEM_CLOCK,
    rateLimits: {
      createUser: { capacity: 10 * relax, windowMs: 10 * 60_000 },
      join: { capacity: 20 * relax, windowMs: 10 * 60_000 },
      failedAuth: { capacity: 30 * relax, windowMs: 10 * 60_000 },
      failedHostKey: { capacity: 10, windowMs: 10 * 60_000 },
      userWrites: { capacity: 100 * relax, windowMs: 20_000 },
      userPosts: { capacity: 30 * relax, windowMs: 30_000 },
      rosterOffers: { capacity: 10 * relax, windowMs: 60_000 },
      characterChecks: { capacity: 60 * relax, windowMs: 60_000 },
      rejoin: { capacity: 5 * relax, windowMs: 10 * 60_000 },
      rejoinPolls: { capacity: 120 * relax, windowMs: 60_000 },
      returnLinks: { capacity: 20 * relax, windowMs: 10 * 60_000 },
      visitorReads: { capacity: 300 * relax, windowMs: 60_000 },
    },
    rejoinTtlMs: 5 * 60_000,
    rejoinAbandonMs: 20_000,
    rejoinClaimMs: 30_000,
    quotas: { ...DEFAULT_QUOTAS },
    bxapiTimeoutMs: COMMAND_TIME_LIMIT_MS,
  };
}

/** Returns the value, or `null` when it's missing or empty. */
function nonEmpty(value: string | undefined): string | null {
  return value === undefined || value === '' ? null : value;
}
