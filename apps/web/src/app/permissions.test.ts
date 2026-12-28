import type { GameState, TableSettings } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import {
  canActForParty,
  canControlMember,
  canDeclare,
  canResolveRound,
  canSendCommand,
  canStandIn,
  friendToAsk,
  mayDecideFor,
  orderableMemberIds,
  orderedMemberIds,
  partyFullReason,
  seatedMemberIds,
  type PermissionContext,
} from './permissions';
import { fixtureSnapshot, type FixtureRole, type FixtureStage } from './testing/fixtures';

/** A permission context from a fixture: Sam (player) owns Brenna and Wren and is the caller. */
function context(
  stage: FixtureStage,
  role: FixtureRole,
  overrides: { settings?: Partial<TableSettings>; lens?: boolean; userId?: string } = {},
): PermissionContext {
  const snapshot = fixtureSnapshot(stage, role);
  return {
    userId: overrides.userId ?? snapshot.user.id,
    role: snapshot.role,
    lens: overrides.lens ?? true,
    game: snapshot.game,
    settings: { ...snapshot.table.settings, ...overrides.settings },
    members: snapshot.table.members,
    catalog: [
      { command_type: 'enter_dungeon', kind: 'play', allowed_modes: ['town'] },
      { command_type: 'rest', kind: 'play', allowed_modes: ['exploring', 'town'] },
      { command_type: 'advance_time', kind: 'referee', allowed_modes: ['exploring', 'town'] },
    ],
  };
}

function memberId(ctx: PermissionContext, name: string): string {
  const seat = (ctx.game as GameState).seats.find((s) => s.name === name);
  if (seat === undefined) throw new Error(`No seat for ${name}.`);
  return seat.member_id;
}

describe('canSendCommand', () => {
  it('lets the caller send a party command', () => {
    const sam = context('exploring', 'player');
    expect(sam.game?.caller_user_id).toBe(sam.userId);
    expect(canSendCommand(sam, 'move_party').allowed).toBe(true);
  });

  it("refuses a party command to a player who isn't the caller, unless anyone may", () => {
    const ruth = context('exploring', 'referee');
    const notCaller = context('exploring', 'player', { settings: { caller_user_id: ruth.userId } });
    expect(canSendCommand(notCaller, 'move_party')).toEqual({
      allowed: false,
      reason: 'Ruth is the caller.',
    });
    const sam = context('exploring', 'player', { settings: { caller_user_id: null } });
    const denied = canSendCommand(sam, 'move_party');
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe('The party has no caller.');
    const anyone = context('exploring', 'player', {
      settings: { caller_user_id: null, party_control: 'anyone' },
    });
    expect(canSendCommand(anyone, 'move_party').allowed).toBe(true);
  });

  it("allows a member command for the player's own seat only", () => {
    const sam = context('exploring', 'player');
    expect(canSendCommand(sam, 'light_source', memberId(sam, 'Brenna')).allowed).toBe(true);
    const osric = canSendCommand(sam, 'light_source', memberId(sam, 'Osric'));
    expect(osric).toEqual({
      allowed: false,
      reason: 'Ruth plays Osric.',
    });
  });

  it('lets a referee act for any member and send referee commands while the lens is on', () => {
    const ruth = context('exploring', 'referee');
    expect(canSendCommand(ruth, 'light_source', memberId(ruth, 'Brenna')).allowed).toBe(true);
    expect(canSendCommand(ruth, 'advance_time').allowed).toBe(true);
    const lensOff = canSendCommand(context('exploring', 'referee', { lens: false }), 'advance_time');
    expect(lensOff).toEqual({ allowed: false, reason: 'Turn on the referee lens to advance time.' });
  });

  it("refuses a command that isn't legal now, and a referee command to a player", () => {
    const sam = context('exploring', 'player');
    expect(canSendCommand(sam, 'enter_dungeon')).toEqual({
      allowed: false,
      reason: 'You can enter a dungeon only in town.',
    });
    expect(canSendCommand(sam, 'advance_time')).toEqual({
      allowed: false,
      reason: 'Only a referee can advance time.',
    });
    // Before the catalog loads, the reason names the action and what the party is doing.
    expect(canSendCommand({ ...sam, catalog: null }, 'enter_dungeon')).toEqual({
      allowed: false,
      reason: "You can't enter a dungeon while the party is exploring a dungeon.",
    });
  });

  it('words add_member as the Add to party button does, not as the other commands', () => {
    const ruth = context('battle', 'referee');
    ruth.catalog = [
      ...(ruth.catalog ?? []),
      { command_type: 'add_member', kind: 'referee', allowed_modes: ['exploring', 'town'] },
    ];
    expect(canSendCommand(ruth, 'add_member')).toEqual({
      allowed: false,
      reason: "You can't add a party member during a battle.",
    });
  });

  it('sends nobody to resolve_battle_round directly', () => {
    const ruth = context('battle', 'referee');
    const result = canSendCommand(ruth, 'resolve_battle_round');
    expect(result.allowed).toBe(false);
  });
});

