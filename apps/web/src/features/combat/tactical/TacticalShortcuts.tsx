/**
 * The keys of a battle on the grid and the announcements for a screen reader that no single control owns. The keys
 * are registered in the group "Battle" while the stage is mounted, which is while the mode is `tactical`. The
 * command keys (Mod+Enter, E, Shift+E, D, Escape) live with their buttons in the action bar.
 */
import { audienceClause, capitalizeFirst, memberName, joinList } from '@bxvtt/shared/text';
import { useEffect, useEffectEvent, useRef } from 'react';
import { useTextContext } from '@/app';
import { centreOnSelected, toggleFollow } from './camera';
import { useUndirectedTurn } from './frameHooks';
import {
  useDeclareCommands,
  useMyCombatants,
  usePhase,
  useShownGame,
  useShownPeople,
  useTacticalSlice,
  useTacticalView,
  useWorkOf,
} from './hooks';
import { attackTargetIds, declarationState, hasSomethingToDeclare, partyOnField } from './model';
import { usePickMember } from './openCard';
import { usePickState } from './pick';
import { nextMember } from './tactics';
import { useTacticalUi } from './state';
import { useWaitingForOthers } from './statusSentence';
import { useBattleShortcut } from '../useBattleShortcut';

const GROUP = 'Battle';

/** The nine number keys, each picking a character by marching order, as a press on the character's row does. */
function SelectKey({ slot, memberId }: { slot: number; memberId: string }) {
  const { pickMember } = usePickMember();
  useBattleShortcut({
    id: `tactical.select.${slot}`,
    keys: String(slot),
    label: 'Select a character by marching order',
    group: GROUP,
    // The help dialog lists the nine keys once.
    unlisted: slot > 1,
    run: () => pickMember(memberId),
  });
  return null;
}

/** Says whose turn it is and when the monsters act, once each. */
function useTurnAnnouncements(): void {
  const view = useTacticalView();
  const mine = useMyCombatants();
  const ctx = useTextContext();
  const announce = useTacticalUi((s) => s.announce);
  const monstersActing = useTacticalUi((s) => s.monstersActing);
  const revision = useShownGame()?.revision ?? null;
  const last = useRef('');
  const acting = view?.acting ?? [];
  const yours = acting.filter((id) => mine.includes(id));
  const text = yours.length === 0 ? '' : `Your turn: ${joinList(yours.map((id) => memberName(id, ctx)))}.`;
  const key = `${view?.round ?? 0}:${view?.round_open ?? false}:${yours.join(',')}:${view?.phase ?? ''}`;
  const phase = view?.phase ?? null;
  const lastPhase = useRef<string | null>(null);
  // Turns that are over already can play one after another, and nobody can take them.
  const { held } = useTacticalSlice();
  useEffect(() => {
    if (held || key === last.current) return;
    last.current = key;
    if (text !== '') announce(text, false, revision);
  }, [held, key, text, revision, announce]);
  // Whom the round waits for, as the action bar says it. The game plays a turn that it takes itself, so nobody waits then.
  const undirected = useUndirectedTurn();
  const waiting = useWaitingForOthers();
  const waitsFor = undirected ? null : waiting;
  const announceWait = useEffectEvent((sentence: string) => announce(sentence, false, revision));
  useEffect(() => {
    if (waitsFor !== null) announceWait(waitsFor);
  }, [waitsFor]);
  // Announced once when the other side starts acting, with the names the context has then.
  const announceActing = useEffectEvent(() =>
    announce(`${capitalizeFirst(audienceClause(ctx, 'are acting', 'is acting'))}.`, false, revision),
  );
  useEffect(() => {
    if (monstersActing) announceActing();
  }, [monstersActing]);
  useEffect(() => {
    if (
      phase !== null &&
      lastPhase.current !== null &&
      phase !== lastPhase.current &&
      view?.side_acting === 'party'
    ) {
      announce(`The party's turn reaches ${phase === 'missiles' ? 'missile fire' : phase}.`);
    }
    lastPhase.current = phase;
  }, [phase, view?.side_acting, announce]);
}

