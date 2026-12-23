import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AbilityRoll,
  ClassSummary,
  EquipmentSummary,
  Rejection,
  SpellSummary,
} from '@bxvtt/shared/bxapi';
import { applyKit, classMagic, pickOne, pickSome, suggestName } from '@bxvtt/shared/creation';
import type { MagicClass, Random } from '@bxvtt/shared/creation';
import type {
  CharacterPreview,
  CommandResult,
  RosterEntry,
  StoredCharacter,
  TableDetail,
  User,
} from '@bxvtt/shared/protocol';
import {
  CharacterChoices,
  RollAgainRequest,
  RollMemberRequest,
  RollPartyRequest,
} from '@bxvtt/shared/protocol';
import { sessionModeWhen } from '@bxvtt/shared/text';
import { rateLimited } from './auth';
import { BxapiProblem, callBxapi } from './bxapi';
import { checkSeed } from './characters';
import type { Context } from './context';
import { ApiError, notFound, parseBody } from './errors';
import type { RecordedRules } from './rulesets';
import { creationRulesOf } from './rulesets';
import { onlyPlayerRemoves, ROSTER_PLACES } from './tables';

/** The level of every ready-made character, because bxapi creates no other. */
export const READY_MADE_LEVEL = 1;

/** The size of a ready-made party for an adventure that states no size. */
const USUAL_SIZE = 6;

/**
 * How many characters a ready-made party has unless a person asks for another number. It follows the rule of the rules
 * engine's own ready-made parties, so an adventure gets the same party when bxvtt uses those: the smallest party that
 * the adventure states, or 6, lowered to the largest party that it states. It never exceeds the roster's places.
 *
 * @param party - The party that the adventure states, or `null` for none.
 */
export function readyMadeSize(party: { min_size?: number | null; max_size?: number | null } | null): number {
  const size = party?.min_size ?? Math.min(USUAL_SIZE, party?.max_size ?? USUAL_SIZE);
  return Math.min(size, ROSTER_PLACES);
}

/** The classes that a party has first when the scores allow a choice. The order is bxvtt's preference and no rule. */
const CORE_CLASSES: ReadonlySet<string> = new Set(['fighter', 'cleric', 'magic_user', 'thief']);

/** The party that a new character joins. */
interface Company {
  /** The class of each character in it. */
  classIds: readonly string[];
  /** The names that the new character can't have. */
  names: readonly string[];
}

/** Where the dice of one request come from: bxapi's and bxvtt's own, or a seed in a test. */
interface Dice {
  random: Random;
  /** The seed of the next ability roll, or `undefined` for bxapi's own. */
  nextSeed: () => number | undefined;
}

/** The dice for a request. The same seed gives the same choices and the same rolls. */
function diceFor(seed: number | undefined): Dice {
  if (seed === undefined) return { random: Math.random, nextSeed: () => undefined };
  let state = seed >>> 0;
  let next = seed;
  return {
    // Mulberry32, a small generator that is good enough to pick a class and a name.
    random: () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), state | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
    },
    nextSeed: () => next++,
  };
}

/** Whether bxapi refused a character's choices. */
const refusedChoices = (error: unknown): error is BxapiProblem =>
  error instanceof BxapiProblem && error.code === 'character_invalid';

/**
 * Makes ready-made characters for games with no referee: complete, outfitted, first-level characters that a person can
 * play at once. Each one takes the steps of the wizard's **Roll everything**. bxapi rolls every die and judges every
 * choice, and bxvtt chooses only the class among those that bxapi allows, the name, the alignment, the first spells,
 * and the kit.
 *
 * A ready-made character belongs to its game (`characters.table_id`). It isn't in its maker's list of characters and
 * doesn't count toward their limit. The ability rolls behind it aren't recorded either, so they leave alone the rolls
 * that a person has open in the wizard, and the table's limit on rerolls.
 */
