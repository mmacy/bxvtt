/** The outfitter's catalog: search, a type filter, sortable columns, and a way to put lots in the cart. */
import { capitalizeFirst, formatGold, itemTypeLabel, resolveItemNoun } from '@bxvtt/shared/text';
import { useTextContext } from '@/app';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Banner,
  Button,
  DataTable,
  EmptyState,
  Icon,
  IconButton,
  SearchInput,
  SegmentedControl,
  Skeleton,
  type DataColumn,
} from '@/ui';
import { itemIcon, lotSize, rowSummary, weightCoins, type ShopItem } from './equipment';
import styles from './Catalog.module.css';

const TYPE_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'weapon', label: 'Weapons' },
  { value: 'armour', label: 'Armour' },
  { value: 'gear', label: 'Gear' },
  { value: 'ammunition', label: 'Ammunition' },
];

export interface CatalogProps {
  items: ShopItem[];
  loading: boolean;
  error: string | null;
  retry: () => void;
  search: string;
  onSearch: (value: string) => void;
  /** Lots of each item in the current buyer's cart. */
  cart: Record<string, number>;
  onLots: (itemId: string, lots: number) => void;
  selectedId: string | null;
  onSelect: (itemId: string) => void;
}

/** Whether every word of the query appears in the item's name or type. */
function matches(item: ShopItem, query: string): boolean {
  const haystack = `${item.summary.name} ${itemTypeLabel(item.summary.item_type)}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/**
 * How many of an item the cart has: **Add**, or the count with a button on each side. **Add** and the buttons take each
 * other's place, so focus moves to the one that replaces the button the reader pressed.
 */
function CartCell({ item, lots, onLots }: { item: ShopItem; lots: number; onLots: (lots: number) => void }) {
  const ctx = useTextContext();
  const next = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  const empty = lots === 0;
  useLayoutEffect(() => {
    if (pressed.current) next.current?.focus();
    pressed.current = false;
  }, [empty]);
  const change = (count: number) => {
    pressed.current = (count === 0) !== empty;
    onLots(count);
  };
  const name = item.summary.name;
  if (empty)
    return (
      <Button
        ref={next}
        size="sm"
        variant="ghost"
        icon="plus"
        aria-label={`Add ${name} to the cart`}
        onClick={() => change(1)}
      >
        Add
      </Button>
    );
  const bundle = lotSize(item) > 1;
  const noun = resolveItemNoun(item.summary.id, ctx, { name });
  return (
    <span className={styles.stepper} role="group" aria-label={`${capitalizeFirst(noun.many)} in the cart`}>
      <IconButton
        icon="minus"
        size="sm"
        label={bundle ? `Remove one lot of ${noun.many}` : `Remove one ${noun.one}`}
        onClick={() => change(lots - 1)}
      />
      <span className={styles.count} aria-live="polite">
        {lots}
      </span>
      <IconButton
        ref={next}
        icon="plus"
        size="sm"
        label={bundle ? `Add one lot of ${noun.many}` : `Add one ${noun.one}`}
        onClick={() => change(lots + 1)}
      />
    </span>
  );
}

export function Catalog({
  items,
  loading,
  error,
  retry,
  search,
  onSearch,
  cart,
  onLots,
  selectedId,
  onSelect,
}: CatalogProps) {
  const ctx = useTextContext();
  const [type, setType] = useState('all');
  const rows = useMemo(
    () =>
      items.filter((item) => (type === 'all' || item.summary.item_type === type) && matches(item, search)),
    [items, type, search],
  );

  const columns: DataColumn<ShopItem>[] = [
    {
      key: 'name',
      header: 'Item',
      sortValue: (item) => item.summary.name,
      cell: (item) => (
        <button
          type="button"
          className={styles.nameButton}
          aria-label={`${item.summary.name}, ${rowSummary(item, ctx) || itemTypeLabel(item.summary.item_type)}, show details`}
          aria-current={selectedId === item.summary.id ? 'true' : undefined}
          onClick={() => onSelect(item.summary.id)}
        >
          <span className={styles.typeIcon}>
            <Icon name={itemIcon(item.summary)} size={16} />
          </span>
          <span className={styles.nameText}>
            <span className={styles.name}>{item.summary.name}</span>{' '}
            <span className={styles.sub}>
              {rowSummary(item, ctx) || itemTypeLabel(item.summary.item_type)}
            </span>
          </span>
        </button>
      ),
    },
    {
      key: 'price',
      header: 'Price',
      numeric: true,
      sortValue: (item) => item.summary.cost_gp,
      cell: (item) => formatGold(item.summary.cost_gp),
      width: 'var(--catalog-price)',
    },
    {
      key: 'weight',
      header: <span className={styles.weightHeading}>Weight (coins)</span>,
      numeric: true,
      sortValue: (item) => weightCoins(item) ?? Number.MAX_SAFE_INTEGER,
      cell: (item) => {
        const weight = weightCoins(item);
        return weight === null ? (
          <span className={styles.none}>
            <span aria-hidden="true">-</span>
            <span className="visually-hidden">No listed weight</span>
          </span>
        ) : (
          `${weight}`
        );
      },
      width: 'var(--catalog-weight)',
    },
    {
      key: 'cart',
      header: 'Cart',
      align: 'end',
      width: 'var(--catalog-cart)',
      cell: (item) => {
        const lots = cart[item.summary.id] ?? 0;
        return <CartCell item={item} lots={lots} onLots={(next) => onLots(item.summary.id, next)} />;
      },
    },
  ];

  return (
    <section className={styles.catalog} aria-label="Equipment for sale">
      <div className={styles.toolbar}>
        <SearchInput
          value={search}
          onValueChange={onSearch}
          aria-label="Search equipment"
          wrapperClassName={styles.search}
        />
        <SegmentedControl
          aria-label="Equipment category"
          options={TYPE_OPTIONS}
          value={type}
          onValueChange={setType}
          size="sm"
        />
      </div>
      {error !== null && (
        <Banner
          tone="warning"
          title="Couldn't load equipment"
          actions={
            <Button size="sm" variant="secondary" onClick={retry}>
              Try again
            </Button>
          }
        >
          {error}
        </Banner>
      )}
      {loading && items.length === 0 && error === null ? (
        <Skeleton lines={8} />
      ) : (
        <DataTable
          caption="Equipment for sale"
          className={styles.goods}
          hideCaption
          density="comfortable"
          rows={rows}
          columns={columns}
          rowKey={(item) => item.summary.id}
          selectedKey={selectedId ?? undefined}
          empty={<EmptyState size="compact" icon="search" title="No matching equipment" />}
        />
      )}
    </section>
  );
}
