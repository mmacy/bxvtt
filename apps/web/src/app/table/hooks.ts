/**
 * Hooks that read the open table. Each one reads the store of the surrounding `TableProvider`.
 *
 * Referee-only hooks (`useRefereeState`, `useRefereeNotes`, and the referee part of `useTextContext`) return
 * `null` when the user isn't a referee or the referee lens is off, so referee interface disappears with them.
 */
import type {
  AwayPerson,
  DeclarationsState,
  FeedEntry,
  GameState,
  LegalCommand,
  LevelAnnotations,
  LevelRef,
  Member,
  Notes,
  PersonActivity,
  PlayerView,
  RefereeState,
  RestoreQuestion,
  Role,
  Seat,
  TableDetail,
  TableSettings,
  User,
} from '@bxvtt/shared/protocol';
import { marchingMembers, orderedBy } from '@bxvtt/shared/protocol';
import type { EncounterView, MemberView, PileView, Ruleset } from '@bxvtt/shared/bxapi';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getApi, reportError } from '../api';
import { partyHere, pileHere, type Here } from '../here';
import {
  canActForParty,
  canControlMember,
  canDeclare,
  canResolveRound,
  canSendCommand,
  orderableMemberIds,
  type Permission,
  type PermissionContext,
} from '../permissions';
import { usePreferences } from '../preferences';
import { useCommandCatalog } from '../rules';
import { authorIn } from './authors';
import { useTableStore, useTableStoreApi } from './context';
import { levelKey, type TableNotice, type TablePing } from './store';
import type { TableConnectionStatus } from './store';

// Connection and table ----------------------------------------------------------------------------------------

/** The open table's ID. */
export function useTableId(): string {
  return useTableStore((s) => s.tableId);
}

/** The connection's state: `connecting`, `authenticating`, `open`, `reconnecting`, or `closed`. */
export function useConnectionStatus(): TableConnectionStatus {
  return useTableStore((s) => s.status);
}

/**
 * The last error the server sent on the socket, such as `rate_limited` with "You have too many connections to
 * this table." `ConnectionBanner` shows it. The next snapshot clears it.
 */
export function useConnectionError(): { code: string; detail: string } | null {
  return useTableStore((s) => s.connectionError);
}

/** The table: name, invite code, phase, settings, members, roster, and game summary. `null` before the snapshot. */
export function useTableDetail(): TableDetail | null {
  return useTableStore((s) => s.table);
}

/** The table's settings, or `null` before the snapshot. */
export function useTableSettings(): TableSettings | null {
  return useTableStore((s) => s.table?.settings ?? null);
}

/** The signed-in user as the table's snapshot reports them. */
export function useTableUser(): User | null {
  return useTableStore((s) => s.user);
}

/** The user's membership: their member entry with role and color, or `null`. */
export function useMyMembership(): Member | null {
  const members = useTableStore((s) => s.table?.members);
  const userId = useTableStore((s) => s.user?.id);
  return useMemo(() => members?.find((m) => m.user_id === userId) ?? null, [members, userId]);
}

/** The user's role at the table, or `null` before the snapshot. */
export function useMyRole(): Role | null {
  return useTableStore((s) => s.role);
}

/** Whether the user is a referee of the table, whatever the lens says. Use it for permissions. */
export function useIsReferee(): boolean {
  return useTableStore((s) => s.role === 'referee');
}

/**
 * Whether referee interface shows: the user is a referee and the referee lens is on. Use it to decide whether
 * to render a referee control.
 */
export function useRefereeLens(): boolean {
  const referee = useIsReferee();
  const lens = useLensSwitch();
  return referee && lens;
}

/**
 * The referee lens switch as this browser shows it now, whatever the user's role. In a game that started on an
 * unread dungeon, the switch reads off until the game's own lens is in place, so no render, the first one
 * included, draws the referee's map before the lens is turned off.
 */
export function useLensSwitch(): boolean {
  const unscoped = useTableStore((s) => (s.game?.started_unread === true ? s.game.session_id : null));
  return usePreferences((s) => s.refereeLens && (unscoped === null || s.lensGame === unscoped));
}

