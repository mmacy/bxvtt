/**
 * The stage of a battle on the grid: the board in place of the map, with the view controls at its bottom right.
 * It shows the settled scene from the game state, plays each new feed entry's events on top of it, and turns what
 * the person does on the board (hover, click, tap, Enter) into the commands that the previews offer.
 */
import { partyMovesAbout } from '@bxvtt/shared/protocol';
import { entityName, memberName } from '@bxvtt/shared/text';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import {
  useGame,
  useMonsterCatalog,
  usePreferences,
  useRefereeState,
  useShownMode,
  useTableStore,
  useTableStoreApi,
  useTextContext,
} from '@/app';
import { breakpoints, IconButton, StageLiveRegion, useMediaQuery } from '@/ui';
import { closeEncounter, gameGaveWay, openEncounter } from '../encounterEnd';
import { useCombatUi } from '../state';
import { TacticalBoard, type Board } from './board';
import { useBoardRoom } from './boardRoom';
import { centreOnParty, centreOnSelected, toggleFollow, useTurnCamera } from './camera';
import { FieldFoes } from './FieldFoes';
import { boardField, fieldGround } from './field';
import { useKeepOrders, useOrdersReturn } from './friendOrders';
import {
  useLatestTacticalView,
  useMyCombatants,
  useTacticalSelection,
  useTacticalSlice,
  useTacticalView,
  useShownGame,
} from './hooks';
import { attackTargetIds } from './model';
import { BattleKeys } from './BattleKeys';
import { BattleSheet, useCompactBattle } from './BattleSheet';
import { ConfirmHost } from './ConfirmHost';
import { useResetFrame, useUndirectedTurn } from './frameHooks';
import { useLensFraming } from './lensFraming';
import { OrderStrip } from './OrderStrip';
import { resetPickState, usePickState } from './pick';
import { useCloseCard } from './openCard';
import { PickKeys } from './PickKeys';
import { PointerTip } from './PointerTip';
import { SquareMenu } from './SquareMenu';
import { TacticalShortcuts } from './TacticalShortcuts';
import { useMonstersAccount } from './useAccount';
import { useTacticalUi } from './state';
import { tacticalTokens } from './tokens';
import { useBoardInput } from './useBoardInput';
import { TurnControls, useTurnKeys } from './turnControls';
import { useTurnFocusOnBoard } from './turnFocus';
import { useTipInput } from './useTipInput';
import { useTacticalPlayback, type Scene } from './usePlayback';
import frame from './frame.module.css';
import styles from './tactical.module.css';

/** The squares a view lists for each kind of effect that the board draws. */
const DRAWN_EFFECTS = new Set(['web', 'burning_oil_pool']);

/** The scene the game state shows now, or `null` outside a battle on the grid. */
function useLatestScene(): Scene | null {
  const game = useGame();
  const view = useLatestTacticalView();
  const referee = useRefereeState();
  const party = game?.view.party;
  const companions = game?.view.companions;
  const groups = game?.view.encounter?.groups;
  const marchingOrder = game?.view.marching_order;
  return useMemo(
    () =>
      view === null || party === undefined
        ? null
        : { view, party, companions, groups, marchingOrder, referee },
    [view, party, companions, groups, marchingOrder, referee],
  );
}

/** Reads the hit dice of a monster's family from the rules catalog, which sizes its figure. */
function useHitDice(): (family: string | undefined) => number | undefined {
  const catalog = useMonsterCatalog().data;
  return useCallback(
    (family: string | undefined) => {
      if (!family || !catalog) return undefined;
      const entry = catalog.find((monster) => monster.id === family || monster.id.startsWith(`${family}_`));
      return entry?.hit_dice.count;
    },
    [catalog],
  );
}

