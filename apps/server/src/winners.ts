/**
 * The side that won a side initiative roll, for the feed entries that the server stored before it recorded a `winner`.
 * `order` can't say who won, because a slow weapon puts its wielder last. Only a copy with the totals of both sides can.
 */
import type { EventPage } from '@bxvtt/shared/bxapi';
import type { FeedEntry, GameEvent, IsMember } from '@bxvtt/shared/protocol';
import { memberTest } from '@bxvtt/shared/protocol';
import { initiativeWin } from '@bxvtt/shared/text';
import type { Context } from './context';
import { num, str } from './db';

/** An initiative roll, of a battle on a grid or of one without a map. */
type InitiativeRoll = Extract<GameEvent, { event_type: 'initiative_rolled' | 'tactical_initiative_rolled' }>;
/** The stored body of a feed entry about a command in the game. */
type GameBody = Omit<
  Extract<FeedEntry, { kind: 'game' }>,
  'seq' | 'created_at' | 'user_id' | 'visibility' | 'to'
>;

/** How many events the server reads from bxapi's log at a time, which is the most that bxapi returns. */
const LOG_PAGE = 500;

function rollsIn(events: readonly GameEvent[]): InitiativeRoll[] {
  return events.flatMap((event) =>
    event.event_type === 'initiative_rolled' || event.event_type === 'tactical_initiative_rolled'
      ? [event]
      : [],
  );
}

/** Whether a player's copy is of a side initiative roll and doesn't say who won. */
function lacksWinner(event: InitiativeRoll): boolean {
  return event.mode === 'side' && event.winner === undefined;
}

/**
 * A player's copy of a roll with the side that won it, or `null` when the fuller copy doesn't say. Nothing else comes
 * from the fuller copy. A copy that lists no monster that rolled gets no winner, so it never says that something the
 * party couldn't see did.
 */
function withWinnerOf(
  ours: InitiativeRoll,
  whole: InitiativeRoll,
  isMember: IsMember,
): InitiativeRoll | null {
  const winner = initiativeWin(whole, isMember)?.side;
  if (winner === undefined) return null;
  const copy = { ...ours, winner };
  return initiativeWin(copy, isMember) === null ? null : copy;
}

/**
 * Puts the side that won into each side initiative roll of a player's copy that lacks it, from the referee's copy of the
 * same entry.
 *
 * @param events - The player's copy of an entry's events.
 * @param refereeJson - The referee's copy of the entry, as stored, or `null` when the server has none.
 * @param isMember - Whether an ID is a party member's.
 * @returns The events, with the winners that the referee's copy states.
 */
export function withWinners(
  events: GameEvent[],
  refereeJson: string | null,
  isMember: IsMember,
): GameEvent[] {
  const ours = rollsIn(events);
  if (refereeJson === null || !ours.some(lacksWinner)) return events;
  const referee = JSON.parse(refereeJson) as { events?: GameEvent[] };
  const theirs = rollsIn((referee.events ?? []).filter((event) => event.visibility === 'player'));
  // Without a roll for each roll, nothing says which is which.
  if (theirs.length !== ours.length) return events;
  const found = new Map<GameEvent, GameEvent>();
  ours.forEach((event, index) => {
    const whole = theirs[index];
    const copy = whole === undefined || !lacksWinner(event) ? null : withWinnerOf(event, whole, isMember);
    if (copy !== null) found.set(event, copy);
  });
  return events.map((event) => found.get(event) ?? event);
}

/** Whether two copies are of the same side initiative roll: the same order, and the same total for the party. */
function sameRoll(ours: InitiativeRoll, theirs: InitiativeRoll): boolean {
  const party = (event: InitiativeRoll) => event.entries.find((entry) => entry.key === 'party')?.total;
  return (
    ours.event_type === theirs.event_type &&
    theirs.mode === 'side' &&
    party(ours) === party(theirs) &&
    JSON.stringify(ours.order) === JSON.stringify(theirs.order)
  );
}

/**
 * Stores the winner in the entries of the table's session that lack it and have no referee's copy, as in a game with no
 * referee. It comes from bxapi's log of the session, whose player events have both sides' totals.
 *
 * The session's entries hold every roll since the session began, and the log can begin earlier, before the save that
 * the session was restored from. So the log's last rolls are the entries' rolls, in the same order. A roll that doesn't
 * match its place keeps no winner.
 *
 * @param ctx - The server's services.
 * @param tableId - The table ID.
 * @param sessionId - The session that the table plays.
 */
export async function recoverWinners(ctx: Context, tableId: string, sessionId: string): Promise<void> {
  const entries = ctx.db
    .all(
      `SELECT seq, data_json, referee_json IS NULL AS alone FROM feed
       WHERE table_id = ? AND kind = 'game' AND instr(data_json, 'initiative_rolled') > 0
         AND json_extract(data_json, '$.session_id') = ? ORDER BY seq`,
      tableId,
      sessionId,
    )
    .map((row) => ({
      seq: num(row, 'seq'),
      alone: num(row, 'alone') === 1,
      body: JSON.parse(str(row, 'data_json')) as GameBody,
    }));
  if (!entries.some(({ alone, body }) => alone && rollsIn(body.events).some(lacksWinner))) return;
  const log: InitiativeRoll[] = [];
  for (let after = 0, total = 1; after < total;) {
    const page = await ctx.bxapi.get<EventPage>(`/v1/sessions/${encodeURIComponent(sessionId)}/events`, {
      after,
      limit: LOG_PAGE,
      visibility: 'player',
    });
    log.push(...rollsIn(page.events as unknown as GameEvent[]));
    if (page.next_after <= after) break;
    after = page.next_after;
    total = page.total;
  }
  const count = entries.reduce((sum, { body }) => sum + rollsIn(body.events).length, 0);
  let place = log.length - count;
  if (place < 0) return;
  for (const { seq, alone, body } of entries) {
    const isMember = memberTest(Object.keys(body.names?.members ?? {}));
    let changed = false;
    body.events = body.events.map((event) => {
      const [ours] = rollsIn([event]);
      if (ours === undefined) return event;
      const whole = log[place];
      place += 1;
      if (!alone || whole === undefined || !lacksWinner(ours) || !sameRoll(ours, whole)) return event;
      const copy = withWinnerOf(ours, whole, isMember);
      changed ||= copy !== null;
      return copy ?? event;
    });
    if (changed) ctx.db.run('UPDATE feed SET data_json = ? WHERE seq = ?', JSON.stringify(body), seq);
  }
}
