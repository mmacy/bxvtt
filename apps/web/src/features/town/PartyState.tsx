/** The notice above every page of the town while the party's expedition is still open there, or while the party is fallen. */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  useCanSend,
  useFocusRescue,
  useGame,
  useIsReferee,
  useNoReferee,
  usePlayerView,
  useSendCommand,
  useTableUi,
} from '@/app';
import { Badge, Banner, Button, ConfirmDialog, cx } from '@/ui';
import { usePlayAs, useTempleButton } from '@/features/table/LastStanding';
import { useTellReason } from './hooks';
import styles from './PartyState.module.css';

/** What keeps the party in town: it has fallen, or its expedition is still open. A fallen party can't end one. */
export function usePartyState(): 'fallen' | 'open' | null {
  const view = usePlayerView();
  const mode = useGame()?.mode;
  if (view === null || mode !== 'town') return null;
  if (view.party_fallen) return 'fallen';
  return view.expedition_open ? 'open' : null;
}

/**
 * The party's state in town. It stays mounted while there is nothing to say, so focus on a button that goes moves to the
 * page below it. While the expedition is open the notice stays at the top of a page that scrolls, because the party can
 * lose experience by spending there.
 *
 * @param stage - The element that scrolls, which keeps what takes focus clear of the notice.
 * @param underBar - Whether a page's bar stays at the top of the stage, above the notice.
 */
export function PartyState({ stage, underBar }: { stage: RefObject<HTMLElement | null>; underBar: boolean }) {
  const state = usePartyState();
  const rescue = useFocusRescue();
  const notice = useRef<HTMLDivElement>(null);
  const stays = state === 'open';
  useLayoutEffect(() => {
    const element = notice.current;
    const scroller = stage.current;
    if (!stays || element === null || scroller === null) return;
    const measure = () => scroller.style.setProperty('--town-notice', `${element.offsetHeight}px`);
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      scroller.style.removeProperty('--town-notice');
    };
  }, [stage, stays]);
  return (
    <div ref={rescue} className={cx(styles.host, stays && styles.stays, underBar && styles.underBar)}>
      {state !== null && (
        <div ref={notice} className={styles.space}>
          {state === 'fallen' ? <Fallen /> : <ExpeditionOpen />}
        </div>
      )}
    </div>
  );
}

/** The expedition isn't over: what the party loses by waiting, or by ending it now, and the button that ends it. */
function ExpeditionOpen() {
  const view = usePlayerView();
  const ruleset = useGame()?.ruleset;
  const mayEnd = useCanSend('end_expedition').allowed;
  const { send, pendingType } = useSendCommand();
  const tell = useTellReason();
  // With experience as it comes, the party has it already.
  const counts = ruleset?.xp_award_timing === 'on_return';
  const end = async () => {
    const result = await send({ command_type: 'end_expedition' }, { display: 'inline' });
    if (result.status !== 'accepted') tell(result.message);
  };
  return (
    <Banner
      tone="warning"
      icon="footprints"
      announce="status"
      className={styles.notice}
      actions={
        mayEnd ? (
          <Button
            size="sm"
            variant="primary"
            loading={pendingType === 'end_expedition'}
            onClick={() => void end()}
          >
            End the expedition
          </Button>
        ) : undefined
      }
    >
      <Badge tone="warning">Expedition open</Badge>
      {counts && ' Spending coin before the expedition ends can cost the party XP.'}
      {counts &&
        (view?.away ?? []).length > 0 &&
        ' Characters left in town get no XP from the expedition, and their treasure earns none.'}
    </Banner>
  );
}

/** The party has fallen: what that stops, whom the party can still raise or go on as, the saves, and the end of the game. */
function Fallen() {
  const noReferee = useNoReferee();
  const referee = useIsReferee();
  const openSaves = useTableUi((s) => s.setSavesOpen);
  const giveUp = useCanSend('leave_adventure');
  const { buttons, dialog } = usePlayAs();
  const temple = useTempleButton();
  const { send } = useSendCommand();
  const tell = useTellReason();
  const [asking, setAsking] = useState(false);
  const chooses = noReferee || referee;
  const open = usePlayerView()?.expedition_open === true;
  const awardsOnReturn = useGame()?.ruleset?.xp_award_timing === 'on_return';
  const xpWaits = open && awardsOnReturn;
  const actions = [
    temple,
    ...(noReferee ? buttons : []),
    chooses && (
      <Button key="saves" size="sm" variant="secondary" onClick={() => openSaves(true)}>
        {noReferee ? 'Restore a save' : 'View saves'}
      </Button>
    ),
    // A referee with the lens off reads that the lens is off. Nobody else sees a button that isn't theirs.
    (giveUp.allowed || referee) && (
      <Button
        key="end"
        size="sm"
        variant="secondary"
        disabled={!giveUp.allowed}
        disabledReason={giveUp.reason}
        onClick={() => setAsking(true)}
      >
        End the game
      </Button>
    ),
  ].filter(Boolean);
  return (
    <>
      <Banner
        tone="danger"
        icon="skull"
        announce="status"
        className={styles.notice}
        actions={actions.length > 0 ? actions : undefined}
      >
        <Badge tone="danger">Fallen</Badge>
        {" The party can't win until one of the fallen stands again."}
      </Banner>
      {dialog}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="End the game?"
        description={
          xpWaits
            ? 'You give up the rescue for everyone. The party loses any XP still due for this expedition.'
            : 'You give up the rescue for everyone.'
        }
        confirmLabel="End the game"
        tone="danger"
        onConfirm={async () => {
          const result = await send({ command_type: 'leave_adventure' }, { display: 'inline' });
          if (result.status !== 'accepted') tell(result.message);
        }}
      />
    </>
  );
}
