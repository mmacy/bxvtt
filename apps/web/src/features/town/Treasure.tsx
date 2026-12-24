/** The treasure buyers: every gem and piece of jewellery in the party, with its value, to sell in one go. */
import { describeEvents, formatCoins, formatGold, joinList } from '@bxvtt/shared/text';
import { useId, useMemo, useState } from 'react';
import {
  canSendCommand,
  PersonToken,
  shortClassLine,
  useFocusRescue,
  useParty,
  usePermissionContext,
  usePlayerView,
  useSendCommand,
  useTextContext,
  useUnsaidReason,
} from '@/app';
import { Badge, Banner, Button, Checkbox, CoinPurse, EmptyState, Icon, Panel } from '@/ui';
import { usePlaceTitle } from './hooks';
import { readInventory, totalValue, type Valuable } from './inventory';
import { OverloadNotice } from './OverloadNotice';
import { membersOverloadedBySale } from './overload';
import { bringIntoView, PlaceHeader } from './parts';
import styles from './Treasure.module.css';

/** The game's reason for a piece that the adventure still depends on. */
const STILL_NEEDED = 'town.sell.still_needed';

interface Holder {
  id: string;
  name: string;
  detail: string;
  valuables: Valuable[];
  /** Why the viewer can't sell what this member carries, or `null`. Only a game with no referee tells members apart. */
  refusal: string | null;
}

/** The line under a sale row when the sale could leave members unable to move. Nothing for an empty list. */
function SaleWarning({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <p className={styles.saleWarning}>
      <Icon name="warning" size={14} />
      <span>{`${joinList(names)} could carry too much to move after this sale.`}</span>
    </p>
  );
}