describe('member and party checks', () => {
  it('lets a referee control an empty seat', () => {
    const ruth = context('exploring', 'referee');
    const game = ruth.game as GameState;
    const empty = { ...ruth, game: { ...game, seats: game.seats.map((s) => ({ ...s, user_id: null })) } };
    expect(canControlMember(empty, memberId(ruth, 'Brenna')).allowed).toBe(true);
  });

  it('lets a seated player act for the party when anyone may', () => {
    const ruth = context('exploring', 'referee');
    const sam = context('exploring', 'player', {
      settings: { party_control: 'anyone', caller_user_id: ruth.userId },
    });
    expect(canActForParty(sam).allowed).toBe(true);
  });
});

describe('battle checks', () => {
  it("lets a player declare for a declarer in their seat, and not for another player's member", () => {
    const sam = context('battle', 'player');
    expect(canDeclare(sam, memberId(sam, 'Brenna')).allowed).toBe(true);
    expect(canDeclare(sam, memberId(sam, 'Tamsin')).allowed).toBe(false);
  });

  it('keeps resolving early for referees', () => {
    expect(canResolveRound(context('battle', 'player'), { early: true }).allowed).toBe(false);
    expect(canResolveRound(context('battle', 'player')).allowed).toBe(true);
    expect(canResolveRound(context('battle', 'referee'), { early: true }).allowed).toBe(true);
  });
});

describe('reasons', () => {
  it('says why when no game runs or the game has ended', () => {
    const sam = context('exploring', 'player');
    expect(canSendCommand({ ...sam, game: null }, 'move_party').reason).toBe('No game is running.');
    const ended = { ...sam, game: { ...(sam.game as GameState), ended: true, commands: [] } };
    expect(canSendCommand(ended, 'move_party').reason).toBe('The game has ended.');
  });

  it('names the empty seat and the player without a character', () => {
    const sam = context('exploring', 'player');
    const game = sam.game as GameState;
    const emptied = { ...sam, game: { ...game, seats: game.seats.map((s) => ({ ...s, user_id: null })) } };
    expect(canControlMember(emptied, memberId(sam, 'Osric')).reason).toBe('Nobody plays Osric.');
    expect(canSendCommand(emptied, 'light_source').reason).toBe('You have no character in the party.');
  });

  it('says that a seatless player has no character, and that not everyone has declared', () => {
    const ruth = context('exploring', 'referee');
    const game = ruth.game as GameState;
    const seatless = {
      ...context('exploring', 'player', { settings: { party_control: 'anyone', caller_user_id: null } }),
      game: { ...game, seats: game.seats.map((s) => ({ ...s, user_id: null })) },
    };
    expect(canActForParty(seatless).reason).toBe('You have no character in the party.');
    expect(canResolveRound(context('battle', 'player'), { early: true }).reason).toBe(
      'Not everyone has declared.',
    );
  });

  it("says that a character can't act this round", () => {
    const ruth = context('battle', 'referee');
    const game = ruth.game as GameState;
    const encounter = game.view.encounter;
    if (encounter === null || encounter === undefined) throw new Error('No encounter in the battle fixture.');
    const brenna = memberId(ruth, 'Brenna');
    const declarers = encounter.declarers.filter((id) => id !== brenna);
    const resting = {
      ...ruth,
      game: { ...game, view: { ...game.view, encounter: { ...encounter, declarers } } },
    };
    expect(canDeclare(resting, brenna).reason).toBe("Brenna can't act this round.");
  });
});

describe('members who take orders from another character, or from the referee', () => {
  /** The fixture with the third member as a retainer or a companion who takes orders from `controller`. */
  function withFollower(ctx: PermissionContext, controller: string | null, patch: object = {}) {
    const game = ctx.game as GameState;
    const followerId = memberId(ctx, 'Osric');
    const follower = {
      kind: 'retainer' as const,
      ordered_by: controller === null ? null : memberId(ctx, controller),
      ...patch,
    };
    return {
      followerId,
      ctx: {
        ...ctx,
        game: {
          ...game,
          seats: game.seats.filter((seat) => seat.member_id !== followerId),
          view: {
            ...game.view,
            party: game.view.party.map((member) =>
              member.id === followerId ? { ...member, ...follower } : member,
            ),
          },
        },
      },
    };
  }

  it("lets the player in the employer's seat order a retainer, and lists the retainer as theirs", () => {
    const { ctx, followerId } = withFollower(context('exploring', 'player'), 'Brenna');
    expect(canControlMember(ctx, followerId).allowed).toBe(true);
    expect(orderedMemberIds(ctx)).toContain(followerId);
    expect(seatedMemberIds(ctx)).not.toContain(followerId);
  });

  it("says whose orders another player's retainer takes", () => {
    const sam = context('exploring', 'player');
    const { ctx, followerId } = withFollower({ ...sam, userId: 'usr_other' }, 'Brenna');
    expect(canControlMember(ctx, followerId).reason).toBe('Osric takes orders from Brenna.');
  });

  it('says when the referee controls a member, and lets a referee act', () => {
    const { ctx, followerId } = withFollower(context('exploring', 'player'), null);
    expect(canControlMember(ctx, followerId).reason).toBe('The referee controls Osric.');
    const referee = withFollower(context('exploring', 'referee'), null);
    expect(canControlMember(referee.ctx, referee.followerId).allowed).toBe(true);
  });
});

