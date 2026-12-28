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
import { pressOn, type MenuEntry, type PointerPress } from '@/ui';
import {
  aimEnter,
  areaAnswer,
  areaSentence,
  pickCursor,
  reachSentence,
  spaceEffect,
  targetEnterSentence,
  togglePick,
  usePickState,
} from './pick';
import type { BoardClick, BoardContext, BoardCursor, BoardHighlights, BoardHit, Square } from './board';
import { keyOfSquare } from './board/util';
import {
  bodiesAt,
  choicesAt,
  clickChoice,
  enterChoice,
  enterSentence,
  menuChoices,
  noChoiceReason,
  type BodyAt,
  type Choice,
  type Place,
} from './choices';
import { ENDS_THE_TURN } from './actions';
import { useShownGame, useTacticalCommands } from './hooks';
import { usePickMember } from './openCard';
import { exitEnds } from './tactics';
import { moveHighlights, pathTo, sheetItemOrder } from './model';
import { useCombatUi } from '../state';
import { useTacticalUi } from './state';
import { useTurnKeys } from './turnControls';
import { actingSheet, type Scene } from './usePlayback';
import { useAreaAnswer, useAreaRevision, usePickCommit } from './useActions';
import { useTurnActions } from './useTurnActions';

/** Where the pointer or a finger is, for the tip. */
export interface Pointer {
  place: Place;
  /** The point on the canvas, in CSS pixels, or `null` for a place the board couldn't place on screen. */
  point: readonly [number, number] | null;
  touch: boolean;
  /** Whether the keyboard cursor is the one that stands here, so the tip follows the keys as it follows the mouse. */
  fromCursor?: true;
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
  press: PointerPress | null;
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
  /** The creature under the pointer that a pick would take: the figure, or a body under it. It's `null` with no pick. */
  target: string | null;
  /** Whom else a spell or an item can reach from the creature under the pointer, for the tip. */
  reach: string | null;
  /** What {@link BoardInput.describeCursor} reads: whose turn it is, the turn's and the pick's choices, and what the preview said last. */
  previewed: unknown;
  /** Whether a pick is waiting, so a click chooses a target or an aim and the tip says no more than what is there. */
  picking: boolean;
  menu: SquareMenuState | null;
  onHover: (hit: BoardHit) => void;
  onClick: (click: BoardClick) => void;
  onContext: (context: BoardContext) => void;
  onChoose: (cursor: BoardCursor) => boolean;
  onEnter: () => boolean;
  onCursor: (cursor: BoardCursor | null) => void;
  cursorStart: () => Square | null | undefined;
  onCancel: () => void;
  leavesEscape: () => boolean;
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
  const { send, commit } = usePickCommit();
  const revision = useAreaRevision();
  const turnActions = useTurnActions(selected ?? '', turn);
  const { pickMember } = usePickMember();
  const previewSquare = useTacticalUi((s) => s.previewSquare);
  const pick = usePickState((s) => s.pick);
  const aim = usePickState((s) => s.aim);
  const at = usePickState((s) => s.at);
  const setAim = usePickState((s) => s.setAim);
  const setAt = usePickState((s) => s.setAt);
  const setPicks = usePickState((s) => s.setPicks);
  const setStart = usePickState((s) => s.setStart);
  const cancelPick = usePickState((s) => s.cancelPick);
  const menuState = usePickState((s) => s.menu);
  const openMenu = usePickState((s) => s.openMenu);
  const answer = useAreaAnswer();
  const [pointer, setPointer] = useState<Pointer | null>(null);
  // A touch needs two taps: the first shows what the second will do.
  const [armed, setArmed] = useState<string | null>(null);
  // The first tap is for one character's turn and one spell or item, so another of either needs a first tap of its own.
  const option = pick?.option;
  const { member: turnKey, side } = useTurnKeys();
  const [tapper, setTapper] = useState({ turnKey, side, selected, option });
  if (tapper.turnKey !== turnKey || tapper.option !== option) {
    setTapper({ turnKey, side, selected, option });
    setArmed(null);
    // The tip of an earlier turn's tap says "Tap again", which would be a first tap now. A tap on another member selects
    // them, and its tip stays.
    if (tapper.side !== side || (tapper.turnKey !== turnKey && tapper.selected === selected))
      setPointer((was) => (was?.touch ? null : was));
  }

