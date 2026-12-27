/**
 * What happens when a person picks a member by row, figure, or number key. While a member whom they command acts, the panel,
 * the keys, and the board stay with that member, and the card of anyone who can't take their orders now opens under its
 * row in the Party list. Otherwise the member they pick is the selected one, whose card has the panel.
 */
import { useCallback, useLayoutEffect, useRef } from 'react';
import { useFriendOrders } from './friendOrders';
import { useIndividualInitiative, useMyCombatants, useTacticalView } from './hooks';
import { useTacticalUi } from './state';

export interface PickMember {
  /** Whether picking the member opens or closes a card under their row, and doesn't select them. */
  opensCard: (id: string) => boolean;
  pickMember: (id: string) => void;
}

/** Picks a member of the party, as a press on their row or their figure does. */
export function usePickMember(): PickMember {
  const view = useTacticalView();
  const mine = useMyCombatants();
  const { mayTake, mayTakeBack } = useFriendOrders();
  const selected = useTacticalUi((s) => s.selected);
  const setSelected = useTacticalUi((s) => s.setSelected);
  const toggleCard = useTacticalUi((s) => s.toggleCard);
  const opensCard = useCallback(
    (id: string) => {
      if (view === null || !view.round_open || id === selected) return false;
      if (!view.acting.some((one) => mine.includes(one))) return false;
      return !(view.acting.includes(id) && (mine.includes(id) || mayTake(id) || mayTakeBack(id)));
    },
    [view, mine, mayTake, mayTakeBack, selected],
  );
  const pickMember = useCallback(
    (id: string) => {
      if (opensCard(id)) toggleCard(id);
      else setSelected(id);
    },
    [opensCard, toggleCard, setSelected],
  );
  return { opensCard, pickMember };
}

/**
 * Closes the open card when a turn or a round starts or ends, when nobody whom the person commands acts, and when its
 * member can take their orders or leaves the battle. A phase of the side's turn isn't a new turn. The card of a member who
 * left before it opened stays.
 */
export function useCloseCard(): void {
  const view = useTacticalView();
  const individual = useIndividualInitiative();
  const card = useTacticalUi((s) => s.card);
  const closeCard = useTacticalUi((s) => s.closeCard);
  const { opensCard } = usePickMember();
  const turn = [view?.round, view?.round_open, individual ? view?.acting.join('+') : ''].join(':');
  // Before the browser paints, so the card is never on screen beside the next member's turn.
  useLayoutEffect(() => closeCard, [turn, closeCard]);
  const opens = card !== null && opensCard(card);
  const left = card !== null && view?.left.includes(card) === true;
  const before = useRef({ card, left });
  useLayoutEffect(() => {
    const leaves = left && before.current.card === card && !before.current.left;
    before.current = { card, left };
    if (card !== null && (!opens || leaves)) closeCard();
  }, [card, left, opens, closeCard]);
}