describe('a full party', () => {
  function full(role: FixtureRole, extra = 0): PermissionContext & { game: GameState } {
    const ctx = context('town', role);
    if (ctx.game === null) throw new Error('No game.');
    // The fixture predates the marching order.
    ctx.game.view.marching_order = ctx.game.view.party.map((member) => member.id);
    ctx.game.max_party_size = ctx.game.view.party.length + extra;
    return { ...ctx, game: ctx.game };
  }

  it('says that the party is full, with a dead member too', () => {
    const { game } = full('referee');
    expect(partyFullReason(game)).toBe('The party is full.');
    const [first] = game.view.party;
    if (first === undefined) throw new Error('No party.');
    first.conditions = ['dead'];
    expect(partyFullReason(game)).toBe('The party is full.');
  });

  it('gives no reason while there is room, or when the limit is unknown', () => {
    expect(partyFullReason(full('referee', 1).game)).toBeNull();
    expect(partyFullReason({ ...full('referee').game, max_party_size: null })).toBeNull();
  });

  it('counts a companion who joins when the encounter ends, except for their own join', () => {
    const ruth = full('referee', 1);
    if (ruth.game.referee === null) throw new Error('No referee view.');
    ruth.game.referee.held_commands = [{ command_type: 'join_party', character_ref: 'clerk' } as never];
    expect(partyFullReason(ruth.game)).toBe('The party is full.');
    expect(partyFullReason(ruth.game, 'clerk')).toBeNull();
  });

  it('stops a referee from adding a member, after the reasons that come first', () => {
    const ruth = full('referee');
    for (const type of ['add_member', 'join_party', 'rejoin'])
      if (!ruth.game.commands.some((command) => command.command_type === type))
        ruth.game.commands.push({
          command_type: type,
          kind: 'referee',
          class: 'referee',
          member_field: null,
        });
    for (const type of ['add_member', 'join_party', 'rejoin'])
      expect(canSendCommand(ruth, type)).toEqual({ allowed: false, reason: 'The party is full.' });
    expect(canSendCommand(ruth, 'advance_time').allowed).toBe(true);
    expect(canSendCommand({ ...ruth, lens: false }, 'join_party').reason).toMatch(
      /^Turn on the referee lens/,
    );
    expect(canSendCommand({ ...ruth, lens: false }, 'rejoin').reason).toBe('The referee lens is off.');
    // Nobody comes back to a fallen party, however many members it has.
    ruth.game.view.party_fallen = true;
    expect(canSendCommand(ruth, 'rejoin').reason).toBe('No one who fell with the party is standing.');
  });
});