/** The members with whether each is online, in the order the table lists them. */
export function useMembers(): Array<Member & { online: boolean }> {
  const members = useTableStore((s) => s.table?.members);
  const online = useTableStore((s) => s.online);
  return useMemo(() => {
    const set = new Set(online);
    return (members ?? []).map((member) => ({ ...member, online: set.has(member.user_id) }));
  }, [members, online]);
}

/** The IDs of the users connected to the table now. */
export function usePresence(): ReadonlySet<string> {
  const online = useTableStore((s) => s.online);
  return useMemo(() => new Set(online), [online]);
}

/** The people who are away, in a game with no referee. */
export function useAwayPeople(): readonly AwayPerson[] {
  return useTableStore((s) => s.away);
}

/**
 * What the other people in a game with no referee are in the middle of, such as a walk. It has the user only for the orders
 * that they give for others in a battle, and it's empty at a table with a referee.
 */
export function useActivities(): readonly PersonActivity[] {
  return useTableStore((s) => s.activities);
}

/** The party members for whom the round has waited so long that anyone here may declare for them. */
export function useLongWaits(): readonly string[] {
  return useTableStore((s) => s.longWaits);
}

/**
 * The IDs of the members who are away, in a game with no referee, so the members who are here may give their
 * characters' orders. It's empty at a table with a referee.
 */
export function useAway(): ReadonlySet<string> {
  const away = useTableStore((s) => s.away);
  return useMemo(() => new Set(away.map((person) => person.user_id)), [away]);
}

/**
 * A member by user ID, for showing who did something. It also finds a person by the profile they had before they came back
 * through a friend.
 *
 * @param userId - The user ID, or `null`.
 */
export function useMember(userId: string | null | undefined): Member | null {
  const table = useTableStore((s) => s.table);
  return useMemo(() => authorIn(table, userId), [table, userId]);
}

/** Finds the member who did something, as {@link useMember} does, for a list of things that people did. */
export function useAuthors(): (userId: string | null | undefined) => Member | null {
  const table = useTableStore((s) => s.table);
  return useCallback((userId) => authorIn(table, userId), [table]);
}

/** The open question about restoring a save, in a game with no referee, or `null`. */
export function useRestoreQuestion(): RestoreQuestion | null {
  return useTableStore((s) => s.restoreQuestion);
}

/** Whether the table is a game with no referee, where nobody ever holds the referee's role or data. */
export function useNoReferee(): boolean {
  return useTableStore((s) => s.table?.kind === 'no_referee');
}

/**
 * Whether one person has a game with no referee to themselves, so the screen leaves out what only friends need. It
 * counts the people in the game, not the people present. A table with a referee is never alone.
 */
export function useAlone(): boolean {
  return useTableStore((s) => s.table?.kind === 'no_referee' && s.table.members.length < 2);
}

// Game ---------------------------------------------------------------------------------------------------------

/** The whole game state, or `null` in the lobby. Prefer a narrower hook below. */
export function useGame(): GameState | null {
  return useTableStore((s) => s.game);
}

/** The session mode, such as `town`, `exploring`, or `battle`. `null` in the lobby. */
export function useGameMode(): string | null {
  return useTableStore((s) => s.game?.mode ?? null);
}

/** The game's revision. `useSendCommand` sends it as `expected_revision` for you. */
export function useRevision(): number | null {
  return useTableStore((s) => s.game?.revision ?? null);
}

/**
 * Whether the game applies hunger and thirst (`Ruleset.deprivation_penalties` in the game's ruleset). bxapi counts
 * the party's food and water either way, but a member goes hungry or thirsty only while the rule is on. `true` when
 * the server doesn't know the game's ruleset.
 */
export function useHungerRule(): boolean {
  return useTableStore((s) => s.game?.ruleset?.deprivation_penalties ?? true);
}

/**
 * The rules that the game in play started with, which can differ from the table's rules for its next game. The table's
 * rules in the lobby, and when the server doesn't know the game's ruleset. `null` before the table loads.
 */
export function useRulesInPlay(): Ruleset | null {
  return useTableStore((s) => {
    const next = s.table?.settings.ruleset ?? null;
    return s.table?.phase === 'lobby' ? next : (s.game?.ruleset ?? next);
  });
}

