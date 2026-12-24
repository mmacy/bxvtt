/** The outfitter: a catalog, item details, and a cart per party member, for buying a whole party's gear quickly. */
import { count, formatCoins } from '@bxvtt/shared/text';
import { useMemo, useRef, useState } from 'react';
import { noCharacterReason, useNoReferee, usePermissionContext } from '@/app';
import { Badge, Banner, Button, EmptyState, Panel } from '@/ui';
import { CartPanel, PurchaseCard } from './Cart';
import { Catalog } from './Catalog';
import { cartCount } from './cartLines';
import { useShopItems } from './equipment';
import { shopRefusal, usePlaceTitle, useShoppers } from './hooks';
import { ItemDetails } from './ItemDetails';
import { readInventory, readPurse } from './inventory';
import { MemberChooser, PlaceHeader } from './parts';
import { lackedGold, usePurchase } from './purchase';
import { useTownUi } from './townUi';
import styles from './Outfitter.module.css';

export function Outfitter() {
  const title = usePlaceTitle('outfitter');
  const shoppers = useShoppers();
  const { items, loading, error, retry } = useShopItems();
  const buyerId = useTownUi((s) => s.buyerId);
  const setBuyerId = useTownUi((s) => s.setBuyerId);
  const carts = useTownUi((s) => s.carts);
  const setLots = useTownUi((s) => s.setLots);
  const clearCart = useTownUi((s) => s.clearCart);
  const copyCart = useTownUi((s) => s.copyCart);
  const search = useTownUi((s) => s.outfitterSearch);
  const setSearch = useTownUi((s) => s.setOutfitterSearch);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const asideRef = useRef<HTMLElement>(null);
  const noReferee = useNoReferee();
  const noCharacter = noCharacterReason(usePermissionContext());
  const { buy, pending, reports, problems, dismiss, clearProblem, keepProblem } = usePurchase(items);

  const able = shoppers.filter((member) => shopRefusal(member) === null);
  const buyer = able.find((member) => member.id === buyerId) ?? able[0] ?? null;
  const cart = buyer ? (carts[buyer.id] ?? {}) : {};
  const selected = items.find((item) => item.summary.id === selectedId) ?? null;
  // bxapi still decides what any purchase may do.
  const copyTargets = able.filter((member) => member.id !== buyer?.id);
  const skipped = shoppers.filter((member) => shopRefusal(member) !== null).map((member) => member.name);
  const othersWithCarts = copyTargets.filter((member) => cartCount(carts[member.id] ?? {}) > 0);
  const carrying = useMemo(() => (buyer ? readInventory(buyer).items : []), [buyer]);

  if (buyer === null) {
    if (noReferee || shoppers.length > 0)
      return <EmptyState icon="user" title={noCharacter ?? 'You have no living character in the party.'} />;
    return (
      <EmptyState
        icon="user"
        title="No character assigned"
        description="Ask the referee to assign you a character seat before shopping."
      />
    );
  }

  return (
    <div className={styles.outfitter}>
      <PlaceHeader icon="chest" dense title={title} />
      <div className={styles.buyers}>
        <span className={styles.buyersLabel}>Shopping for</span>
        <MemberChooser
          label="Shopping for"
          members={shoppers}
          value={buyer.id}
          onChange={(memberId) => {
            keepProblem(memberId);
            setBuyerId(memberId);
          }}
          disabledReason={shopRefusal}
          meta={purseText}
          description={(member) => {
            const n = cartCount(carts[member.id] ?? {});
            return `${purseText(member)}${n > 0 ? `, ${n} in cart` : ''}`;
          }}
          badge={(member) => {
            const n = cartCount(carts[member.id] ?? {});
            return n > 0 ? <Badge tone="accent" appearance="solid">{`${n} in cart`}</Badge> : null;
          }}
        />
        <Button
          className={styles.toCart}
          variant="secondary"
          size="sm"
          icon="chest"
          onClick={() => asideRef.current?.scrollIntoView({ block: 'start' })}
        >
          {`View cart (${cartCount(cart)})`}
        </Button>
      </div>
      <div className={styles.grid}>
        <Catalog
          items={items}
          loading={loading}
          error={error}
          retry={retry}
          search={search}
          onSearch={setSearch}
          cart={cart}
          onLots={(itemId, lots) => setLots(buyer.id, itemId, lots)}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
        <aside ref={asideRef} className={styles.aside} aria-label="Cart and item details">
          {reports.map((report) => (
            <PurchaseCard key={report.id} report={report} onDismiss={() => dismiss(report.memberId)} />
          ))}
          {problems
            .filter((problem) => problem.memberId !== buyer.id)
            .map((problem) => (
              <Banner
                key={problem.memberId}
                tone="warning"
                title={
                  lackedGold(problem) === null ? `${problem.memberName} can't buy that` : problem.message
                }
                onDismiss={() => clearProblem(problem.memberId)}
              >
                {`${lackedGold(problem) === null ? `${problem.message} ` : ''}Items remain in ${problem.memberName}'s cart.`}
              </Banner>
            ))}
          <Panel title="Cart" meta={`For ${buyer.name}`}>
            <CartPanel
              buyer={buyer}
              items={items}
              cart={cart}
              onLots={(itemId, lots) => setLots(buyer.id, itemId, lots)}
              onClear={() => clearCart(buyer.id)}
              onBuy={() => void buy([buyer.id])}
              pending={pending}
              problem={problems.find((problem) => problem.memberId === buyer.id) ?? null}
              onDismissProblem={() => clearProblem(buyer.id)}
              othersWithCarts={othersWithCarts.length}
              onBuyEveryone={() =>
                void buy([
                  ...(cartCount(cart) > 0 ? [buyer.id] : []),
                  ...othersWithCarts.map((member) => member.id),
                ])
              }
              copyTargets={copyTargets.length}
              skipped={skipped}
              onCopy={() =>
                copyCart(
                  buyer.id,
                  copyTargets.map((member) => member.id),
                )
              }
            />
          </Panel>
          {selected !== null && (
            <Panel title="Details">
              <ItemDetails
                item={selected}
                lots={cart[selected.summary.id] ?? 0}
                buyerName={buyer.name}
                onAdd={() => setLots(buyer.id, selected.summary.id, (cart[selected.summary.id] ?? 0) + 1)}
              />
            </Panel>
          )}
          <Panel
            title={`${buyer.name}'s pack`}
            meta={count(carrying.length, 'item')}
            collapsible
            defaultOpen={false}
          >
            {carrying.length === 0 ? (
              <p className={styles.nothing}>No gear</p>
            ) : (
              <ul className={styles.carrying}>
                {carrying.map((item) => (
                  <li key={`${item.id}-${item.name}`} className={styles.carried}>
                    <span>{item.quantity > 1 ? `${item.quantity} × ${item.name}` : item.name}</span>
                    {item.equipped && (
                      <Badge tone="success" icon="check">
                        Equipped
                      </Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </aside>
      </div>
    </div>
  );
}

/** Every coin in a member's purse, such as `22 pp, 5 gp`, because bxapi pays a price from any of them. */
function purseText(member: Parameters<typeof readPurse>[0]): string {
  return formatCoins(readPurse(member));
}