  const partyIds = useMemo(
    () => new Set([...scene.party, ...(scene.companions ?? [])].map((member) => member.id)),
    [scene.party, scene.companions],
  );
  const bodies = useMemo<BodyAt[]>(
    () => scene.view.bodies.map((body) => ({ id: body.id, square: body.square })),
    [scene.view.bodies],
  );
  const name = selected === null ? '' : memberName(selected, ctx);
  const itemOrder = useMemo(() => sheetItemOrder(actingSheet(scene, selected)?.inventory), [scene, selected]);

  const ends = useMemo(() => exitEnds(scene.view, turn ?? undefined), [scene.view, turn]);

  const wilderness = useShownGame()?.view.location.kind === 'wilderness';
  const choices = useCallback(
    (place: Place, fieldMenu = false): Choice[] =>
      turn ? choicesAt(turn, place, bodies, partyIds, ends, fieldMenu) : [],
    [turn, bodies, partyIds, ends],
  );

  const sentence = useMemo(
    () => (answer.result ? areaSentence(answer.result, partyIds, ctx) : null),
    [answer.result, partyIds, ctx],
  );

  // What the board shows --------------------------------------------------------------------------------------

  const highlights = useMemo<BoardHighlights>(() => {
    if (pick) {
      // The target stays marked while the focus is off the board, such as on the battle sheet.
      if (pick.kind !== 'aim') return at ? { hover: at } : {};
      const marked = pick.start ?? aim;
      return { area: answer.result?.squares ?? [], aim: marked };
    }
    if (!turn) return {};
    const moves = moveHighlights(turn);
    // A control that names a square, such as an exit's button, shows it, and the path to it.
    if (previewSquare) return { moves, path: pathTo(turn, previewSquare), hover: previewSquare };
    const focus = pointer?.place.square ?? null;
    const shown = focus && moves.has(keyOfSquare(focus)) ? focus : null;
    return { moves, ...(shown ? { path: pathTo(turn, shown), hover: shown } : {}) };
  }, [pick, aim, at, answer.result, turn, pointer, previewSquare]);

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

  /** The creature a place names for a pick: its figure, or a body on its square when the pick can't take the figure. */
  const creatureAt = useCallback(
    (place: Place): string | null => {
      const there = [place.tokenId, ...bodiesAt(place, bodies).map((body) => body.id)].filter(
        (id): id is string => id !== null,
      );
      return there.find((id) => pick?.candidates.includes(id)) ?? there[0] ?? null;
    },
    [pick, bodies],
  );

  /** The square an aim lands on: a square of the field, or for a cone any square, even past the field's edge. */
  const aimSquare = useCallback(
    (place: Place): Square | null => {
      if (pick?.aimKind === 'direction') return place.square ?? place.cell;
      return place.square;
    },
    [pick],
  );