export class ReadyMadeParties {
  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Adds ready-made characters to the roster of a game that hasn't started. The members receive the table after each
   * one. When one fails, the ones before it stay.
   *
   * @param tableId - The game's table ID.
   * @param user - The person who plays them.
   * @param request - The size to fill the party to, or how many more to make.
   * @param requestId - The request ID, for bxapi's log.
   * @throws ApiError `game_active` once the game has started, `forbidden` when the roster has too few places, or a
   *   bxapi failure.
   */
  fill(tableId: string, user: User, request: RollPartyRequest, requestId: string): Promise<TableDetail> {
    return this.ctx.game.locked(tableId, async () => {
      const { tables } = this.ctx;
      this.requireGathering(tableId, user);
      await this.ctx.game.requireEngine();
      const size = request.size ?? tables.detailFor(tableId, user.id).ready_made_party?.size ?? USUAL_SIZE;
      const missing = request.count ?? size - tables.roster(tableId).length;
      if (missing > 0) tables.checkRosterRoom(tableId, missing);
      const dice = diceFor(request.seed);
      for (let made = 0; made < missing; made += 1) {
        const company = this.companyOf(tableId, tables.roster(tableId));
        await this.make(tableId, user, company, dice, requestId, (character) => {
          tables.addRosterEntry(tableId, character.id, user.id);
        });
        tables.broadcastTable(tableId);
      }
      return tables.detailFor(tableId, user.id);
    });
  }

  /**
   * Replaces ready-made characters on the roster of a game that hasn't started, each with a new one in its place. The
   * old character goes only when the new one is there, so a failure never makes the party smaller.
   *
   * Joining a game doesn't wait for the table's lock, so a person who left can come back while this runs and play their
   * characters again. The server therefore checks who plays each character again just before it replaces the character.
   *
   * @param tableId - The game's table ID.
   * @param user - The person who asks, who plays the new characters.
   * @param request - The roster entry to replace, or none for every ready-made character that the person or nobody
   *   plays.
   * @param requestId - The request ID, for bxapi's log.
   * @throws ApiError `game_active` once the game has started, `not_found` for an entry that isn't a ready-made
   *   character, `forbidden` for one that another person plays, or a bxapi failure.
   */
  rollAgain(tableId: string, user: User, request: RollAgainRequest, requestId: string): Promise<TableDetail> {
    return this.ctx.game.locked(tableId, async () => {
      const { tables, db } = this.ctx;
      this.requireGathering(tableId, user);
      const readyMade = tables.roster(tableId).filter((entry) => entry.ready_made === true);
      const otherPlayer = (entry: RosterEntry): string | null => {
        const playerId = tables.playerOf(tableId, entry.owner_user_id, null);
        return playerId === user.id ? null : playerId;
      };
      const requireFree = (entry: RosterEntry): void => {
        const playerId = otherPlayer(entry);
        if (playerId !== null) throw onlyPlayerRemoves(this.ctx, playerId, entry.name);
      };
      let replaced = readyMade.filter((entry) => otherPlayer(entry) === null);
      if (request.entry_id !== undefined) {
        const named = readyMade.find((entry) => entry.id === request.entry_id);
        if (named === undefined) notFound('roster entry', request.entry_id);
        requireFree(named);
        replaced = [named];
      }
      await this.ctx.game.requireEngine();
      const dice = diceFor(request.seed);
      const leaving = new Set(replaced.map((entry) => entry.id));
      for (const entry of replaced) {
        if (request.entry_id === undefined && otherPlayer(entry) !== null) {
          leaving.delete(entry.id);
          continue;
        }
        // The new classes complement the characters that stay, and not the ones that are about to go.
        const staying = tables.roster(tableId).filter((each) => !leaving.has(each.id));
        await this.make(tableId, user, this.companyOf(tableId, staying), dice, requestId, (character) => {
          requireFree(entry);
          db.run(
            'UPDATE roster SET character_id = ?, owner_user_id = ? WHERE id = ?',
            character.id,
            user.id,
            entry.id,
          );
        });
        leaving.delete(entry.id);
        await this.ctx.characters.discardReadyMade(entry.character_id);
        tables.broadcastTable(tableId);
      }
      return tables.detailFor(tableId, user.id);
    });
  }