/** bxapi's player view, or `null` in the lobby. */
export function usePlayerView(): PlayerView | null {
  return useTableStore((s) => s.game?.view ?? null);
}

/** What the party perceives where it stands, from the player view, or `null` in town. */
export function useHere(): Here | null {
  const view = useTableStore((s) => s.game?.view ?? null);
  return useMemo(() => (view === null ? null : partyHere(view)), [view]);
}

/** The pile of goods that the party stands on, in a dungeon or on a hex, or `null`. */
export function usePileHere(): PileView | null {
  const view = useTableStore((s) => s.game?.view ?? null);
  return useMemo(() => (view === null ? null : pileHere(view)), [view]);
}

/** Where the party is: `{ kind: 'town' }`, a dungeon cell with its facing, or `{ kind: 'wilderness' }` on a hex. */
export function usePartyLocation(): PlayerView['location'] | null {
  return useTableStore((s) => s.game?.view.location ?? null);
}

/** The commands that are legal now and that the user's role may send. */
export function useLegalCommands(): readonly LegalCommand[] {
  const commands = useTableStore((s) => s.game?.commands);
  return commands ?? EMPTY_COMMANDS;
}
const EMPTY_COMMANDS: readonly LegalCommand[] = [];

/** One legal command, or `null` when it isn't legal now. */
export function useLegalCommand(commandType: string): LegalCommand | null {
  const commands = useLegalCommands();
  return useMemo(() => commands.find((c) => c.command_type === commandType) ?? null, [commands, commandType]);
}

/** The party's character sheets in marching order, the dead included. */
export function useParty(): readonly MemberView[] {
  const party = useTableStore((s) => s.game?.view.party);
  return party ?? EMPTY_PARTY;
}
const EMPTY_PARTY: readonly MemberView[] = [];

/** One party member's sheet, or `null`. */
export function usePartyMember(memberId: string | null | undefined): MemberView | null {
  const party = useParty();
  return useMemo(() => party.find((m) => m.id === memberId) ?? null, [party, memberId]);
}

/** Every seat: which user controls which party member. `user_id: null` is an empty seat. */
export function useSeats(): readonly Seat[] {
  const seats = useTableStore((s) => s.game?.seats);
  return seats ?? EMPTY_SEATS;
}
const EMPTY_SEATS: readonly Seat[] = [];

/** The party member IDs in the user's seats. */
export function useMySeats(): readonly string[] {
  const seats = useSeats();
  const userId = useTableStore((s) => s.user?.id ?? null);
  return useMemo(() => seats.filter((s) => s.user_id === userId).map((s) => s.member_id), [seats, userId]);
}

/**
 * Who gives each party member's orders, in the form of a seat for every member: the user in a player character's own
 * seat, and for a retainer or a companion, the user in the seat of the character they take orders from. `user_id` is
 * `null` when only a referee gives them. `useSeats` has the player characters alone, which are the ones a seat is for.
 */
export function useOrders(): readonly Seat[] {
  const seats = useSeats();
  const view = useTableStore((s) => s.game?.view);
  return useMemo(() => {
    if (view === undefined) return seats;
    const seated = new Set(seats.map((seat) => seat.member_id));
    const followers = marchingMembers(view)
      .map((entry) => entry.member ?? entry.companion)
      .filter((person) => !seated.has(person.id));
    if (followers.length === 0) return seats;
    return [
      ...seats,
      ...followers.map((person) => ({
        member_id: person.id,
        name: person.name,
        user_id: orderedBy(view, seats, person.id),
      })),
    ];
  }, [seats, view]);
}

/**
 * Whether a party member is the viewer's own: the viewer gives the member's orders, from the seat of the character or
 * of the character they work for. A referee who holds a seat owns its member too, and an empty seat belongs to nobody.
 * The answer reads the seats every table member already receives, so it reveals nothing new about other players.
 *
 * @returns A function that takes a `MemberView.id` and returns `true` for the viewer's own member.
 */
export function useIsYours(): (memberId: string) => boolean {
  const orders = useOrders();
  const userId = useTableStore((s) => s.user?.id ?? null);
  return useMemo(() => {
    const mine = new Set(
      orders
        .filter((entry) => entry.user_id !== null && entry.user_id === userId)
        .map((entry) => entry.member_id),
    );
    return (memberId: string) => mine.has(memberId);
  }, [orders, userId]);
}

