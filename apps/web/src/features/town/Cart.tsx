/** The outfitter's cart for the chosen buyer, and the cards that show what each purchase changed. */
import type { MemberView, PaymentPreview } from '@bxvtt/shared/bxapi';
import { formatCoins, formatGold, joinList } from '@bxvtt/shared/text';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  paymentText,
  useGame,
  useGiveOrder,
  useNoReferee,
  usePartyMember,
  useSendCommand,
  useTableId,
  useTextContext,
} from '@/app';
import { Badge, Banner, Button, CoinPurse, IconButton } from '@/ui';
import { cartLines, cartTotal, purchaseItemIds, type CartLine } from './cartLines';
import { ExchangeButton } from './ExchangeDialog';
import { isEquippable, lotSentence, type ShopItem } from './equipment';
import { readInventory, readPurse } from './inventory';
import { lackedGold, type PurchaseProblem, type PurchaseReport } from './purchase';
import styles from './Cart.module.css';

export interface CartPanelProps {
  buyer: MemberView | null;
  items: readonly ShopItem[];
  cart: Record<string, number>;
  onLots: (itemId: string, lots: number) => void;
  onClear: () => void;
  onBuy: () => void;
  pending: boolean;
  problem: PurchaseProblem | null;
  onDismissProblem: () => void;
  /** Other members with a full cart, to offer one button that buys for all of them. */
  othersWithCarts: number;
  onBuyEveryone: () => void;
  /** Members this cart could be copied to. */
  copyTargets: number;
  /** Names of members the copy skips because they can't shop. */
  skipped: string[];
  onCopy: () => void;
}

