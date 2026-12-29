import type { PlayerView, Seat } from '@bxvtt/shared/protocol';
import { orderSeat } from '@bxvtt/shared/protocol';
import type { Database } from '../db';
import { num, str, strOrNull } from '../db';
import { newId, now } from '../ids';

/**
 * A seat with the stored character that became its member. `character_id` is `null` for a member that no stored
 * character stands behind, such as a member whose seat the server couldn't match to the roster.
 *
 * Only a player character has a seat. `player_character` is `false` in the record of a stored character whom a referee
 * made a retainer. The table doesn't see that record. It keeps the stored character in the game, and `user_id` keeps
 * the person who played them, who gets the seat back if the member becomes a player character again.
 *
 * `waits` is `true` in the record of a character who waits in town, outside the party. That record isn't a seat either: it
 * keeps the player and the stored character until the character rejoins the party. A record in a save from before the server
 * recorded it has none.
 *
 * A retainer or a companion has a record with neither a player nor a stored character only in a game from a save that this
 * server has no seats for. The member may be a stored character whom a referee made a retainer, and the record keeps the
 * server from adding that character a second time (see {@link whereabouts}).
 */
export type SeatRecord = Seat & {
  character_id: string | null;
  player_character: boolean;
  waits?: boolean;
};

/**
 * Reads the seats of a session in marching order, with the stored character behind each, and then the records of the
 * characters who wait in town.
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
      player_character: num(row, 'player_character') === 1,
      waits: num(row, 'waits') === 1,
    }));
}

/**
 * Reads the seats of a session in marching order, one for each player character. A retainer or a companion has none,
 * because their orders come from a player character's seat or from the referee (see `orderSeat`). A character who waits in
 * town has none until they rejoin the party (see {@link readWaiting}). A seat doesn't name its stored character, which only
 * the server uses.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 */
export function readSeats(db: Database, tableId: string, sessionId: string): Seat[] {
  return readSeatRecords(db, tableId, sessionId)
    .filter((seat) => seat.player_character && seat.waits !== true)
    .map(({ member_id, name, user_id }) => ({ member_id, name, user_id }));
}

/**
 * Reads who plays each player character who waits in town, in the order in which they left.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 */
export function readWaiting(db: Database, tableId: string, sessionId: string): Seat[] {
  return readSeatRecords(db, tableId, sessionId)
    .filter((seat) => seat.player_character && seat.waits === true)
    .map(({ member_id, name, user_id }) => ({ member_id, name, user_id }));
}

/**
 * Where a stored character is in the session now: in the `party`, `waiting` in town, or `null` for neither. A dead member
 * is in the party until someone removes them, and so is a character whom a referee made a retainer.
 *
 * A record that no stored character stands behind may be the same character when it has the same name, so it counts, and the
 * server doesn't add the character again. A referee can make such a member from a character's document with the `add_member`
 * command, and a game that started before the server recorded characters has only such seats.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 * @param character - The stored character.
 */
export function whereabouts(
  db: Database,
  tableId: string,
  sessionId: string,
  character: { id: string; name: string },
): 'party' | 'waiting' | null {
  const found = readSeatRecords(db, tableId, sessionId).filter((seat) =>
    seat.character_id === null ? seat.name === character.name : seat.character_id === character.id,
  );
  if (found.length === 0) return null;
  return found.every((seat) => seat.waits === true) ? 'waiting' : 'party';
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
  db.transaction(() => replaceSeats(db, tableId, sessionId, seats));
}

/** Replace a session's seats within the transaction that installs the game. */
export function replaceSeats(db: Database, tableId: string, sessionId: string, seats: SeatRecord[]) {
  db.run('DELETE FROM seats WHERE table_id = ? AND session_id = ?', tableId, sessionId);
  seats.forEach((seat, position) => {
    db.run(
      'INSERT INTO seats (table_id, session_id, member_id, user_id, name, position, character_id, player_character, waits) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      tableId,
      sessionId,
      seat.member_id,
      seat.user_id,
      seat.name,
      position,
      seat.character_id,
      seat.player_character ? 1 : 0,
      seat.waits === true ? 1 : 0,
    );
  });
}