  /**
   * Makes one ready-made character and adds it to a game in town. When the game doesn't take the character, the
   * character goes.
   *
   * @param tableId - The game's table ID.
   * @param user - The person who plays the character.
   * @param request - The revision of the state the person acted on.
   * @param requestId - The request ID, for bxapi's log.
   * @returns What the game answered, as for a character that a person brings.
   * @throws ApiError `no_game` before the start, `forbidden` outside town or when the roster is full,
   *   `revision_conflict`, `party_invalid` when the party is full, or a bxapi failure.
   */
  async join(
    tableId: string,
    user: User,
    request: RollMemberRequest,
    requestId: string,
  ): Promise<CommandResult> {
    const { tables, game, characters } = this.ctx;
    this.ctx.away.ordered(tableId, user.id);
    const character = await game.lockedOrder(tableId, user.id, request.game_number, async () => {
      tables.requireMember(tableId, user);
      const live = await game.require(tableId);
      game.checkRevision(live, request.expected_revision, user.id);
      if (live.mode !== 'town') {
        throw new ApiError('forbidden', `You can't add a party member ${sessionModeWhen(live.mode)}.`);
      }
      tables.checkRosterRoom(tableId);
      const { party, companions } = live.view;
      const living = party.filter((member) => !member.conditions.includes('dead'));
      const { names } = this.companyOf(tableId, tables.roster(tableId));
      const company = {
        classIds: living.map((member) => member.class_id),
        names: [...names, ...[...party, ...companions].map((member) => member.name)],
      };
      return this.make(tableId, user, company, diceFor(request.seed), requestId);
    });
    // `addMember` takes the lock itself and checks everything again.
    try {
      return await game.addMember(
        tableId,
        user,
        'player',
        {
          character_id: character.id,
          expected_revision: request.expected_revision,
          game_number: request.game_number,
        },
        requestId,
      );
    } finally {
      // A character that the game took is on the roster.
      const joined = tables.roster(tableId).some((entry) => entry.character_id === character.id);
      if (!joined) await characters.discardReadyMade(character.id);
    }
  }

  /** Checks that a member asks, and that the game hasn't started. */
  private requireGathering(tableId: string, user: User): void {
    this.ctx.tables.requireMember(tableId, user);
    this.ctx.tables.requireLobby(tableId);
  }

  /**
   * The party that a new character joins: the classes of some roster entries, and the names of everyone on the roster
   * and of the ready-made characters that are about to join.
   */
  private companyOf(tableId: string, complemented: readonly RosterEntry[]): Company {
    const pending = this.ctx.db.all('SELECT name FROM characters WHERE table_id = ?', tableId);
    return {
      classIds: complemented.map((entry) => entry.class_id),
      names: [
        ...this.ctx.tables.roster(tableId).map((entry) => entry.name),
        ...pending.map((row) => String(row.name)),
      ],
    };
  }

  /**
   * Makes one character and records it for its game.
   *
   * @param place - Puts the character in its place on the roster, in the same transaction that records it.
   */
  private async make(
    tableId: string,
    user: User,
    company: Company,
    dice: Dice,
    requestId: string,
    place: (character: StoredCharacter) => void = () => undefined,
  ): Promise<StoredCharacter> {
    // A person can leave while the server makes their party.
    this.ctx.tables.requireMember(tableId, user);
    const retry = this.ctx.limits.characterChecks.take(user.id);
    if (retry > 0) throw rateLimited('You are rolling too quickly. Wait a moment and try again.', retry);
    const { ruleset, ability_score_rerolls, sub_par_restart } = this.ctx.tables.settings(tableId);
    const rules: RecordedRules = { ruleset, ability_score_rerolls, sub_par_restart };
    const character = await callBxapi(() => this.create(rules, company, dice, requestId));
    try {
      this.ctx.tables.requireMember(tableId, user);
      this.ctx.db.transaction(() => {
        this.ctx.characters.record(character, user.id, creationRulesOf(rules), tableId);
        place(character);
      });
    } catch (error) {
      await this.ctx.janitor.remove('character', character.id);
      throw error;
    }
    return character;
  }

