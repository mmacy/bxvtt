/**
 * News for the home page that another page sends in the router state, such as a table that a referee deleted
 * while this user had it open.
 */
export interface HomeNotice {
  title: string;
  detail: string;
}

/**
 * The router state that shows a {@link HomeNotice} on the home page.
 *
 * @param notice - The notice.
 */
export function homeNoticeState(notice: HomeNotice): { homeNotice: HomeNotice } {
  return { homeNotice: notice };
}

/** Reads the notice from a location's state, or `null` when it has none. */
export function readHomeNotice(state: unknown): HomeNotice | null {
  if (typeof state !== 'object' || state === null || !('homeNotice' in state)) return null;
  const notice = state.homeNotice;
  if (typeof notice !== 'object' || notice === null || !('title' in notice) || !('detail' in notice))
    return null;
  const { title, detail } = notice;
  return typeof title === 'string' && typeof detail === 'string' ? { title, detail } : null;
}
