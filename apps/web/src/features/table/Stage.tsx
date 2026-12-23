import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import {
  hasSteppedAway,
  usePermissionContext,
  formatShortcut,
  useCombatStage,
  useMapBus,
  usePartyLocation,
  useShortcut,
  useShownMode,
} from '@/app';
import { breakpoints, Button, cx, useMediaQuery, usePageFits } from '@/ui';
import {
  BackToBattle,
  BattleBoard,
  EncounterEndAnnouncer,
  EncounterPanel,
  MeetingAnnouncer,
  RestoreAftermath,
  TacticalStage,
  useTacticalUi,
  useBattleMapShown,
  useBoardOpen,
} from '@/features/combat';
import { PlaceNewsAnnouncer, ScenePanel } from '@/features/explore';
import { AwayBar } from '@/features/friends';
import { SetOutCard, TownStage, useFocusAcrossTown, useSquareOnArrival } from '@/features/town';
import { ConnectionBanner } from './ConnectionBanner';
import { EndScreen } from './EndScreen';
import { LastStanding, useLastStanding } from './LastStanding';
import { LoadingScreen } from './LoadingScreen';
import { MapStagePart } from './parts';
import { Moments, MomentsNews, useMomentsShown } from './Moments';
import { RejoinPrompt } from './RejoinPrompt';
import styles from './table.module.css';

// The map and its renderer load as a part of their own, when the party first enters a dungeon.
const MapStage = MapStagePart;

/** The height of an element while it matters, in px, and 0 at other times. */
function useHeight(ref: RefObject<HTMLElement | null>, matters: boolean): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!matters || element === null) return;
    const measure = () => setHeight(element.offsetHeight);
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, matters]);
  return matters ? height : 0;
}

/**
 * Whether the journal note waits, because it would cover the fight on screen or the summary after it. The summary opens
 * just after the fight leaves the stage, so the note comes back only once the stage has settled. Otherwise it would
 * show and be read out in between, and never be read again.
 */
function useHoldJournal(covers: boolean): boolean {
  const [held, setHeld] = useState(covers);
  if (covers && !held) setHeld(true);
  useEffect(() => {
    if (covers || !held) return;
    const timer = setTimeout(() => setHeld(false), 0);
    return () => clearTimeout(timer);
  }, [covers, held]);
  return covers || held;
}

/** The prompt of an open map pick, with a cancel button. Escape cancels it too. */
function PickPrompt() {
  const pick = useMapBus((s) => s.pick);
  const cancel = useMapBus((s) => s.cancelPick);
  useShortcut({
    id: 'table.pick.cancel',
    keys: 'escape',
    label: 'Cancel map selection',
    group: 'Map',
    enabled: pick !== null,
    run: cancel,
  });
  if (pick === null) return null;
  return (
    <div className={styles.pickPrompt} role="status">
      <span>{pick.prompt}</span>
      <Button size="sm" variant="secondary" shortcut={formatShortcut('escape')} onClick={cancel}>
        Cancel
      </Button>
    </div>
  );
}

/**
 * The after-fight slot: what the combat feature put in `useCombatStage().aftermath`, such as the summary of a
 * finished fight. It shows at the bottom center in every mode that follows a fight, and a new fight clears it.
 */
function AftermathSlot({ mode, phone }: { mode: string | null; phone: boolean }) {
  const aftermath = useCombatStage((s) => s.aftermath);
  const close = useCombatStage((s) => s.closeAftermath);
  const fighting = mode === 'encounter' || mode === 'battle' || mode === 'tactical';
  useEffect(() => {
    if (fighting && aftermath !== null) close();
  }, [fighting, aftermath, close]);
  if (fighting || aftermath === null) return null;
  // On a phone the summary fills the same frame as the battle it follows.
  return (
    <div className={phone ? styles.overlayFull : styles.overlayBottom} data-slot="aftermath">
      {aftermath}
    </div>
  );
}

/**
 * The stage: the town in town, the map in a dungeon in every mode, with the battle's overlays over it, and on a phone
 * the scene's and the encounter's, and the end screen after the game ends.
 *
 * Overlay slots: a card over the stage goes in the top slot with the prompts, the scene panel sits in the top corner on
 * a phone, where the screen has no page column, and the battle board, the after-fight slot, and a phone's encounter
 * panel sit at the bottom center, above the action bar. Each slot positions its feature, and the
 * feature sizes itself.
 *
 * The stage follows the shown mode, which holds a fight on screen while the round that ended the game plays back.
 */
