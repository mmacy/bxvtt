/** The people for hire: the search that finds them, and a row for each with what they ask. */
import type { ApplicantView } from '@bxvtt/shared/bxapi';
import { capitalizeFirst, count, formatInteger, joinList, shareShort, wagePhrase } from '@bxvtt/shared/text';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  levelClassLine,
  partyFullReason,
  underTitle,
  useCanSend,
  useControllableMembers,
  useFeed,
  useGame,
  useIsReferee,
  useOlderFeed,
  usePlayerView,
  useSendCommand,
} from '@/app';
import { Badge, BadgePopover, Banner, Button, EmptyState, Panel } from '@/ui';
import { useFirstReason, useOfferRefusal } from './hooks';
import { OfferDialog } from './OfferDialog';
import { OutsiderToken, usePanelHeading } from './parts';
import {
  eventsOf,
  latestSearch,
  newApplicants,
  offerers,
  refusedNames,
  searchResult,
  searchUnknown,
} from './hiring';
import styles from './Retainers.module.css';

/** What a search takes. The fee and whether anyone could leave come from the view. */
function searchHint(feeGp: number, replaces: boolean): string {
  const takes = `takes a day${feeGp > 0 ? ` and costs ${formatInteger(feeGp)} gp` : ''}`;
  if (replaces) return `Looking again ${takes}. Anyone you haven't hired might leave.`;
  return `Looking ${takes}, and you might find no one.`;
}

/**
 * The characters who already asked, on one line: every name when they fit, or else the first one and a count of the
 * others. A badge that leaves out a name, or cuts off a long one, opens the whole list.
 */
