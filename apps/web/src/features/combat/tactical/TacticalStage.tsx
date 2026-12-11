/**
 * The stage of a battle on the grid: the board in place of the map, with the view controls at its bottom right.
 * It shows the settled scene from the game state, plays each new feed entry's events on top of it, and turns what
 * the person does on the board (hover, click, tap, Enter) into the commands that the previews offer.
 */
import { entityName, memberName } from '@bxvtt/shared/text';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useGame,
  useMonsterCatalog,
  useRefereeState,
  useShownMode,
  useTableStoreApi,
  useTextContext,
} from '@/app';
import { IconButton, StageLiveRegion } from '@/ui';
import { showAftermath } from '../Aftermath';
import { useCombatUi } from '../state';
import {
  TacticalBoard,
  type Board,
  type BoardClick,
  type BoardCursor,
  type BoardHit,
  type Square,
} from './board';
import { centreOnSelected, toggleFollow } from './camera';
import { keyOfSquare } from './board/util';
import { boardField } from './field';
import {
  useMyCombatants,
  useTacticalCommands,
  useTacticalSelection,
  useTacticalSlice,
  useTacticalView,
} from './hooks';
import { attackTargetIds, groupAttacks, moveHighlights, moveTo, pathTo, weaponLabel } from './model';
import { BattleKeys } from './BattleKeys';
import { BattleSheet, useCompactBattle } from './BattleSheet';
import { useResetFrame } from './frameHooks';
import { useLensFraming } from './lensFraming';
import { OrderStrip } from './OrderStrip';
import { TacticalShortcuts } from './TacticalShortcuts';
import { useMonstersAccount } from './useAccount';
import { useTacticalUi } from './state';
import { tacticalTokens } from './tokens';
import { useTacticalPlayback, type Scene } from './usePlayback';
import frame from './frame.module.css';
import styles from './tactical.module.css';

/** The squares a view lists for each kind of effect that the board draws. */
const DRAWN_EFFECTS = new Set(['web', 'burning_oil_pool']);

/** The scene the game state shows now, or `null` outside a battle on the grid. */
function useLatestScene(): Scene | null {
  const game = useGame();
  const view = useTacticalView();
  const referee = useRefereeState();
  const party = game?.view.party;
  const groups = game?.view.encounter?.groups;
  return useMemo(
    () => (view === null || party === undefined ? null : { view, party, groups, referee }),
    [view, party, groups, referee],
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
  interactive,
  settled,
  speed,
  boardRef,
}: {
  scene: Scene;
  /** Whether the person can use the board: it isn't the monsters' turn on screen. */
  interactive: boolean;
  /** Whether the scene is the settled one with nothing playing, so the figures can change their marks. */
  settled: boolean;
  speed: number;
  boardRef: (board: Board | null) => void;
}) {
  const { state, fresh } = useTacticalSlice();
  const mine = useMyCombatants();
  const selected = useTacticalUi((s) => s.selected);
  const setSelected = useTacticalUi((s) => s.setSelected);
  const commands = useTacticalCommands();
  const ctx = useTextContext();
  const hitDiceOf = useHitDice();
  const compact = useCompactBattle();
  const [hover, setHover] = useState<Square | null>(null);
  // A touch needs two taps: the first shows the path and the second goes.
  const [armed, setArmed] = useState<string | null>(null);

  const turn = useMemo(() => {
    if (!interactive || !fresh || !state || selected === null) return undefined;
    if (!mine.includes(selected) || !scene.view.acting.includes(selected)) return undefined;
    const preview = state.turns[selected];
    return preview && !preview.rejection ? preview : undefined;
  }, [interactive, fresh, state, selected, mine, scene.view.acting]);

  const targets = useMemo(() => new Set(attackTargetIds(turn)), [turn]);

  // While events play, the figures keep the marks they had when playback began, so a change of selection never
  // resets a figure in mid-walk.
  const [marks, setMarks] = useState({ selected, targets });
  if (settled && (marks.selected !== selected || marks.targets !== targets)) setMarks({ selected, targets });

  const field = useMemo(
    () => boardField(scene.view, scene.referee?.battle?.grid ?? null),
    [scene.view, scene.referee],
  );
  const tokens = useMemo(
    () =>
      tacticalTokens({
        view: scene.view,
        party: scene.party,
        groups: scene.groups,
        referee: scene.referee,
        hitDiceOf,
        selected: marks.selected,
        targets: marks.targets,
      }),
    [scene, hitDiceOf, marks],
  );
  useLensFraming(scene.referee?.battle?.grid != null, tokens);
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

  const highlights = useMemo(() => {
    if (!turn) return {};
    const moves = moveHighlights(turn);
    const shown = hover && moves.has(keyOfSquare(hover)) ? hover : null;
    return { moves, ...(shown ? { path: pathTo(turn, shown), hover: shown } : {}) };
  }, [turn, hover]);

  const onHover = useCallback((hit: BoardHit) => setHover(hit.square), []);

  const onClick = useCallback(
    (click: BoardClick) => {
      const square = click.square;
      if (!turn || selected === null) {
        if (click.tokenId && scene.party.some((member) => member.id === click.tokenId))
          setSelected(click.tokenId);
        return;
      }
      const key = click.tokenId ?? (square ? keyOfSquare(square) : null);
      if (click.touch && key !== null && armed !== key) {
        setArmed(key);
        setHover(square);
        return;
      }
      setArmed(null);
      // A creature the member can attack takes the first attack the preview lists for it.
      const group = click.tokenId
        ? groupAttacks(turn).find((entry) => entry.targetId === click.tokenId)
        : undefined;
      const first = group?.options[0];
      if (first && click.tokenId) {
        void commands.attack(selected, {
          target_id: click.tokenId,
          weapon_id: first.weapon_id,
          ammunition_id: first.ammunition_id,
          back_stab: first.back_stab != null,
        });
        return;
      }
      if (click.tokenId && scene.party.some((member) => member.id === click.tokenId)) {
        setSelected(click.tokenId);
        return;
      }
      if (square && moveTo(turn, square)) void commands.move(selected, pathTo(turn, square));
    },
    [turn, selected, scene.party, setSelected, armed, commands],
  );

  const onCancel = useCallback(() => {
    setArmed(null);
    setHover(null);
  }, []);

  const describeCursor = useCallback(
    (cursor: BoardCursor) => {
      if (!turn || selected === null) return undefined;
      const name = memberName(selected, ctx);
      const group = cursor.tokenId
        ? groupAttacks(turn).find((entry) => entry.targetId === cursor.tokenId)
        : undefined;
      const first = group?.options[0];
      if (first) {
        const weapon = weaponLabel(first, ctx).toLowerCase();
        if (first.back_stab) return `Enter back-stabs with the ${weapon}.`;
        return first.kind === 'missile'
          ? `Enter shoots with the ${weapon}.`
          : `Enter attacks with the ${weapon}.`;
      }
      const move = cursor.square ? moveTo(turn, cursor.square) : undefined;
      if (move)
        return move.ends_move
          ? `Enter moves ${name} here. The move ends next to an enemy.`
          : `Enter moves ${name} here.`;
      return `Out of ${name}'s reach.`;
    },
    [turn, selected, ctx],
  );

  const selectedName = selected === null ? null : memberName(selected, ctx);

  return (
    <div className={frame.stage}>
      <OrderStrip view={scene.view} referee={scene.referee} />
      <div className={frame.boardArea} data-sheet={compact || undefined}>
        <div className={styles.stage}>
          <TacticalBoard
            ref={boardRef}
            field={field}
            tokens={tokens}
            bodies={bodies}
            effects={effects}
            highlights={highlights}
            speed={speed}
            ariaLabel={undefined}
            describeCursor={describeCursor}
            onHover={onHover}
            onClick={onClick}
            onCancel={onCancel}
          />
          <ViewControls selectedName={selectedName} />
        </div>
      </div>
      <BattleSheet />
    </div>
  );
}

