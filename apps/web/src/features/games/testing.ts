/** Tables for tests, as `GET /api/tables` lists them. */
import type { TableSummary } from '@bxvtt/shared/protocol';
import type { Game } from './games';

/** Someone in a game, whose ID comes from their name. */
export function person(name: string): Game['card']['people'][number] {
  return { user_id: `usr_${name.toLowerCase().padEnd(22, 'x')}`, name, color: '#3fa7d6' };
}

export interface GameOptions {
  id?: string;
  name?: string;
  adventureId?: string;
  phase?: Game['phase'];
  mode?: string;
  result?: 'won' | 'lost' | null;
  missing?: boolean;
  unreadable?: boolean;
  people?: Game['card']['people'];
  party?: Game['card']['party'];
  played?: string | null;
  created?: string;
}

/** A game with no referee, exploring unless the options say otherwise. */
export function gameSummary({
  id = 'tbl_game',
  name = 'The Lantern in the Reeds',
  adventureId = 'adv_reeds',
  phase = 'playing',
  mode = 'exploring',
  result = null,
  missing = false,
  unreadable = false,
  people = [person('Ana')],
  party = [],
  played = '2026-12-01T10:00:00Z',
  created = '2026-11-30T10:00:00Z',
}: GameOptions = {}): Game {
  const started = phase !== 'lobby';
  return {
    id,
    name,
    kind: 'no_referee',
    role: 'player',
    phase,
    member_count: people.length,
    game: started
      ? {
          session_id: 'ses_1',
          adventure_id: adventureId,
          adventure_name: name,
          mode,
          ended: phase === 'finished',
          started_at: created,
          missing,
          unreadable,
          result,
          finished_at: phase === 'finished' ? played : null,
        }
      : null,
    card: {
      adventure_id: adventureId,
      people,
      party,
      place: started ? 'The drowned chapel' : null,
      clock_rounds: started ? 60 : null,
      start_hour: started ? 8 : null,
      last_played_at: played,
    },
    created_at: created,
  };
}

/** A table with a referee, in its lobby. */
export function refereedSummary({ id, role }: { id: string; role: TableSummary['role'] }): TableSummary {
  return {
    id,
    name: 'Thursday at the ferry',
    kind: 'refereed',
    role,
    phase: 'lobby',
    member_count: 2,
    game: null,
    created_at: '2026-12-01T10:00:00Z',
  };
}
