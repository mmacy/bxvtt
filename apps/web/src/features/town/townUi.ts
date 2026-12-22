/**
 * Which part of the town the table is looking at, and whether the leave dialog is open. `TownStage` renders
 * both, and the square's cards and the town's shortcuts change them, so the components share this small store.
 */
import { create } from 'zustand';

/** The square and the service pages it leads to. */
export type TownSection = 'square' | 'outfitter' | 'temple' | 'treasure' | 'rest' | 'retainers';

export interface TownUiState {
  /** The game that the rest of this state belongs to, or `null` before the town has shown one. */
  sessionId: string | null;
  /** Starts over when the town shows another game, whose `character-0001` is someone else. */
  enterGame: (sessionId: string) => void;
  section: TownSection;
  /** The name of the card that opened the page, or `null` when a shortcut, the palette, or a button did. */
  placeName: string | null;
  /** The index of the card on the square that opened the page, or `null` when no card did. */
  originCard: number | null;
  /**
   * Shows the square or a service page. A card on the square passes its name and index, and every other caller
   * passes `null` for both.
   */
  setSection: (section: TownSection, placeName: string | null, originCard: number | null) => void;
  /** Whether the treasure page was opened to pay the retainers, so its return button leads back to them. */
  sellingToSettle: boolean;
  /** Opens the treasure page from the settle panel. The card that opened the retainers' page is kept for the way back. */
  sellToSettle: () => void;
  /** Goes back from the treasure page to the settle panel. */
  returnToSettle: () => void;
  /** The bonuses filled in on the settle panel, in gold pieces by retainer. Only this viewer has them. */
  settleDraft: Record<string, number>;
  /** Sets one retainer's bonus. Zero removes it. */
  setBonus: (memberId: string, gold: number) => void;
  clearBonuses: () => void;
  /** Whether the "set out" dialog is open. */
  leaveOpen: boolean;
  setLeaveOpen: (open: boolean) => void;
  /** The dungeon whose **Set out** button opened the dialog, or `null` when the dialog picks the first one. */
  leaveDungeonId: string | null;
  setLeaveDungeonId: (dungeonId: string | null) => void;
  /** The member the viewer is shopping for, or `null` until they choose. */
  buyerId: string | null;
  setBuyerId: (memberId: string | null) => void;
  /** Text to start the outfitter's search with, such as when a checklist item sends you shopping. */
  outfitterSearch: string;
  setOutfitterSearch: (search: string) => void;
  /** What each member has in the outfitter's cart: purchase lots by catalog item. */
  carts: Record<string, Record<string, number>>;
  /** Sets how many lots of an item a member's cart holds. Zero removes the line. */
  setLots: (memberId: string, itemId: string, lots: number) => void;
  /** Empties a member's cart. */
  clearCart: (memberId: string) => void;
  /** Copies a member's cart to other members, replacing theirs. */
  copyCart: (fromId: string, toIds: readonly string[]) => void;
  /** What the last rest did, for the rest page to show. */
  restReport: RestReport | null;
  setRestReport: (report: RestReport | null) => void;
  reset: () => void;
}

/** The outcome of a rest: the lines that describe what happened, or the reason it was refused. */
export interface RestReport {
  kind: string;
  /** What changed: the game time that passed and any hit points recovered. */
  changes: string[];
  lines: string[];
  error: string | null;
}

const INITIAL = {
  sessionId: null,
  section: 'square',
  placeName: null,
  originCard: null,
  sellingToSettle: false,
  settleDraft: {},
  leaveOpen: false,
  leaveDungeonId: null,
  buyerId: null,
  outfitterSearch: '',
  restReport: null,
  carts: {},
} as const;

export const useTownUi = create<TownUiState>()((set) => ({
  ...INITIAL,
  enterGame: (sessionId) =>
    set((state) => {
      if (state.sessionId === sessionId) return state;
      return state.sessionId === null ? { sessionId } : { ...INITIAL, sessionId };
    }),
  setSection: (section, placeName, originCard) =>
    set({ section, placeName, originCard, sellingToSettle: false }),
  sellToSettle: () => set({ section: 'treasure', sellingToSettle: true }),
  returnToSettle: () => set({ section: 'retainers', sellingToSettle: false }),
  setBonus: (memberId, gold) =>
    set((state) => {
      const { [memberId]: _removed, ...rest } = state.settleDraft;
      return { settleDraft: gold > 0 ? { ...rest, [memberId]: gold } : rest };
    }),
  clearBonuses: () => set({ settleDraft: {} }),
  setLeaveOpen: (leaveOpen) => set({ leaveOpen }),
  setLeaveDungeonId: (leaveDungeonId) => set({ leaveDungeonId }),
  setBuyerId: (buyerId) => set({ buyerId }),
  setOutfitterSearch: (outfitterSearch) => set({ outfitterSearch }),
  setRestReport: (restReport) => set({ restReport }),
  setLots: (memberId, itemId, lots) =>
    set((state) => {
      const { [itemId]: _removed, ...rest } = state.carts[memberId] ?? {};
      const cart = lots > 0 ? { ...rest, [itemId]: lots } : rest;
      return { carts: { ...state.carts, [memberId]: cart } };
    }),
  clearCart: (memberId) => set((state) => ({ carts: { ...state.carts, [memberId]: {} } })),
  copyCart: (fromId, toIds) =>
    set((state) => {
      const source = state.carts[fromId] ?? {};
      const carts = { ...state.carts };
      for (const id of toIds) carts[id] = { ...source };
      return { carts };
    }),
  reset: () => set({ ...INITIAL }),
}));
