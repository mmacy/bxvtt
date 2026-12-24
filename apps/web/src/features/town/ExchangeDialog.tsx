/**
 * The coin exchange: a dialog that changes some of a member's coins into other coins, and the button that opens
 * it. The client sends the coins the player chose and the target, and the engine decides the rate and whether the
 * exchange comes out even.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { coinName, count, formatCoins, type Coins } from '@bxvtt/shared/text';
import { useEffect, useState } from 'react';
import {
  useCanSend,
  useCommandCatalog,
  useControllableMembers,
  useLegalCommand,
  usePlayerView,
  useSendCommand,
  useShownMode,
} from '@/app';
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
import { shopRefusal, useShoppers } from './hooks';
import { isEmptyPurse, readPurse, type Purse } from './inventory';
import { memberStatus } from './members';
import { MemberChooser } from './parts';
import { useTownUi } from './townUi';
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

interface ExchangeDialogProps {
  /** Whose coins can change. With two or more, the dialog asks whose, and starts with the first who has coins. */
  members: readonly MemberView[];
  onClose: () => void;
}

/** Changes some of a member's coins into other coins. Starts with the whole purse chosen, into the fewest coins. */
export function ExchangeDialog({ members, onClose }: ExchangeDialogProps) {
  // Chosen once, as the dialog opens. A friend's purchase can empty this purse while it's open, and the dialog then stays
  // with the member instead of turning to another one with this one's amounts.
  const [memberId, setMemberId] = useState(
    () => (members.find((candidate) => coinRefusal(candidate) === null) ?? members[0])?.id ?? null,
  );
  const member = members.find((candidate) => candidate.id === memberId);
  return member === undefined ? null : (
    <MemberExchange member={member} members={members} onMember={setMemberId} onClose={onClose} />
  );
}

function MemberExchange({
  member,
  members,
  onMember,
  onClose,
}: ExchangeDialogProps & { member: MemberView; onMember: (memberId: string) => void }) {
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
        {members.length > 1 && (
          <MemberChooser
            label="Member"
            members={members}
            value={member.id}
            onChange={(next) => {
              const chosenMember = members.find((candidate) => candidate.id === next);
              if (chosenMember === undefined) return;
              onMember(next);
              setAmounts({ ...readPurse(chosenMember) });
              setRefusal(null);
            }}
            disabledReason={coinRefusal}
            meta={(candidate) => formatCoins(readPurse(candidate))}
            description={(candidate) => formatCoins(readPurse(candidate))}
          />
        )}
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

/** Why a member has nothing to exchange, or `null`. */
function coinRefusal(member: MemberView): string | null {
  return shopRefusal(member) ?? (isEmptyPurse(readPurse(member)) ? `${member.name} has no coins.` : null);
}

/** The reason a member's coins can't be exchanged now, or `null` when they can. */
export function exchangeBlock(member: MemberView, purse: Purse, inTown: boolean): string | null {
  if (!inTown) return 'You can exchange coins only in town.';
  if (isEmptyPurse(purse)) return `${member.name} has no coins.`;
  return null;
}

/**
 * The members whose coins the viewer can exchange, for the money changer's card.
 *
 * @returns The members, and why the card can't open the dialog, or `null` when one of them has coins.
 */
export function useExchangers(): { members: readonly MemberView[]; reason: string | null } {
  const members = useShoppers();
  const permission = useCanSend('exchange_coins');
  const [first] = members;
  if (!permission.allowed) return { members, reason: permission.reason };
  if (first === undefined) return { members, reason: 'You have no character in the party.' };
  return {
    members,
    reason: members.some((member) => coinRefusal(member) === null) ? null : coinRefusal(first),
  };
}

/**
 * The money changer's dialog, which its card and its key open from the square or from any page of the town. Mount it with
 * the town.
 */
export function TownExchange() {
  const { members } = useExchangers();
  const open = useTownUi((s) => s.exchangeOpen);
  const setOpen = useTownUi((s) => s.setExchangeOpen);
  useEffect(() => () => setOpen(false), [setOpen]);
  return open ? <ExchangeDialog members={members} onClose={() => setOpen(false)} /> : null;
}

/** Whether nobody in this adventure's town exchanges coins, as the command's entry in bxapi's catalog has it. */
function useNoExchange(): boolean {
  const view = usePlayerView();
  const entry = useCommandCatalog().data?.find((command) => command.command_type === 'exchange_coins');
  const kind = entry?.town_service ?? null;
  return view !== null && kind !== null && !view.town_service_kinds.includes(kind);
}

/**
 * The **Exchange** button that opens the dialog for a member. It shows only for a member the viewer controls
 * (every living member for a referee), never for a dead member, never after the game ends, and never in an adventure whose
 * town has no money changer. Outside town it stays and says why it can't be used.
 *
 * @param member - The member whose coins change.
 * @param variant - `ghost` in the outfitter's cart, `secondary` beside the sheet's Treasure title.
 */
export function ExchangeButton({
  member,
  variant = 'ghost',
}: {
  member: MemberView;
  variant?: 'ghost' | 'secondary';
}) {
  const controllable = useControllableMembers();
  const legal = useLegalCommand('exchange_coins');
  const mode = useShownMode();
  const noExchange = useNoExchange();
  const [open, setOpen] = useState(false);
  const ended = mode === 'game_over' || mode === 'victory';
  if (!controllable.includes(member.id) || memberStatus(member).dead || ended || noExchange) return null;
  const block = exchangeBlock(member, readPurse(member), legal !== null);
  return (
    <>
      <Button
        size="sm"
        variant={variant}
        icon="coins"
        aria-label={`Exchange ${member.name}'s coins`}
        tooltip={`Change ${member.name}'s coins into other coins`}
        disabled={block !== null}
        disabledReason={block ?? undefined}
        onClick={() => setOpen(true)}
      >
        Exchange
      </Button>
      {open && <ExchangeDialog members={[member]} onClose={() => setOpen(false)} />}
    </>
  );
}