/** The board and the controls around it, for the scene given. */
function BoardView({
  scene,
  approaches,
  interactive,
  settled,
  speed,
  boardRef,
}: {
  scene: Scene;
  approaches: ReadonlyMap<string, number>;
  /** Whether the person can use the board: no turn that nobody directs is on screen. */
  interactive: boolean;
  /** Whether the scene is the settled one with nothing playing, so the figures can change their marks. */
  settled: boolean;
  speed: number;
  boardRef: (board: Board | null) => void;
}) {
  const { state, fresh, held } = useTacticalSlice();
  const mine = useMyCombatants();
  const selected = useTacticalUi((s) => s.selected);
  const ctx = useTextContext();
  const hitDiceOf = useHitDice();
  const compact = useCompactBattle();
  // The order of play ends with the battle: the board stays under the summary, and the strip doesn't.
  const shownMode = useShownMode();
  const shownView = useTacticalView();
  // On a phone the view controls would cover the end of a rank, so the battlefield fits beside them.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const controls = useRef<HTMLDivElement>(null);
  const boardArea = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const { covered, coveredBottom } = useBoardRoom({ compact, board: boardArea, sheet, controls });
  const follow = usePreferences((s) => s.followFight);
  const setWhole = useTacticalUi((s) => s.setWhole);
  const picking = usePickState((s) => s.pick !== null);

  // Whose turn it is comes from the game that the panel shows, for the figures and the board's input too. The scene can
  // be older, while the board plays a move that passes no turn.
  const shownGame = useShownGame();
  const inHand = useMemo<Scene>(() => {
    if (shownView === null || shownGame === null) return scene;
    const { party, companions, encounter, marching_order: marchingOrder } = shownGame.view;
    return { ...scene, view: shownView, party, companions, groups: encounter?.groups, marchingOrder };
  }, [scene, shownView, shownGame]);

  const turn = useMemo(() => {
    if (!interactive || !fresh || !state || selected === null) return undefined;
    if (!mine.includes(selected) || !inHand.view.acting.includes(selected)) return undefined;
    const preview = state.turns[selected];
    return preview && !preview.rejection ? preview : undefined;
  }, [interactive, fresh, state, selected, mine, inHand]);

  const attackTargets = useMemo(() => new Set(attackTargetIds(turn)), [turn]);
  const input = useBoardInput({ scene: inHand, turn, selected, attackTargets });
  const targets = input.targets;

  // A press on the board belongs to the turn in which it began, and one that comes while the panel holds is for no turn.
  const turnKey = `${useTurnKeys().member}:${held}`;
  const openMenu = usePickState((s) => s.openMenu);
  // A menu offers the choices of the turn in which it opened.
  useLayoutEffect(() => () => openMenu(null), [turnKey, openMenu]);

  // While events play, new figures would reset one in mid-walk, so a change of the marks goes to the figures on the board.
  const [marks, setMarks] = useState({ selected, targets });
  if (settled && (marks.selected !== selected || marks.targets !== targets)) setMarks({ selected, targets });

  const wilderness = shownGame?.view.location.kind === 'wilderness';
  // A supplied field may have the same shape as open ground. A restore may have no field event at all.
  const fieldName = useTableStore(({ feed }) => {
    if (!wilderness || !shownGame) return undefined;
    for (let i = feed.length - 1; i >= 0; i--) {
      const entry = feed[i];
      if (
        entry?.kind !== 'game' ||
        entry.session_id !== shownGame.session_id ||
        entry.revision > shownGame.revision
      )
        continue;
      const field = entry.events.findLast(
        (e) => e.event_type === 'battlefield_set' && e.visibility !== 'referee',
      );
      if (field) return field.code === 'tactical.field.open' ? 'Battlefield, open ground' : 'Battlefield';
      if (entry.events.some((e) => e.event_type === 'battle_started')) break;
    }
    return 'Battlefield';
  });
  const travel = shownGame?.view.travel;
  const field = useMemo(
    () => ({
      ...boardField(scene.view, scene.referee?.battle?.grid ?? null),
      wilderness,
      ground: wilderness ? fieldGround(travel) : undefined,
      reachableExits: wilderness ? turn?.exits.map((option) => option.exit) : undefined,
    }),
    [scene.view, scene.referee, wilderness, travel, turn],
  );
  const tokens = useMemo(
    () =>
      tacticalTokens({
        view: scene.view,
        party: scene.party,
        companions: scene.companions,
        groups: scene.groups,
        referee: scene.referee,
        marchingOrder: scene.marchingOrder,
        hitDiceOf,
        selected: marks.selected,
        targets: marks.targets,
      }),
    [scene, hitDiceOf, marks],
  );
  const board = useTacticalUi((s) => s.board);
  useEffect(() => {
    if (settled || board === null) return;
    for (const { id } of board.tokens.values())
      board.patchToken(id, { selected: id === selected, target: targets.has(id) });
  }, [settled, board, tokens, selected, targets]);
  useLensFraming(scene.referee?.battle?.grid != null, tokens);
  useTurnCamera(scene.view, settled, mine, wilderness);
  const exitSquare =
    useTacticalUi((s) => s.previewSquare) ?? (input.pointer?.fromCursor ? input.pointer.place.square : null);
  const member = scene.view.combatants.find((c) => c.id === selected);
  useEffect(() => {
    if (
      wilderness &&
      board &&
      member &&
      exitSquare &&
      turn?.exits.some((option) => option.square[0] === exitSquare[0] && option.square[1] === exitSquare[1])
    )
      board.frameOn([member.square, exitSquare], board.camera.scale);
  }, [board, member, exitSquare, turn, wilderness]);
  const bodies = useMemo(
    () => scene.view.bodies.map((body) => ({ square: body.square, name: entityName(body.id, ctx) })),
    [scene.view.bodies, ctx],
  );
  const effects = useMemo(
    () =>
      scene.view.effects
        .filter((effect) => DRAWN_EFFECTS.has(effect.kind))
        .map((effect) => ({
          kind: effect.kind === 'web' ? ('web' as const) : ('burning_oil_pool' as const),
          squares: effect.squares,
        })),
    [scene.view.effects],
  );

  const tipInput = useTipInput({ scene: inHand, turn, selected, tokens, input });

  // Someone who is dead or left has a card to read and no figure to centre on.
  const figure = scene.view.combatants.find((combatant) => combatant.id === selected);
  const selectedName = figure === undefined ? null : memberName(figure.id, ctx);

  return (
    <div className={frame.stage} data-tactical-stage="">
      {/* The strip shows the same game as the panel, so the two name the same turn. */}
      {shownMode === 'tactical' && <OrderStrip view={shownView ?? scene.view} referee={scene.referee} />}
      <div ref={boardArea} className={frame.boardArea} data-sheet={compact || undefined}>
        <div
          className={styles.stage}
          data-field={wilderness || undefined}
          role={wilderness ? 'region' : undefined}
          aria-label={fieldName}
          style={{ '--covered-bottom': `${coveredBottom}px` } as React.CSSProperties}
        >
          <div className={styles.battlefield}>
            <TacticalBoard
              ref={boardRef}
              field={field}
              tokens={tokens}
              bodies={bodies}
              effects={effects}
              highlights={input.highlights}
              speed={speed}
              turn={turnKey}
              covered={phone ? covered : 0}
              coveredBottom={wilderness ? 0 : coveredBottom}
              follow={follow}
              still={picking}
              onCamera={setWhole}
              ariaLabel={undefined}
              describeCursor={input.describeCursor}
              described={input.previewed}
              onHover={input.onHover}
              onClick={input.onClick}
              onCancel={input.onCancel}
              leavesEscape={input.leavesEscape}
              onContext={input.onContext}
              onChoose={input.onChoose}
              onEnter={input.onEnter}
              onCursor={input.onCursor}
              cursorStart={input.cursorStart}
            />
            {interactive && <PointerTip pointer={input.pointer} input={tipInput} />}
            <TurnControls key={turnKey}>
              <SquareMenu menu={input.menu} />
            </TurnControls>
          </div>
          {wilderness && (
            <FieldFoes
              board={board}
              scene={scene}
              approaches={approaches}
              settled={settled}
              covered={covered}
            />
          )}
          <ViewControls wilderness={wilderness} ref={controls} selectedName={selectedName} />
        </div>
      </div>
      <BattleSheet ref={sheet} />
    </div>
  );
}

