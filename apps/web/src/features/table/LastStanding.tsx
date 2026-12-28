/**
 * The notice when nobody whom a player orders is left standing, outside a fight.
 *
 * - At a table with a referee, the only person left is a retainer or a companion whose orders the referee gives.
 *   The game goes on then, but no player can act for anyone, so the notice says what the party can still do.
 * - In a game with no referee, no player character stands. The server says who does, and any of them can take over.
 */
import { partyMovesAbout } from '@bxvtt/shared/protocol';
import { describeRejections, joinList, memberName, possessive } from '@bxvtt/shared/text';
import { useState, type ReactElement, type ReactNode } from 'react';
import {
  canSendCommand,
  partyHere,
  useCanSend,
  useCompany,
  useGame,
  useGameMode,
  useIsReferee,
  useNoReferee,
  usePermissionContext,
  usePlayerView,
  useRefereeLens,
  useRefereePerson,
  useSendCommand,
  useTableStoreApi,
  useTableUi,
  useTextContext,
  type CompanyEntry,
} from '@/app';
import { Banner, Button, cx } from '@/ui';
import { NO_CHARACTER_STANDS } from '@/features/combat';
import { useWalk, walkableWayOut } from '@/features/explore';
import { PromoteDialog, usePromotions } from '@/features/sheet/Promote';
import { usePlaceInText } from '@/features/town/hooks';
import { useTownUi } from '@/features/town/townUi';
import styles from './LastStanding.module.css';

/** Whether someone is on their feet, neither dead nor turned to stone. */
function standing(person: CompanyEntry): boolean {
  return !person.dead && !(person.member ?? person.companion).conditions.includes('petrified');
}

/**
 * The one person left standing outside a fight, when no player gives their orders. It's `null`
 * while anyone else stands, and when a player orders the one who does.
 */
function useOnlyOneLeft(): CompanyEntry | null {
  const mode = useGameMode();
  const company = useCompany();
  if (!partyMovesAbout(mode)) return null;
  const left = company.filter(standing);
  const [only] = left;
  if (only === undefined || left.length > 1) return null;
  return only.orderSeat === null ? only : null;
}

/** Whether the notice shows now: outside an encounter and a fight, when nobody whom a player orders stands. */
export function useLastStanding(): boolean {
  const mode = useGameMode();
  const noReferee = useNoReferee();
  const only = useOnlyOneLeft();
  const last = useGame()?.last_standing ?? null;
  if (noReferee) return last !== null && partyMovesAbout(mode);
  return only !== null;
}

/** The names of the dead whom the temple can raise for a fee the party can pay. */
function useRaisable(): string[] {
  const view = usePlayerView();
  const company = useCompany();
  if (view === null) return [];
  const price = view.town_healing_prices['raise_dead'];
  if (price === undefined || price > (view.town_healing_funds_gp ?? 0)) return [];
  return company
    .filter((person) => person.dead && view.town_healing_rejections[person.id]?.['raise_dead']?.length === 0)
    .map((person) => person.name);
}

/**
 * Who is left, what the party can still do, and the buttons for it. It draws nothing at any other time, or in a town where
 * the party is fallen, whose own notice has the same buttons.
 */
export function LastStanding() {
  const shown = useLastStanding();
  const noReferee = useNoReferee();
  const fallen = usePlayerView()?.party_fallen === true;
  const inTown = useGameMode() === 'town';
  if (!shown || (fallen && inTown)) return null;
  return noReferee ? <NobodyPlays /> : <OnlyOneLeft />;
}

/**
 * In a game with no referee where no player character stands, a button for each retainer or companion whom someone can go
 * on as. Render `dialog` where it stays while the dialog is open.
 */
export function usePlayAs(): { buttons: ReactElement[]; dialog: ReactNode } {
  const last = useGame()?.last_standing ?? [];
  const ctx = useTextContext();
  const reasons = usePlayerView()?.promote_rejections;
  const promotions = usePromotions();
  const permissions = usePermissionContext();
  const [asking, setAsking] = useState<{ memberId: string; open: boolean } | null>(null);
  const reasonFor = (id: string) =>
    describeRejections(reasons?.[id] ?? [], ctx)[0] ??
    canSendCommand(permissions, 'promote_retainer', id).reason;
  return {
    buttons: last.map((id) => (
      <Button
        key={id}
        size="sm"
        variant={last.length === 1 ? 'primary' : 'secondary'}
        disabled={!promotions.has(id)}
        disabledReason={reasonFor(id)}
        onClick={() => setAsking({ memberId: id, open: true })}
      >
        Play as {memberName(id, ctx)}
      </Button>
    )),
    dialog: asking !== null && (
      <PromoteDialog
        key={asking.memberId}
        memberId={asking.memberId}
        open={asking.open}
        onOpenChange={(open) => setAsking({ ...asking, open })}
      />
    ),
  };
}

