import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Meta } from '@bxvtt/shared/bxapi';
import type { Health } from '@bxvtt/shared/protocol';
import { BxapiProblem } from './bxapi';
import { findRepoRoot } from './config';
import type { Context } from './context';

/**
 * The bxvtt server's version: the root `package.json` version, read once at startup. The web build reads the same
 * file, so one file versions a release.
 */
export const SERVER_VERSION = (
  JSON.parse(readFileSync(join(findRepoRoot(), 'package.json'), 'utf8')) as { version: string }
).version;

/**
 * The oldest osrlib that bxapi may run for bxvtt. Since osrlib 2.8, bxapi refuses a command's target when the
 * player view doesn't list it, so bxvtt forwards a player's targets without a check of its own. With an older
 * engine, a player could aim a spell or an item at any creature of the session outside a battle. The client also
 * reads view fields that osrlib 2.8 added, such as `item_names`, `features_here`, and `MapFeatureView.emptied`.
 * Since osrlib 2.9, bxapi takes a table's `ruleset` for ability rolls and character creation, with the
 * `ability_score_method` and `max_hp_at_first_level` house rules, and reports a sub-par roll, which the table
 * rules need. Since osrlib 2.10, bxapi states the limits on the ability score trade
 * (`GET /v1/ability-rolls/{roll_id}/adjustment-limits`), which drive the wizard's trade step. Since osrlib 2.12,
 * the player view states which usages of a spell take a cell or a creature (`spell_modes`), a scroll's spells, the
 * temple's answer for each member and usage, and why the party can't evade (`evade_rejections`), which the client
 * reads in place of its own guesses. Since osrlib 2.14, the player view states which members the session would
 * refuse a listen, a search, a lock pick, an inspection, and a trap removal (the `*_rejections` maps), which group
 * of an encounter is pursuing the party (`pursuing`), and whether an attack was made on a retreating defender
 * (`AttackRolledEvent.defender_retreating`), and a scroll of a spell that nobody can cast is refused with
 * `items.scroll.unknown_spell` in place of a server error. Since osrlib 2.15, each member's `encumbrance` states the
 * load and the limit, `mode_missile_counts` gives a missile spell's count for each usage, and a town offers
 * `exchange_coins`, which the client reads in place of its own figures. Since osrlib 2.16, a battle states every rank,
 * advance, and distance in its events, which the board applies in place of working them out, and a player's copy of
 * an event is made by the engine. Since osrlib 2.17, the player view states who can take from a fallen member
 * (`take_items_rejections`), the party's formation width (`party_columns`, `rank_width`), who can turn undead
 * (`turn_undead_rejections`), and which usage of a spell needs a target (`manual_target`), and the Individual
 * initiative rule settles a tie with a roll-off, where earlier engines hang the game service with seven or more
 * rollers (mmacy/osrlib-python#568). Since osrlib 2.18, an attack names the monster it struck
 * (`AttackRolledEvent.defender_id`) and whether it was a shot or a throw (`missile`), a group that joins a battle
 * names its monsters (`EncounterGroupJoinedEvent.monster_ids`), a command between battle rounds states the ranks it
 * changes, the referee has commands for a member's hit points and conditions, and the player view states the doors a
 * door spell can take (`door_targets`) and a guarded cache (`MapFeatureView.guarded`). Since osrlib 2.21, an event
 * about a monster group states the group's label and count, a condition event says whether its creature is dead, a
 * player's copy of an event names an effect by the id the players know it by, a battle's players receive no condition
 * event about a group nobody sees, an item states whether a curse holds its bearer (`stuck`), each light states what
 * gives it (`light_source`), and the kind of healing in `heal_member` is `healing_source`. Since osrlib 2.22, an
 * adventure can have text for the referee (`referee_notes` on the town, a dungeon, a level, and an area,
 * `referee_sections`, and a `roster` of NPCs and factions), a dungeon can have a `description` and a level a `name`
 * and a `description`, which the player view states once the party reaches the place, and a wandering monster table
 * can be rolled on other dice than a d20 (`EncounterTable.dice`, `EncounterTableRow.roll_max`). Since osrlib 2.25.0, a
 * tactical battle (`Ruleset.combat_mode` of `tactical`, from osrlib 2.24.0) answers in time that depends on its
 * target's distance, not the battlefield's area, states each group's distance on the grid, and walks a move across
 * ground the party hasn't seen until the terrain refuses a step. Since osrlib 2.26, only invisibility hides a monster
 * on the battlefield, and a spawn distance is a ceiling that the room or the party's longest sight line shortens.
 * Since osrlib 2.27, the party's view of a battlefield lists the walls beside the ground it sees and includes the
 * ground along its sight lines to monsters. Since osrlib 2.28, the players receive each `hit_points_reported` event
 * about a party member, which states the member's hit points after the change. Since osrlib 2.29, a feature can
 * have a use that the players work with `use_feature`, and an area's, a feature's, and the town's text can change
 * with the state of the game. Since osrlib 2.30, the party eats and drinks from what it carries together: a member
 * with no ration eats one from a companion's pack, which the food event's `from_id` names, and one waterskin waters
 * every member. So `supplies.food_days` is the party's rations shared out, and `water_short_ids` names every member
 * or none. Since osrlib 2.31, a member can ready a carried weapon or shield with `ready_item` in an encounter, a
 * battle declaration, or a tactical action, and the encounter view lists what each member can ready (`ready_items`).
 * Since osrlib 2.33, the ruleset option `readying_takes_action` off makes the `ready_item` command legal in a battle and
 * on a grid, where it takes no time, and the encounter view states the option (`readying_takes_action`). Since osrlib
 * 2.35, a party can include retainers and companions: the player view lists the marching order, each member's
 * `controller_id`, and the companions whom the referee controls. Since osrlib 2.36, the session plays the turn of a
 * confused member in a tactical battle, the player view keeps a failed quest with its `status`, and the players read a
 * bundled monster's `player_intro` and never its `intro`, so the server passes a group's `intro` on as it is. Since osrlib
 * 2.37, the player view lists the calm groups in a room, each use of a feature, and what a town offers, and the shared
 * text has words for the events of 2.37 and 2.38. Since osrlib 3.0, a character left in town waits in the player view's
 * `away`, a party can leave an adventure and return to it, and a trip that the referee's `place_party` leaves open has to
 * end before the next one. Since osrlib 4.0, a purchase lists each unit in `item_acquired`, `game_over` states its
 * `cause` and no `reason`, and the player view marks an emptied cache with `emptied` alone.
 */
