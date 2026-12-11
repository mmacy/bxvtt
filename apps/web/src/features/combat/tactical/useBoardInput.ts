/**
 * What the person does on the board, turned into the commands and picks that the previews offer: hover, click,
 * a second tap, Enter, Space, the menu of every choice, and Escape. It also says what the board highlights and marks,
 * what the keyboard cursor announces beyond the board's own sentence (4.9), and what the pointer tip shows (4.4). It
 * decides no rule: every choice comes from the member's turn preview, and an aimed area's squares and catch come from
 * the area preview.
 */
import type { TacticalTurnPreview } from '@bxvtt/shared/bxapi';
import { memberName } from '@bxvtt/shared/text';
import { useCallback, useMemo, useState } from 'react';
import { useTextContext } from '@/app';
import type { MenuEntry } from '@/ui';
import { actionKey, areaAction, areaSentence, spaceEffect, togglePick, usePickState } from './pick';
import type { BoardClick, BoardContext, BoardCursor, BoardHighlights, BoardHit, Square } from './board';
import { keyOfSquare } from './board/util';
import {
  choiceLabel,
  choicesAt,
  enterSentence,
  noChoiceReason,
  type BodyAt,
  type Choice,
  type Place,
} from './choices';
import { useTacticalCommands } from './hooks';
import { moveHighlights, pathTo } from './model';
import { useTacticalUi } from './state';
import type { Scene } from './usePlayback';
import { useActionCommands, useAreaAnswer } from './useActions';
import { useTurnActions } from './useTurnActions';

/** Where the pointer or a finger is, for the tip. */
export interface Pointer {
  place: Place;
  /** The point on the canvas, in CSS pixels, or `null` for a place the keyboard cursor chose. */
  point: readonly [number, number] | null;
  touch: boolean;
}

function placeOf(hit: BoardHit): Place {
  return { square: hit.square, cell: hit.cell, exitEdge: hit.exitEdge, tokenId: hit.tokenId };
}

function placeKey(place: Place): string | null {
  if (place.tokenId) return place.tokenId;
  const square = place.square ?? place.cell;
  return square ? keyOfSquare(square) : null;
}

/** The menu of choices at a place, as the kit's menu takes it, and where it opens. */
export interface SquareMenuState {
  entries: MenuEntry[];
  at: readonly [number, number];
  close: () => void;
}

export interface BoardInput {
  highlights: BoardHighlights;
  /** The creatures the board marks: those the member can attack, or choose, or that an area would catch. */
  targets: ReadonlySet<string>;
  pointer: Pointer | null;
  /** Every choice at the pointer's place, for the tip. */
  choices: (place: Place) => Choice[];
  /** The area sentence while an area is aimed, for the tip. */
  aiming: string | null;
  /** Whether a pick is waiting, so a click chooses a target or an aim and the tip says no more than what is there. */
  picking: boolean;
  menu: SquareMenuState | null;
  onHover: (hit: BoardHit) => void;
  onClick: (click: BoardClick) => void;
  onContext: (context: BoardContext) => void;
  onChoose: (cursor: BoardCursor) => boolean;
  onCursor: (cursor: BoardCursor | null) => void;
  onCancel: () => void;
  describeCursor: (cursor: BoardCursor) => string | undefined;
}