describe('a game with no referee', () => {
  const [BRENNA, WREN, OSRIC, TAMSIN] = ['Brenna', 'Wren', 'Osric', 'Tamsin'].map((name) =>
    memberId(context('exploring', 'player'), name),
  ) as [string, string, string, string];

  /** Sam plays Brenna and Wren, Ruth plays Osric, and nobody plays Tamsin. */
  function shared(away: Array<'Sam' | 'Ruth'> = [], longWaits: string[] = []): PermissionContext {
    const base = context('exploring', 'player');
    const game = structuredClone(base.game) as GameState;
    game.seats = game.seats.map((seat) => (seat.member_id === TAMSIN ? { ...seat, user_id: null } : seat));
    return {
      ...base,
      game,
      noReferee: true,
      longWaits,
      away: away.map((name) => ({
        user_id: base.members?.find((member) => member.name === name)?.user_id ?? '',
        since: '2026-12-23T12:00:00Z',
        stepped_away: true,
      })),
    };
  }

  it('lets a person order their own characters and the ones that nobody plays', () => {
    expect(orderableMemberIds(shared())).toEqual([BRENNA, WREN, TAMSIN]);
    expect(canControlMember(shared(), OSRIC)).toEqual({ allowed: false, reason: 'Ruth plays Osric.' });
  });

  it('lets a friend stand in for a player who is away, but not decide what lasts', () => {
    const ctx = shared(['Ruth']);
    expect(orderableMemberIds(ctx)).toEqual([BRENNA, WREN, OSRIC, TAMSIN]);
    expect(mayDecideFor(ctx, OSRIC)).toEqual({ allowed: false, reason: 'Ruth plays Osric.' });
    expect(mayDecideFor(ctx, TAMSIN).allowed).toBe(true);
  });

  it('leaves a person who stepped away only their own characters', () => {
    const ctx = shared(['Sam', 'Ruth']);
    expect(orderableMemberIds(ctx)).toEqual([BRENNA, WREN]);
    expect(canStandIn(ctx, OSRIC)).toBe(false);
  });

  it('opens only the round to others after a long wait', () => {
    const ctx = shared([], [OSRIC]);
    expect(canStandIn(ctx, OSRIC)).toBe(true);
    expect(canControlMember(ctx, OSRIC).allowed).toBe(false);
  });

  it('opens every order on a grid after a long wait', () => {
    const ctx = shared([], [OSRIC]);
    const game = ctx.game as GameState;
    const encounter = context('tactical-round', 'player').game?.view.encounter ?? null;
    ctx.game = { ...game, view: { ...game.view, encounter } };
    expect(orderableMemberIds(ctx)).toContain(OSRIC);
  });

  it('reads a party command that names a member, or sells what a member carries, as that member’s', () => {
    const ctx = shared();
    const party = (command_type: string, member_field: string | null) =>
      ({ command_type, kind: 'play', class: 'party', member_field }) as const;
    ctx.game = {
      ...(ctx.game as GameState),
      commands: [party('take_treasure', 'recipient_id'), party('sell_treasure', null)],
    };
    for (const command of ['take_treasure', 'sell_treasure']) {
      expect(canSendCommand(ctx, command).allowed).toBe(true);
      expect(canSendCommand(ctx, command, BRENNA).allowed).toBe(true);
      expect(canSendCommand(ctx, command, OSRIC)).toEqual({ allowed: false, reason: 'Ruth plays Osric.' });
      // At a table with a referee the caller decides, whoever takes it or carries it.
      expect(canSendCommand({ ...ctx, noReferee: false }, command, OSRIC)).toEqual(
        canSendCommand({ ...ctx, noReferee: false }, command),
      );
    }
  });

  it('names the friend to ask for a search, and nobody for a member the user orders', () => {
    const ctx = shared();
    ctx.game = {
      ...(ctx.game as GameState),
      commands: [{ command_type: 'search', kind: 'play', class: 'member', member_field: 'character_id' }],
    };
    const ruth = ctx.members?.find((member) => member.name === 'Ruth')?.user_id;
    expect(canSendCommand(ctx, 'search', OSRIC)).toEqual({ allowed: false, reason: 'Ruth plays Osric.' });
    expect(friendToAsk(ctx, 'search', OSRIC)).toBe(ruth);
    expect(friendToAsk(ctx, 'search', BRENNA)).toBeNull();
    // The game has no parley now.
    expect(friendToAsk(ctx, 'parley', OSRIC)).toBeNull();
    // Anyone stands in for a friend who is away, and someone who stepped away asks for nothing.
    const away = (user_id: string | null | undefined, stepped_away: boolean) => [
      { user_id: user_id ?? '', since: '2026-12-23T10:00:00Z', stepped_away },
    ];
    expect(friendToAsk({ ...ctx, away: away(ruth, false) }, 'search', OSRIC)).toBeNull();
    expect(friendToAsk({ ...ctx, away: away(ctx.userId, true) }, 'search', OSRIC)).toBeNull();
    expect(friendToAsk({ ...ctx, noReferee: false }, 'search', OSRIC)).toBeNull();
  });

  it('lets whoever acts for the party pay for healing, and leaves what lasts to the player', () => {
    const ctx = shared(['Ruth']);
    const game = ctx.game as GameState;
    const member = (command_type: string, member_field: string) =>
      ({ command_type, kind: 'play', class: 'member', member_field }) as const;
    ctx.game = {
      ...game,
      commands: [member('purchase_healing', 'character_id'), member('dismiss_retainer', 'member_id')],
    };
    const present = { ...ctx, away: [] };
    expect(canSendCommand(present, 'purchase_healing', OSRIC).allowed).toBe(true);
    expect(canSendCommand(present, 'dismiss_retainer', OSRIC).allowed).toBe(false);
    expect(canSendCommand(ctx, 'dismiss_retainer', OSRIC)).toEqual({
      allowed: false,
      reason: 'Ruth plays Osric.',
    });
  });
});