export function Treasure() {
  const party = useParty();
  const ctx = useTextContext();
  const permissions = usePermissionContext();
  const rejections = usePlayerView()?.town_sell_rejections ?? {};
  const { send, pending } = useSendCommand();
  // When Lighten purse frees the last member, the notice goes and focus moves to the place's heading.
  const rescue = useFocusRescue();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [outcome, setOutcome] = useState<{ tone: 'success' | 'warning'; lines: string[] } | null>(null);

  const holders: Holder[] = useMemo(
    () =>
      party
        .map((member) => ({
          id: member.id,
          name: member.name,
          detail: shortClassLine(member),
          valuables: readInventory(member).valuables,
          refusal: canSendCommand(permissions, 'sell_treasure', member.id).reason,
        }))
        .filter((holder) => holder.valuables.length > 0),
    [party, permissions],
  );
  // The viewer sells what the members they order carry. When that is nobody, the notice at the top says why, once.
  const open = holders.filter((holder) => holder.refusal === null);
  const sellers = open.length > 0 ? open : holders;
  const allowed = open.length > 0;
  const explanation = allowed ? '' : (holders[0]?.refusal ?? '');
  const unsaid = useUnsaidReason(explanation);
  const noticeId = useId();
  // While the notice is on the page it is the reason, so the buttons have no other.
  const explainedBy = unsaid === null ? undefined : noticeId;
  const all = sellers.flatMap((holder) => holder.valuables);
  const live = new Set(all.map((valuable) => valuable.instanceId));
  const chosen = all.filter((valuable) => picked.has(valuable.instanceId) && live.has(valuable.instanceId));
  const title = usePlaceTitle('treasure');
  // The members a sale could leave unable to move: the selection, and everything.
  const selectedWarned = chosen.length > 0 ? membersOverloadedBySale(party, sellers, picked) : [];
  const everythingWarned = membersOverloadedBySale(party, sellers, null);

  const toggle = (id: string, on: boolean) =>
    setPicked((previous) => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const sell = async (valuables: readonly Valuable[]) => {
    if (valuables.length === 0) return;
    setOutcome(null);
    const result = await send(
      { command_type: 'sell_treasure', item_ids: valuables.map((valuable) => valuable.instanceId) },
      { display: 'inline' },
    );
    if (result.status === 'accepted') {
      const lines = describeEvents(result.result.events, ctx, {
        messages: result.result.messages,
        only: 'player',
      }).map((line) => line.text);
      setPicked(new Set());
      setOutcome({ tone: 'success', lines: lines.length > 0 ? lines : ['Treasure sold.'] });
    } else if (result.message !== null) {
      setOutcome({ tone: 'warning', lines: [result.message] });
    }
  };

  return (
    <div ref={rescue} className={styles.treasure}>
      <PlaceHeader icon="gem" title={title} />

      {unsaid !== null && (
        <div id={noticeId}>
          <Banner tone="info">{unsaid}</Banner>
        </div>
      )}

      {outcome !== null && (
        <div ref={bringIntoView}>
          <Banner
            tone={outcome.tone}
            title={outcome.tone === 'success' ? 'Treasure sold' : "Couldn't sell treasure"}
            onDismiss={() => setOutcome(null)}
          >
            {outcome.lines.map((line) => (
              <span key={line} className={styles.line}>
                {line}
              </span>
            ))}
          </Banner>
        </div>
      )}

      <OverloadNotice />

      {holders.length === 0 ? (
        <EmptyState icon="gem" title="No gems or jewellery to sell" />
      ) : (
        <div className={styles.layout}>
          <div className={styles.holders}>
            {holders.map((holder) => {
              const refusal = allowed ? holder.refusal : null;
              const ids = holder.valuables.map((valuable) => valuable.instanceId);
              const count = ids.filter((id) => picked.has(id)).length;
              return (
                <Panel
                  key={holder.id}
                  title={
                    <span className={styles.holderTitle}>
                      <PersonToken id={holder.id} size={24} />
                      {holder.name}
                    </span>
                  }
                  meta={`${formatCoins({ gp: totalValue(holder.valuables) })} in treasure`}
                  actions={
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={holder.refusal !== null}
                      disabledReason={refusal}
                      onClick={() =>
                        setPicked((previous) => {
                          const next = new Set(previous);
                          for (const id of ids) {
                            if (count === ids.length) next.delete(id);
                            else next.add(id);
                          }
                          return next;
                        })
                      }
                    >
                      {count === ids.length ? 'Clear' : 'Select all'}
                    </Button>
                  }
                >
                  <ul className={styles.valuables}>
                    {holder.valuables.map((valuable) => (
                      <li key={valuable.instanceId} className={styles.valuable}>
                        <span className={styles.piece}>
                          <Checkbox
                            label={valuable.name}
                            checked={picked.has(valuable.instanceId) && holder.refusal === null}
                            disabled={holder.refusal !== null}
                            onCheckedChange={(on) => toggle(valuable.instanceId, on)}
                          />
                          {rejections[valuable.instanceId]?.some(({ code }) => code === STILL_NEEDED) ===
                            true && <Badge tone="warning">Still needed</Badge>}
                        </span>
                        <Badge tone={valuable.kind === 'gem' ? 'info' : 'magic'}>
                          {valuable.kind === 'gem' ? 'Gem' : 'Jewellery'}
                        </Badge>
                        <span className={styles.value}>{formatGold(valuable.valueGp)}</span>
                      </li>
                    ))}
                  </ul>
                </Panel>
              );
            })}
          </div>

          <aside className={styles.summary} aria-label="Sale">
            <Panel title="Sale summary">
              <div className={styles.totals}>
                <div className={styles.total}>
                  <span>Selected</span>
                  <span className={styles.big}>
                    {chosen.length === 0
                      ? 'None selected'
                      : `${chosen.length} for ${formatGold(totalValue(chosen))}`}
                  </span>
                </div>
                <SaleWarning names={selectedWarned} />
                <div className={styles.total}>
                  <span>Everything</span>
                  <span className={styles.big}>{`${all.length} for ${formatGold(totalValue(all))}`}</span>
                </div>
                <SaleWarning names={everythingWarned} />
              </div>
              <div className={styles.buttons}>
                <Button
                  variant="primary"
                  icon="coins"
                  loading={pending}
                  disabled={chosen.length === 0 || !allowed}
                  disabledReason={
                    allowed ? 'Select something to sell.' : unsaid === null ? explanation : null
                  }
                  disabledBy={explainedBy}
                  onClick={() => void sell(chosen)}
                >
                  Sell selected
                </Button>
                <Button
                  variant="secondary"
                  loading={pending}
                  disabled={all.length === 0 || !allowed}
                  disabledReason={unsaid === null ? explanation : null}
                  disabledBy={explainedBy}
                  onClick={() => void sell(all)}
                >
                  Sell everything
                </Button>
              </div>
            </Panel>
            <Panel title="Party purses">
              <ul className={styles.purses}>
                {party.map((member) => (
                  <li key={member.id} className={styles.purseLine}>
                    <span>{member.name}</span>
                    <CoinPurse coins={readInventory(member).purse} />
                  </li>
                ))}
              </ul>
            </Panel>
          </aside>
        </div>
      )}
    </div>
  );
}
