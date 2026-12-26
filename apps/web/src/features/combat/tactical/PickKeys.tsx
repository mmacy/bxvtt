/**
 * The keys and the upkeep of a pick: Escape cancels it, the pick ends when its member is no longer the one shown or no
 * longer acts, or its option is gone from the turn's choices, and the area preview is asked while an area is aimed. It renders nothing.
 */
import { catalogUsage } from '@bxvtt/shared/protocol';
import { useEffect, useRef } from 'react';
import { useSpellDetail } from '@/app';
import { usageOf } from './actions';
import { useMyCombatants, useShownGame, useTacticalSlice, useTacticalView } from './hooks';
import { deadOf, pickSide, pickStartSquare, refreshPick, usePickState } from './pick';
import { useTacticalUi } from './state';
import { useAreaDriver } from './useActions';
import { useBattleShortcut } from '../useBattleShortcut';

const GROUP = 'Battle';

export function PickKeys() {
  const pick = usePickState((s) => s.pick);
  const waiting = usePickState((s) => s.confirmation !== null);
  const cancel = usePickState((s) => s.cancelPick);
  const update = usePickState((s) => s.updatePick);
  const openMenu = usePickState((s) => s.openMenu);
  const selected = useTacticalUi((s) => s.selected);
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  useAreaDriver();

  useBattleShortcut({
    id: 'tactical.cancel',
    keys: 'escape',
    label: 'Cancel a pick',
    group: GROUP,
    unlisted: true,
    enabled: pick !== null && !waiting,
    run: cancel,
  });

  // A pick that begins puts the keyboard on the board, with the cursor where the pick starts, so the arrow keys, Enter,
  // and Escape work at once. A confirmation that came first has focus until it closes and then returns it to the
  // button behind it, so the board takes focus after that.
  const board = useTacticalUi((s) => s.board);
  const combatants = useRef(view?.combatants ?? []);
  const latest = view?.combatants;
  useEffect(() => {
    combatants.current = latest ?? [];
  }, [latest]);
  // A member casts one spell in a round, so its entry loads as their turn is shown, before they choose a target.
  const magic = selected === null ? undefined : state?.turns[selected]?.magic;
  const spellId = pick?.option.spell_id ?? magic?.find((option) => option.spell_id)?.spell_id ?? null;
  const spell = useSpellDetail(spellId).data;
  const playerView = useShownGame()?.view;
  const facts = useRef({ spell, playerView });
  useEffect(() => {
    facts.current = { spell, playerView };
  }, [spell, playerView]);
  const started = pick === null ? null : `${pick.memberId}|${pick.kind}|${pick.name}`;
  useEffect(() => {
    if (started === null || board === null) return;
    let timer = 0;
    let tries = 0;
    let asked = false;
    const take = () => {
      const current = usePickState.getState().pick;
      if (!current || `${current.memberId}|${current.kind}|${current.name}` !== started) return;
      if (document.querySelector('[role="alertdialog"]') && tries < 40) {
        tries += 1;
        asked = true;
        timer = window.setTimeout(take, 30);
        return;
      }
      // The confirmation returns focus a moment after it leaves the page.
      if (asked) {
        asked = false;
        timer = window.setTimeout(take, 30);
        return;
      }
      const chosen = usePickState.getState().aim;
      board.canvas.focus();
      // An aim the person already chose stays where it is.
      if (current.kind === 'aim' && chosen !== null) {
        if (board.cursor) board.setCursor(board.takesCursor(chosen) ? chosen : null);
        return;
      }
      const { option } = current;
      const side = pickSide(
        current,
        usageOf(option, facts.current.playerView),
        catalogUsage(facts.current.spell, option.spell_mode, option.reversed),
      );
      board.setCursor(pickStartSquare(current, combatants.current, side));
    };
    timer = window.setTimeout(take, 60);
    return () => window.clearTimeout(timer);
  }, [started, board]);

  // The pick also ends when someone else takes over the member's orders.
  const mine = useMyCombatants();
  const acting =
    pick !== null && view?.acting.includes(pick.memberId) === true && mine.includes(pick.memberId);
  useEffect(() => {
    if (pick && (pick.memberId !== selected || !acting)) cancel();
  }, [pick, selected, acting, cancel]);
  // The pick came from a turn preview. A newer state can offer fewer creatures, and the pick ends when the option is gone.
  const preview = pick ? state?.turns[pick.memberId] : undefined;
  useEffect(() => {
    if (!pick || state === null) return;
    const fresh = refreshPick(pick, preview, latest ?? [], deadOf(playerView));
    if (fresh === null) cancel();
    else if (fresh !== pick) update(fresh);
  }, [pick, state, preview, latest, playerView, cancel, update]);
  useEffect(() => {
    if (view === null) {
      cancel();
      openMenu(null);
    }
  }, [view, cancel, openMenu]);
  return null;
}
