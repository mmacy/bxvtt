import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { sessionModeLabel } from '@bxvtt/shared/text';
import {
  hasSteppedAway,
  useCanSend,
  useSendCommand,
  usePermissionContext,
  formatShortcut,
  isEndedMode,
  useCombatStage,
  useMapBus,
  useNoReferee,
  usePageCollapsed,
  usePartyLocation,
  useShortcut,
  useShownMode,
  useTableStore,
} from '@/app';
import { breakpoints, Button, cx, EmptyState, useMediaQuery, usePageFits } from '@/ui';
import {
  BackToBattle,
  BattleBoard,
  EncounterEndAnnouncer,
  EncounterPanel,
  FightLastStanding,
  MeetingAnnouncer,
  RestoreAftermath,
  TacticalStage,
  useTacticalUi,
  useBattleMapShown,
  useBoardOpen,
} from '@/features/combat';
import { PlaceNewsAnnouncer, ScenePanel } from '@/features/explore';
import { AwayBar } from '@/features/friends';
import { RestCard, useRestCardShown } from '@/features/rest';
import { SetOutCard, TownStage, useFocusAcrossTown, useSquareOnArrival } from '@/features/town';
import { DirectionKeys, HexKeys, HexPlaceBar, HexStagePart, WayAnnouncer } from '@/features/travel';
import { useCampaign } from '@/features/campaign/useCampaign';
import { ConnectionBanner } from './ConnectionBanner';
import { EndScreen } from './EndScreen';
import { LastStanding, useLastStanding } from './LastStanding';
import { LoadingScreen } from './LoadingScreen';
import { MapStagePart } from './parts';
import { Moments, MomentsNews, useMomentsShown } from './Moments';
import { RejoinPrompt, useQuestionShown } from './RejoinPrompt';
import styles from './table.module.css';

// Each map loads as a part of its own: the dungeon's when the party first enters one, and the country's for a game that
// has one.
function Resuming() {
  const campaign = useCampaign();
  const permission = useCanSend('resume_adventure');
  const { send, pending } = useSendCommand();
  const [reason, setReason] = useState<string | null>(null);
  const resume = async () => {
    const answer = await send({ command_type: 'resume_adventure' }, { display: 'inline' });
    if (answer.status !== 'accepted') setReason(answer.message);
  };
  return (
    <EmptyState
      icon="footprints"
      title={sessionModeLabel('returning')}
      action={
        campaign && permission.allowed ? (
          <div>
            <Button loading={pending} onClick={() => void resume()}>
              Resume
            </Button>
            {reason && <p role="alert">{reason}</p>}
          </div>
        ) : undefined
      }
    />
  );
}

const MapStage = MapStagePart;
const HexStage = HexStagePart;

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

/** The size of an element while it matters, in px. */
function useSize(ref: RefObject<HTMLElement | null>, matters: boolean): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!matters || element === null) return;
    const measure = () => {
      const { offsetWidth: width, offsetHeight: height } = element;
      setSize((was) => (was.width === width && was.height === height ? was : { width, height }));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, matters]);
  return size;
}

/** The space between the edge of the stage and what lies on it, `--space-3`, in px. */
const EDGE = 12;
/** The space between the bar over the map and a card under it, `--space-2`, in px. */
const GAP = 8;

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

/**
 * Moves focus into the fight when a battle starts and focus was on a control that went with the encounter, so a
 * keyboard user goes on from the board instead of from the top of the page. Opening the page in a battle moves nothing.
 */