/** Opens the temple's page when the party can pay it to raise someone, or `null` when it can't or the page is open. */
export function useTempleButton(): ReactElement | null {
  const raisable = useRaisable();
  const onTemple = useTownUi((s) => s.section === 'temple');
  const setSection = useTownUi((s) => s.setSection);
  const place = usePlaceInText('temple');
  if (raisable.length === 0 || onTemple) return null;
  return (
    <Button key="temple" size="sm" variant="primary" onClick={() => setSection('temple')}>
      {`Go to ${place}`}
    </Button>
  );
}

/** In a game with no referee: a retainer or a companion becomes a player character, and the game goes on. */
function NobodyPlays() {
  const inTown = useGameMode() === 'town';
  const openSaves = useTableUi((s) => s.setSavesOpen);
  const { buttons, dialog } = usePlayAs();
  const actions = [
    ...buttons,
    <Button key="saves" size="sm" variant="secondary" onClick={() => openSaves(true)}>
      Restore a save
    </Button>,
  ];
  return (
    <>
      <Banner
        tone="danger"
        icon="skull"
        announce="status"
        className={cx(styles.notice, inTown && styles.inTown)}
        title={NO_CHARACTER_STANDS}
        actions={actions}
      />
      {dialog}
    </>
  );
}

/**
 * In a dungeon of a game with a map, for the last retainer: the walk to the way out, and on the entrance **Leave
 * dungeon**. `null` where the party knows no route there, or the reader may give neither order.
 */
function useWayOutButton(): ReactElement | null {
  const store = useTableStoreApi();
  const view = usePlayerView();
  const ctx = useTextContext();
  const mayWalk = useCanSend('move_party').allowed;
  const mayLeave = useCanSend('leave_dungeon').allowed;
  const { send, pendingType } = useSendCommand();
  const { walkTo } = useWalk();
  if (view?.travel == null) return null;
  if (partyHere(view)?.atEntrance === true) {
    if (!mayLeave) return null;
    const [reason] = describeRejections(view.travel.leave_dungeon_rejections, ctx);
    return (
      <Button
        key="leave"
        size="sm"
        variant="primary"
        icon="door"
        loading={pendingType === 'leave_dungeon'}
        disabled={reason !== undefined}
        disabledReason={reason}
        onClick={() => void send({ command_type: 'leave_dungeon' })}
      >
        Leave dungeon
      </Button>
    );
  }
  const out = walkableWayOut(store, view);
  if (out === null || !mayWalk) return null;
  return (
    <Button
      key="walk"
      size="sm"
      variant="primary"
      icon="footprints"
      onClick={() => {
        if (store.getState().walk?.to.kind !== 'way_out') walkTo(out);
      }}
    >
      Walk to exit
    </Button>
  );
}

/** At a table with a referee: the one person left, and what the party can still do. */
function OnlyOneLeft() {
  const last = useOnlyOneLeft();
  const mode = useGameMode();
  const referee = useIsReferee();
  const lens = useRefereeLens();
  const raisable = useRaisable();
  const view = usePlayerView();
  const legal = view?.can_travel_to_town ?? false;
  const temple = view?.town_service_kinds.includes('temple') === true;
  const mayTravel = useCanSend('travel_to_town').allowed;
  const { send, pendingType } = useSendCommand();
  const templeButton = useTempleButton();
  const wayOutButton = useWayOutButton();
  const showPerson = useRefereePerson((s) => s.show);
  const openSaves = useTableUi((s) => s.setSavesOpen);
  if (last === null) return null;

  const inTown = mode === 'town';
  const retainer = last.kind === 'retainer';
  const lost = inTown && retainer && raisable.length === 0;
  // On a map the party goes by road, and the buttons and the march say all that it can do.
  const onMap = view?.travel != null;
  const body = !retainer
    ? `${referee ? 'You give' : 'The referee gives'} ${possessive(last.name)} orders.`
    : !inTown
      ? onMap
        ? undefined
        : `The party can return to town${temple ? ', where the temple might raise the dead' : ''}.`
      : lost
        ? `${temple ? "The temple can't help. " : ''}${referee ? 'You decide' : 'The referee decides'} what happens next.`
        : `The temple can raise ${joinList(raisable, 'or')}.`;

  const actions = [
    retainer && !inTown && legal && mayTravel && (
      <Button
        key="travel"
        size="sm"
        variant="primary"
        icon="footprints"
        loading={pendingType === 'travel_to_town'}
        onClick={() => void send({ command_type: 'travel_to_town' })}
      >
        Return to town
      </Button>
    ),
    retainer && mode === 'exploring' && wayOutButton,
    retainer && inTown && templeButton,
    referee && lens && (
      <Button key="person" size="sm" variant="secondary" onClick={() => showPerson(last.id)}>
        {retainer ? 'Set terms' : 'Referee panel'}
      </Button>
    ),
    referee && lost && (
      <Button key="saves" size="sm" variant="secondary" onClick={() => openSaves(true)}>
        View saves
      </Button>
    ),
  ].filter(Boolean);

  return (
    <Banner
      tone="danger"
      icon="skull"
      announce="status"
      className={inTown ? styles.inTown : undefined}
      title={`Only ${last.name} still stands`}
      actions={actions.length > 0 ? actions : undefined}
    >
      {body}
    </Banner>
  );
}
