import type { PromoteSessionRequest } from '@bxvtt/shared/bxapi';
import type { Context } from '../context';
import type { LiveGame } from '../game/service';

export function conversionGame(ctx: Context, live: LiveGame) {
  const note = ctx.tables.game(live.tableId)?.record.conversion;
  const current = note?.session === live.sessionId ? note : undefined;
  return {
    map: current?.map !== undefined ? current.map : (live.source?.map ?? null),
    refused:
      !!current?.refusal ||
      !!live.source?.campaign ||
      !!ctx.db.get(
        'SELECT 1 FROM table_sessions WHERE session_id=? AND campaign_id IS NOT NULL',
        live.sessionId,
      ),
  };
}

/** The offer and the act use the same choice, even after a refusal at the same revision. */
export function conversionRequest(
  game: ReturnType<typeof conversionGame>,
  destination: { map: string | null; bxapiId: string | null },
  number = 1,
): Omit<PromoteSessionRequest, 'name'> {
  if (!game.refused && game.map === destination.map) return { keep: 'adventure', key: 'a' + number };
  return destination.map ? { keep: 'party', map_adventure_id: destination.bxapiId } : { keep: 'party' };
}