/**
 * Builds the seat records of the party in a player view, and of the characters who wait in town, from the ones on record.
 *
 * - A player character keeps their seat. One with no record gets an empty seat, or the seat of the person that
 *   `heirOf` names.
 * - A retainer or a companion gets no record, except a stored character whom a referee made a retainer, whose record
 *   stays without a seat, and except in a game whose members the server doesn't know (`unknown`).
 * - A character who waits in town keeps their record, which is a seat again once they rejoin the party. A retainer who comes
 *   back as a player character gets a seat that nobody is in.
 *
 * @param view - The player view.
 * @param records - The seat records on record, by member ID.
 * @param heirOf - Who gets the seat of a member who has just become a player character, such as a promoted retainer.
 * @param unknown - Whether the game comes from a save that the server has no seats for, so that any member may be a stored
 *   character.
 */
function seatRecords(
  view: PlayerView,
  records: ReadonlyMap<string, SeatRecord>,
  heirOf: (memberId: string) => string | null = () => null,
  unknown = false,
): SeatRecord[] {
  const recordsOf = (
    members: readonly Pick<PlayerView['away'][number], 'id' | 'name' | 'kind'>[],
    waits: boolean,
  ): SeatRecord[] =>
    members.flatMap((member) => {
      const record = records.get(member.id);
      const playerCharacter = member.kind === 'player_character';
      const known = record !== undefined && (record.character_id !== null || !record.player_character);
      if (!playerCharacter && !known && !unknown) return [];
      // A retainer who became a player character while in the party goes back to who played them, or to the employer's
      // player. One who waited and lost the employer comes back with nobody in the seat.
      const becomes = playerCharacter && record?.player_character === false;
      const player = (): string | null => {
        if (record === undefined) return heirOf(member.id);
        if (becomes && record.waits === true) return null;
        return becomes && record.character_id === null ? heirOf(member.id) : record.user_id;
      };
      return [
        {
          member_id: member.id,
          name: member.name,
          user_id: player(),
          character_id: record?.character_id ?? null,
          player_character: playerCharacter,
          waits,
        },
      ];
    });
  return [...recordsOf(view.party, false), ...recordsOf(view.away, true)];
}

/**
 * Makes the seats match the party in a player view: a new player character gets a seat, a member who left the party
 * loses theirs, and each seat takes the member's current name and place in the marching order. A hired retainer or a
 * companion gets no seat. The server still knows who played a character who waits in town, and their stored character stays
 * in the game.
 *
 * A retainer or a companion who becomes a player character, by a promotion or a referee's ruling, gets a seat that
 * belongs to the person who gave their orders, as the player view before the change states: for a promoted retainer,
 * the person in the dead employer's seat. A stored character who was a retainer for a while gets their old seat back.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param sessionId - The session ID.
 * @param view - The player view.
 * @param before - The player view before the command that led to `view`, or `undefined` when the server just loaded
 *   the game.
 * @returns Whether any seat changed.
 */