export function Stage() {
  const mode = useShownMode();
  useSquareOnArrival();
  useFocusAcrossTown();
  const location = usePartyLocation();
  const aftermath = useCombatStage((s) => s.aftermath);
  // Below the phone breakpoint the battle and the summary after it fill the stage instead of floating over the map.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  // Where the page column fits, it has the room, and the stage has the map alone.
  const pageFits = usePageFits();
  const mapShown = useBattleMapShown();
  const momentsShown = useMomentsShown();
  const top = useRef<HTMLDivElement>(null);
  // In town the notice is the first thing in the town's content instead, where it covers nothing.
  const lastStanding = useLastStanding() !== null && mode === 'exploring' && location?.kind === 'dungeon';
  // On a phone, the bar of a person who stepped away takes the top of the stage too.
  const steppedAway = hasSteppedAway(usePermissionContext());
  const notice = lastStanding || steppedAway;
  const topHeight = useHeight(top, notice);
  // The board of a battle on the grid stays under its summary until the summary closes.
  const ended = useTacticalUi((s) => s.ended);
  const setEnded = useTacticalUi((s) => s.setEnded);
  const boardStays = mode !== 'tactical' && ended !== false;
  const boardOpen = useBoardOpen();
  const holdJournal = useHoldJournal(
    (mode === 'battle' && boardOpen) || mode === 'tactical' || boardStays || aftermath !== null,
  );
  useEffect(() => {
    if (ended === 'summary' && aftermath === null) setEnded(false);
  }, [ended, aftermath, setEnded]);
  if (mode === 'game_over' || mode === 'victory') {
    return (
      <div className={styles.stageRoot}>
        <EndScreen />
        <div className={styles.endRejoin}>
          <RejoinPrompt />
        </div>
      </div>
    );
  }
  const inTown = location?.kind !== 'dungeon';
  // On a town page the cards are part of the page, and everywhere else they lie over the stage.
  const cardsInPage = inTown && mode !== 'tactical' && !boardStays;
  // Whether the place is news for the stage to read out. Beside the page column the panel draws nothing and only speaks.
  const sceneOnStage = !inTown && mode === 'exploring' && !(phone && aftermath !== null);
  return (
    <div className={styles.stageRoot}>
      <div className={styles.stageBase}>
        {mode === 'tactical' || boardStays ? (
          <TacticalStage />
        ) : inTown ? (
          <TownStage />
        ) : (
          <Suspense fallback={<LoadingScreen label="Drawing the map" compact />}>
            <MapStage />
          </Suspense>
        )}
      </div>
      <div className={styles.overlays}>
        {/* On a map, the prompts sit below the map's toolbar, so its level switcher stays usable during a pick. The
            cards follow them on the map. */}
        <div
          ref={top}
          className={cx(
            styles.overlayTop,
            !inTown && styles.overlayBelowChrome,
            ((momentsShown && !cardsInPage) || notice) && styles.overlaySpan,
            notice && styles.overlayNotice,
          )}
        >
          <ConnectionBanner floating />
          <AwayBar className={styles.floatingBanner} />
          <RejoinPrompt />
          <SetOutCard className={styles.floatingBanner} />
          <PickPrompt />
          {lastStanding && <LastStanding />}
          {!cardsInPage && <Moments place="map" holdJournal={holdJournal} />}
        </div>
        <MomentsNews holdJournal={holdJournal} />
        <PlaceNewsAnnouncer />
        {/* The scene panel stays mounted for the whole game, so it follows the party through the town and each fight
            and knows an arrival from a page load. Beside the page column it draws nothing and announces each new
            place. On a phone the fight's summary fills the stage, so the scene card shows after Close. */}
        <div
          className={
            sceneOnStage && !pageFits ? cx(styles.overlayCorner, notice && styles.underNotice) : undefined
          }
          style={notice ? ({ '--stage-top-height': `${topHeight}px` } as CSSProperties) : undefined}
          hidden={!sceneOnStage}
        >
          <ScenePanel docked={pageFits} onStage={sceneOnStage} underNotice={notice} />
        </div>
        {/* Where the page column fits, it has the encounter. */}
        {mode === 'encounter' && !pageFits && (
          <div className={cx(styles.overlayBottom, styles.overlayMeeting)}>
            <EncounterPanel />
          </div>
        )}
        {/* The board keeps one place in the tree at every width, so its playback goes on when the window
            narrows. On a phone, Map hides the view without unmounting it, so its scroll position and playback
            stay. */}
        {mode === 'battle' && (
          <div
            className={phone ? cx(styles.overlayFull, mapShown && styles.overlayAway) : styles.overlayBottom}
            inert={phone && mapShown}
          >
            <BattleBoard />
          </div>
        )}
        {mode === 'battle' && phone && mapShown && (
          <div className={styles.overlayBottom}>
            <BackToBattle />
          </div>
        )}
        <AftermathSlot mode={mode} phone={phone} />
        <RestoreAftermath />
        <EncounterEndAnnouncer />
        <MeetingAnnouncer />
      </div>
    </div>
  );
}