/** The caller: the member who speaks for the party, and whether it is this user. */
export function useCaller(): { member: Member | null; isMe: boolean } {
  const callerId = useTableStore((s) =>
    s.table !== null ? s.table.settings.caller_user_id : (s.game?.caller_user_id ?? null),
  );
  const userId = useTableStore((s) => s.user?.id ?? null);
  const member = useMember(callerId);
  return useMemo(
    () => ({ member, isMe: callerId !== null && callerId === userId }),
    [member, callerId, userId],
  );
}

/** The open encounter or battle, or `null`. */
export function useEncounter(): EncounterView | null {
  return useTableStore((s) => s.game?.view.encounter ?? null);
}

/** The current battle round's declarations, or `null` outside a battle. */
export function useDeclarations(): DeclarationsState | null {
  return useTableStore((s) => s.declarations);
}

/**
 * The dynamic referee state, or `null` for a player and for a referee with the lens off.
 */
export function useRefereeState(): RefereeState | null {
  const lens = useRefereeLens();
  const referee = useTableStore((s) => s.game?.referee ?? null);
  return lens ? referee : null;
}

// Permissions ------------------------------------------------------------------------------------------------

/** The data the permission checks read. */
export function usePermissionContext(): PermissionContext {
  const userId = useTableStore((s) => s.user?.id ?? null);
  const role = useTableStore((s) => s.role);
  const game = useTableStore((s) => s.game);
  const settings = useTableStore((s) => s.table?.settings ?? null);
  const members = useTableStore((s) => s.table?.members);
  const noReferee = useNoReferee();
  const away = useTableStore((s) => s.away);
  const longWaits = useTableStore((s) => s.longWaits);
  const lens = useLensSwitch();
  // The catalog says in which modes a command works, for the reason on a command that isn't legal now.
  const catalog = useCommandCatalog().data;
  return useMemo(
    () => ({ userId, role, game, settings, lens, members, catalog, noReferee, away, longWaits }),
    [userId, role, game, settings, lens, members, catalog, noReferee, away, longWaits],
  );
}

/**
 * Whether the user may send a command now, with a reason to show on a disabled control.
 *
 * ```tsx
 * const permission = useCanSend('cast_spell', member.id);
 * <Button disabled={!permission.allowed} disabledReason={permission.reason}>Cast</Button>
 * ```
 *
 * @param commandType - The command type.
 * @param memberId - The acting member, for a member command.
 */
export function useCanSend(commandType: string, memberId?: string): Permission {
  const ctx = usePermissionContext();
  return useMemo(() => canSendCommand(ctx, commandType, memberId), [ctx, commandType, memberId]);
}

/** Whether the user may act for a party member: they give the member's orders, or they're a referee. */
export function useCanControlMember(memberId: string): Permission {
  const ctx = usePermissionContext();
  return useMemo(() => canControlMember(ctx, memberId), [ctx, memberId]);
}

/** Whether the user may act for the whole party: the caller, a referee, or a seated member when anyone may. */
export function useCanActForParty(): Permission {
  const ctx = usePermissionContext();
  return useMemo(() => canActForParty(ctx), [ctx]);
}

/**
 * Leaves out a reason that the row above the actions has on screen already, for a sentence beside controls that the user may
 * not use. At a table with a referee where only the caller acts for the party, that row says who the caller is.
 *
 * @param reason - Why the user may not act, or `null`.
 * @returns The reason, or `null` when there is none or the row has it.
 */
export function useUnsaidReason(reason: string | null): string | null {
  const ctx = usePermissionContext();
  const said =
    ctx.noReferee !== true && ctx.settings?.party_control === 'caller' ? canActForParty(ctx).reason : null;
  return reason === '' || reason === said ? null : reason;
}

/** Whether the user may save a declaration for a member this round. */
export function useCanDeclare(memberId: string): Permission {
  const ctx = usePermissionContext();
  return useMemo(() => canDeclare(ctx, memberId), [ctx, memberId]);
}