export function reconcileSeats(
  db: Database,
  tableId: string,
  sessionId: string,
  view: PlayerView,
  before?: PlayerView,
): boolean {
  const current = readSeatRecords(db, tableId, sessionId);
  const byMember = new Map(current.map((seat) => [seat.member_id, seat]));
  const next = seatRecords(view, byMember, (memberId) => {
    // The employer of a retainer whose orders the referee took keeps the claim that `orderSeat` leaves out.
    const employer = before?.party.find((member) => member.id === memberId)?.retainer?.employer_id;
    const seat = (before === undefined ? null : orderSeat(before, memberId)) ?? employer;
    return seat === undefined || seat === null ? null : (byMember.get(seat)?.user_id ?? null);
  });
  const same =
    next.length === current.length &&
    next.every(
      (seat, index) =>
        seat.member_id === current[index]?.member_id &&
        seat.name === current[index]?.name &&
        seat.user_id === current[index]?.user_id &&
        seat.player_character === current[index]?.player_character &&
        seat.waits === current[index]?.waits,
    );
  if (same) return false;
  writeSeats(db, tableId, sessionId, next);
  // A character who left the party and doesn't wait in town has left the game.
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
  /** The party in the player view, including members without seats. */
  party?: string[];
  /** The records of the party, and of the characters who waited in town. */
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
 * @param party - The names of the members on this visit.
 * @returns The JSON that goes in `saves.seats_json`.
 */
export function snapshotSeats(db: Database, tableId: string, sessionId: string, party?: string[]): string {
  const snapshot: SeatSnapshot = {
    party,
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
  rewriteSavedSeats(db, userId, tableId, (seat) =>
    seat.user_id === userId ? { ...seat, user_id: null } : seat,
  );
}

/**
 * Gives a user's seats in a table's saves to another user, when the user's place in the game moves.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param fromId - The user who has the seats.
 * @param toId - The user who gets them.
 */
export function moveOwnerInSaves(db: Database, tableId: string, fromId: string, toId: string): void {
  rewriteSavedSeats(db, fromId, tableId, (seat) =>
    seat.user_id === fromId ? { ...seat, user_id: toId } : seat,
  );
}

/**
 * Changes the seats that saves recorded.
 *
 * @param db - The database.
 * @param mentions - Text that a save's record has when it needs the change, such as a user ID.
 * @param tableId - The table, or `undefined` for every table.
 * @param change - Changes one seat.
 * @param since - Change only the saves made at this time or later.
 */
function rewriteSavedSeats(
  db: Database,
  mentions: string,
  tableId: string | undefined,
  change: (seat: SeatRecord) => SeatRecord,
  since = '',
): void {
  const rows =
    tableId === undefined
      ? db.all(
          'SELECT id, seats_json FROM saves WHERE created_at >= ? AND instr(seats_json, ?) > 0',
          since,
          mentions,
        )
      : db.all(
          'SELECT id, seats_json FROM saves WHERE table_id = ? AND created_at >= ? AND instr(seats_json, ?) > 0',
          tableId,
          since,
          mentions,
        );
  for (const row of rows) {
    const snapshot = parseSnapshot(strOrNull(row, 'seats_json'));
    if (snapshot === null) continue;
    const seats = snapshot.seats.map(change);
    db.run(
      'UPDATE saves SET seats_json = ? WHERE id = ?',
      JSON.stringify({ ...snapshot, seats }),
      str(row, 'id'),
    );
  }
}

/** A character that a person plays: the member it is in the game, or `null` before the start, and the stored character. */
export interface PlayedCharacter {
  member_id: string | null;
  /** The stored character, or `null` for a member that none stands behind, such as a promoted retainer. */
  character_id: string | null;
  name: string;
}

/**
 * The characters a person plays in a game: those in their seats, those who wait in town, and those that the roster lists
 * under them.
 *
 * @param db - The database.
 * @param tableId - The game's table ID.
 * @param sessionId - The session ID, or `null` before the start.
 * @param userId - The person.
 */
export function playedBy(
  db: Database,
  tableId: string,
  sessionId: string | null,
  userId: string,
): PlayedCharacter[] {
  const records = sessionId === null ? [] : readSeatRecords(db, tableId, sessionId);
  const seated = records.filter((seat) => seat.user_id === userId);
  const inGame = new Set(records.map((seat) => seat.character_id));
  // The record says who plays a character in the game, so an entry counts only for a character that isn't in it.
  const listed = db
    .all(
      `SELECT r.character_id, c.name FROM roster r JOIN characters c ON c.id = r.character_id
        WHERE r.table_id = ? AND r.owner_user_id = ?`,
      tableId,
      userId,
    )
    .filter((row) => !inGame.has(str(row, 'character_id')));
  return [
    ...seated.map(({ member_id, character_id, name }) => ({ member_id, character_id, name })),
    ...listed.map((row) => ({
      member_id: null,
      character_id: str(row, 'character_id'),
      name: str(row, 'name'),
    })),
  ];
}

/**
 * Gives characters of a game to a person, whoever plays them now: their seats, their roster entries, and their seats in
 * the saves made since a time.
 *
 * @param db - The database.
 * @param tableId - The game's table ID.
 * @param sessionId - The session ID, or `null` before the start.
 * @param characters - The characters.
 * @param userId - The person.
 * @param since - The time. An older save keeps who played then.
 */
export function givePlayedCharacters(
  db: Database,
  tableId: string,
  sessionId: string | null,
  characters: readonly PlayedCharacter[],
  userId: string,
  since: string,
): void {
  const theirs = (seat: SeatRecord) =>
    characters.some((each) =>
      seat.character_id === null
        ? each.character_id === null && each.member_id === seat.member_id && each.name === seat.name
        : each.character_id === seat.character_id,
    );
  const give = (seat: SeatRecord) => (theirs(seat) ? { ...seat, user_id: userId } : seat);
  if (sessionId !== null) {
    for (const seat of readSeatRecords(db, tableId, sessionId).filter(theirs)) {
      db.run(
        'UPDATE seats SET user_id = ? WHERE table_id = ? AND session_id = ? AND member_id = ?',
        userId,
        tableId,
        sessionId,
        seat.member_id,
      );
    }
  }
  for (const { character_id } of characters) {
    if (character_id === null) continue;
    db.run(
      'UPDATE roster SET owner_user_id = ? WHERE table_id = ? AND character_id = ?',
      userId,
      tableId,
      character_id,
    );
    // A ready-made character whose maker left the game has no owner who could put it back on the roster.
    db.run(
      `UPDATE characters SET owner_user_id = ? WHERE id = ? AND table_id = ? AND NOT EXISTS
        (SELECT 1 FROM members m WHERE m.table_id = characters.table_id AND m.user_id = characters.owner_user_id)`,
      userId,
      character_id,
      tableId,
    );
  }
  rewriteSavedSeats(db, '', tableId, give, since);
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
      ? { seats: parsed.seats, left: parsed.left, party: parsed.party }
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
        player_character: true,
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
      player_character: true,
    };
  });
  return { seats, matchedByOrder };
}