  /** Rolls a character, chooses what a player would choose, and has bxapi store it. */
  private async create(
    { ruleset }: RecordedRules,
    company: Company,
    { random, nextSeed }: Dice,
    requestId: string,
  ): Promise<StoredCharacter> {
    const { bxapi, rules, log } = this.ctx;
    const seed = nextSeed();
    const roll = await bxapi.post<AbilityRoll>(
      '/v1/ability-rolls',
      { ruleset, ...(seed === undefined ? {} : { seed }) },
      { requestId },
    );
    const { classId, spellIds, preview } = await this.chooseClass(
      roll,
      ruleset,
      company.classIds,
      random,
      requestId,
    );
    const choices: CharacterChoices = {
      name: freshName(classId, company.names, random),
      class_id: classId,
      alignment: pickOne(CharacterChoices.shape.alignment.options, random),
      ...(spellIds.length === 0 ? {} : { starting_spell_ids: spellIds }),
    };
    const { items: equipment } = await rules.list<EquipmentSummary>('equipment');
    const kit = applyKit(classId, equipment, preview.rolls.gold_roll.total);
    const outfit = {
      purchases: kit.cart.map(({ itemId, quantity }) => ({ item_id: itemId, quantity })),
      equip_item_ids: kit.equip,
    };
    const store = (body: CharacterChoices) =>
      bxapi.post<StoredCharacter>(
        '/v1/characters',
        { ...body, ruleset, ability_roll_id: roll.id },
        { requestId },
      );
    try {
      return await store({ ...choices, ...outfit });
    } catch (error) {
      if (!refusedChoices(error)) throw error;
      // The scores, the class, and the spells passed the preview, so the kit is at fault, which is bxvtt's mistake.
      log.error({ err: error, class: classId, kit: outfit }, 'bxapi refused a ready-made kit');
      return store(choices);
    }
  }

  /**
   * Chooses a class among those that bxapi allows for the scores: one that the fewest characters in the party have, so
   * one that the party lacks when there is one. Among those it takes the first that carries no penalty to experience,
   * which bxapi's preview states, and the first of all when each carries one.
   */
  private async chooseClass(
    roll: AbilityRoll,
    ruleset: RecordedRules['ruleset'],
    partyClassIds: readonly string[],
    random: Random,
    requestId: string,
  ): Promise<{ classId: string; spellIds: string[]; preview: CharacterPreview }> {
    const { items: classes } = await this.ctx.rules.list<ClassSummary>('classes');
    // bxapi lists the normal human, a class with no levels, as one that any scores may take.
    const adventurers = new Set(classes.filter((each) => each.max_level > 0).map((each) => each.id));
    const eligible = roll.eligible_class_ids.filter((id) => adventurers.has(id));
    const count = (id: string) => partyClassIds.filter((each) => each === id).length;
    const fewest = Math.min(...eligible.map(count));
    const wanted = pickSome(eligible, eligible.length, random)
      .filter((id) => count(id) === fewest)
      .sort((one, other) => Number(CORE_CLASSES.has(other)) - Number(CORE_CLASSES.has(one)));
    let first: { classId: string; spellIds: string[]; preview: CharacterPreview } | null = null;
    for (const classId of wanted) {
      const choice = { classId, ...(await this.preview(roll, ruleset, classId, random, requestId)) };
      if (choice.preview.derived.xp_modifier_pct >= 0) return choice;
      first ??= choice;
    }
    if (first === null) throw new Error(`bxapi allows no class for the ability roll ${roll.id}`);
    return first;
  }

