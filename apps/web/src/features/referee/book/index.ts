/**
 * The adventure module: the referee's reading view of an adventure's text. Both screens load it on demand, so the
 * lobby and the play screen carry only this light entry, and a player's browser never loads the module itself.
 */
import { lazyPart } from '@/app';

/** The module on the play screen. Mount it only for a referee with the lens on. */
export const PlayAdventureBook = lazyPart(() => import('./PlayBook').then((module) => module.default));
/** The module in the lobby. Mount it only for a referee. */
export const LobbyAdventureBook = lazyPart(() => import('./LobbyBook').then((module) => module.default));
export { adventureHasBook, listingHasBook } from './offered';
export { ADVENTURE_MODULE_ICON } from './icon';
export { BookSlot } from './host';
export { usePlayPane, useShowMap, type PlayPane } from './pane';
