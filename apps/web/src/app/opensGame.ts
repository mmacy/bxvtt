import { useLocation } from 'react-router-dom';

/**
 * The state of a link to a game with no referee. The table page has its words before the server says what kind of table it
 * is.
 */
export const OPENS_GAME = { opens: 'no_referee' } as const;

/** Whether the person came to this page by a link to a game with no referee, made with {@link OPENS_GAME}. */
export function useOpensGame(): boolean {
  const state: unknown = useLocation().state;
  return typeof state === 'object' && state !== null && 'opens' in state && state.opens === OPENS_GAME.opens;
}
