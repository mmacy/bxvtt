/** Settling up: what the party owes each retainer, the bonuses, and the receipt after the party pays. */
import { formatCopper, formatCopperSum } from '@bxvtt/shared/text';
import { useLayoutEffect, useRef, useState } from 'react';
import { PersonToken, underTitle, usePartyMember, usePlayerView, useSendCommand } from '@/app';
import { Badge, Banner, Button, Icon, IconButton, NumberInput, Panel, cx } from '@/ui';
import { useFirstReason, usePartyAccess, useTownServices } from './hooks';
import { readInventory } from './inventory';
import { OutsiderToken } from './parts';
import {
  owedFor,
  receiptOf,
  receiptSummary,
  retainersInService,
  settleSums,
  type ReceiptRow,
  type Retainer,
  waitingToSettle,
} from './hiring';
import { useTownUi } from './townUi';
import styles from './Retainers.module.css';

export interface Settlement {
  /** Whether the settle panel shows: bxapi would accept a settlement, and the viewer has no receipt open. */
  due: boolean;
  /** What the viewer's last settlement paid, until they close it. */
  receipt: readonly ReceiptRow[] | null;
  closeReceipt: () => void;
  /** What a screen reader hears once the party has paid. */
  announcement: string;
  /** Why the last attempt failed, or `null`. */
  error: string | null;
  pending: boolean;
  /** Drops the error once the viewer changes what they pay. */
  clearError: () => void;
  /** Pays what the party owes, and the bonuses that the viewer filled in. */
  pay: (bonuses: ReadonlyArray<{ member_id: string; bonus_cp: number }>) => Promise<void>;
}

/** The state of settling up on the Retainers page. It lasts as long as the page is open. */
export function useSettlement(): Settlement {
  const view = usePlayerView();
  const { send, pendingType } = useSendCommand();
  const clearBonuses = useTownUi((s) => s.clearBonuses);
  const [receipt, setReceipt] = useState<ReceiptRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const party = view?.party ?? [];

  const pay: Settlement['pay'] = async (bonuses) => {
    setError(null);
    const result = await send({ command_type: 'settle_retainers', bonuses }, { display: 'inline' });
    if (result.status === 'accepted') {
      clearBonuses();
      setReceipt(receiptOf(result.result.events, party));
    } else if (result.status === 'error') setError(underTitle(result.problem));
    else if (result.status !== 'conflict') setError(result.message);
  };

  return {
    due:
      receipt === null && view?.town_settle_rejections?.length === 0 && retainersInService(party).length > 0,
    receipt,
    closeReceipt: () => setReceipt(null),
    announcement: receipt === null ? '' : receiptSummary(receipt),
    error,
    pending: pendingType === 'settle_retainers',
    clearError: () => setError(null),
    pay,
  };
}

/** One of the sums at the foot of the panel. */
function Sum({
  label,
  cp,
  short = false,
  result = false,
}: {
  label: string;
  cp: number;
  short?: boolean;
  /** Whether this is what the other sums come to, under a line. */
  result?: boolean;
}) {
  return (
    <div className={cx(styles.sum, result && styles.sumResult, short && styles.sumShort)}>
      <dt>{label}</dt>
      <dd>{formatCopperSum(cp)}</dd>
    </div>
  );
}

/** What the bonus field lets the viewer enter, and what to do with it. */
interface BonusField {
  max: number;
  short: boolean;
  onChange: (gold: number) => void;
}

function SettleRow({
  member,
  bonus,
}: {
  member: Retainer;
  /** `null` for a viewer who can't pay, and for a retainer who has settled up, whose loyalty a bonus doesn't change. */
  bonus: BonusField | null;
}) {
  const employer = usePartyMember(member.retainer.employer_id);
  const value = useTownUi((s) => s.settleDraft[member.id] ?? 0);
  const { owed_cp: owed } = member.retainer;
  const owedLine = owedFor(member.retainer);
  return (
    <li className={styles.settleRow}>
      <PersonToken id={member.id} />
      <div className={styles.who}>
        <span className={styles.name}>{member.name}</span>
        {employer !== null && <span className={styles.sub}>{`Works for ${employer.name}`}</span>}
      </div>
      <div className={styles.asks}>
        <span className={styles.wage}>{owed === 0 ? 'Nothing owed' : formatCopper(owed)}</span>
        {owedLine !== null && <span>{owedLine}</span>}
      </div>
      {bonus !== null && (
        <div
          className={styles.bonus}
          // The field reports a typed number when it loses focus. The button names what the party pays, so it has to
          // follow each key.
          onInput={(event) => {
            const text = event.target instanceof HTMLInputElement ? event.target.value : '';
            if (/^\d*$/.test(text)) bonus.onChange(Math.min(Number(text), bonus.max));
          }}
        >
          <NumberInput
            aria-label={`Bonus for ${member.name}, in gold pieces`}
            value={bonus.short ? 0 : value}
            onChange={(next) => bonus.onChange(next ?? 0)}
            min={0}
            max={bonus.max}
            step={10}
            width={5}
            maxReason={
              bonus.short
                ? "The party doesn't have enough coin for what it owes, so it can't pay a bonus."
                : "That's all the gold the party has left."
            }
          />
          <span className={styles.sub}>gp bonus</span>
        </div>
      )}
    </li>
  );
}