export const MIN_ENGINE_VERSION = '4.3.0';

/**
 * The oldest bxapi that bxvtt runs with. bxapi 0.29.0 requires osrlib 4.3. The player view records the doors
 * the party finds stuck or locked. Shared purchases report each payment in copper pieces.
 * Since bxapi 0.26.0, a refusal to start a game has osrlib's `rejections`, and
 * a spell's path takes an ID with a slash. Since bxapi 0.25.0, an adventure's info has its size and credits. bxapi
 * 0.25.1 has the same API and adds the command that converts a database from 0.24.0. Since bxapi 0.24.0,
 * `GET /v1/meta` states `max_party_size`, the error for a dice expression has a `type` and a `ctx` of its own, and `GET /v1/generate/adventure-sizes` exists. Since bxapi 0.23.0, the battle previews take `visibility`, which the
 * server passes as `referee` to plan the turn of a companion whom the referee controls. Since bxapi 0.22.0, it takes `readying_takes_action` in a session's ruleset,
 * and its list of a session's legal commands follows the session's ruleset. Since bxapi 0.21.0, it accepts the `ready_item` command, declaration, and
 * tactical action, and states the `item_readied` event's item names. Since bxapi 0.20.0, the provisions event has
 * `from_id`, which the feed reads to name the pack a shared ration came from. Since bxapi 0.19.0, the player view lists
 * each feature's `use_label` and `use_rejections`. The battle
 * board plays a member's hit points forward from the players' `hit_points_reported` events, which need bxapi 0.18.0. Since bxapi 0.17.0, the battle board draws a wall
 * only where the game lists one. Since bxapi 0.14.0, the `tactical` session mode, the five tactical commands, and
 * four more previews exist, and the error for an operation in the wrong mode is `wrong_mode`. Since bxapi 0.13.0,
 * `GET /v1/rules/encounter-table` returns the built-in wandering monster table for a level number, a refused
 * adventure has `errors` and `error_count`, and `GET /v1/adventures/{adventure_id}/parsed` returns an adventure as
 * osrlib reads it.
 */
