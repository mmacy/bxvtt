import type { PlayerView, Seat } from '@bxvtt/shared/protocol';
import type { Database } from '../db';
import { str, strOrNull } from '../db';

/**
 * A seat with the stored character that became its member. `character_id` is `null` for a member that no stored
 * character stands behind, such as a member whose seat the server couldn't match to the roster.
 */
export type SeatRecord = Seat & { character_id: string | null };

/**
 * Reads the seats of a session in marching order, with the stored character behind each.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 */
export function readSeatRecords(db: Database, tableId: string, sessionId: string): SeatRecord[] {
  return db
    .all(
      'SELECT * FROM seats WHERE table_id = ? AND session_id = ? ORDER BY position, member_id',
      tableId,
      sessionId,
    )
    .map((row) => ({
      member_id: str(row, 'member_id'),
      name: str(row, 'name'),
      user_id: strOrNull(row, 'user_id'),
      character_id: strOrNull(row, 'character_id'),
    }));
}

/**
 * Reads the seats of a session in marching order. A seat doesn't name its stored character, which only the
 * server uses.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 */
export function readSeats(db: Database, tableId: string, sessionId: string): Seat[] {
  return readSeatRecords(db, tableId, sessionId).map(({ member_id, name, user_id }) => ({
    member_id,
    name,
    user_id,
  }));
}

/**
 * The stored characters that are in the session now: one for each seat that has a character, dead members
 * included, because a dead member stays in the party until a referee removes them.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 */
export function seatedCharacterIds(db: Database, tableId: string, sessionId: string): Set<string> {
  const ids = new Set<string>();
  for (const seat of readSeatRecords(db, tableId, sessionId)) {
    if (seat.character_id !== null) ids.add(seat.character_id);
  }
  return ids;
}

/**
 * Writes the seats of a new session.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 * @param seats - The seats in marching order.
 */
export function writeSeats(db: Database, tableId: string, sessionId: string, seats: SeatRecord[]): void {
  db.transaction(() => {
    db.run('DELETE FROM seats WHERE table_id = ? AND session_id = ?', tableId, sessionId);
    seats.forEach((seat, position) => {
      db.run(
        'INSERT INTO seats (table_id, session_id, member_id, user_id, name, position, character_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        tableId,
        sessionId,
        seat.member_id,
        seat.user_id,
        seat.name,
        position,
        seat.character_id,
      );
    });
  });
}

/**
 * Makes the seats match the party in a player view: a new member gets an empty seat, a member who left the
 * party loses theirs, and each seat takes the member's current name and place in the marching order.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 * @param view - The player view.
 * @returns Whether any seat changed.
 */
export function reconcileSeats(db: Database, tableId: string, sessionId: string, view: PlayerView): boolean {
  const current = readSeatRecords(db, tableId, sessionId);
  const byMember = new Map(current.map((seat) => [seat.member_id, seat]));
  const next: SeatRecord[] = view.party.map((member) => ({
    member_id: member.id,
    name: member.name,
    user_id: byMember.get(member.id)?.user_id ?? null,
    character_id: byMember.get(member.id)?.character_id ?? null,
  }));
  const same =
    next.length === current.length &&
    next.every(
      (seat, index) =>
        seat.member_id === current[index]?.member_id &&
        seat.name === current[index]?.name &&
        seat.user_id === current[index]?.user_id,
    );
  if (same) return false;
  writeSeats(db, tableId, sessionId, next);
  return true;
}

/**
 * Builds the seats of a new game from the roster and the session's first player view. bxapi numbers the members
 * in marching order, so `character-0001` should be the first roster entry. The function checks each member's
 * name against the roster entry at the same place, and falls back to matching names when the order differs.
 *
 * @param roster - The roster entries in marching order: the stored character, its name, and its owner.
 * @param view - The session's first player view.
 * @returns The seats, and whether the order matched the roster.
 */
export function seatsFromRoster(
  roster: { character_id: string; name: string; owner_user_id: string }[],
  view: PlayerView,
): { seats: SeatRecord[]; matchedByOrder: boolean } {
  const matchedByOrder =
    roster.length === view.party.length &&
    view.party.every((member, index) => member.name === roster[index]?.name);
  if (matchedByOrder) {
    return {
      seats: view.party.map((member, index) => ({
        member_id: member.id,
        name: member.name,
        user_id: roster[index]?.owner_user_id ?? null,
        character_id: roster[index]?.character_id ?? null,
      })),
      matchedByOrder,
    };
  }
  const unused = [...roster];
  const seats = view.party.map((member) => {
    const index = unused.findIndex((entry) => entry.name === member.name);
    const entry = index >= 0 ? unused.splice(index, 1)[0] : undefined;
    return {
      member_id: member.id,
      name: member.name,
      user_id: entry?.owner_user_id ?? null,
      character_id: entry?.character_id ?? null,
    };
  });
  return { seats, matchedByOrder };
}

/**
 * Copies the seat owners of one session to another by member ID, for a restored save.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param fromSessionId - The session the save came from.
 * @param toSessionId - The new session.
 * @param view - The new session's player view.
 */
export function copySeats(
  db: Database,
  tableId: string,
  fromSessionId: string,
  toSessionId: string,
  view: PlayerView,
): void {
  const before = new Map(readSeatRecords(db, tableId, fromSessionId).map((seat) => [seat.member_id, seat]));
  const members = new Set(
    db.all('SELECT user_id FROM members WHERE table_id = ?', tableId).map((row) => str(row, 'user_id')),
  );
  writeSeats(
    db,
    tableId,
    toSessionId,
    view.party.map((member) => {
      const seat = before.get(member.id);
      const owner = seat?.user_id ?? null;
      return {
        member_id: member.id,
        name: member.name,
        user_id: owner !== null && members.has(owner) ? owner : null,
        character_id: seat?.character_id ?? null,
      };
    }),
  );
}

/**
 * Adds the seat of a member that joined the running game. The member stands at the back of the marching order, and
 * the seat belongs to the character's owner. Call it before {@link reconcileSeats} reads the player view that has the
 * member, which keeps the seat as it is.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 * @param seat - The new member's seat and the stored character behind it.
 */
export function appendSeat(db: Database, tableId: string, sessionId: string, seat: SeatRecord): void {
  const current = readSeatRecords(db, tableId, sessionId).filter(
    (candidate) => candidate.member_id !== seat.member_id,
  );
  writeSeats(db, tableId, sessionId, [...current, seat]);
}
