/**
 * Taking over a retainer whose employer is dead, or in a game with no referee anyone who stands while no player character
 * does. The person who played the employer gets the retainer as their new
 * character, and a referee can promote the retainer for them. bxapi says who can be promoted in
 * `promote_rejections`, which is empty during a fight.
 */
import { formatCopper, possessive } from '@bxvtt/shared/text';
import { useMemo, useState } from 'react';
import {
  PersonToken,
  canSendCommand,
  levelClassLine,
  useCombatStage,
  useCompany,
  useGame,
  useNoReferee,
  usePermissionContext,
  usePlayerView,
  useSendCommand,
  useTableUi,
  type CompanyEntry,
} from '@/app';
import { NO_CHARACTER_STANDS } from '@/features/combat';
import { Banner, Button, Dialog, Icon } from '@/ui';
import { focusWhenSettled } from './focusAfter';
import { sheetName, useCloseWhenGone, useReturnToPerson } from './sheetFocus';
import styles from './people.module.css';

/** A retainer or a companion whom the viewer may promote now. */
export interface Promotion {
  retainer: CompanyEntry;
  /** The character the retainer works for, or `null` for a companion. */
  employer: CompanyEntry | null;
  /** Whether the viewer played the employer, so the retainer becomes their own character. */
  forViewer: boolean;
}

/**
 * The people the viewer may promote now, by member ID, in marching order. bxapi accepts a dead retainer too, but
 * nobody is offered one to play. The map is empty while a round plays back, so it never tells how the fight ends.
 */
export function usePromotions(): ReadonlyMap<string, Promotion> {
  const company = useCompany();
  const rejections = usePlayerView()?.promote_rejections;
  const permissions = usePermissionContext();
  const noReferee = useNoReferee();
  const playing = useCombatStage((s) => s.playing);
  return useMemo(() => {
    const promotions = new Map<string, Promotion>();
    if (playing) return promotions;
    for (const retainer of company) {
      if (retainer.dead) continue;
      // Someone with no entry can't be promoted here and now, and an empty list means that bxapi accepts it.
      if (rejections?.[retainer.id]?.length !== 0) continue;
      const employer = company.find((person) => person.id === retainer.member?.retainer?.employer_id) ?? null;
      // At a table with a referee, the referee rules on a companion.
      if (employer === null && !noReferee) continue;
      if (!canSendCommand(permissions, 'promote_retainer', retainer.id).allowed) continue;
      // With no referee, a companion who takes over becomes the character of whoever asks.
      const forViewer = retainer.yours || (noReferee && employer === null);
      promotions.set(retainer.id, { retainer, employer, forViewer });
    }
    return promotions;
  }, [company, rejections, permissions, noReferee, playing]);
}

/**
 * The promotions that the party panel, a sheet, and the retainers' page offer. In a game with no referee, when no player
 * character stands, the notice that says so has the one control for each, so everything else offers none.
 */
export function useOfferedPromotions(): ReadonlyMap<string, Promotion> {
  const promotions = usePromotions();
  const noReferee = useNoReferee();
  const nobodyStands = (useGame()?.last_standing ?? null) !== null;
  return noReferee && nobodyStands ? NO_PROMOTIONS : promotions;
}

const NO_PROMOTIONS: ReadonlyMap<string, Promotion> = new Map();

/** The words on a control that promotes a retainer. A referee promotes them for someone else. */
export function promoteLabel({ retainer, forViewer }: Promotion): string {
  return forViewer ? `Play as ${retainer.name}` : 'Promote';
}

/** What the promotion ends, or `null` for a retainer who works for nothing and is owed nothing. */
function payLine({ retainer }: Promotion): string | null {
  const terms = retainer.member?.retainer;
  if (terms == null) return null;
  const owed = terms.owed_cp > 0 ? `no longer owes them ${formatCopper(terms.owed_cp)}` : null;
  if (terms.wage_cp_per_day === 0) return owed === null ? null : `The party ${owed}.`;
  return `The party stops paying them a wage${owed === null ? '' : ` and ${owed}`}.`;
}