export const MIN_BXAPI_VERSION = '0.29.0';

/**
 * Whether a dotted numeric version, such as `2.10.0`, is at least another. Missing parts count as zero, so `2.8`
 * equals `2.8.0`. A version that isn't dotted numbers, such as `2.8.0rc1` or an empty string, counts as too old.
 *
 * @param version - The version to check.
 * @param minimum - The oldest version that passes.
 */
export function versionAtLeast(version: string, minimum: string): boolean {
  const parse = (text: string): number[] | null =>
    /^\d+(?:\.\d+)*$/.test(text) ? text.split('.').map(Number) : null;
  const have = parse(version.trim());
  const need = parse(minimum);
  if (have === null || need === null) return false;
  for (let index = 0; index < Math.max(have.length, need.length); index += 1) {
    const a = have[index] ?? 0;
    const b = need[index] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/**
 * The message for the server host when bxapi's engine is older than bxvtt needs, or `null` when it is new enough.
 *
 * @param engineVersion - bxapi's `engine_version`.
 */
export function engineTooOldMessage(engineVersion: string): string | null {
  if (versionAtLeast(engineVersion, MIN_ENGINE_VERSION)) return null;
  return `bxapi runs osrlib ${engineVersion}, and bxvtt needs ${MIN_ENGINE_VERSION} or later. If you host this server, update bxapi and restart it. Otherwise, ask the server host to update it.`;
}

/**
 * The message for the server host when bxapi itself is older than bxvtt needs, or `null` when it is new enough.
 *
 * @param apiVersion - bxapi's `api_version`.
 */
export function bxapiTooOldMessage(apiVersion: string): string | null {
  if (versionAtLeast(apiVersion, MIN_BXAPI_VERSION)) return null;
  return `bxapi is version ${apiVersion}, and bxvtt needs ${MIN_BXAPI_VERSION} or later. If you host this server, update bxapi and restart it. Otherwise, ask the server host to update it.`;
}

/**
 * The message for the server host when bxapi or its engine is older than bxvtt needs, or `null` when both are new
 * enough. When both are too old, it is the engine's message.
 *
 * @param meta - bxapi's versions from `GET /v1/meta`.
 */
export function outdatedMessage(meta: Pick<Meta, 'api_version' | 'engine_version'>): string | null {
  return engineTooOldMessage(meta.engine_version) ?? bxapiTooOldMessage(meta.api_version);
}

/**
 * Checks bxapi and reports the server's health. It also records bxapi's versions in `ctx.engine`, so the game
 * service can refuse games on a bxapi or an engine that is too old without asking bxapi on every command, and the
 * most members a party can have, which every game state includes.
 *
 * @param ctx - The server's services.
 */
export async function checkHealth(ctx: Context): Promise<Health> {
  let meta: Health['bxapi']['meta'] = null;
  let error: string | null;
  let outdated = false;
  try {
    const found = await ctx.bxapi.get<Meta>('/v1/meta');
    meta = {
      api_version: found.api_version,
      engine_version: found.engine_version,
      schema_version: found.schema_version,
      auth_enabled: found.auth_enabled,
      role: found.role,
      storage: { used_bytes: found.storage.used_bytes, max_bytes: found.storage.max_bytes ?? null },
    };
    const tooOld = outdatedMessage(found);
    ctx.engine = {
      checked: true,
      version: found.engine_version,
      apiVersion: found.api_version,
      tooOld: tooOld !== null,
      maxPartySize: found.max_party_size ?? null,
    };
    outdated = ctx.engine.tooOld;
    if (found.role !== 'referee') error = 'The bxapi key has the player role. bxvtt needs a referee key.';
    else error = tooOld;
  } catch (caught) {
    error =
      caught instanceof BxapiProblem
        ? `bxapi answered ${caught.status} ${caught.code}.`
        : `bxapi is unreachable at ${ctx.config.bxapiUrl}. Check that bxapi is running and that BXAPI_URL is its address. In development, npm run dev:bxapi starts one.`;
  }
  return {
    status: meta !== null && error === null ? 'ok' : 'degraded',
    version: SERVER_VERSION,
    host_key_required: ctx.config.hostKey !== null,
    uptime_seconds: Math.round((Date.now() - ctx.startedAt) / 1000),
    bxapi: { reachable: meta !== null, outdated, meta, error },
  };
}

/**
 * Whether bxapi is new enough for bxvtt, by what the server last learned of it. Until a check succeeds, it asks bxapi.
 *
 * @param ctx - The server's services.
 * @returns `false` as well when bxapi doesn't answer.
 */
export async function isBxapiCurrent(ctx: Context): Promise<boolean> {
  if (!ctx.engine.checked) await checkHealth(ctx);
  return ctx.engine.checked && !ctx.engine.tooOld;
}

/**
 * The part of the health that anyone may read: the status, the version, whether a host key is needed, and
 * whether bxapi is reachable and up to date. bxapi's versions and storage, and the cause of a failure, go only to a user.
 *
 * @param health - The full health.
 */
export function publicHealth(health: Health): Health {
  return {
    ...health,
    bxapi: {
      reachable: health.bxapi.reachable,
      outdated: health.bxapi.outdated,
      meta: null,
      error:
        health.bxapi.error === null
          ? null
          : health.bxapi.reachable
            ? "The game service isn't set up correctly. Ask the server host to fix it."
            : "The server can't reach the game service. Ask the server host to check that it's running.",
    },
  };
}

/**
 * Registers `GET /api/health`, which needs no token. It answers 200 when bxapi is reachable and 503 otherwise. A
 * request with a user's token gets bxapi's details too.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerHealthRoute(app: FastifyInstance, ctx: Context): void {
  app.get('/api/health', async (request, reply) => {
    const health = await checkHealth(ctx);
    const header = request.headers.authorization;
    const token = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header)?.[1] : undefined;
    // A token is optional here, so a wrong one counts as none and not as a failed sign-in.
    const signIn = token !== undefined && token.length <= 200 ? ctx.signIns.find(token) : null;
    return reply
      .status(health.bxapi.reachable ? 200 : 503)
      .send(signIn === null ? publicHealth(health) : health);
  });
}

/** The share of bxapi's storage limit past which the server warns the host. */
const STORAGE_WARNING_SHARE = 0.8;

/**
 * A warning for the host when bxapi's storage for bxvtt is over 80 percent of its limit, or `null`.
 *
 * @param health - The full health, with bxapi's storage figures.
 */
export function storageWarning(health: Health): string | null {
  const storage = health.bxapi.meta?.storage;
  if (storage === undefined || storage.max_bytes === null || storage.max_bytes <= 0) return null;
  const share = storage.used_bytes / storage.max_bytes;
  if (share < STORAGE_WARNING_SHARE) return null;
  const percent = Math.round(share * 100);
  return `bxapi's storage for bxvtt is ${percent} percent full (${storage.used_bytes} of ${storage.max_bytes} bytes). When it is full, nobody can create characters, start games, send commands, or save. Delete old tables and saves, or raise BXAPI_MAX_CLIENT_BYTES.`;
}

/**
 * Checks bxapi's storage now and every `intervalMs`, and logs a warning while it is over 80 percent full.
 *
 * The timer doesn't keep the process alive. Call it after the server listens.
 *
 * @param app - The Fastify instance, whose logger it uses.
 * @param ctx - The server's services.
 * @param intervalMs - How often to check.
 * @returns A function that stops the checks.
 */
export function watchStorage(app: FastifyInstance, ctx: Context, intervalMs = 10 * 60_000): () => void {
  const check = async () => {
    const warning = storageWarning(await checkHealth(ctx));
    if (warning !== null) app.log.warn(warning);
  };
  void check();
  const timer = setInterval(() => void check(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