/** Registers the board's keys. Renders nothing. */
export function TacticalShortcuts() {
  const view = useTacticalView();
  const { state, fresh } = useTacticalSlice();
  const mine = useMyCombatants();
  const people = useShownPeople();
  const workOf = useWorkOf();
  const phase = usePhase();
  const ctx = useTextContext();
  const selected = useTacticalUi((s) => s.selected);
  const setSelected = useTacticalUi((s) => s.setSelected);
  const announce = useTacticalUi((s) => s.announce);
  const board = useTacticalUi((s) => s.board);
  const declare = useDeclareCommands();
  useTurnAnnouncements();

  const onField = view ? partyOnField(view) : [];

  useBattleShortcut({
    id: 'tactical.next',
    keys: 'a',
    label: 'Select your next character with something to do',
    group: GROUP,
    enabled: view !== null,
    run: () => {
      if (!view) return;
      const acting = view.acting.filter((id) => mine.includes(id));
      const next = nextMember({ acting, selected, phase, workOf });
      if (next !== null && next !== selected) {
        setSelected(next);
        announce(`${memberName(next, ctx)} selected.`);
      }
    },
  });
  useBattleShortcut({
    id: 'tactical.board',
    keys: 'm',
    label: 'Go to the board',
    group: GROUP,
    enabled: view !== null,
    run: () => board?.canvas.focus(),
  });
  useBattleShortcut({
    id: 'tactical.nothing',
    keys: 'n',
    label: 'Declare nothing',
    group: GROUP,
    enabled: view !== null && !view.round_open,
    run: () => {
      if (!state || !fresh || selected === null || !mine.includes(selected)) return;
      if (declarationState(state.declarations[selected]) !== 'undecided') return;
      // A member with nothing to declare has no button for it, and neither has a deserter or a confused member, so
      // the key does nothing.
      const option = state.options?.members.find((entry) => entry.character_id === selected);
      if (!hasSomethingToDeclare(option) || people.isDeserting(selected) || people.isConfused(selected))
        return;
      void declare.store(selected, {});
    },
  });
  const step = (direction: 1 | -1) => {
    // Another person's member has no targets to step through.
    if (!view || !state || selected === null || !board || !mine.includes(selected)) return;
    const preview = state.turns[selected];
    const pick = usePickState.getState().pick;
    const ids = pick ? (pick.kind === 'aim' ? [] : [...pick.candidates]) : attackTargetIds(preview);
    const squares = ids.flatMap((id) => {
      const found = view.combatants.find((combatant) => combatant.id === id);
      return found ? [found.square] : [];
    });
    if (squares.length === 0) return;
    const cursor = board.cursor;
    const at = cursor
      ? squares.findIndex((square) => square[0] === cursor[0] && square[1] === cursor[1])
      : -1;
    const next = squares[(at + direction + squares.length) % squares.length];
    if (next) {
      board.canvas.focus();
      board.setCursor(next);
    }
  };
  useBattleShortcut({
    id: 'tactical.target.next',
    keys: 't',
    label: 'Next creature to attack or choose',
    group: GROUP,
    enabled: view !== null,
    run: () => step(1),
  });
  useBattleShortcut({
    id: 'tactical.target.previous',
    keys: 'shift+t',
    label: 'Previous creature to attack or choose',
    group: GROUP,
    enabled: view !== null,
    run: () => step(-1),
  });
  useBattleShortcut({
    id: 'tactical.centre',
    keys: 'c',
    label: 'Centre on the selected character',
    group: GROUP,
    enabled: view !== null,
    run: centreOnSelected,
  });
  useBattleShortcut({
    id: 'tactical.follow',
    keys: 'f',
    label: 'Follow the fight',
    group: GROUP,
    enabled: view !== null,
    run: toggleFollow,
  });

  return (
    <>
      {onField.slice(0, 9).map((id, index) => (
        <SelectKey key={id} slot={index + 1} memberId={id} />
      ))}
    </>
  );
}
