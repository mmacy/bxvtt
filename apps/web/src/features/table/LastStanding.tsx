/**
 * The notice when the only person of the party left standing is one whom no player orders: a retainer who deserts, or a
 * companion whom the referee controls. The game goes on then, but no player can act for anyone, so the notice says
 * what the party can still do.
 */
import { joinList } from '@bxvtt/shared/text';
import {
  useCanSend,
  useCompany,
  useGameMode,
  useIsReferee,
  usePlayerView,
  useRefereeLens,
  useRefereePerson,
  useSendCommand,
  useTableUi,
  type CompanyEntry,
} from '@/app';
import { Banner, Button } from '@/ui';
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
export function useLastStanding(): CompanyEntry | null {
  const mode = useGameMode();
  const company = useCompany();
  if (mode !== 'town' && mode !== 'exploring') return null;
  const left = company.filter(standing);
  const [only] = left;
  if (only === undefined || left.length > 1) return null;
  return only.deserting || only.companion !== null ? only : null;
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
  const last = useLastStanding();
  const mode = useGameMode();
  const referee = useIsReferee();
  const lens = useRefereeLens();
  const raisable = useRaisable();
  const legal = usePlayerView()?.can_travel_to_town ?? false;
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
      ? "They're deserting and won't follow orders. The party can still travel to town, where the temple might raise the dead."
      : lost
        ? `They're deserting and won't follow orders, and the temple can't help. ${referee ? 'You decide' : 'The referee decides'} what happens next.`
        : `They're deserting and won't follow orders, but the temple can raise ${joinList(raisable, 'or')}.`;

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
        Travel to town
      </Button>
    ),
    last.deserting && inTown && !lost && !onTemple && (
      <Button key="temple" size="sm" variant="primary" onClick={() => setSection('temple', null, null)}>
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