/** Whether the user may resolve the round, or with `early`, resolve it before everyone declares. */
export function useCanResolveRound(options: { early?: boolean } = {}): Permission {
  const ctx = usePermissionContext();
  const early = options.early ?? false;
  return useMemo(() => canResolveRound(ctx, { early }), [ctx, early]);
}

/**
 * The IDs of the members in `party` whom the user can act for: those whose orders they give, and every one for a
 * referee. In a game with no referee, the members they stand in for come after their own. A companion whom the referee controls isn't in `party`, so none of them is listed.
 */
export function useControllableMembers(): readonly string[] {
  const ctx = usePermissionContext();
  return useMemo(() => {
    if (ctx.role === 'referee') return ctx.game?.view.party.map((m) => m.id) ?? [];
    return orderableMemberIds(ctx);
  }, [ctx]);
}

// Feed, notes, annotations, pings, notices -------------------------------------------------------------------

/** The feed entries this client has, oldest first. Every entry is one the user may read. */
export function useFeed(): readonly FeedEntry[] {
  return useTableStore((s) => s.feed);
}

/**
 * Loads the page of feed entries before the oldest one here.
 *
 * @returns `loadOlder`, whether older entries exist, and whether a page is loading.
 */
export function useOlderFeed(): { loadOlder: () => Promise<void>; hasOlder: boolean; loading: boolean } {
  const store = useTableStoreApi();
  const hasOlder = useTableStore((s) => s.feedHasOlder);
  const [loading, setLoading] = useState(false);
  const loadOlder = useCallback(async () => {
    const state = store.getState();
    const first = state.feed[0];
    if (first === undefined || !state.feedHasOlder) return;
    setLoading(true);
    try {
      const page = await getApi().getFeed(state.tableId, { before: first.seq, limit: 100 });
      store.getState().receiveFeedPage(page, 'older');
    } catch (error) {
      reportError(error, { title: "Couldn't load older messages" });
    } finally {
      setLoading(false);
    }
  }, [store]);
  return { loadOlder, hasOlder, loading };
}

/** The party notes, which every member can read and edit. */
export function usePartyNotes(): Notes | null {
  return useTableStore((s) => s.notes.party);
}

/** The referee notes, or `null` for a player and for a referee with the lens off. */
export function useRefereeNotes(): Notes | null {
  const lens = useRefereeLens();
  const notes = useTableStore((s) => s.notes.referee);
  return lens ? notes : null;
}

/**
 * The annotations of one level. The snapshot holds the party's level; another level loads on first use, and
 * `annotations` messages keep every loaded level current.
 *
 * @param level - The level, or `null` for none.
 * @returns The annotations, or `null` while they load.
 */
export function useAnnotations(level: LevelRef | null): LevelAnnotations | null {
  const store = useTableStoreApi();
  const key = level === null ? null : levelKey(level);
  const annotations = useTableStore((s) => (key === null ? null : (s.annotations[key] ?? null)));
  const dungeonId = level?.dungeon_id;
  const levelNumber = level?.level_number;
  useEffect(() => {
    if (dungeonId === undefined || levelNumber === undefined || annotations !== null) return;
    let cancelled = false;
    const tableId = store.getState().tableId;
    getApi()
      .getAnnotations(tableId, { dungeon_id: dungeonId, level_number: levelNumber })
      .then((result) => {
        if (!cancelled) store.getState().receiveAnnotations(result);
      })
      .catch(() => {
        // The map shows no annotations for the level, and the next `annotations` message fills them in.
      });
    return () => {
      cancelled = true;
    };
  }, [store, dungeonId, levelNumber, annotations]);
  return annotations;
}

/** The map pings of the last few seconds. Each expires by itself. */
export function usePings(): readonly TablePing[] {
  return useTableStore((s) => s.pings);
}

/** A function that pings the map for everyone at the table. */
export function useSendPing(): (ping: {
  dungeon_id: string;
  level_number: number;
  x: number;
  y: number;
}) => void {
  return useTableStore((s) => s.sendPing);
}

/** Recent notices, such as `game_restored`. The shell already shows each one as a toast. */
export function useNotices(): readonly TableNotice[] {
  return useTableStore((s) => s.notices);
}