/** A change of cart, buyer or game makes the previous list of payers obsolete. */
function useCartPayment(buyer: MemberView | null, lines: readonly CartLine[]) {
  const tableId = useTableId();
  const game = useGame();
  const noReferee = useNoReferee();
  const order = useGiveOrder();
  const request = useMemo(() => {
    if (!noReferee || !buyer || !game || lines.length === 0) return null;
    const command = {
      command_type: 'purchase_equipment',
      character_id: buyer.id,
      item_ids: purchaseItemIds(lines),
    };
    return { tableId, command };
  }, [tableId, noReferee, buyer, game, lines]);
  const [answer, setAnswer] = useState<{ request: typeof request; payment: PaymentPreview | null } | null>(
    null,
  );
  useEffect(() => {
    if (!request) return;
    let current = true;
    const timer = setTimeout(() => {
      // Read the latest price even if another purchase just went through. A new game state
      // replaces this request, and the server prices the order again when the buyer sends it.
      order((api) => api.previewPayment(request.tableId, request.command)).then(
        (payment) => {
          if (current) setAnswer({ request, payment });
        },
        () => {
          // A purchase still asks each friend even if the cart couldn't name the payers.
          if (current) setAnswer({ request, payment: null });
        },
      );
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [order, request]);
  if (request === null) return null;
  return answer?.request === request ? answer.payment : undefined;
}

export function CartPanel({
  buyer,
  items,
  cart,
  onLots,
  onClear,
  onBuy,
  pending,
  problem,
  onDismissProblem,
  othersWithCarts,
  onBuyEveryone,
  copyTargets,
  skipped,
  onCopy,
}: CartPanelProps) {
  const ctx = useTextContext();
  const lines = useMemo(() => cartLines(cart, items), [cart, items]);
  const payment = useCartPayment(buyer, lines);
  const shares = payment == null ? '' : paymentText(payment, ctx);
  const total = cartTotal(lines);
  // The whole party pays, and bxapi's view says how much it can.
  const funds = useGame()?.view.town_healing_funds_gp ?? null;
  const block = lines.length === 0 ? buyer && `${buyer.name}'s cart is empty.` : null;
  // The line beside the total is the reason, so the button has no other.
  const tooDear = funds !== null && total > funds;
  const fundsId = useId();
  const lacked = problem === null ? null : lackedGold(problem);
  return (
    <div className={styles.cart}>
      <div className={styles.purse}>
        <span className={styles.purseLabel}>{buyer ? `${buyer.name} carries` : 'No buyer chosen'}</span>
        {buyer && (
          <span className={styles.purseEnd}>
            <CoinPurse coins={readPurse(buyer)} showEmpty={false} />
            <ExchangeButton member={buyer} />
          </span>
        )}
      </div>
      <div className={styles.sums}>
        {lines.length > 0 && (
          <div className={styles.total}>
            <span>Total</span>
            <span className={styles.totalValue}>{formatGold(total)}</span>
          </div>
        )}
        {funds !== null && (
          <p id={fundsId} className={styles.funds}>{`The party can pay ${formatGold(funds)}.`}</p>
        )}
        {shares && (
          <p className={styles.funds} role="status">
            {shares}
          </p>
        )}
      </div>
      {problem !== null && (
        <Banner
          tone="warning"
          title={lacked === null ? `${problem.memberName} can't buy that` : problem.message}
          onDismiss={onDismissProblem}
        >
          {lacked === null ? problem.message : undefined}
        </Banner>
      )}
      <div className={styles.actions}>
        <Button
          variant="primary"
          icon="coins"
          loading={pending || payment === undefined}
          disabled={block !== null || buyer === null || tooDear}
          disabledReason={block}
          disabledBy={tooDear ? fundsId : undefined}
          onClick={onBuy}
        >
          {buyer ? `Buy for ${buyer.name}` : 'Buy'}
        </Button>
        {lines.length > 0 && (
          <Button variant="ghost" onClick={onClear}>
            Empty cart
          </Button>
        )}
      </div>
      {lines.length === 0 ? (
        <p className={styles.empty}>The cart is empty.</p>
      ) : (
        <ul className={styles.lines} aria-label="Cart">
          {lines.map((line) => {
            const lot = lotSentence(line.item, line.lots, ctx);
            return (
              <li key={line.item.summary.id} className={styles.line}>
                <div className={styles.lineText}>
                  <span className={styles.lineName}>
                    {line.lots > 1 ? `${line.lots} × ` : ''}
                    {line.item.summary.name}
                  </span>
                  {lot && <span className={styles.lineLot}>{lot}</span>}
                </div>
                <span className={styles.linePrice}>{formatGold(line.costGp)}</span>
                <IconButton
                  icon="close"
                  size="sm"
                  label={`Remove ${line.item.summary.name} from the cart`}
                  onClick={() => onLots(line.item.summary.id, 0)}
                />
              </li>
            );
          })}
        </ul>
      )}
      {(copyTargets > 0 && lines.length > 0) || othersWithCarts > 0 ? (
        <div className={styles.party}>
          {copyTargets > 0 && lines.length > 0 && (
            <Button variant="ghost" size="sm" icon="copy" onClick={onCopy}>
              Copy to your other characters
            </Button>
          )}
          {copyTargets > 0 && lines.length > 0 && skipped.length > 0 && (
            <p
              className={styles.skipped}
            >{`Skips ${joinList(skipped)}, who ${skipped.length === 1 ? 'is' : 'are'} dead.`}</p>
          )}
          {othersWithCarts > 0 && (
            <Button
              variant="secondary"
              size="sm"
              icon="users"
              loading={pending || payment === undefined}
              onClick={onBuyEveryone}
            >
              {`Buy all carts (${othersWithCarts + (lines.length > 0 ? 1 : 0)})`}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}

function EquipRow({ report, bought }: { report: PurchaseReport; bought: PurchaseReport['bought'][number] }) {
  const member = usePartyMember(report.memberId);
  const { send, pending } = useSendCommand();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const carried = member ? readInventory(member).items.filter((item) => item.id === bought.id) : [];
  const inPack = carried.some((item) => !item.equipped);
  const equipped = done || (!inPack && carried.some((item) => item.equipped));
  const verb = bought.itemType === 'armour' ? 'Wear' : 'Wield';
  const equip = async () => {
    setError(null);
    const result = await send(
      { command_type: 'equip_item', character_id: report.memberId, item_id: bought.id },
      { display: 'inline' },
    );
    if (result.status === 'accepted') setDone(true);
    else {
      setError(result.message);
    }
  };
  return (
    <li className={styles.equipRow}>
      <span>{bought.name}</span>
      {equipped ? (
        <Badge tone="success" icon="check">
          {bought.itemType === 'armour' ? 'Worn' : 'Wielded'}
        </Badge>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          loading={pending}
          onClick={equip}
          aria-label={`${verb} ${bought.name}`}
        >
          {verb}
        </Button>
      )}
      {error !== null && (
        <span className={styles.equipError} role="alert">
          {error}
        </span>
      )}
    </li>
  );
}

/** What one purchase changed: what was bought, the purse before and after it, and a way to equip it at once. */
export function PurchaseCard({ report, onDismiss }: { report: PurchaseReport; onDismiss: () => void }) {
  const equippable = report.bought.filter((item) => isEquippable(item.itemType));
  return (
    <section className={styles.report} aria-label={`${report.memberName}'s purchase`}>
      <header className={styles.reportHead}>
        <ul className={styles.reportLines}>
          {report.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <IconButton icon="close" size="sm" label="Close" onClick={onDismiss} />
      </header>
      {formatCoins(report.purseAfter) !== formatCoins(report.purseBefore) && (
        <div className={styles.purseChange}>
          <span className={styles.purseWas}>{formatCoins(report.purseBefore)}</span>
          <span aria-hidden="true">→</span>
          <span className="visually-hidden">became</span>
          <CoinPurse coins={report.purseAfter} showEmpty={false} />
        </div>
      )}
      {equippable.length > 0 && (
        <div>
          <p className={styles.equipTitle}>Equip now</p>
          <ul className={styles.equipList}>
            {equippable.map((bought) => (
              <EquipRow key={bought.id} report={report} bought={bought} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