function SettleForm({ settlement }: { settlement: Settlement }) {
  const view = usePlayerView();
  const access = usePartyAccess('settle_retainers');
  const sale = usePartyAccess('sell_treasure');
  const services = useTownServices();
  const draft = useTownUi((s) => s.settleDraft);
  const setBonus = useTownUi((s) => s.setBonus);
  const firstReason = useFirstReason();
  const sellToSettle = useTownUi((s) => s.sellToSettle);
  const party = view?.party ?? [];
  const retainers = retainersInService(party);
  const sums = settleSums(retainers, view?.town_settle_funds_cp ?? 0, access.allowed ? draft : {});
  const { short, over } = sums;
  const total = sums.owed + sums.bonuses;
  const waiting = access.allowed ? waitingToSettle(party) : [];
  // The refusal that bxapi gives a settlement whose bonuses the party can't pay.
  const reason = over
    ? firstReason(
        [{ code: 'town.retainers.bonus_unaffordable', params: { cost_cp: total, funds_cp: sums.funds } }],
        'settle_retainers',
      )
    : null;
  // Whole gold pieces that no bonus uses yet. It's below 0 when someone spent coin that a bonus was counting on.
  const spare = short ? 0 : Math.floor((sums.funds - total) / 100);
  const canSell =
    services.treasure && sale.allowed && party.some((member) => readInventory(member).valuables.length > 0);
  const actions = access.allowed || canSell;
  return (
    <Panel title="Settle up" bodyPadding="none">
      <ul className={cx(styles.list, styles.settleList)} aria-label="Settle up">
        {retainers.map((member) => (
          <SettleRow
            key={member.id}
            member={member}
            bonus={
              waiting.includes(member)
                ? {
                    max: short ? 0 : Math.max(0, spare + (draft[member.id] ?? 0)),
                    short,
                    onChange: (gold) => {
                      settlement.clearError();
                      setBonus(member.id, gold);
                    },
                  }
                : null
            }
          />
        ))}
      </ul>
      {waiting.length > 0 && !short && (
        <p className={cx(styles.hint, styles.bonusHint)}>A bonus can make a retainer more loyal.</p>
      )}
      {short && (
        <p className={styles.note}>
          <Icon name="warning" size={14} />
          <span>
            {waitingToSettle(party).length > 0 && 'Unpaid retainers become less loyal. '}
            If one leaves while still owed, their employer&apos;s reputation gets worse.
          </span>
        </p>
      )}
      {settlement.error !== null && (
        <Banner tone="danger" title="Couldn't settle up" className={styles.settleBanner}>
          {settlement.error}
        </Banner>
      )}
      {!access.allowed && (
        <Banner tone="info" announce="none" className={styles.settleBanner}>
          {access.explanation}
        </Banner>
      )}
      <div className={styles.settleFoot}>
        <dl className={styles.sums}>
          <Sum label="Party's coin" cp={sums.funds} />
          <Sum label="Owed" cp={sums.owed} />
          {waiting.length > 0 && <Sum label="Bonuses" cp={sums.bonuses} />}
          <Sum result label={short || over ? 'Short by' : 'Left over'} cp={sums.rest} short={short || over} />
        </dl>
        {actions && (
          <div className={styles.actions}>
            {canSell && (
              <Button variant="secondary" icon="gem" onClick={sellToSettle}>
                Sell treasure first
              </Button>
            )}
            {access.allowed && (
              <Button
                variant="primary"
                icon="coins"
                loading={settlement.pending}
                disabled={reason !== null}
                disabledReason={reason}
                onClick={() =>
                  void settlement.pay(
                    short
                      ? []
                      : waiting.flatMap((member) => {
                          const gold = draft[member.id] ?? 0;
                          return gold > 0 ? [{ member_id: member.id, bonus_cp: gold * 100 }] : [];
                        }),
                  )
                }
              >
                {short ? 'Pay what you can' : total === 0 ? 'Settle up' : `Pay ${formatCopper(total)}`}
              </Button>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}

/** What the party paid, for the person who paid it. Its heading takes focus when it replaces the form. */
function Receipt({ rows, onClose }: { rows: readonly ReceiptRow[]; onClose: () => void }) {
  const wrapper = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const heading = wrapper.current?.querySelector<HTMLElement>('h2');
    if (heading === null || heading === undefined) return;
    heading.tabIndex = -1;
    heading.focus();
  }, []);
  return (
    <div ref={wrapper}>
      <Panel
        title="Settled up"
        actions={
          <IconButton icon="close" label="Close the receipt" tooltip="Close" size="sm" onClick={onClose} />
        }
        bodyPadding="none"
      >
        <ul className={styles.list} aria-label="Settled up">
          {rows.map((row) => (
            <li key={row.id} className={styles.paidRow}>
              {row.quit ? (
                <OutsiderToken person={{ name: row.name, class_id: row.classId }} />
              ) : (
                <PersonToken id={row.id} />
              )}
              <div className={styles.who}>
                <span className={styles.nameLine}>
                  <span className={styles.name}>{row.name}</span>
                  {row.quit && <Badge tone="danger">Quit</Badge>}
                  {row.owed > 0 && (
                    <Badge tone="warning">{`${row.quit ? 'Unpaid' : 'Owed'} ${formatCopper(row.owed)}`}</Badge>
                  )}
                </span>
                {row.from !== null && (
                  <span className={styles.sub}>
                    {row.bonus > 0 && `Includes a bonus of ${formatCopperSum(row.bonus)}. `}
                    {row.from}
                    {row.bonus > 0 && !row.from.endsWith('.') && '.'}
                  </span>
                )}
                {row.leftWith !== null && (
                  <span className={styles.sub}>{`${row.leftWith} has their coins and treasure now.`}</span>
                )}
              </div>
              <span className={styles.amount}>{formatCopperSum(row.paid)}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

/** The panel at the top of the Retainers page while there is someone to pay, and the receipt after. */
export function SettlePanel({ settlement }: { settlement: Settlement }) {
  if (settlement.receipt !== null)
    return <Receipt rows={settlement.receipt} onClose={settlement.closeReceipt} />;
  return settlement.due ? <SettleForm settlement={settlement} /> : null;
}
