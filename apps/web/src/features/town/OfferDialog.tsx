/** The offer to a person for hire: who hires them and on what terms, and then their answer. */
import type { ApplicantView, MemberView } from '@bxvtt/shared/bxapi';
import { capitalizeFirst, shareShort, signed, termsPhrase, wagePhrase } from '@bxvtt/shared/text';
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  PersonToken,
  REFEREE_RING,
  levelClassLine,
  partyFullReason,
  ringColor,
  tokenClass,
  underTitle,
  useControllableMembers,
  useGame,
  useIsReferee,
  useParty,
  usePerson,
  usePlayerView,
  useSendCommand,
  useTableUi,
} from '@/app';
import { Badge, Banner, Button, Dialog, NumberInput, RadioGroup, TokenPortrait, toast } from '@/ui';
import { useOfferRefusal } from './hooks';
import { MemberChooser, OutsiderToken } from './parts';
import { eventsOf, goldAndSilver, limitSpoken, livingRetainers, offerers } from './hiring';
import styles from './Retainers.module.css';

type WageChoice = 'asked' | 'double' | 'other';
type ShareChoice = 'asked' | 'full' | 'other';

/** The terms as the viewer has chosen them. Offering as someone else keeps them. */
interface Terms {
  wage: WageChoice;
  gold: number;
  silver: number;
  share: ShareChoice;
  percent: number;
}

/** What the person said. */
interface Answer {
  kind: 'hired' | 'refused' | 'offended';
  employer: MemberView;
  /** The new party member's ID, after a hire. */
  memberId: string | null;
  wageCp: number;
  sharePct: number;
  /** Whether the town just became less willing to work for the party. */
  illWill: boolean;
}

const KINDS: Record<string, Answer['kind']> = {
  'town.hiring.offer_accepted': 'hired',
  'town.hiring.offer_refused': 'refused',
  'town.hiring.offer_ill_will': 'offended',
};

const TITLES: Record<Answer['kind'], string> = { hired: 'Hired', refused: 'Refused', offended: 'Offended' };

function wageOf(terms: Terms, applicant: ApplicantView): number {
  if (terms.wage === 'other') return terms.gold * 100 + terms.silver * 10;
  return applicant.wage_cp_per_day * (terms.wage === 'double' ? 2 : 1);
}

function shareOf(terms: Terms, applicant: ApplicantView): number {
  if (terms.share === 'other') return terms.percent;
  return terms.share === 'full' ? 100 : applicant.treasure_share_pct;
}

/** Whose offer it is. With one character there's nothing to choose, so it's a line and not a button. */
function Employer({
  members,
  value,
  onChange,
  disabledReason,
}: {
  members: readonly MemberView[];
  value: string | null;
  onChange: (memberId: string) => void;
  disabledReason: (member: MemberView) => string | null;
}) {
  const party = useParty();
  const referee = useIsReferee();
  const meta = (member: MemberView) =>
    `${livingRetainers(party, member.id)} of ${member.retainer_limit ?? 0} retainers, Charisma ${signed(member.npc_reaction_modifier)}`;
  const spoken = (member: MemberView) =>
    `${limitSpoken(livingRetainers(party, member.id), member.retainer_limit ?? 0)}, Charisma ${signed(member.npc_reaction_modifier)}`;
  const [only] = members;
  if (members.length === 1 && only !== undefined)
    return (
      <div className={styles.onlyEmployer}>
        <PersonToken id={only.id} size={32} />
        <div className={styles.who}>
          <span className={styles.name}>{only.name}</span>
          <span className={styles.sub} aria-hidden="true">
            {meta(only)}
          </span>
          <span className="visually-hidden">{spoken(only)}</span>
        </div>
      </div>
    );
  return (
    <MemberChooser
      label="Employer"
      members={members}
      value={value}
      onChange={onChange}
      meta={(member) => <span className={styles.employerMeta}>{meta(member)}</span>}
      description={spoken}
      disabledReason={disabledReason}
      // A player can hire only for their own characters.
      markYours={referee}
    />
  );
}