/**
 * Gives a restored session the seats that the save recorded, matched to the session's members by member ID. A save
 * made before the server recorded seats has none, so its members get the seats that its source session has now. The
 * restored party says who is a player character: a retainer who was promoted after the save is a retainer again and has
 * no seat.
 *
 * A seat keeps its owner only while the owner is still at the table. A character that the referee had removed when
 * the save was made counts as having left the game, and one in the restored party is in it. A character who waited in town
 * then waits there again, with the same player.
 *
 * @param db - The database.
 * @param tableId - The table ID.
 * @param save - The save's session, and its record of the seats (`saves.seats_json`).
 * @param toSessionId - The new session.
 * @param inTransaction - Whether the caller commits the seats with the game.
 * @param view - The new session's player view.
 * @returns The new session's seat records, the characters who wait in town included.
 */
export function copySeats(
  db: Database,
  tableId: string,
  save: { sessionId: string; seatsJson: string | null },
  toSessionId: string,
  view: PlayerView,
  inTransaction = false,
): SeatRecord[] {
  const snapshot = parseSnapshot(save.seatsJson);
  const members = new Set(
    db.all('SELECT user_id FROM members WHERE table_id = ?', tableId).map((row) => str(row, 'user_id')),
  );
  const before = new Map(
    (snapshot?.seats ?? readSeatRecords(db, tableId, save.sessionId)).map((seat) => [
      seat.member_id,
      { ...seat, user_id: seat.user_id !== null && members.has(seat.user_id) ? seat.user_id : null },
    ]),
  );
  const seats = seatRecords(view, before, undefined, snapshot === null && before.size === 0);
  if (inTransaction) replaceSeats(db, tableId, toSessionId, seats);
  else writeSeats(db, tableId, toSessionId, seats);
  const inGame = seats.flatMap((seat) => (seat.character_id === null ? [] : [seat.character_id]));
  if (snapshot === null) {
    setLeftGame(db, tableId, inGame, false);
  } else {
    clearLeftGame(db, tableId);
    setLeftGame(
      db,
      tableId,
      snapshot.left.filter((id) => !inGame.includes(id)),
      true,
    );
  }
  return seats;
}