/** Zoom, fit, centre, and follow, at the board's bottom right. */
function ViewControls({ selectedName }: { selectedName: string | null }) {
  const board = useTacticalUi((s) => s.board);
  const follow = useTacticalUi((s) => s.follow);
  const centre = selectedName === null ? 'Centre on the party' : `Centre on ${selectedName}`;
  return (
    <div className={styles.controls} role="group" aria-label="Board view">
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
        onClick={() => board?.fit()}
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
  useResetFrame();
  useMonstersAccount(playback.playing);

  // When the battle ends and its last round has played, the board stays, and the summary takes the map's place over
  // the stage once the shell has moved on to the mode that follows. The board stays under it until it closes.
  const shownMode = useShownMode();
  const ended = useTacticalUi((s) => s.ended);
  const endRevision = useRef<number | null>(null);
  // Whether the board reached the end of the battle on screen, so closing the summary doesn't open it again.
  const reachedEnd = useRef(false);
  useEffect(() => {
    if (latest !== null) {
      endRevision.current = null;
      setEnded(false);
      return;
    }
    if (endRevision.current === null) endRevision.current = store.getState().game?.revision ?? null;
    const mode = store.getState().game?.mode;
    if (!playback.playing && (mode === 'exploring' || mode === 'town') && !useTacticalUi.getState().ended) {
      reachedEnd.current = true;
      setEnded('waiting');
    }
  }, [latest, playback.playing, store, setEnded]);
  useEffect(() => {
    if (ended !== 'waiting' || shownMode === 'tactical') return;
    reachedEnd.current = true;
    setEnded('summary');
    showAftermath(store, { played: true, endRevision: endRevision.current });
  }, [ended, shownMode, store, setEnded]);
  useEffect(
    () => () => {
      const reached = reachedEnd.current;
      setEnded(false);
      // A battle that ended with no round to play leaves the board at once, and the summary follows it over the map.
      const mode = store.getState().game?.mode;
      if (!reached && (mode === 'exploring' || mode === 'town'))
        showAftermath(store, { played: true, endRevision: endRevision.current });
    },
    [setEnded, store],
  );

  const playing = useCombatUi((s) => s.playing);
  const monstersActing = useTacticalUi((s) => s.monstersActing);
  if (playback.scene === null) return null;
  return (
    <>
      <BoardView
        scene={playback.scene}
        interactive={!monstersActing}
        settled={playback.scene === latest && !playing}
        speed={playback.speed}
        boardRef={attach}
      />
      <TacticalShortcuts />
      <BattleKeys />
      <Announcer />
    </>
  );
}