function useFocusOnBattle(mode: string | null) {
  const before = useRef(mode);
  useEffect(() => {
    const from = before.current;
    before.current = mode;
    const starts = (mode === 'battle' || mode === 'tactical') && from !== mode && from !== null;
    if (!starts) return;
    // What had focus is gone, or lies under the board, where nothing can have it.
    const focused = document.activeElement ?? document.body;
    if (focused !== document.body && focused.closest('[inert]') === null) return;
    document
      .querySelector<HTMLElement>('[data-battle-board], [data-tactical-stage] [tabindex="0"]')
      ?.focus({ preventScroll: true });
  }, [mode]);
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
 * finished fight. It fills the stage, or lies over the foot of a battle grid, in every mode that follows a fight, and a new fight clears it.
 */
function AftermathSlot({
  mode,
  phone,
  onGrid,
  picking,
  notice,
}: {
  mode: string | null;
  phone: boolean;
  onGrid: boolean;
  picking: boolean;
  /** Whether the notice that no player character is standing goes above the summary. */
  notice: boolean;
}) {
  const aftermath = useCombatStage((s) => s.aftermath);
  const close = useCombatStage((s) => s.closeAftermath);
  const fighting = mode === 'encounter' || mode === 'battle' || mode === 'tactical';
  useEffect(() => {
    if (fighting && aftermath !== null) close();
  }, [fighting, aftermath, close]);
  if (fighting || aftermath === null) return null;
  // The summary takes the frame of the battle it follows.
  return (
    <div
      className={
        phone
          ? cx(styles.overlayFull, notice && styles.withNotice)
          : onGrid
            ? styles.overlayBottom
            : cx(styles.overlayBoard, notice && styles.withNotice, picking && styles.overlayAway)
      }
      inert={!phone && !onGrid && picking}
      data-slot="aftermath"
    >
      {notice && <LastStanding />}
      {aftermath}
    </div>
  );
}

/**
 * The stage: the town in town, the map in a dungeon and the map of the country outdoors in every mode, with the battle's overlays over it, and on a phone
 * the scene's and the encounter's, and the end screen after the game ends.
 *
 * Overlay slots: a card over the stage goes in the top slot with the prompts, the scene panel sits in the top corner on
 * a phone, where the screen has no page column, and a phone's encounter panel sits at the bottom center, above the action
 * bar. The battle board and the after-fight slot fill the stage, and a collapsed board sits at the bottom center. Each slot
 * positions its feature, and the
 * feature sizes itself.
 *
 * The stage follows the shown mode, which holds a fight on screen while the round that ended the game plays back.
 */
export function Stage() {
  const mode = useShownMode();
  // A restored save is another session. The town and each view of a fight start anew with it, so nothing of the old one
  // plays on, and no choice made there is for this one.
  const session = useTableStore((s) => s.game?.session_id);
  useSquareOnArrival();
  useFocusAcrossTown();
  const location = usePartyLocation();
  const aftermath = useCombatStage((s) => s.aftermath);
  // Below the phone breakpoint the battle and the summary after it fill the stage instead of floating over the map.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  // Where the page column fits, it has the room, and the stage has the map alone.
  const pageFits = usePageFits();
  const pageCollapsed = usePageCollapsed();
  const mapShown = useBattleMapShown();
  const momentsShown = useMomentsShown();
  // The board of a battle on the grid stays under its summary until the summary closes.
  const ended = useTacticalUi((s) => s.ended);
  const setEnded = useTacticalUi((s) => s.setEnded);
  const boardStays = mode !== 'tactical' && ended !== false;
  const top = useRef<HTMLDivElement>(null);
  // In town the notice is the first thing in the town's content instead, where it covers nothing.
  const outside =
    (mode === 'exploring' && location?.kind === 'dungeon') ||
    (mode === 'traveling' && location?.kind === 'wilderness');
  const lastStanding = useLastStanding() && outside;
  const noReferee = useNoReferee();
  // A summary that fills the stage takes the notice in, so neither covers the other.
  const noticeInSummary = noReferee && lastStanding && aftermath !== null && (phone || !boardStays);
  // On a phone, the bar of a person who stepped away, a question for this person, or the card about resting takes the top
  // of the stage too, so the room's card can't cover it.
  const asked = useQuestionShown();
  const steppedAway = hasSteppedAway(usePermissionContext());
  const standingOnTop = lastStanding && !noticeInSummary;
  const resting = useRestCardShown();
  const noticeOnTop = standingOnTop || steppedAway || asked || resting;
  const topHeight = useHeight(top, noticeOnTop);
  const boardOpen = useBoardOpen();
  // A referee picks a place on the map, so the board and the summary make way for it.
  const picking = useMapBus((s) => s.pick) !== null;
  const summaryCovers =
    aftermath !== null && !boardStays && mode !== 'encounter' && mode !== 'battle' && mode !== 'tactical';
  // Nothing under a board that fills the stage may take focus.
  const covered = !picking && ((mode === 'battle' && boardOpen) || summaryCovers);
  useFocusOnBattle(mode);
  // On the map of the country, the hex has a bar over the map where the screen has no page column, and the cards lie
  // under it or in the top corner. The map fits what they and an encounter leave of a phone's stage, and moves the party out from under them.
  const returning = mode === 'returning';
  const outdoors = location?.kind === 'wilderness' && !returning;
  const barShown =
    outdoors &&
    !pageFits &&
    mode !== 'tactical' &&
    !boardStays &&
    (mode !== 'battle' || (phone && mapShown)) &&
    !(phone && aftermath !== null);
  const bar = useRef<HTMLDivElement>(null);
  const barSize = useSize(bar, barShown);
  const cards = useSize(top, outdoors);
  // The encounter is a card over the foot of the map where the page column doesn't have it.
  const meetingOver = mode === 'encounter' && !(pageFits && !pageCollapsed);
  const meeting = useRef<HTMLDivElement>(null);
  const meetingSize = useSize(meeting, outdoors && meetingOver);
  const barHeight = barShown ? barSize.height + GAP : 0;
  const hasCards = outdoors && cards.height > 0;
  const inset = {
    top: barHeight + (phone && hasCards ? cards.height + GAP : 0),
    right: 0,
    bottom: outdoors && meetingOver ? meetingSize.height + EDGE : 0,
    left: 0,
  };
  const cover =
    hasCards && !phone
      ? { width: cards.width + 2 * EDGE, height: barHeight + cards.height + 2 * EDGE }
      : null;
  const hasMap = useTableStore((s) => s.game?.view.travel != null);
  useEffect(() => {
    // A part that fails here fails again where it renders, inside an error boundary.
    if (hasMap) void HexStagePart.preload().catch(() => undefined);
  }, [hasMap]);
  const holdJournal = useHoldJournal(
    (mode === 'battle' && boardOpen) || mode === 'tactical' || boardStays || aftermath !== null,
  );
  useEffect(() => {
    if (ended === 'summary' && aftermath === null) setEnded(false);
  }, [ended, aftermath, setEnded]);
  if (isEndedMode(mode)) {
    return (
      <div className={styles.stageRoot}>
        <EndScreen />
        <div className={styles.endRejoin}>
          <RejoinPrompt />
        </div>
      </div>
    );
  }
  // The game has no screen for a party on its way back to an adventure.
  const inTown = location?.kind !== 'dungeon' && !outdoors && !returning;
  // On a town page the cards are part of the page, and everywhere else they lie over the stage.
  const cardsInPage = inTown && mode !== 'tactical' && !boardStays;
  // Whether the place is news for the stage to read out. Beside the page column the panel draws nothing and only speaks.
  const sceneOnStage =
    !inTown && !outdoors && !returning && mode === 'exploring' && !(phone && aftermath !== null);
  return (
    <div className={styles.stageRoot}>
      <div className={styles.stageBase} inert={covered}>
        {mode === 'tactical' || boardStays ? (
          <TacticalStage key={session} />
        ) : returning ? (
          <div className={styles.roadStage}>
            <Resuming />
          </div>
        ) : outdoors ? (
          <Suspense fallback={<LoadingScreen compact />}>
            <HexStage inset={inset} cover={cover} />
          </Suspense>
        ) : inTown ? (
          <TownStage key={session} />
        ) : (
          <Suspense fallback={<LoadingScreen compact />}>
            <MapStage covered={covered} />
          </Suspense>
        )}
      </div>
      {/* Every layer here has the front, and the stage's keys wait for it, unless it's marked as beside the map: a notice, a
          friend's question, and the parts that say where the party is. */}
      <div className={styles.overlays} data-stage-layers="">
        {/* On a map, the prompts sit below the map's toolbar, so its level switcher stays usable during a pick. The
            cards follow them on the map. */}
        <div
          ref={top}
          data-stage-layers=""
          className={cx(
            styles.overlayTop,
            !inTown && !returning && styles.overlayBelowChrome,
            ((momentsShown && !cardsInPage) || noticeOnTop) && styles.overlaySpan,
            noticeOnTop && styles.overlayNotice,
            outdoors && styles.overlayOutdoors,
          )}
          style={outdoors ? ({ '--stage-place-height': `${barHeight}px` } as CSSProperties) : undefined}
        >
          <div className={styles.beside} data-beside="">
            <ConnectionBanner floating />
            <AwayBar className={styles.floatingBanner} />
            <RejoinPrompt />
            <SetOutCard className={styles.floatingBanner} />
          </div>
          <RestCard />
          {/* The map takes the pick, so its keys go on working. */}
          <div className={styles.beside} data-beside="">
            <PickPrompt />
            {standingOnTop && <LastStanding />}
            {(mode === 'encounter' || mode === 'tactical') && <FightLastStanding />}
            {!cardsInPage && <Moments place="map" holdJournal={holdJournal} />}
          </div>
        </div>
        <div className={styles.beside} data-beside="">
          <MomentsNews holdJournal={holdJournal} />
          <PlaceNewsAnnouncer />
          <WayAnnouncer />
        </div>
        <DirectionKeys />
        <HexKeys />
        {barShown && (
          <div ref={bar} className={styles.overlayPlace} data-beside="">
            <HexPlaceBar />
          </div>
        )}
        {/* The scene panel stays mounted until a restore, so it follows the party through the town and each fight
            and knows an arrival from a page load. Beside the page column it draws nothing and announces each new
            place. On a phone the fight's summary fills the stage, so the scene card shows after Close. */}
        <div
          className={
            sceneOnStage && !pageFits
              ? cx(styles.overlayCorner, noticeOnTop && styles.underNotice)
              : undefined
          }
          style={noticeOnTop ? ({ '--stage-top-height': `${topHeight}px` } as CSSProperties) : undefined}
          hidden={!sceneOnStage}
          data-beside=""
        >
          <ScenePanel key={session} docked={pageFits} onStage={sceneOnStage} underNotice={noticeOnTop} />
        </div>
        {/* The page column has the encounter. On a phone, and while the column is folded, it is a card over the map. */}
        {meetingOver && (
          <div className={cx(styles.overlayBottom, styles.overlayMeeting)} data-beside="">
            <div ref={meeting} className={styles.meetingFrame}>
              <EncounterPanel key={session} />
            </div>
          </div>
        )}
        {/* The board keeps one place in the tree at every width, so its playback goes on when the window
            narrows. On a phone, Map hides the view without unmounting it, so its scroll position and playback
            stay. */}
        {mode === 'battle' && (
          <div
            className={
              phone
                ? cx(styles.overlayFull, mapShown && styles.overlayAway)
                : boardOpen
                  ? cx(styles.overlayBoard, picking && styles.overlayAway)
                  : styles.overlayBottom
            }
            inert={phone ? mapShown : boardOpen && picking}
            data-beside={phone || boardOpen ? undefined : ''}
          >
            <BattleBoard key={session} />
          </div>
        )}
        {mode === 'battle' && phone && mapShown && (
          <div className={styles.overlayBottom} data-beside="">
            <BackToBattle />
          </div>
        )}
        <AftermathSlot
          mode={mode}
          phone={phone}
          onGrid={boardStays}
          picking={picking}
          notice={noticeInSummary}
        />
        <div className={styles.beside} data-beside="">
          <RestoreAftermath />
          <EncounterEndAnnouncer />
          <MeetingAnnouncer />
        </div>
      </div>
    </div>
  );
}
