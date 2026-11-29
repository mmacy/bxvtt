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
 * The names of the members in the session that no stored character stands behind, such as a member a referee made
 * from a character's document with the `add_member` command, or a seat of a game that started before the server
 * recorded characters. A roster character with one of these names may be the same character, so the server doesn't
 * add it again.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 */
export function unmatchedSeatNames(db: Database, tableId: string, sessionId: string): Set<string> {
  return new Set(
    readSeatRecords(db, tableId, sessionId)
      .filter((seat) => seat.character_id === null)
      .map((seat) => seat.name),
  );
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
  // A character whose member the referee took out of the party has left the game.
  const staying = new Set(next.map((seat) => seat.character_id));
  for (const seat of current) {
    if (seat.character_id !== null && !staying.has(seat.character_id)) {
      setLeftGame(db, tableId, [seat.character_id], true);
    }
  }
  return true;
}

/**
 * Marks roster entries as having left the game now playing, or clears the mark.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param characterIds - The stored characters of the entries.
 * @param left - Whether the entries left the game.
 */
export function setLeftGame(db: Database, tableId: string, characterIds: string[], left: boolean): void {
  for (const characterId of characterIds) {
    db.run(
      'UPDATE roster SET left_game = ? WHERE table_id = ? AND character_id = ?',
      left ? 1 : 0,
      tableId,
      characterId,
    );
  }
}

/**
 * Clears the mark of every roster entry of a table, when a game starts or ends.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 */
export function clearLeftGame(db: Database, tableId: string): void {
  db.run('UPDATE roster SET left_game = 0 WHERE table_id = ?', tableId);
}

/** The seats of a game and the characters that had left it, as a save records them. */
export interface SeatSnapshot {
  seats: SeatRecord[];
  /** The stored characters whose members a referee had removed from the game. */
  left: string[];
}

/**
 * Records the seats of a session and the characters that left it, for a save.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 * @returns The JSON that goes in `saves.seats_json`.
 */
export function snapshotSeats(db: Database, tableId: string, sessionId: string): string {
  const snapshot: SeatSnapshot = {
    seats: readSeatRecords(db, tableId, sessionId),
    left: db
      .all('SELECT character_id FROM roster WHERE table_id = ? AND left_game = 1', tableId)
      .map((row) => str(row, 'character_id')),
  };
  return JSON.stringify(snapshot);
}

/**
 * Takes a user out of the seats that saves recorded, as leaving a table clears the user's seats of the game. Without
 * it a save would give the seat back to a user who left or was deleted, and would keep their ID.
 *
 * @param db - The database.
 * @param userId - The user ID.
 * @param tableId - The table the user left, or `undefined` for every table, when the user is deleted.
 */
export function clearOwnerFromSaves(db: Database, userId: string, tableId?: string): void {
  const rows =
    tableId === undefined
      ? db.all('SELECT id, seats_json FROM saves WHERE seats_json LIKE ?', `%${userId}%`)
      : db.all(
          'SELECT id, seats_json FROM saves WHERE table_id = ? AND seats_json LIKE ?',
          tableId,
          `%${userId}%`,
        );
  for (const row of rows) {
    const snapshot = parseSnapshot(strOrNull(row, 'seats_json'));
    if (snapshot === null) continue;
    const seats = snapshot.seats.map((seat) => (seat.user_id === userId ? { ...seat, user_id: null } : seat));
    db.run(
      'UPDATE saves SET seats_json = ? WHERE id = ?',
      JSON.stringify({ ...snapshot, seats }),
      str(row, 'id'),
    );
  }
}

/**
 * Reads a save's record of its seats.
 *
 * @param json - `saves.seats_json`, which is `NULL` for a save made before the server recorded seats.
 * @returns The record, or `null` when the save has none or it doesn't read.
 */
function parseSnapshot(json: string | null): SeatSnapshot | null {
  if (json === null) return null;
  try {
    const parsed = JSON.parse(json) as Partial<SeatSnapshot>;
    return Array.isArray(parsed.seats) && Array.isArray(parsed.left)
      ? { seats: parsed.seats, left: parsed.left }
      : null;
  } catch {
    return null;
  }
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
 * Gives a restored session the seats that the save recorded, matched to the session's members by member ID. A save
 * made before the server recorded seats has none, so its members get the seats that its source session has now.
 *
 * A seat keeps its owner only while the owner is still at the table. A character that the referee had removed when
 * the save was made counts as having left the game, and one in the restored party is in it.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param save - The save's session, and its record of the seats (`saves.seats_json`).
 * @param toSessionId - The new session.
 * @param view - The new session's player view.
 */
export function copySeats(
  db: Database,
  tableId: string,
  save: { sessionId: string; seatsJson: string | null },
  toSessionId: string,
  view: PlayerView,
): void {
  const snapshot = parseSnapshot(save.seatsJson);
  const before = new Map(
    (snapshot?.seats ?? readSeatRecords(db, tableId, save.sessionId)).map((seat) => [seat.member_id, seat]),
  );
  const members = new Set(
    db.all('SELECT user_id FROM members WHERE table_id = ?', tableId).map((row) => str(row, 'user_id')),
  );
  const seats = view.party.map((member) => {
    const seat = before.get(member.id);
    const owner = seat?.user_id ?? null;
    return {
      member_id: member.id,
      name: member.name,
      user_id: owner !== null && members.has(owner) ? owner : null,
      character_id: seat?.character_id ?? null,
    };
  });
  writeSeats(db, tableId, toSessionId, seats);
  const inParty = seats.flatMap((seat) => (seat.character_id === null ? [] : [seat.character_id]));
  if (snapshot === null) {
    setLeftGame(db, tableId, inParty, false);
  } else {
    clearLeftGame(db, tableId);
    setLeftGame(
      db,
      tableId,
      snapshot.left.filter((id) => !inParty.includes(id)),
      true,
    );
  }
}

/**
 * Adds the seat of a member that joined the running game, and clears the mark of a character that had left. The
 * member stands at the back of the marching order, and the seat belongs to the character's owner. Call it before
 * {@link reconcileSeats} reads the player view that has the member, which keeps the seat as it is.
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
  if (seat.character_id !== null) setLeftGame(db, tableId, [seat.character_id], false);
}
