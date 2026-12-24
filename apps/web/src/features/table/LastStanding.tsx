/**
 * The notice when nobody whom a player orders is left standing, outside a fight.
 *
 * - At a table with a referee, the only person left is a retainer who deserts, or a companion whom the referee controls.
 *   The game goes on then, but no player can act for anyone, so the notice says what the party can still do.
 * - In a game with no referee, no player character stands. The server says who does, and a retainer can take over.
 */
import { describeRejections, joinList, memberName } from '@bxvtt/shared/text';
import { useState } from 'react';
import {
  useCanSend,
  useCompany,
  useGame,
  useGameMode,
  useIsReferee,
  useNoReferee,
  usePlayerView,
  useRefereeLens,
  useRefereePerson,
  useSendCommand,
  useTableUi,
  useTextContext,
  type CompanyEntry,
} from '@/app';
import { Banner, Button, cx } from '@/ui';
import { desertingText, NO_CHARACTER_STANDS, takesOrders } from '@/features/combat';
import { PromoteDialog, usePromotions } from '@/features/sheet/Promote';
import { useTownUi } from '@/features/town/townUi';
import styles from './LastStanding.module.css';

/** Whether someone is on their feet, neither dead nor turned to stone. */
function standing(person: CompanyEntry): boolean {
  return !person.dead && !(person.member ?? person.companion).conditions.includes('petrified');
}

/**
 * The one person left standing, in town or in a dungeon outside a fight, when no player gives their orders. It's `null`
 * while anyone else stands, and when a player orders the one who does.
 */
function useOnlyOneLeft(): CompanyEntry | null {
  const mode = useGameMode();
  const company = useCompany();
  if (mode !== 'town' && mode !== 'exploring') return null;
  const left = company.filter(standing);
  const [only] = left;
  if (only === undefined || left.length > 1) return null;
  return only.deserting || only.companion !== null ? only : null;
}

/** Whether the notice shows now: in town or while exploring, when nobody whom a player orders stands. */
export function useLastStanding(): boolean {
  const mode = useGameMode();
  const noReferee = useNoReferee();
  const only = useOnlyOneLeft();
  const last = useGame()?.last_standing ?? null;
  if (noReferee) return last !== null && (mode === 'town' || mode === 'exploring');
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

/** Who is left, what the party can still do, and the buttons for it. It draws nothing at any other time. */
export function LastStanding() {
  const shown = useLastStanding();
  const noReferee = useNoReferee();
  if (!shown) return null;
  return noReferee ? <NobodyPlays /> : <OnlyOneLeft />;
}

/** In a game with no referee: a retainer who takes orders can become a player character, and the game goes on. */
function NobodyPlays() {
  const last = useGame()?.last_standing ?? null;
  const inTown = useGameMode() === 'town';
  const ctx = useTextContext();
  const reasons = usePlayerView()?.promote_rejections;
  const promotions = usePromotions();
  const openSaves = useTableUi((s) => s.setSavesOpen);
  const [asking, setAsking] = useState<{ memberId: string; open: boolean } | null>(null);
  if (last === null) return null;
  const names = last.member_ids.map((id) => memberName(id, ctx));
  const body =
    last.kind === 'companion'
      ? `${takesOrders(names)}, and a new character can join the party ${inTown ? 'here' : 'in town'}.`
      : last.kind === 'deserters'
        ? desertingText(names)
        : null;
  const actions = [
    ...(last.kind === 'retainer'
      ? last.member_ids.map((id) => (
          <Button
            key={id}
            size="sm"
            variant={last.member_ids.length === 1 ? 'primary' : 'secondary'}
            disabled={!last.may_play_on.includes(id) || !promotions.has(id)}
            disabledReason={describeRejections(reasons?.[id] ?? [], ctx)[0] ?? null}
            onClick={() => setAsking({ memberId: id, open: true })}
          >
            Play on as {memberName(id, ctx)}
          </Button>
        ))
      : []),
    ...(last.kind === 'companion'
      ? []
      : [
          <Button key="saves" size="sm" variant="secondary" onClick={() => openSaves(true)}>
            Restore a save
          </Button>,
        ]),
  ];
  return (
    <>
      <Banner
        tone="danger"
        icon="skull"
        announce="status"
        className={cx(styles.notice, inTown && styles.inTown)}
        title={NO_CHARACTER_STANDS}
        actions={actions.length > 0 ? actions : undefined}
      >
        {body}
      </Banner>
      {asking !== null && (
        <PromoteDialog
          key={asking.memberId}
          memberId={asking.memberId}
          open={asking.open}
          onOpenChange={(open) => setAsking({ ...asking, open })}
        />
      )}
    </>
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
  const onTemple = useTownUi((s) => s.section === 'temple');
  const setSection = useTownUi((s) => s.setSection);
  const showPerson = useRefereePerson((s) => s.show);
  const openSaves = useTableUi((s) => s.setSavesOpen);
  if (last === null) return null;

  const inTown = mode === 'town';
  const lost = inTown && last.deserting && raisable.length === 0;
  const body = !last.deserting
    ? `${referee ? 'You control them' : 'The referee controls them'} and can act for the party.`
    : !inTown
      ? `${last.name} is deserting. The party can still return to town${temple ? ', where the temple might raise the dead' : ''}.`
      : lost
        ? `${last.name} is deserting${temple ? ", and the temple can't help" : ''}. ${referee ? 'You decide' : 'The referee decides'} what happens next.`
        : `${last.name} is deserting, but the temple can raise ${joinList(raisable, 'or')}.`;

  const actions = [
    last.deserting && !inTown && legal && mayTravel && (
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
    last.deserting && inTown && !lost && !onTemple && (
      <Button key="temple" size="sm" variant="primary" onClick={() => setSection('temple')}>
        Visit the temple
      </Button>
    ),
    referee && lens && (
      <Button key="person" size="sm" variant="secondary" onClick={() => showPerson(last.id)}>
        {last.deserting ? 'Set terms' : 'Referee panel'}
      </Button>
    ),
    referee && lost && (
      <Button key="saves" size="sm" variant="secondary" onClick={() => openSaves(true)}>
        Open saves
      </Button>
    ),
  ].filter(Boolean);

  return (
    <Banner
      tone="danger"
      icon="skull"
      announce="status"
      className={inTown ? styles.inTown : undefined}
      title={`Only ${last.name} is left`}
      actions={actions.length > 0 ? actions : undefined}
    >
      {body}
    </Banner>
  );
}