/**
 * The person that a character `c` goes back to in a game: its owner, or whoever has the owner's place in the game now. The
 * SQL has one parameter, the game's table ID.
 */
const MAKER = `coalesce(
  (SELECT p.holder_user_id FROM moved_places p WHERE p.table_id = ? AND p.user_id = c.owner_user_id),
  c.owner_user_id)`;

/**
 * Makes the roster of a game with no referee agree with the seats of a restored session. Call it after
 * {@link copySeats}, which marks the characters that had left the game.
 *
 * - The person in a character's seat is its player on the roster too, and so is the player of one who waits in town. A character whose seat is empty goes back to the
 *   person who made it, or who has their place in the game now, so that the roster doesn't name someone who took it after the
 *   save.
 * - A character in the game that lost its roster entry after the save gets one again, while the server still has it.
 * - A ready-made character that joined after the save never did in the restored game, so it leaves the roster.
 * - A person's own character that joined after the save waits on the roster again. It goes back to the person who made
 *   it, or who has their place in the game now, and who alone can bring it into the party.
 *
 * @param db - The database.
 * @param tableId - The game's table ID.
 * @param seats - The restored session's seat records.
 * @returns The ready-made characters that left the roster.
 */
export function rosterFollowsSeats(
  db: Database,
  tableId: string,
  seats: readonly SeatRecord[],
  inTransaction = false,
): string[] {
  const update = () => {
    const inParty = JSON.stringify(seats.map((seat) => seat.character_id));
    const gone = db
      .all(
        `DELETE FROM roster WHERE table_id = ? AND left_game = 0
           AND character_id NOT IN (SELECT value FROM json_each(?) WHERE value IS NOT NULL)
           AND character_id IN (SELECT id FROM characters WHERE table_id = roster.table_id)
         RETURNING character_id`,
        tableId,
        inParty,
      )
      .map((row) => str(row, 'character_id'));
    db.run(
      `UPDATE roster SET owner_user_id = m.user_id
         FROM characters c, members m
        WHERE m.user_id = ${MAKER} AND roster.table_id = ? AND m.table_id = roster.table_id AND c.id = roster.character_id
          AND roster.left_game = 0
          AND roster.character_id NOT IN (SELECT value FROM json_each(?) WHERE value IS NOT NULL)`,
      tableId,
      tableId,
      inParty,
    );
    for (const seat of seats) {
      if (seat.character_id === null) continue;
      db.run(
        `UPDATE roster SET owner_user_id =
             coalesce(?, (SELECT ${MAKER} FROM characters c WHERE c.id = roster.character_id), owner_user_id)
          WHERE table_id = ? AND character_id = ?`,
        seat.user_id,
        tableId,
        tableId,
        seat.character_id,
      );
      db.run(
        `INSERT INTO roster (id, table_id, character_id, owner_user_id, position, added_at)
         SELECT ?, ?, c.id, coalesce(?, ${MAKER}),
             (SELECT coalesce(max(position), -1) + 1 FROM roster WHERE table_id = ?), ?
           FROM characters c
          WHERE c.id = ? AND NOT EXISTS (SELECT 1 FROM roster WHERE table_id = ? AND character_id = c.id)`,
        newId('ros'),
        tableId,
        seat.user_id,
        tableId,
        tableId,
        now(),
        seat.character_id,
        tableId,
      );
    }
    return gone;
  };
  return inTransaction ? update() : db.transaction(update);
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
