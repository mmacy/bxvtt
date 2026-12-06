/**
 * The coin exchange: a dialog that changes some of a member's coins into other coins, and the button that opens
 * it. The client sends the coins the player chose and the target, and the engine decides the rate and whether the
 * exchange comes out even.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { coinName, count, type Coins } from '@bxvtt/shared/text';
import { useState } from 'react';
import { useControllableMembers, useLegalCommand, useSendCommand, useShownMode } from '@/app';
import { Banner, Button, Dialog, Field, NumberInput, Select } from '@/ui';
import {
  COIN_KEYS,
  COIN_LABELS,
  exchangeCommand,
  hasCoins,
  inexactAnswer,
  type ExchangeFix,
  type ExchangeInto,
} from './exchange';
import { isEmptyPurse, readPurse, type Purse } from './inventory';
import { memberStatus } from './members';
import styles from './ExchangeDialog.module.css';

const INTO_OPTIONS = [
  { value: 'fewest', label: 'Fewest coins' },
  ...COIN_KEYS.map((key) => ({ value: key, label: COIN_LABELS[key] })),
];

/** What the dialog says after a refusal, and the fix to offer beside it. */
interface Refusal {
  text: string;
  fix: ExchangeFix | null;
  /** The target the refused exchange asked for, which the exact amount keeps. */
  into: ExchangeInto;
}

/** The disabled reason for **Exchange**, or `null` when the chosen coins can go. */
function chosenReason(chosen: Coins, into: ExchangeInto): string | null {
  if (!hasCoins(chosen)) return 'Choose at least one coin to exchange.';
  const only = COIN_KEYS.filter((key) => (chosen[key] ?? 0) > 0);
  const [first] = only;
  if (only.length === 1 && first === into) return `These coins are already ${coinName(first, 2)}.`;
  return null;
}

/** Changes some of a member's coins into other coins. Starts with the whole purse chosen, into the fewest coins. */
export function ExchangeDialog({ member, onClose }: { member: MemberView; onClose: () => void }) {
  const purse = readPurse(member);
  const { send, pendingType } = useSendCommand();
  // Another command in flight, such as a purchase, doesn't make this dialog's buttons spin.
  const pending = pendingType === 'exchange_coins';
  const [amounts, setAmounts] = useState<Record<string, number | null>>(() => ({ ...purse }));
  const [into, setInto] = useState<ExchangeInto>('fewest');
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  const held = COIN_KEYS.filter((key) => purse[key] > 0);
  const chosen: Coins = {};
  for (const key of held) {
    const amount = Math.min(amounts[key] ?? 0, purse[key]);
    if (amount > 0) chosen[key] = amount;
  }
  const block = chosenReason(chosen, into);

  const run = async (coins: Coins, target: ExchangeInto) => {
    if (!hasCoins(coins)) return;
    setRefusal(null);
    const result = await send(exchangeCommand(member.id, coins, target), { display: 'inline' });
    if (result.status === 'accepted') {
      onClose();
    } else if (result.status === 'refused') {
      const inexact = result.rejections.find((rejection) => rejection.code === 'town.exchange.inexact');
      const answer = inexact ? inexactAnswer(inexact, coins, target) : null;
      setRefusal({ text: answer?.text ?? result.message, fix: answer?.fix ?? null, into: target });
    } else if (result.status === 'error' || result.status === 'skipped') {
      setRefusal({ text: result.message, fix: null, into: target });
    }
  };

  const takeFix = (fix: ExchangeFix, target: ExchangeInto) => {
    if (fix.kind === 'exact') void run(fix.coins, target);
    else {
      setInto('fewest');
      setRefusal(null);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Exchange ${member.name}'s coins`}
      description="Change coins into other coins of the same value. Fewer coins weigh less."
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={pending}
            disabled={block !== null}
            disabledReason={block ?? undefined}
            onClick={() => void run(chosen, into)}
          >
            Exchange
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        {refusal !== null && (
          <Banner
            tone="warning"
            title="Couldn't exchange coins"
            actions={
              refusal.fix !== null ? (
                <Button
                  size="sm"
                  variant={refusal.fix.kind === 'exact' ? 'secondary' : 'ghost'}
                  loading={pending}
                  onClick={() => refusal.fix && takeFix(refusal.fix, refusal.into)}
                >
                  {refusal.fix.label}
                </Button>
              ) : undefined
            }
          >
            {refusal.text}
          </Banner>
        )}
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>Coins to exchange</legend>
          <div className={styles.coins}>
            {held.map((key) => (
              <Field key={key} label={`${COIN_LABELS[key]} (${purse[key].toLocaleString('en-US')})`}>
                <NumberInput
                  incrementLabel={`More ${COIN_LABELS[key].toLowerCase()} pieces`}
                  decrementLabel={`Fewer ${COIN_LABELS[key].toLowerCase()} pieces`}
                  value={amounts[key] ?? 0}
                  min={0}
                  max={purse[key]}
                  maxReason={`${member.name} carries only ${count(purse[key], `${COIN_LABELS[key].toLowerCase()} piece`)}.`}
                  size="lg"
                  width={6}
                  onChange={(value) => setAmounts((all) => ({ ...all, [key]: value }))}
                />
              </Field>
            ))}
          </div>
        </fieldset>
        <Field label="Into">
          <Select
            value={into}
            onValueChange={(value) => setInto(value as ExchangeInto)}
            options={INTO_OPTIONS}
          />
        </Field>
      </div>
    </Dialog>
  );
}

/** The reason a member's coins can't be exchanged now, or `null` when they can. */
export function exchangeBlock(member: MemberView, purse: Purse, inTown: boolean): string | null {
  if (!inTown) return 'You can exchange coins only in town.';
  if (isEmptyPurse(purse)) return `${member.name} has no coins.`;
  return null;
}

/**
 * The **Exchange** button that opens the dialog for a member. It shows only for a member the viewer controls
 * (every living member for a referee), never for a dead member, and never after the game ends. Outside town it
 * stays and says why it can't be used.
 *
 * @param member - The member whose coins change.
 * @param variant - `ghost` on the town's purse card, `secondary` beside the sheet's Treasure title.
 * @param className - A class for the button, such as one that pushes it to the end of a row.
 */
export function ExchangeButton({
  member,
  variant = 'ghost',
  className,
}: {
  member: MemberView;
  variant?: 'ghost' | 'secondary';
  className?: string;
}) {
  const controllable = useControllableMembers();
  const legal = useLegalCommand('exchange_coins');
  const mode = useShownMode();
  const [open, setOpen] = useState(false);
  const ended = mode === 'game_over' || mode === 'victory';
  if (!controllable.includes(member.id) || memberStatus(member).dead || ended) return null;
  const block = exchangeBlock(member, readPurse(member), legal !== null);
  return (
    <>
      <Button
        size="sm"
        variant={variant}
        className={className}
        icon="coins"
        aria-label={`Exchange ${member.name}'s coins`}
        tooltip={`Change ${member.name}'s coins into other coins`}
        disabled={block !== null}
        disabledReason={block ?? undefined}
        onClick={() => setOpen(true)}
      >
        Exchange
      </Button>
      {open && <ExchangeDialog member={member} onClose={() => setOpen(false)} />}
    </>
  );
}
