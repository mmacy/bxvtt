/**
 * Which card about resting is open over the stage. The bar, the map's menu, and the keys open one, and `Stage` renders it,
 * so they share this small store. It imports no feature, so any feature can open the card.
 */
import { create } from 'zustand';

/** The rest card, or the card of each member's spells and gear, which the rest card opens in town. */
export type RestCardName = 'rest' | 'gear';

export interface RestUiState {
  card: RestCardName | null;
  show: (card: RestCardName) => void;
  close: () => void;
}

export const useRestUi = create<RestUiState>()((set) => ({
  card: null,
  show: (card) => set({ card }),
  close: () => set({ card: null }),
}));