/** The input of the board for the selected member's turn. `turn` is `undefined` when it isn't theirs to act on. */
export function useBoardInput({
  scene,
  turn,
  selected,
  attackTargets,
}: {
  scene: Scene;
  turn: TacticalTurnPreview | undefined;
  selected: string | null;
  attackTargets: ReadonlySet<string>;
}): BoardInput {
  const ctx = useTextContext();
  const commands = useTacticalCommands();
  const actions = useActionCommands();
  const turnActions = useTurnActions(selected ?? '', turn);
  const setSelected = useTacticalUi((s) => s.setSelected);
  const pick = usePickState((s) => s.pick);
  const aim = usePickState((s) => s.aim);
  const setAim = usePickState((s) => s.setAim);
  const setPicks = usePickState((s) => s.setPicks);
  const setStart = usePickState((s) => s.setStart);
  const cancelPick = usePickState((s) => s.cancelPick);
  const menuState = usePickState((s) => s.menu);
  const openMenu = usePickState((s) => s.openMenu);
  const answer = useAreaAnswer();
  const [pointer, setPointer] = useState<Pointer | null>(null);
  const [cursor, setCursorPlace] = useState<Place | null>(null);
  // A touch needs two taps: the first shows what the second will do.
  const [armed, setArmed] = useState<string | null>(null);

  const partyIds = useMemo(() => new Set(scene.party.map((member) => member.id)), [scene.party]);
  const bodies = useMemo<BodyAt[]>(
    () => scene.view.bodies.map((body) => ({ id: body.id, square: body.square })),
    [scene.view.bodies],
  );
  const name = selected === null ? '' : memberName(selected, ctx);

  const choices = useCallback(
    (place: Place): Choice[] => (turn ? choicesAt(turn, place, bodies, partyIds) : []),
    [turn, bodies, partyIds],
  );

  const sentence = useMemo(
    () => (answer.result ? areaSentence(answer.result, partyIds, ctx) : null),
    [answer.result, partyIds, ctx],
  );

  // What the board shows --------------------------------------------------------------------------------------

  const highlights = useMemo<BoardHighlights>(() => {
    if (pick) {
      if (pick.kind !== 'aim') return {};
      const marked = pick.start ?? aim;
      return { area: answer.result?.squares ?? [], aim: marked };
    }
    if (!turn) return {};
    const moves = moveHighlights(turn);
    const focus = pointer?.place.square ?? cursor?.square ?? null;
    const shown = focus && moves.has(keyOfSquare(focus)) ? focus : null;
    return { moves, ...(shown ? { path: pathTo(turn, shown), hover: shown } : {}) };
  }, [pick, aim, answer.result, turn, pointer, cursor]);

  const targets = useMemo<ReadonlySet<string>>(() => {
    if (!pick) return attackTargets;
    if (pick.kind === 'aim') return new Set(answer.result?.affected ?? []);
    return new Set(pick.candidates);
  }, [pick, attackTargets, answer.result]);

  // Running a choice ------------------------------------------------------------------------------------------

  const run = useCallback(
    (choice: Choice) => {
      if (selected === null || !turn) return;
      switch (choice.kind) {
        case 'move':
          void commands.move(selected, pathTo(turn, choice.option.square));
          break;
        case 'attack':
          turnActions.attack(choice.option);
          break;
        case 'body':
          turnActions.strikeBody(choice.option);
          break;
        case 'exit':
          turnActions.exit(choice.option);
          break;
        case 'give':
          turnActions.give(choice.option, choice.target);
          break;
        case 'wake':
          turnActions.wake(choice.option, choice.target);
          break;
      }
    },
    [selected, turn, commands, turnActions],
  );

  // A pick ----------------------------------------------------------------------------------------------------

  /** The creature a place names for a pick: its figure, or a body on its square. */
  const creatureAt = useCallback(
    (place: Place): string | null => {
      if (place.tokenId) return place.tokenId;
      const body = bodies.find(
        (entry) => place.square && keyOfSquare(entry.square) === keyOfSquare(place.square),
      );
      return body?.id ?? null;
    },
    [bodies],
  );

  /** The square an aim lands on: a square of the field, or for a cone any square, even past the field's edge. */
  const aimSquare = useCallback(
    (place: Place): Square | null => {
      if (pick?.aimKind === 'direction') return place.square ?? place.cell;
      return place.square;
    },
    [pick],
  );

  const commitAim = useCallback(
    (square: Square) => {
      if (!pick || pick.kind !== 'aim') return;
      const action =
        pick.aimKind === 'line' && pick.start
          ? {
              ...pick.base,
              aim: [pick.start[0], pick.start[1]] as [number, number],
              toward: [square[0], square[1]] as [number, number],
            }
          : { ...pick.base, aim: [square[0], square[1]] as [number, number] };
      // The area preview already says the session would refuse this square, and the sentence shows why.
      const asked = actionKey(areaAction(pick, square));
      const known = usePickState.getState().area;
      if (known?.key === asked && known.result && known.result.rejections.length > 0) return;
      void actions.act(action);
    },
    [pick, actions],
  );

  const clickInPick = useCallback(
    (click: BoardClick) => {
      if (!pick) return;
      const place = placeOf(click);
      const creature = creatureAt(place);
      if (pick.kind === 'target') {
        if (creature === null || !pick.candidates.includes(creature)) return;
        const key = placeKey(place);
        if (click.touch && armed !== key) {
          setArmed(key);
          return;
        }
        setArmed(null);
        void actions.act({ ...pick.base, targets: [creature] });
        return;
      }
      if (pick.kind === 'multi') {
        // Enter commits what is chosen, as the Cast button does. A click or a tap chooses or unchooses.
        if (click.keyboard) {
          if (pick.picks.length > 0 && (pick.want === null || pick.picks.length === pick.want))
            void actions.act({ ...pick.base, targets: [...pick.picks] });
          return;
        }
        if (creature !== null) setPicks(togglePick(pick, creature));
        return;
      }
      const square = aimSquare(place);
      if (square === null) return;
      if (click.touch && (armed !== placeKey(place) || aim === null)) {
        setArmed(placeKey(place));
        setAim(square);
        return;
      }
      setArmed(null);
      if (pick.aimKind === 'line' && !pick.start) {
        setStart(square);
        return;
      }
      setAim(square);
      commitAim(square);
    },
    [pick, creatureAt, aimSquare, armed, aim, actions, setPicks, setAim, setStart, commitAim],
  );

  // Pointer and keyboard --------------------------------------------------------------------------------------

  const onHover = useCallback(
    (hit: BoardHit) => {
      const place = placeOf(hit);
      const gone = hit.point === null && place.cell === null && place.tokenId === null;
      setPointer(gone ? null : { place, point: hit.point, touch: false });
      if (pick?.kind === 'aim') {
        const square = aimSquare(place);
        if (square) setAim(square);
      }
    },
    [pick, aimSquare, setAim],
  );

  const onClick = useCallback(
    (click: BoardClick) => {
      const place = placeOf(click);
      openMenu(null);
      if (click.touch) setPointer({ place, point: click.point, touch: true });
      if (pick) {
        clickInPick(click);
        return;
      }
      const picked = click.tokenId !== null && partyIds.has(click.tokenId) ? click.tokenId : null;
      if (picked !== null && picked !== selected) {
        setSelected(picked);
        return;
      }
      if (!turn || selected === null) return;
      // A click takes the first choice that a click may take. Handing an item over and waking go through the menu.
      const first = choices(place).find((choice) => choice.kind !== 'give' && choice.kind !== 'wake');
      if (!first) return;
      const key = placeKey(place);
      if (click.touch && key !== null && armed !== key) {
        setArmed(key);
        return;
      }
      setArmed(null);
      run(first);
    },
    [pick, clickInPick, partyIds, selected, setSelected, turn, choices, armed, run, openMenu],
  );

  const onChoose = useCallback(
    (at: BoardCursor): boolean => {
      if (pick?.kind !== 'multi') return false;
      const creature = creatureAt(placeOf(at));
      if (creature !== null) setPicks(togglePick(pick, creature));
      return true;
    },
    [pick, creatureAt, setPicks],
  );

  const onCursor = useCallback(
    (next: BoardCursor | null) => {
      setCursorPlace(next === null ? null : placeOf(next));
      if (next && pick?.kind === 'aim') {
        const square = aimSquare(placeOf(next));
        if (square) setAim(square);
      }
    },
    [pick, aimSquare, setAim],
  );

  const onCancel = useCallback(() => {
    setArmed(null);
    setPointer(null);
    openMenu(null);
    cancelPick();
  }, [cancelPick, openMenu]);

  const onContext = useCallback(
    (context: BoardContext) => {
      if (pick || !turn || selected === null) return;
      const canvas = useTacticalUi.getState().board?.canvas;
      const box = canvas?.getBoundingClientRect();
      const point = context.point ?? [0, 0];
      openMenu({
        place: placeOf(context),
        at: [(box?.left ?? 0) + point[0], (box?.top ?? 0) + point[1]],
      });
    },
    [pick, turn, selected, openMenu],
  );

  const menu = useMemo<SquareMenuState | null>(() => {
    if (!menuState || !turn) return null;
    const found = choices(menuState.place);
    const entries: MenuEntry[] =
      found.length > 0
        ? found.map((choice) => ({ label: choiceLabel(choice, ctx), onSelect: () => run(choice) }))
        : [
            {
              label: noChoiceReason(turn, menuState.place, name, ctx),
              disabled: true,
            },
          ];
    return {
      entries,
      at: menuState.at,
      close: () => {
        openMenu(null);
        // The menu opened from the board, so the keyboard goes back to it.
        setTimeout(() => useTacticalUi.getState().board?.canvas.focus(), 30);
      },
    };
  }, [menuState, turn, choices, ctx, run, name, openMenu]);

  // The cursor's sentence (4.9) -------------------------------------------------------------------------------

  const describeCursor = useCallback(
    (at: BoardCursor): string | undefined => {
      const place = placeOf(at);
      if (pick) {
        if (pick.kind === 'multi') {
          const creature = creatureAt(place);
          if (creature === null) return undefined;
          const effect = spaceEffect(pick, creature);
          return effect === 'adds'
            ? 'Space chooses it.'
            : effect === 'removes'
              ? 'Space removes it.'
              : undefined;
        }
        if (pick.kind === 'aim') {
          const square = aimSquare(place);
          if (square === null) return undefined;
          const known = usePickState.getState().area;
          const asked = actionKey(areaAction(pick, square));
          if (known?.key === asked && known.result) {
            const said = areaSentence(known.result, partyIds, ctx);
            if (said.refused) return said.text;
            return `Enter casts here. ${said.text}`;
          }
          return 'Enter casts here.';
        }
        return undefined;
      }
      if (!turn || selected === null) return undefined;
      const found = choices(place);
      const first = found.find((choice) => choice.kind !== 'give' && choice.kind !== 'wake');
      const said = enterSentence(first, name, ctx);
      if (said) return said;
      if (first) return undefined;
      const own = scene.view.combatants.find((entry) => entry.id === selected)?.square;
      if (own && place.cell && keyOfSquare(own) === keyOfSquare(place.cell)) return undefined;
      return `Out of ${name}'s reach.`;
    },
    [pick, creatureAt, aimSquare, partyIds, ctx, turn, selected, choices, name, scene.view.combatants],
  );

  const aiming = pick?.kind === 'aim' && pointer?.place.square ? (sentence ? sentence.text : '') : null;

  return {
    highlights,
    targets,
    pointer,
    choices,
    aiming,
    picking: pick !== null,
    menu,
    onHover,
    onClick,
    onContext,
    onChoose,
    onCursor,
    onCancel,
    describeCursor,
  };
}