export interface PromoteDialogProps {
  /** The retainer. */
  memberId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Asks before a retainer becomes a player character, says what changes, and sends `promote_retainer`. */
export function PromoteDialog({ memberId, open, onOpenChange }: PromoteDialogProps) {
  const live = usePromotions().get(memberId) ?? null;
  // An accepted promotion reaches the game before the dialog closes, so the dialog keeps what it asked about.
  const [asked, setAsked] = useState(live);
  if (live !== null && live !== asked) setAsked(live);
  const { send, pending } = useSendCommand();
  const [refusal, setRefusal] = useState<string | null>(null);
  const returnFocus = useReturnToPerson(memberId);
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const noReferee = useNoReferee();
  const close = () => {
    setRefusal(null);
    onOpenChange(false);
  };
  useCloseWhenGone(open && live === null && !pending, close);
  if (asked === null) return null;
  const { retainer, employer, forViewer } = asked;
  const pay = payLine(asked);

  const promote = async () => {
    setRefusal(null);
    const result = await send(
      { command_type: 'promote_retainer', member_id: memberId },
      { display: 'inline' },
    );
    if (result.status === 'accepted') {
      close();
      // At a table with a referee the player goes on as this person, so their sheet takes the place of the dead
      // character's. A referee who promotes someone for a player stays where they were, and so does everyone with no referee.
      if (forViewer && !noReferee) {
        openSheet(memberId);
        focusWhenSettled(() => (useTableUi.getState().sheetMemberId === memberId ? sheetName() : null));
      }
    } else if ('message' in result) setRefusal(result.message);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={forViewer ? `Play as ${retainer.name}?` : `Promote ${retainer.name}?`}
      size="sm"
      hideClose={noReferee}
      returnFocus={returnFocus}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={() => void promote()}>
            {promoteLabel(asked)}
          </Button>
        </>
      }
    >
      <div className={styles.promotion} aria-hidden="true">
        {employer !== null && (
          <>
            <PersonToken id={employer.id} person={employer} size={48} />
            <Icon name="arrow-right" size={20} />
          </>
        )}
        <PersonToken id={retainer.id} person={retainer} size={64} coin={false} />
      </div>
      <ul className={styles.points}>
        <li>They get a full share of experience and treasure.</li>
        {pay !== null && <li>{pay}</li>}
      </ul>
      {refusal !== null && (
        <Banner
          tone="danger"
          title={
            forViewer ? `Couldn't make ${retainer.name} your character` : `Couldn't promote ${retainer.name}`
          }
          className={styles.refusal}
        >
          {refusal}
        </Banner>
      )}
    </Dialog>
  );
}

/**
 * The banner at the top of the sheet of someone who can take over.
 *
 * @param promotion - The retainer's entry from `usePromotions`.
 * @param onPromote - Opens the dialog.
 */
export function PromoteBanner({ promotion, onPromote }: { promotion: Promotion; onPromote: () => void }) {
  const { retainer, employer, forViewer } = promotion;
  const player = retainer.orderedBy?.name ?? null;
  return (
    <Banner
      tone="info"
      icon="user"
      announce="none"
      title={employer?.dead === true ? `${employer.name} is dead` : NO_CHARACTER_STANDS}
      actions={
        <Button
          size="sm"
          variant="primary"
          aria-label={forViewer ? undefined : `Promote ${retainer.name}`}
          onClick={onPromote}
        >
          {promoteLabel(promotion)}
        </Button>
      }
    >
      {forViewer
        ? `${retainer.name} can become your character.`
        : player === null
          ? `${retainer.name} can become a player character.`
          : `${retainer.name} can become ${possessive(player)} character.`}
    </Banner>
  );
}

/**
 * The retainers of a dead character, on the dead character's own sheet, each with a button to take them over.
 *
 * @param employerId - The dead character.
 * @param onPromote - Opens the dialog for a retainer.
 */
export function FallenRetainers({
  employerId,
  onPromote,
}: {
  employerId: string;
  onPromote: (memberId: string) => void;
}) {
  const promotions = [...useOfferedPromotions().values()].filter(
    ({ employer }) => employer?.id === employerId,
  );
  const [first] = promotions;
  if (first === undefined) return null;
  return (
    <section className={styles.fallen} aria-labelledby="sheet-fallen">
      <h3 id="sheet-fallen" className={styles.heading}>
        {first.forViewer ? 'Play as a retainer' : 'Retainers'}
      </h3>
      <ul className={styles.people}>
        {promotions.map(({ retainer, forViewer }) => (
          <li key={retainer.id} className={styles.personRow}>
            <PersonToken id={retainer.id} person={retainer} size={32} />
            <span className={styles.personText}>
              <span className={styles.personName}>{retainer.name}</span>
              {retainer.member !== null && (
                <span className={styles.personLine}>{levelClassLine(retainer.member)}</span>
              )}
            </span>
            <Button
              size="sm"
              variant="secondary"
              aria-label={forViewer ? `Play as ${retainer.name}` : `Promote ${retainer.name}`}
              onClick={() => onPromote(retainer.id)}
            >
              {forViewer ? 'Play' : 'Promote'}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