function RefusedBadge({ names }: { names: readonly string[] }) {
  const slot = useRef<HTMLSpanElement>(null);
  const [fits, setFits] = useState(true);
  const [first = '', ...others] = names;
  const all = `Refused ${joinList(names)}`;
  const short = others.length === 0 ? all : `Refused ${first} and ${others.length} more`;
  useLayoutEffect(() => {
    const element = slot.current;
    if (element === null) return;
    const measure = () => {
      const whole = element.firstElementChild;
      if (whole !== null) setFits(whole.scrollWidth <= element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [all]);
  if (names.length === 0) return null;
  return (
    <span ref={slot} className={styles.refused}>
      <span className={styles.refusedSize} aria-hidden="true">
        <Badge>{all}</Badge>
      </span>
      {fits ? (
        <Badge>{all}</Badge>
      ) : (
        <BadgePopover
          buttonLabel={short}
          popoverLabel="Refused"
          content={all}
          className={styles.refusedShort}
        >
          <span className={styles.refusedText}>
            <span className={styles.refusedName}>Refused {first}</span>
            {others.length > 0 && <span className={styles.refusedCount}> and {others.length} more</span>}
          </span>
        </BadgePopover>
      )}
    </span>
  );
}

/** Why the viewer can't make a person an offer, or `null` when one of their characters can. */
function useOfferReason(): (applicant: ApplicantView) => string | null {
  const view = usePlayerView();
  const game = useGame();
  const controllable = useControllableMembers();
  const referee = useIsReferee();
  const refusalReason = useOfferRefusal();
  const full = game === null ? null : partyFullReason(game);
  return (applicant) => {
    const mine = offerers(view?.party ?? [], controllable);
    if (mine.length === 0) return 'You need a character in the party to make an offer.';
    if (full !== null) return full;
    const refusals = mine.map((member) => view?.town_offer_rejections?.[member.id]?.[applicant.id] ?? []);
    if (refusals.some((list) => list.length === 0)) return null;
    const [first] = mine;
    if (first !== undefined && new Set(refusals.map((list) => list[0]?.code)).size === 1)
      return refusalReason(first, refusals[0]);
    return referee
      ? `No one in the party can hire ${applicant.name} now.`
      : `None of your characters can hire ${applicant.name} now.`;
  };
}

function ApplicantRow({
  applicant,
  isNew,
  reason,
  onOffer,
}: {
  applicant: ApplicantView;
  isNew: boolean;
  reason: string | null;
  onOffer: () => void;
}) {
  const view = usePlayerView();
  return (
    <li className={styles.applicant}>
      <OutsiderToken person={applicant} />
      <div className={styles.who}>
        <span className={styles.nameLine}>
          <span className={styles.nameLine}>
            <span className={styles.name}>{applicant.name}</span>
            {isNew && <Badge tone="info">New</Badge>}
          </span>
          {view !== null && <RefusedBadge names={refusedNames(view, applicant.id)} />}
        </span>
        <span className={styles.sub}>{levelClassLine(applicant)}</span>
      </div>
      <div className={styles.asks}>
        <span className={styles.wage}>{capitalizeFirst(wagePhrase(applicant.wage_cp_per_day))}</span>
        <span>{`${shareShort(applicant.treasure_share_pct)} of treasure`}</span>
      </div>
      <Button
        size="sm"
        variant="secondary"
        aria-label={`Make an offer to ${applicant.name}`}
        disabled={reason !== null}
        disabledReason={reason}
        onClick={onOffer}
      >
        Make an offer
      </Button>
    </li>
  );
}

export function Applicants() {
  const view = usePlayerView();
  const sessionId = useGame()?.session_id ?? null;
  const feed = useFeed();
  const { hasOlder } = useOlderFeed();
  const permission = useCanSend('seek_retainers');
  const firstReason = useFirstReason();
  const offerReason = useOfferReason();
  const { send, pendingType } = useSendCommand();
  const [wrapper, heading] = usePanelHeading();
  const [offerTo, setOfferTo] = useState<ApplicantView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [heard, setHeard] = useState('');
  const search = useMemo(() => latestSearch(feed, sessionId), [feed, sessionId]);
  const fresh = useMemo(() => newApplicants(search), [search]);

  const applicants = view?.town_applicants ?? [];
  const reason = permission.allowed
    ? firstReason(view?.town_seek_retainers_rejections, 'seek_retainers')
    : permission.reason;

  const look = async () => {
    setError(null);
    setHeard('');
    const result = await send({ command_type: 'seek_retainers' }, { display: 'inline' });
    if (result.status === 'accepted') {
      const found = eventsOf(result.result.events, 'applicants_found').at(-1);
      if (found !== undefined) setHeard(searchResult(found));
    } else if (result.status === 'error') setError(underTitle(result.problem));
    else if (result.status !== 'conflict') setError(result.message);
  };

  const total = applicants.length;
  return (
    <div ref={wrapper}>
      <Panel
        title="For hire"
        meta={total === 0 ? undefined : count(total, 'person', 'people')}
        bodyPadding="none"
      >
        <div className={styles.search}>
          <p className={styles.hint}>{searchHint(view?.town_retainer_search_fee_gp ?? 0, total > 0)}</p>
          <Button
            variant="secondary"
            icon="search"
            loading={pendingType === 'seek_retainers'}
            disabled={reason !== null}
            disabledReason={reason}
            onClick={() => void look()}
          >
            Look for retainers
          </Button>
          {error !== null && (
            <Banner tone="danger" className={styles.searchError}>
              {error}
            </Banner>
          )}
        </div>
        <p className="visually-hidden" role="status">
          {heard}
        </p>
        {total > 0 ? (
          <ul className={styles.list} aria-label="For hire">
            {applicants.map((applicant) => (
              <ApplicantRow
                key={applicant.id}
                applicant={applicant}
                isNew={fresh.has(applicant.id)}
                reason={offerReason(applicant)}
                onOffer={() => setOfferTo(applicant)}
              />
            ))}
          </ul>
        ) : search === null ? (
          <EmptyState
            size="compact"
            icon="users"
            title={searchUnknown(feed, hasOlder, sessionId) ? 'No one for hire' : 'No one yet'}
            description="People for hire show here after you look for retainers."
          />
        ) : search.applicants.length === 0 ? (
          <EmptyState size="compact" icon="users" title="No one found" />
        ) : (
          <EmptyState
            size="compact"
            icon="users"
            title="No one left"
            description="Everyone you found was hired or has left."
          />
        )}
      </Panel>
      {offerTo !== null && (
        <OfferDialog
          key={offerTo.id}
          applicant={offerTo}
          onClose={() => setOfferTo(null)}
          returnFocus={heading}
        />
      )}
    </div>
  );
}