/** Zoom, fit, centre, and follow, at the board's bottom right. */
function ViewControls({
  wilderness,
  selectedName,
  ref,
}: {
  wilderness: boolean;
  selectedName: string | null;
  ref: Ref<HTMLDivElement>;
}) {
  const board = useTacticalUi((s) => s.board);
  const follow = usePreferences((s) => s.followFight);
  const whole = useTacticalUi((s) => s.whole);
  const centre = selectedName === null ? 'Centre on the party' : `Centre on ${selectedName}`;
  return (
    <div
      ref={ref}
      className={styles.controls}
      role="group"
      aria-label={wilderness ? 'Battlefield view' : 'Board view'}
    >
      <IconButton
        icon="zoom-in"
        label="Zoom in"
        size="sm"
        shortcut="+"
        tooltipSide="left"
        onClick={() => board?.zoom(1.25)}
      />
      <IconButton
        icon="zoom-out"
        label="Zoom out"
        size="sm"
        shortcut="-"
        tooltipSide="left"
        onClick={() => board?.zoom(0.8)}
      />
      <IconButton
        icon="maximize"
        label="Show the whole battlefield"
        size="sm"
        shortcut="0"
        tooltipSide="left"
        pressed={whole}
        onClick={() => board?.toggleWhole()}
      />
      <span className={styles.divider} aria-hidden="true" />
      <IconButton
        icon="target"
        label={centre}
        size="sm"
        shortcut="C"
        tooltipSide="left"
        onClick={centreOnSelected}
      />
      <IconButton
        icon="footprints"
        label="Follow the fight"
        size="sm"
        shortcut="F"
        tooltipSide="left"
        pressed={follow}
        onClick={toggleFollow}
      />
    </div>
  );
}