/** The wage and the share, each as what the person asks, more than that, or another amount. */
function TermsFields({
  applicant,
  terms,
  onChange,
}: {
  applicant: ApplicantView;
  terms: Terms;
  onChange: (change: Partial<Terms>) => void;
}) {
  const wageId = useId();
  const shareId = useId();
  const wageInputs = useRef<HTMLDivElement>(null);
  const shareInputs = useRef<HTMLDivElement>(null);
  const asked = applicant.wage_cp_per_day;
  // Choosing another amount moves focus to its first input.
  const focusInput = useRef<'wage' | 'share' | null>(null);
  useLayoutEffect(() => {
    const target =
      focusInput.current === 'wage' ? wageInputs : focusInput.current === 'share' ? shareInputs : null;
    focusInput.current = null;
    target?.current?.querySelector('input')?.focus();
  }, [terms.wage, terms.share]);
  return (
    <div className={styles.terms}>
      <div className={styles.field}>
        <h3 id={wageId} className={styles.legend}>
          Wage
        </h3>
        <RadioGroup
          aria-labelledby={wageId}
          value={terms.wage}
          onValueChange={(value) => {
            if (value === 'other') focusInput.current = 'wage';
            onChange({ wage: value as WageChoice });
          }}
          options={[
            {
              value: 'asked',
              label: capitalizeFirst(wagePhrase(asked)),
              description: 'What they ask for',
            },
            ...(asked > 0
              ? [
                  {
                    value: 'double',
                    label: capitalizeFirst(wagePhrase(asked * 2)),
                    description: 'Twice what they ask for',
                  },
                ]
              : []),
            { value: 'other', label: 'Another wage' },
          ]}
        />
        {terms.wage === 'other' && (
          <div ref={wageInputs} className={styles.other}>
            <span className={styles.amountInput}>
              <NumberInput
                aria-label="Gold pieces a day"
                size="sm"
                min={0}
                value={terms.gold}
                onChange={(gold) => onChange({ gold: gold ?? 0 })}
              />
              <span aria-hidden="true">gp</span>
            </span>
            <span className={styles.amountInput}>
              <NumberInput
                aria-label="Silver pieces a day"
                size="sm"
                min={0}
                value={terms.silver}
                onChange={(silver) => onChange({ silver: silver ?? 0 })}
              />
              <span aria-hidden="true">sp</span>
            </span>
          </div>
        )}
      </div>
      <div className={styles.field}>
        <h3 id={shareId} className={styles.legend}>
          Share of treasure
        </h3>
        <RadioGroup
          aria-labelledby={shareId}
          value={terms.share}
          onValueChange={(value) => {
            if (value === 'other') focusInput.current = 'share';
            onChange({ share: value as ShareChoice });
          }}
          options={[
            {
              value: 'asked',
              label: capitalizeFirst(shareShort(applicant.treasure_share_pct)),
              description: 'What they ask for',
            },
            ...(applicant.treasure_share_pct < 100
              ? [
                  {
                    value: 'full',
                    label: capitalizeFirst(shareShort(100)),
                    description: "The same as a player character's",
                  },
                ]
              : []),
            { value: 'other', label: 'Another share' },
          ]}
        />
        {terms.share === 'other' && (
          <div ref={shareInputs} className={styles.other}>
            <span className={styles.amountInput}>
              <NumberInput
                aria-label="Percentage of a full share"
                size="sm"
                min={0}
                max={100}
                step={5}
                value={terms.percent}
                onChange={(percent) => onChange({ percent: percent ?? 0 })}
              />
              <span aria-hidden="true">%</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** The person who said yes: their ring takes the color of whoever gives their orders, and the coin appears. */
function HiredToken({ applicant, memberId }: { applicant: ApplicantView; memberId: string | null }) {
  const person = usePerson(memberId);
  const [joined, setJoined] = useState(false);
  useEffect(() => {
    // The token has to be drawn once as it was, or there's nothing to change from.
    const frame = requestAnimationFrame(() => setJoined(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <TokenPortrait
      name={applicant.name}
      characterClass={tokenClass(applicant.class_id)}
      color={joined && person !== null ? ringColor(person) : REFEREE_RING}
      size={64}
      hired={joined}
      decorative
    />
  );
}

function AnswerBody({ applicant, answer }: { applicant: ApplicantView; answer: Answer }) {
  const townName = usePlayerView()?.town_name || 'town';
  const heading = useRef<HTMLHeadingElement>(null);
  const bodyId = useId();
  useLayoutEffect(() => heading.current?.focus(), []);
  const { name } = applicant;
  const texts: Record<Answer['kind'], { title: string; body: string | null }> = {
    hired: {
      title: `${name} joins the party`,
      body: `They take orders from ${answer.employer.name} and start at the back of the marching order.`,
    },
    refused: {
      title: `${name} turns down the offer`,
      body: `They won't consider another offer from ${answer.employer.name}.`,
    },
    offended: {
      title: `${name} takes offence and leaves`,
      body: answer.illWill ? `People in ${townName} are now less willing to work for the party.` : null,
    },
  };
  const { title, body } = texts[answer.kind];
  return (
    <div className={styles.answer}>
      {answer.kind === 'hired' ? (
        <HiredToken applicant={applicant} memberId={answer.memberId} />
      ) : (
        <OutsiderToken person={applicant} size={64} faded={answer.kind === 'offended'} />
      )}
      <h3
        ref={heading}
        tabIndex={-1}
        className={styles.answerTitle}
        aria-describedby={body === null ? undefined : bodyId}
      >
        {title}
      </h3>
      {answer.kind === 'hired' && (
        <div className={styles.answerFacts}>
          <Badge>{capitalizeFirst(wagePhrase(answer.wageCp))}</Badge>
          <Badge>{capitalizeFirst(shareShort(answer.sharePct))}</Badge>
        </div>
      )}
      {body !== null && (
        <p id={bodyId} className={styles.answerText}>
          {body}
        </p>
      )}
    </div>
  );
}

export interface OfferDialogProps {
  /** The person for hire, as the list had them when the dialog opened. They leave the list with their answer. */
  applicant: ApplicantView;
  onClose: () => void;
  /** Takes focus when the person has left the list, and their button with them. */
  returnFocus: RefObject<HTMLElement | null>;
}

/**
 * Makes an offer to a person for hire and shows their answer in the same dialog. When someone else hires them first,
 * the dialog closes and a toast says so.
 */
export function OfferDialog({ applicant, onClose, returnFocus }: OfferDialogProps) {
  const view = usePlayerView();
  const game = useGame();
  const controllable = useControllableMembers();
  const refusalReason = useOfferRefusal();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const { send } = useSendCommand();
  const members = offerers(view?.party ?? [], controllable);
  const refusalOf = (member: MemberView) =>
    refusalReason(member, view?.town_offer_rejections?.[member.id]?.[applicant.id]);
  const able = members.filter((member) => refusalOf(member) === null);

  const [chosen, setChosen] = useState<string | null>(able[0]?.id ?? null);
  const [terms, setTerms] = useState<Terms>(() => ({
    wage: 'asked',
    ...goldAndSilver(applicant.wage_cp_per_day),
    share: 'asked',
    percent: applicant.treasure_share_pct,
  }));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);

  const employer = members.find((member) => member.id === chosen) ?? null;
  // The view's refusals don't count a full party, which bxapi checks before it checks the employer.
  const full = game === null ? null : partyFullReason(game);
  const refusal = employer === null ? null : (full ?? refusalOf(employer));
  const listed = view?.town_applicants?.some((candidate) => candidate.id === applicant.id) ?? false;
  // The person also leaves the list with their own answer, which arrives a moment after the new list does.
  const gone = !listed && !sending && answer === null;

  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!gone) return;
    toast.info(`${applicant.name} is no longer for hire.`, { id: 'offer-gone' });
    close.current();
  }, [gone, applicant.name]);

  /** Changes the offer. The reason that the last one was refused goes with it. */
  const change = (apply: () => void) => {
    setError(null);
    apply();
  };

  // Closing now would hide the answer, and the person might already be in the party.
  const dismiss = () => {
    if (!sending) onClose();
  };

  const submit = async () => {
    if (employer === null || sending) return;
    setError(null);
    setSending(true);
    const result = await send(
      {
        command_type: 'offer_retainer',
        character_id: employer.id,
        applicant_id: applicant.id,
        wage_cp_per_day: wageOf(terms, applicant),
        treasure_share_pct: shareOf(terms, applicant),
      },
      { display: 'inline' },
    );
    setSending(false);
    if (result.status === 'accepted') {
      const { events } = result.result;
      const answered = eventsOf(events, 'offer_answered').at(-1);
      const kind = answered === undefined ? undefined : KINDS[answered.code];
      if (answered === undefined || kind === undefined) {
        onClose();
        return;
      }
      setAnswer({
        kind,
        employer,
        memberId: answered.member_id ?? null,
        wageCp: answered.wage_cp_per_day,
        sharePct: answered.treasure_share_pct,
        illWill: eventsOf(events, 'ill_will_changed').some((event) => event.ill_will),
      });
    } else if (result.status === 'error') {
      // The sentence for a full party says everything, and the banner has a title of its own.
      const { problem } = result;
      setError(problem.code === 'party_invalid' ? problem.detail : underTitle(problem));
    } else if (result.status !== 'conflict') setError(result.message);
  };

  const next = answer === null ? null : (able.find((member) => member.id !== answer.employer.id) ?? null);

  const footer =
    answer === null ? (
      <>
        <Button variant="ghost" disabled={sending} onClick={dismiss}>
          Cancel
        </Button>
        <Button
          variant="primary"
          loading={sending}
          disabled={employer === null || refusal !== null}
          disabledReason={refusal}
          onClick={() => void submit()}
        >
          Make offer
        </Button>
      </>
    ) : (
      <>
        {answer.kind === 'hired' && answer.memberId !== null && (
          <Button
            variant="secondary"
            onClick={() => {
              const { memberId } = answer;
              onClose();
              if (memberId !== null) openSheet(memberId);
            }}
          >
            Open sheet
          </Button>
        )}
        {answer.kind === 'refused' && next !== null && (
          <Button
            variant="secondary"
            onClick={() => {
              setChosen(next.id);
              setAnswer(null);
            }}
          >
            {`Offer as ${next.name}`}
          </Button>
        )}
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </>
    );

  return (
    <Dialog
      open={!gone}
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
      title={answer === null ? 'Make an offer' : TITLES[answer.kind]}
      size="md"
      dismissOnOutsideClick={false}
      initialFocus={{ selector: '[aria-pressed="true"], [role="radio"][aria-checked="true"]' }}
      returnFocus={returnFocus}
      footer={footer}
    >
      {answer === null ? (
        <div className={styles.offer}>
          <div className={styles.strip}>
            <OutsiderToken person={applicant} size={48} />
            <div className={styles.who}>
              <span className={styles.name}>{applicant.name}</span>
              <span className={styles.sub}>{levelClassLine(applicant)}</span>
              <span className={styles.sub}>
                {`Asks for ${termsPhrase(applicant.wage_cp_per_day, applicant.treasure_share_pct)}`}
              </span>
            </div>
          </div>
          <div className={styles.field}>
            <h3 className={styles.legend}>Employer</h3>
            <Employer
              members={members}
              value={chosen}
              onChange={(id) => change(() => setChosen(id))}
              disabledReason={refusalOf}
            />
          </div>
          <TermsFields
            applicant={applicant}
            terms={terms}
            onChange={(next) => change(() => setTerms((current) => ({ ...current, ...next })))}
          />
          <p className={styles.hint}>
            The party pays the wage every day. Offering more can help, and offering less can offend them.
          </p>
          {error !== null && (
            <Banner tone="danger" title="Couldn't make the offer">
              {error}
            </Banner>
          )}
        </div>
      ) : (
        <AnswerBody applicant={applicant} answer={answer} />
      )}
    </Dialog>
  );
}