  /**
   * Asks bxapi what the character would be as a class. A class with a spell book needs its first spells, and bxapi's
   * refusal of a preview without them states how many.
   */
  private async preview(
    roll: AbilityRoll,
    ruleset: RecordedRules['ruleset'],
    classId: string,
    random: Random,
    requestId: string,
  ): Promise<{ spellIds: string[]; preview: CharacterPreview }> {
    // The name and the alignment change no roll, so the preview gets placeholders.
    const ask = (spellIds: string[]) =>
      this.ctx.bxapi.post<CharacterPreview>(
        `/v1/ability-rolls/${encodeURIComponent(roll.id)}/preview`,
        {
          name: 'Adventurer',
          alignment: 'neutral',
          class_id: classId,
          ruleset,
          ...(spellIds.length === 0 ? {} : { starting_spell_ids: spellIds }),
        },
        { requestId },
      );
    try {
      return { spellIds: [], preview: await ask([]) };
    } catch (error) {
      const spellIds = refusedChoices(error) ? await this.firstSpells(error, classId, random) : [];
      if (spellIds.length === 0) throw error;
      return { spellIds, preview: await ask(spellIds) };
    }
  }

  /** The first spells of a class, as many of each level as bxapi's refusal says the class's book holds. */
  private async firstSpells(refusal: BxapiProblem, classId: string, random: Random): Promise<string[]> {
    const { rules } = this.ctx;
    const magic = classMagic(await rules.json<MagicClass>(`classes/${encodeURIComponent(classId)}`));
    if (magic === null) return [];
    const { items: spells } = await rules.list<SpellSummary>('spells');
    const rejections = (refusal.body.rejections ?? []) as Rejection[];
    return rejections
      .filter((rejection) => rejection.code === 'magic.book.capacity_mismatch')
      .flatMap(({ params }) => {
        const offered = spells.filter(
          (spell) => spell.spell_list === magic.spellList && spell.level === params.spell_level,
        );
        return pickSome(offered, Number(params.capacity), random).map((spell) => spell.id);
      });
  }
}

/** A name for a class that nobody in the party has. The list of human names is longer than a full roster. */
function freshName(classId: string, taken: readonly string[], random: Random): string {
  const name = suggestName(classId, '', random(), taken);
  return taken.includes(name) ? suggestName('human', '', random(), taken) : name;
}

/** The path parameters of the routes. */
const TableParams = z.object({ tableId: z.string() });

/**
 * Registers the routes that make ready-made characters for a game with no referee. A refereed table has none of them.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerReadyMadeRoutes(app: FastifyInstance, ctx: Context): void {
  const { tables, readyMade } = ctx;

  /** Checks that a user is in a game with no referee. */
  const requireGame = (tableId: string, user: User): void => {
    tables.requireMember(tableId, user);
    if (tables.isRefereed(tableId)) notFound('table', tableId);
  };

  app.post('/api/tables/:tableId/roster/roll', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    requireGame(tableId, user);
    const body = parseBody(RollPartyRequest, request);
    checkSeed(ctx.config.allowGameSeeds, body.seed);
    return readyMade.fill(tableId, user, body, request.id);
  });

  app.post('/api/tables/:tableId/roster/roll-again', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    requireGame(tableId, user);
    const body = parseBody(RollAgainRequest, request);
    checkSeed(ctx.config.allowGameSeeds, body.seed);
    return readyMade.rollAgain(tableId, user, body, request.id);
  });

  app.post('/api/tables/:tableId/game/members/roll', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    requireGame(tableId, user);
    const body = parseBody(RollMemberRequest, request);
    checkSeed(ctx.config.allowGameSeeds, body.seed);
    return readyMade.join(tableId, user, body, request.id);
  });
}