  /** Notes the creature under the pointer or the cursor of a pick for one target, so the preview says whom it reaches. */
  const pointAt = useCallback(
    (place: Place) => {
      if (pick?.kind !== 'target') return;
      const creature = creatureAt(place);
      const next = creature !== null && pick.candidates.includes(creature) ? creature : null;
      if ((pick.picks[0] ?? null) !== next) setPicks(next === null ? [] : [next]);
    },
    [pick, creatureAt, setPicks],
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
          pointAt(place);
          setArmed(key);
          return;
        }
        send(pick, { ...pick.base, targets: [creature] });
        return;
      }
      // Enter commits what is chosen, as the Cast button does, wherever the cursor is.
      if (click.keyboard && commit()) return;
      if (pick.kind === 'multi') {
        if (click.keyboard) return;
        // A click or a tap chooses or unchooses.
        if (creature !== null) setPicks(togglePick(pick, creature));
        return;
      }
      const square = aimSquare(place);
      if (square === null) return;
      if (pick.aimKind === 'line' && !pick.start) {
        setStart(square);
        return;
      }
      // A click only sets the aim, and so does Enter until the area preview has answered for it. Then Enter, the Cast button,
      // or a second tap on the same square sends it.
      const key = placeKey(place);
      const same = aim !== null && keyOfSquare(aim) === keyOfSquare(square);
      setAim(square);
      if (click.keyboard) return;
      if (armed === key && same) {
        commit();
        return;
      }
      setArmed(key);
    },
    [pick, creatureAt, pointAt, aimSquare, armed, aim, send, commit, setPicks, setAim, setStart],
  );

  // Pointer and keyboard --------------------------------------------------------------------------------------

  const onHover = useCallback(
    (hit: BoardHit) => {
      const place = placeOf(hit);
      const gone = hit.point === null && place.cell === null && place.tokenId === null;
      setPointer(gone ? null : { place, point: hit.point, touch: false });
      pointAt(place);
      if (pick?.kind === 'aim') {
        const square = aimSquare(place);
        if (square) setAim(square);
      } else if (pick && place.cell && useTacticalUi.getState().board?.takesCursor(place.cell) === true) {
        // The cursor comes to this square when the board takes focus.
        setAt(place.cell);
      }
    },
    [pick, aimSquare, pointAt, setAim, setAt],
  );

  const onClick = useCallback(
    (click: BoardClick) => {
      const place = placeOf(click);
      openMenu(null);
      // Only a tap that follows the first one directly is the second. `armed` is still the tap before this one here.
      setArmed(null);
      if (click.touch) setPointer({ place, point: click.point, touch: true });
      if (pick) {
        // A tap chooses the target square too, as the mouse does when it moves, so the view keeps that square in sight.
        if (click.touch && place.cell && useTacticalUi.getState().board?.takesCursor(place.cell) === true)
          setAt(place.cell);
        // A turn older than the game offers nothing to choose.
        if (turn) clickInPick(click);
        return;
      }
      const picked = click.tokenId !== null && partyIds.has(click.tokenId) ? click.tokenId : null;
      if (picked !== null && picked !== selected) {
        // Enter at a member the selected member can wake, or give one item to, does it. A click picks the member.
        const handed = click.keyboard && turn && selected !== null ? enterChoice(choices(place)) : undefined;
        if (handed) {
          run(handed);
          return;
        }
        pickMember(picked);
        return;
      }
      if (!turn || selected === null) return;
      const first = clickChoice(choices(place));
      if (!first) return;
      // The second tap does what the first one showed, so the key names the choice too.
      const key = `${placeKey(place) ?? ''}|${JSON.stringify(first)}`;
      if (click.touch && armed !== key) {
        setArmed(key);
        return;
      }
      run(first);
    },
    [pick, clickInPick, partyIds, selected, pickMember, setAt, turn, choices, armed, run, openMenu],
  );

  const onChoose = useCallback(
    (at: BoardCursor): boolean => {
      if (pick?.kind !== 'multi') return false;
      if (!turn) return true;
      const creature = creatureAt(placeOf(at));
      if (creature !== null) setPicks(togglePick(pick, creature));
      return true;
    },
    [pick, turn, creatureAt, setPicks],
  );

  // The cursor can be gone while targets are chosen, such as after the pointer went past the field.
  const onEnter = useCallback(
    () => turn !== undefined && pick !== null && pick.kind !== 'target' && commit(),
    [turn, pick, commit],
  );

  const onCursor = useCallback(
    (next: BoardCursor | null) => {
      // The cursor's square shows the tip the pointer would show there.
      if (next) setPointer({ place: placeOf(next), point: next.point, touch: false, fromCursor: true });
      else setPointer((was) => (was?.fromCursor ? null : was));
      if (next) pointAt(placeOf(next));
      if (next && pick?.kind === 'aim') {
        const square = aimSquare(placeOf(next));
        if (square) setAim(square);
      }
      // The cursor can be where nothing can be aimed, such as past an exit, so it has a square of its own.
      if (next && pick) setAt(next.cell);
    },
    [pick, aimSquare, pointAt, setAim, setAt],
  );

  const cursorStart = useCallback(() => {
    const now = usePickState.getState();
    return pickCursor(now.pick, now.aim, now.at);
  }, []);

  const onCancel = useCallback(() => {
    setArmed(null);
    setPointer(null);
    openMenu(null);
    cancelPick();
  }, [cancelPick, openMenu]);

  // Escape gives up a pick, and otherwise skips what plays.
  const leavesEscape = useCallback(() => {
    const { playing, skip } = useCombatUi.getState();
    return playing && skip !== null && usePickState.getState().pick === null;
  }, []);

  const onContext = useCallback(
    (context: BoardContext) => {
      if (pick || !turn || selected === null) return;
      const canvas = useTacticalUi.getState().board?.canvas;
      const box = canvas?.getBoundingClientRect();
      const point = context.point ?? [0, 0];
      openMenu({
        place: placeOf(context),
        at: [(box?.left ?? 0) + point[0], (box?.top ?? 0) + point[1]],
        press: context.keyboard ? null : pressOn(canvas),
      });
    },
    [pick, turn, selected, openMenu],
  );

  const menu = useMemo<SquareMenuState | null>(() => {
    if (!menuState || !turn) return null;
    const found = choices(menuState.place, wilderness);
    const listed = menuChoices(found, ctx, itemOrder);
    const entriesOf = (picked: typeof listed): MenuEntry[] =>
      picked.map(({ choice, label }) => ({ label, onSelect: () => run(choice) }));
    // A move leaves the turn open, and so does an exit when a monster that the member can't see blocks the way.
    const open = ({ choice }: (typeof listed)[number]) => choice.kind === 'move' || choice.kind === 'exit';
    const ways = listed.filter(open);
    const others = listed.filter((entry) => !open(entry));
    const entries: MenuEntry[] =
      found.length > 0
        ? [
            ...entriesOf(ways),
            ...(others.length > 0 ? [{ type: 'label', label: ENDS_THE_TURN } as const] : []),
            ...entriesOf(others),
          ]
        : [
            {
              label: noChoiceReason(turn, menuState.place, name, ctx),
              disabled: true,
            },
          ];
    return {
      entries,
      at: menuState.at,
      press: menuState.press,
      close: () => {
        openMenu(null);
        // The menu opened from the board, so the keyboard goes back to it, on the square that the menu was for.
        setTimeout(() => {
          const board = useTacticalUi.getState().board;
          board?.canvas.focus();
          const { square, cell } = menuState.place;
          if (board?.cursor && usePickState.getState().pick === null) board.setCursor(square ?? cell);
        }, 30);
      },
    };
  }, [menuState, wilderness, turn, choices, ctx, run, name, openMenu, itemOrder]);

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
          const known = areaAnswer(pick, square, usePickState.getState().area, revision);
          if (known.result) {
            const said = areaSentence(known.result, partyIds, ctx);
            if (said.refused) return said.text;
            return `${aimEnter(pick)} ${said.text}`;
          }
          return aimEnter(pick);
        }
        // One target: Enter casts or uses on the creature under the cursor.
        const target = creatureAt(place);
        if (target === null) return undefined;
        const known = areaAnswer({ ...pick, picks: [target] }, null, usePickState.getState().area, revision);
        const reached = reachSentence(pick, target, known.result, partyIds, ctx);
        return targetEnterSentence(pick, target, ctx, reached) ?? undefined;
      }
      if (!turn || selected === null) return undefined;
      const found = choices(place);
      const first = enterChoice(found) ?? found.find((choice) => choice.kind === 'give');
      const said = enterSentence(first, name, ctx, found);
      if (said) return said;
      if (first) return undefined;
      // A member of the party isn't out of reach: Enter selects them.
      if (place.tokenId !== null && partyIds.has(place.tokenId)) return undefined;
      const own = scene.view.combatants.find((entry) => entry.id === selected)?.square;
      if (own && place.cell && keyOfSquare(own) === keyOfSquare(place.cell)) return undefined;
      // Off plain floor, the square's terrain word already says why Enter does nothing, as the pointer tip does.
      const terrain = place.cell ? useTacticalUi.getState().board?.terrainOf(place.cell)[0] : undefined;
      if (terrain !== 'Floor') return undefined;
      return noChoiceReason(turn, place, name, ctx);
    },
    [
      pick,
      creatureAt,
      aimSquare,
      partyIds,
      ctx,
      revision,
      turn,
      selected,
      choices,
      name,
      scene.view.combatants,
    ],
  );

  const sentenceShown = usePickState((s) => s.sentenceShown);
  const aiming =
    pick?.kind === 'aim' && pointer !== null && aimSquare(pointer.place) !== null
      ? sentence && !sentenceShown
        ? sentence.text
        : ''
      : null;

  const under = pointer === null ? null : creatureAt(pointer.place);
  const reach =
    pick !== null && under !== null && pick.picks[0] === under
      ? reachSentence(pick, under, answer.result, partyIds, ctx)
      : null;

  const candidates = pick?.candidates;
  const previewed = useMemo(
    () => ({ selected, turn, candidates, result: answer.result }),
    [selected, turn, candidates, answer.result],
  );

  return {
    highlights,
    targets,
    pointer,
    choices,
    aiming,
    target: pick === null ? null : under,
    reach,
    previewed,
    picking: pick !== null,
    menu,
    onHover,
    onClick,
    onContext,
    onChoose,
    onEnter,
    onCursor,
    cursorStart,
    onCancel,
    leavesEscape,
    describeCursor,
  };
}