/** The live regions of the stage: the selection, and the turn that starts. */
function Announcer() {
  const announcement = useTacticalUi((s) => s.announcement);
  return <StageLiveRegion className={styles.hidden}>{announcement?.text ?? ''}</StageLiveRegion>;
}

/** The battle's stage when focus is inside it, or `null`. */
function focusInStage(): HTMLElement | null {
  return document.activeElement?.closest<HTMLElement>('[data-tactical-stage]') ?? null;
}

/** The battle's stage while a battle on the grid is the game's mode. */
export function TacticalStage() {
  const store = useTableStoreApi();
  const latest = useLatestScene();
  const hitDiceOf = useHitDice();
  const boardRef = useRef<Board | null>(null);
  const setBoard = useTacticalUi((s) => s.setBoard);
  const setEnded = useTacticalUi((s) => s.setEnded);
  const attach = useCallback(
    (board: Board | null) => {
      boardRef.current = board;
      setBoard(board);
    },
    [setBoard],
  );
  const playback = useTacticalPlayback({ latest, boardRef, hitDiceOf });
  useTacticalSelection();
  useCloseCard();
  useKeepOrders();
  useOrdersReturn();
  useResetFrame();
  useTurnFocusOnBoard();
  useMonstersAccount(playback.playing, playback.opening);

  // When the battle ends and its last round has played, the board stays, and the summary takes the map's place over
  // the stage once the shell has moved on to the mode that follows. The board stays under it until it closes.
  const shownMode = useShownMode();
  const ended = useTacticalUi((s) => s.ended);
  const endRevision = useRef<number | null>(null);
  // The feed `seq` the battle began after, so a battle broken off before a round resolved announces its own end.
  const afterSeq = useRef(store.getState().modeStartSeq);
  // Whether the board reached the end of the battle on screen, so closing the summary doesn't open it again.
  const reachedEnd = useRef(false);
  // The game that the battle on the board is in.
  const battleSession = useRef(store.getState().game?.session_id ?? null);
  useEffect(() => {
    if (latest !== null) {
      battleSession.current = store.getState().game?.session_id ?? null;
      endRevision.current = null;
      setEnded(false);
      return;
    }
    // The battle never ended, because someone restored a save from before it.
    if (gameGaveWay(store, battleSession.current)) return;
    if (endRevision.current === null) endRevision.current = store.getState().game?.revision ?? null;
    const mode = store.getState().game?.mode;
    if (!playback.playing && partyMovesAbout(mode) && !useTacticalUi.getState().ended) {
      reachedEnd.current = true;
      setEnded('waiting');
    }
  }, [latest, playback.playing, store, setEnded]);
  useEffect(() => {
    if (ended !== 'waiting' || shownMode === 'tactical') return;
    reachedEnd.current = true;
    setEnded('summary');
    // The summary covers the foot of the board, so the party moves to the middle of what shows.
    centreOnParty();
    // A battle broken off before a round resolved has no summary, and the board leaves as the encounter closes.
    closeEncounter(store, afterSeq.current, focusInStage(), {
      played: true,
      endRevision: endRevision.current,
    });
  }, [ended, shownMode, store, setEnded]);
  // A layout cleanup runs while the board is still in the page, so it can tell whether focus was inside it.
  useLayoutEffect(() => {
    const after = afterSeq.current;
    openEncounter();
    // A refusal of the last battle's says nothing of this one.
    useTacticalUi.getState().setRefusal(null);
    return () => {
      const reached = reachedEnd.current;
      setEnded(false);
      // A pick, a menu, or a question on this board is about this battle alone.
      resetPickState();
      // A battle that ended with no round to play leaves the board at once, and the summary follows it over the map.
      const mode = store.getState().game?.mode;
      if (!reached && !gameGaveWay(store, battleSession.current) && partyMovesAbout(mode))
        closeEncounter(store, after, focusInStage(), {
          played: true,
          endRevision: endRevision.current,
        });
    };
  }, [setEnded, store]);

  const playing = useCombatUi((s) => s.playing);
  const undirected = useUndirectedTurn();
  if (playback.scene === null) return null;
  return (
    <>
      <BoardView
        scene={playback.scene}
        approaches={playback.approaches}
        interactive={!undirected}
        settled={playback.scene === latest && !playing}
        speed={playback.speed}
        boardRef={attach}
      />
      <TacticalShortcuts />
      <PickKeys />
      {/* A question closes by itself when its turn is over, and its words can change while it's open, so it needs no key. */}
      <TurnControls>
        <ConfirmHost />
      </TurnControls>
      <BattleKeys />
      <Announcer />
    </>
  );
}
