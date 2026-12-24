/** The party's player characters as employers, and the retainers who work for each of them. */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { count, formatCopper, possessive, shareShort, signed, wagePhrase } from '@bxvtt/shared/text';
import { useState } from 'react';
import { PersonToken, isDeserting, shortClassLine, useCanSend, useParty, usePlayerView } from '@/app';
import { Badge, BadgePopover, Button, LinkButton, Panel, cx } from '@/ui';
import { PromoteDialog, promoteLabel, useOfferedPromotions, type Promotion } from '../sheet/Promote';
import { DismissDialog } from './DismissDialog';
import { useFirstReason } from './hooks';
import { usePanelHeading } from './parts';
import { isDead, limitSpoken, livingRetainers, playerCharacters, type Retainer } from './hiring';
import styles from './Retainers.module.css';

function ReputationBadge({ member }: { member: MemberView }) {
  const reputation = member.reputation ?? 0;
  if (reputation >= 0) return null;
  const label = reputation <= -2 ? 'Very bad reputation' : 'Bad reputation';
  return (
    <BadgePopover
      tone="warning"
      buttonLabel={`${label}: show why`}
      popoverLabel={label}
      content={`People for hire are less likely to accept ${member.name}'s offers. A reputation gets worse when a retainer leaves while still owed.`}
    >
      {label}
    </BadgePopover>
  );
}

function RetainerRow({
  member,
  settling,
  promotion,
  onPromote,
  onDismiss,
}: {
  member: Retainer;
  settling: boolean;
  /** Set when their employer is dead and the viewer may make them a player character. */
  promotion: Promotion | null;
  onPromote: () => void;
  onDismiss: () => void;
}) {
  const view = usePlayerView();
  const dismissal = useCanSend('dismiss_retainer', member.id);
  const firstReason = useFirstReason();
  const { retainer } = member;
  const dead = isDead(member);
  const refusals = view?.town_dismiss_rejections?.[member.id];
  const reason = firstReason(refusals, 'dismiss_retainer');
  const terms = `${shortClassLine(member)}, ${wagePhrase(retainer.wage_cp_per_day)}, ${shareShort(retainer.treasure_share_pct)}`;
  return (
    <li className={styles.staffRow}>
      <PersonToken id={member.id} size={24} />
      <div className={styles.who}>
        <span className={styles.nameLine}>
          <span className={styles.name}>{member.name}</span>
          {dead && <span className="visually-hidden">, dead</span>}
          {!dead && isDeserting(member, view?.party ?? []) && (
            <Badge tone="danger" icon="footprints">
              Deserting
            </Badge>
          )}
          {retainer.owed_cp > 0 && !settling && (
            <Badge tone="warning">{`Owed ${formatCopper(retainer.owed_cp)}`}</Badge>
          )}
        </span>
        <span className={styles.sub}>{terms}</span>
        {promotion !== null && (
          <LinkButton
            className={styles.promote}
            aria-label={promotion.forViewer ? undefined : `Promote ${member.name}`}
            onClick={onPromote}
          >
            {promoteLabel(promotion)}
          </LinkButton>
        )}
      </div>
      {!dead && dismissal.allowed && refusals !== undefined && (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Dismiss ${member.name}`}
          disabled={reason !== null}
          disabledReason={reason}
          onClick={onDismiss}
        >
          Dismiss
        </Button>
      )}
    </li>
  );
}

/**
 * Each living player character with room for retainers, and the people who work for them. A dead character shows while a
 * living retainer still works for them.
 *
 * @param settling - Whether the settle panel shows. It lists what each retainer is owed, so this panel doesn't.
 */
export function Employers({ settling }: { settling: boolean }) {
  const party = useParty();
  const [wrapper, heading] = usePanelHeading();
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [promoting, setPromoting] = useState<string | null>(null);
  const promotions = useOfferedPromotions();
  const staffOf = (id: string) =>
    party.filter((member): member is Retainer => member.retainer?.employer_id === id);
  const employers = playerCharacters(party).filter(
    (member) => !isDead(member) || livingRetainers(party, member.id) > 0,
  );
  const total = employers.reduce((sum, member) => sum + livingRetainers(party, member.id), 0);
  return (
    <div ref={wrapper}>
      <Panel
        title="Employers"
        meta={
          total === 0 ? undefined : (
            <>
              <span aria-hidden="true">{total}</span>
              <span className="visually-hidden">{count(total, 'retainer')}</span>
            </>
          )
        }
        bodyPadding="none"
      >
        <ul className={styles.list} aria-label="Employers">
          {employers.map((member) => {
            const staff = staffOf(member.id);
            const hired = livingRetainers(party, member.id);
            const limit = member.retainer_limit ?? 0;
            const dead = isDead(member);
            return (
              <li key={member.id} className={styles.employer}>
                <div className={styles.employerHead}>
                  <PersonToken id={member.id} size={32} />
                  <div className={styles.who}>
                    <span className={styles.nameLine}>
                      <span className={styles.name}>{member.name}</span>
                      {dead ? (
                        <span className="visually-hidden">, dead</span>
                      ) : (
                        <ReputationBadge member={member} />
                      )}
                    </span>
                    {!dead && (
                      <span className={styles.sub}>{`Charisma ${signed(member.npc_reaction_modifier)}`}</span>
                    )}
                  </div>
                  {!dead && (
                    <span className={styles.count}>
                      <span aria-hidden="true">{`${hired} of ${limit}`}</span>
                      <span className="visually-hidden">{limitSpoken(hired, limit)}</span>
                    </span>
                  )}
                </div>
                {staff.length > 0 && (
                  <ul
                    className={cx(styles.list, styles.staff)}
                    aria-label={`${possessive(member.name)} retainers`}
                  >
                    {staff.map((retainer) => (
                      <RetainerRow
                        key={retainer.id}
                        member={retainer}
                        settling={settling}
                        promotion={promotions.get(retainer.id) ?? null}
                        onPromote={() => setPromoting(retainer.id)}
                        onDismiss={() => setDismissing(retainer.id)}
                      />
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </Panel>
      {promoting !== null && (
        <PromoteDialog
          memberId={promoting}
          open
          onOpenChange={(open) => {
            if (!open) setPromoting(null);
          }}
        />
      )}
      {dismissing !== null && (
        <DismissDialog
          memberId={dismissing}
          open
          onOpenChange={(open) => {
            if (!open) setDismissing(null);
          }}
          returnFocus={heading}
        />
      )}
    </div>
  );
}
