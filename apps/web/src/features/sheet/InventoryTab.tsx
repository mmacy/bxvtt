import type { MemberView, PlayerView, SpellModeView } from '@bxvtt/shared/bxapi';
import {
  capitalizeFirst,
  count,
  creatureNames,
  describeRejectionsText,
  groupName,
  spellName,
} from '@bxvtt/shared/text';
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  canSendCommand,
  chosenUsage,
  needsTarget,
  scrollMissileCount,
  spellUsages,
  targetPlan,
  useCanControlMember,
  useEncounter,
  useHere,
  useLegalCommand,
  useParty,
  usePartyLocation,
  usePermissionContext,
  usePlayerView,
  useSendCommand,
  useTextContext,
  type CompendiumEntry,
} from '@/app';
import {
  Badge,
  Banner,
  Button,
  Checkbox,
  CoinPurse,
  ConditionChip,
  Dialog,
  DropdownMenu,
  IconButton,
  Field,
  NumberInput,
  RadioGroup,
  Select,
  cx,
  type MenuEntry,
} from '@/ui';
import { effectLabel, effectRemaining, useMemberCommand } from './actions';
import { ItemDetailButton } from './ItemDetail';
import { ExchangeButton } from '../town/ExchangeDialog';
import { LoadSection } from './LoadSection';
import { takeStanding } from './take';
import { RuleLink } from './RuleLink';
import { UsageChoice } from './SpellsTab';
import { SpellTargets, targetsReason, usageChosenTargets, usageTargets } from './spellTargets';
import { equippedEntries, type InventoryEntry, type Purse, type SheetModel } from './model';
import styles from './sheet.module.css';

const COINS: Array<keyof Purse> = ['pp', 'gp', 'ep', 'sp', 'cp'];
const COIN_NAMES: Record<keyof Purse, string> = {
  pp: 'Platinum',
  gp: 'Gold',
  ep: 'Electrum',
  sp: 'Silver',
  cp: 'Copper',
};

const LIGHT_SOURCES = new Set(['torch', 'lantern']);

/** What the transfer dialog does: hand goods to a member, leave them on the square, or take them from a member. */
type TransferMode = 'give' | 'drop' | 'take';

/** Whether to offer "Equip" for a pack entry. The server decides whether the member may. */
function offersEquip(entry: InventoryEntry): boolean {
  if (entry.kind === 'magic') return true;
  if (entry.kind !== 'item') return false;
  return entry.itemType === 'weapon' || entry.itemType === 'armour';
}

function entryFacts(entry: InventoryEntry): string | null {
  const t = entry.template;
  if (entry.kind === 'valuable')
    return entry.valueGp !== null ? `${entry.valueGp.toLocaleString('en-US')} gp` : null;
  if (!t) return null;
  const combat =
    typeof t.combat === 'object' && t.combat !== null ? (t.combat as Record<string, unknown>) : t;
  if (t.item_type === 'weapon' && typeof combat.damage === 'string') return combat.damage;
  if (typeof t.ac === 'number') return `AC ${t.ac}`;
  if (typeof t.ac_bonus === 'number') return `AC +${t.ac_bonus}`;
  return null;
}

/** The rules entry an inventory entry opens. An unidentified magic item opens nothing, so it stays a mystery. */
export function entryRule(entry: InventoryEntry): CompendiumEntry | null {
  if (entry.catalogId === null || !entry.identified) return null;
  if (entry.kind === 'item') return { kind: 'equipment', id: entry.catalogId };
  if (entry.kind === 'magic') return { kind: 'magic-items', id: entry.catalogId };
  return null;
}

function EntryName({ entry, link = false }: { entry: InventoryEntry; link?: boolean }) {
  const className = cx(styles.itemName, entry.kind === 'magic' && !entry.identified && styles.masked);
  return (
    <span className={styles.itemMain}>
      {link ? (
        <RuleLink entry={entryRule(entry)} className={className}>
          {entry.name}
        </RuleLink>
      ) : (
        <span className={className}>{entry.name}</span>
      )}
      {entry.kind === 'magic' && (
        <Badge tone="magic" appearance="outline">
          {entry.identified ? 'Magic' : 'Unidentified'}
        </Badge>
      )}
      {entry.cursed && <Badge tone="danger">Cursed</Badge>}
      {entryFacts(entry) && <span className={styles.itemFacts}>{entryFacts(entry)}</span>}
    </span>
  );
}

interface TabProps {
  member: MemberView;
  model: SheetModel;
}

/**
 * Why no one can take an item off a member while its curse holds them, or `null` for an item the curse doesn't hold.
 * The take dialog shows it under the item's name, and the taker is the dialog's choice, so the line names neither.
 */
function stuckReason(entry: InventoryEntry): string | null {
  return entry.stuck ? 'No one can take it until the curse is lifted.' : null;
}

/** What each control a curse blocks does, in its reason. */
const STUCK_ACTIONS = { remove: 'remove it', give: 'give it away', drop: 'drop it' } as const;

/**
 * Why the member can't unequip, give, or drop an item while its curse holds them, naming the control's own action,
 * or `null` for an item the curse doesn't hold. The item's name and badges sit beside each control.
 */
function stuckLine(entry: InventoryEntry, name: string, action: keyof typeof STUCK_ACTIONS): string | null {
  return entry.stuck ? `${name} can't ${STUCK_ACTIONS[action]} until the curse is lifted.` : null;
}

/**
 * The inventory tab: what the member wears and wields, the pack, valuables, and the purse, with every member
 * action bxapi offers in this mode.
 */
export function InventoryTab({ member, model }: TabProps) {
  const inventory = model.inventory;
  const { send, pending } = useSendCommand();
  const equip = useMemberCommand('equip_item', member.id);
  const unequip = useMemberCommand('unequip_item', member.id);
  const give = useMemberCommand('give_items', member.id);
  const drop = useMemberCommand('drop_items', member.id);
  const use = useMemberCommand('use_item', member.id);
  const light = useMemberCommand('light_source', member.id);
  const extinguish = useMemberCommand('extinguish_source', member.id);
  const view = usePlayerView();
  const ctx = useTextContext();
  const here = useHere();
  const take = useLegalCommand('take_items');
  const permissions = usePermissionContext();
  const [transfer, setTransfer] = useState<{ mode: TransferMode; entryKey: string | null } | null>(null);
  const [using, setUsing] = useState<InventoryEntry | null>(null);
  // Using, giving, or dropping the last of an item removes the row whose menu opened the dialog, so focus returns
  // to the pack's heading.
  const packHeading = useRef<HTMLHeadingElement>(null);

  const lights = (view?.effects ?? []).filter((e) => e.character_id === member.id && e.kind === 'light');
  const anyAction = [equip, unequip, give, drop, use, light, extinguish].some((c) => c.legal !== null);
  const reason = useCanControlMember(member.id).reason;
  const party = useParty();
  // Give and Drop need something to hand over, and Give needs someone to hand it to. What counts is what the
  // transfer dialog offers: the pack, the valuables, an equipped magic item, and the coins.
  const carrying =
    inventory.pack.length + inventory.valuables.length > 0 ||
    equippedEntries(inventory).some((entry) => entry.kind === 'magic') ||
    Object.values(inventory.purse).some((coins) => coins > 0);
  const alone = party.every((other) => other.id === member.id);
  // A member who carries only mundane equipped gear has something, just nothing the transfer dialog offers.
  const empty =
    equippedEntries(inventory).length > 0
      ? `Everything ${member.name} carries is equipped.`
      : `${member.name} isn't carrying anything.`;
  const giveBlock = !give.permission.allowed
    ? give.permission.reason
    : !carrying
      ? empty
      : alone
        ? 'Nobody else in the party can take it.'
        : null;
  const dropBlock = !drop.permission.allowed ? drop.permission.reason : !carrying ? empty : null;

  // A member who can't hand goods over, such as one who is dead, is taken from. bxapi's map says who and by whom.
  const standing = takeStanding(
    view?.take_items_rejections?.[member.id],
    party.map((other) => other.id),
  );
  const takers = party.filter(
    (other) =>
      standing.accepted.includes(other.id) && canSendCommand(permissions, 'take_items', other.id).allowed,
  );
  const carriesAnything =
    equippedEntries(inventory).length > 0 ||
    inventory.pack.length + inventory.valuables.length > 0 ||
    Object.values(inventory.purse).some((coins) => coins > 0);
  const takeBlock = !carriesAnything
    ? `${member.name} isn't carrying anything.`
    : standing.accepted.length === 0 && standing.refusal !== null
      ? describeRejectionsText([standing.refusal], ctx)
      : takers.length === 0
        ? `None of your characters can take from ${member.name}.`
        : null;
  const offersTake = take !== null && standing.helpless;

  const menuFor = (entry: InventoryEntry): MenuEntry[] => {
    const items: MenuEntry[] = [];
    if (equip.legal && offersEquip(entry))
      items.push({
        label: 'Equip',
        icon: 'shield',
        disabled: !equip.permission.allowed || pending,
        disabledReason: equip.permission.reason,
        onSelect: () =>
          void send({ command_type: 'equip_item', character_id: member.id, item_id: entry.commandId }),
      });
    if (use.legal && entry.kind === 'magic')
      items.push({
        label: 'Use',
        icon: 'spell',
        disabled: !use.permission.allowed,
        disabledReason: use.permission.reason,
        onSelect: () => setUsing(entry),
      });
    if (light.legal && entry.kind === 'item' && LIGHT_SOURCES.has(entry.commandId))
      items.push({
        label: entry.commandId === 'torch' ? 'Light a torch' : 'Light the lantern',
        icon: entry.commandId === 'torch' ? 'torch' : 'lantern',
        disabled: !light.permission.allowed || pending,
        disabledReason: light.permission.reason,
        onSelect: () =>
          void send({
            command_type: 'light_source',
            character_id: member.id,
            item_id: entry.commandId,
            until_lit: true,
          }),
      });
    if (give.legal && !standing.helpless)
      items.push({
        label: 'Give to…',
        icon: 'hand',
        disabled: (stuckLine(entry, member.name, 'give') ?? giveBlock) !== null,
        disabledReason: stuckLine(entry, member.name, 'give') ?? giveBlock,
        onSelect: () => setTransfer({ mode: 'give', entryKey: entry.key }),
      });
    if (drop.legal)
      items.push({
        label: 'Drop…',
        icon: 'arrow-down',
        disabled: (stuckLine(entry, member.name, 'drop') ?? dropBlock) !== null,
        disabledReason: stuckLine(entry, member.name, 'drop') ?? dropBlock,
        onSelect: () => setTransfer({ mode: 'drop', entryKey: entry.key }),
      });
    return items;
  };

  const row = (entry: InventoryEntry, trailing?: ReactNode) => {
    const menu = entry.slot === 'pack' ? menuFor(entry) : [];
    return (
      <li key={entry.key} className={styles.itemRow}>
        <EntryName entry={entry} link />
        <span className={styles.itemActions}>
          <ItemDetailButton entry={entry} />
          {trailing}
          {menu.length > 0 && (
            <DropdownMenu
              align="end"
              items={menu}
              trigger={
                <IconButton
                  icon="more-vertical"
                  label={`Actions for ${entry.name}`}
                  variant="ghost"
                  size="sm"
                />
              }
            />
          )}
        </span>
      </li>
    );
  };

  const unequipButton = (entry: InventoryEntry) =>
    unequip.legal ? (
      <Button
        size="sm"
        variant="ghost"
        disabled={entry.stuck || !unequip.permission.allowed || pending}
        disabledReason={stuckLine(entry, member.name, 'remove') ?? unequip.permission.reason}
        onClick={() =>
          void send({ command_type: 'unequip_item', character_id: member.id, item_id: entry.commandId })
        }
      >
        Unequip
      </Button>
    ) : null;

  const slot = (label: string, entries: InventoryEntry[], empty: string) => (
    <div className={styles.slot}>
      <span className={styles.slotLabel}>{label}</span>
      {entries.length === 0 ? (
        <span className={styles.slotEmpty}>{empty}</span>
      ) : (
        <ul className={styles.items}>{entries.map((entry) => row(entry, unequipButton(entry)))}</ul>
      )}
    </div>
  );

  return (
    <div className={styles.tabPanel}>
      {anyAction && reason && (
        <Banner tone="neutral" icon="lock">
          {reason}
        </Banner>
      )}

      <LoadSection member={member} />

      <section className={styles.section} aria-labelledby="inv-worn">
        <h3 id="inv-worn" className={styles.sectionTitle}>
          Equipped
        </h3>
        <div className={styles.slots}>
          {slot('Armour', inventory.armour ? [inventory.armour] : [], 'No armour')}
          {slot('Shield', inventory.shield ? [inventory.shield] : [], 'No shield')}
          {slot('Wielded', inventory.wielded, 'Empty hands')}
          {slot('Rings', inventory.rings, 'No rings')}
        </div>
      </section>

      {(lights.length > 0 || extinguish.legal || light.legal) && (
        <section className={styles.section} aria-labelledby="inv-light">
          <h3 id="inv-light" className={styles.sectionTitle}>
            Light
          </h3>
          <div className={styles.lightRow}>
            {lights.length === 0 ? (
              <span className={styles.muted}>{member.name} has no active light.</span>
            ) : (
              lights.map((effect, index) => (
                <ConditionChip
                  key={`${effect.kind}-${index}`}
                  label={effectLabel(effect.kind, ctx)}
                  tone="boon"
                  icon="torch"
                  duration={effectRemaining(effect.remaining_rounds)}
                />
              ))
            )}
            {light.legal &&
              inventory.pack
                .filter(
                  (entry, index, all) =>
                    entry.kind === 'item' &&
                    LIGHT_SOURCES.has(entry.commandId) &&
                    all.findIndex((other) => other.kind === 'item' && other.commandId === entry.commandId) ===
                      index,
                )
                .map((entry) => (
                  <Button
                    key={entry.key}
                    size="sm"
                    variant="secondary"
                    icon={entry.commandId === 'torch' ? 'torch' : 'lantern'}
                    disabled={!light.permission.allowed || pending}
                    disabledReason={light.permission.reason}
                    onClick={() =>
                      void send({
                        command_type: 'light_source',
                        character_id: member.id,
                        item_id: entry.commandId,
                        until_lit: true,
                      })
                    }
                  >
                    {entry.commandId === 'torch' ? 'Light a torch' : 'Light the lantern'}
                  </Button>
                ))}
            {extinguish.legal && lights.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                icon="close"
                disabled={!extinguish.permission.allowed || pending}
                disabledReason={extinguish.permission.reason}
                onClick={() => void send({ command_type: 'extinguish_source', character_id: member.id })}
              >
                Put out light
              </Button>
            )}
            {light.legal && here?.pile?.contents.some((item) => item.item_id === 'oil_flask') && (
              <Button
                size="sm"
                variant="ghost"
                icon="torch"
                disabled={!light.permission.allowed || pending}
                disabledReason={light.permission.reason}
                tooltip="Set fire to the flask of oil dropped on this square"
                onClick={() =>
                  void send({
                    command_type: 'light_source',
                    character_id: member.id,
                    item_id: 'oil_flask',
                    until_lit: true,
                  })
                }
              >
                Light dropped oil
              </Button>
            )}
          </div>
        </section>
      )}

      <section className={styles.section} aria-labelledby="inv-pack">
        <div className={styles.sectionHeader}>
          <h3 id="inv-pack" ref={packHeading} tabIndex={-1} className={styles.sectionTitle}>
            Gear
          </h3>
          <span className={styles.itemActions}>
            {offersTake && (
              <Button
                size="sm"
                variant="secondary"
                icon="hand"
                disabled={takeBlock !== null}
                disabledReason={takeBlock}
                tooltip={`Take items or coins from ${member.name}`}
                onClick={() => setTransfer({ mode: 'take', entryKey: null })}
              >
                Take
              </Button>
            )}
            {give.legal && !standing.helpless && (
              <Button
                size="sm"
                variant="secondary"
                icon="hand"
                disabled={giveBlock !== null}
                disabledReason={giveBlock}
                tooltip="Hand items or coins to another party member"
                onClick={() => setTransfer({ mode: 'give', entryKey: null })}
              >
                Give
              </Button>
            )}
            {drop.legal && (
              <Button
                size="sm"
                variant="ghost"
                icon="arrow-down"
                disabled={dropBlock !== null}
                disabledReason={dropBlock}
                tooltip="Leave items or coins on this square"
                onClick={() => setTransfer({ mode: 'drop', entryKey: null })}
              >
                Drop
              </Button>
            )}
          </span>
        </div>
        {inventory.pack.length === 0 ? (
          <p className={styles.muted}>No gear.</p>
        ) : (
          <ul className={styles.items}>{inventory.pack.map((entry) => row(entry))}</ul>
        )}
      </section>

      {inventory.valuables.length > 0 && (
        <section className={styles.section} aria-labelledby="inv-valuables">
          <h3 id="inv-valuables" className={styles.sectionTitle}>
            Gems and jewellery
          </h3>
          <ul className={styles.items}>{inventory.valuables.map((entry) => row(entry))}</ul>
        </section>
      )}

      <section className={styles.section} aria-labelledby="inv-purse">
        <div className={styles.sectionHeader}>
          <h3 id="inv-purse" className={styles.sectionTitle}>
            Treasure
          </h3>
          <span className={styles.itemActions}>
            <ExchangeButton member={member} variant="secondary" />
          </span>
        </div>
        <CoinPurse coins={inventory.purse} />
      </section>

      {transfer && (
        <TransferDialog
          mode={transfer.mode}
          member={member}
          takers={takers}
          model={model}
          initialKey={transfer.entryKey}
          returnFocus={packHeading}
          onClose={() => setTransfer(null)}
        />
      )}
      {using && (
        <UseItemDialog
          member={member}
          entry={using}
          returnFocus={packHeading}
          onClose={() => setUsing(null)}
        />
      )}
    </div>
  );
}

interface TransferProps {
  mode: TransferMode;
  member: MemberView;
  /** The members bxapi accepts as the taker and the viewer may act for, in marching order. Used in `take` mode. */
  takers: readonly MemberView[];
  model: SheetModel;
  initialKey: string | null;
  /** The member who is chosen to receive the goods when the dialog opens. Defaults to the first one. */
  initialRecipient?: string;
  /** The coins the dialog starts with. */
  initialCoins?: Partial<Purse>;
  /** Where focus goes when the dialog's action removed the row that opened it. */
  returnFocus: RefObject<HTMLElement | null>;
  onClose: () => void;
}

/**
 * Gives items and coins to another member, drops them on the party's cell, or takes them from a member who can't
 * hand them over. A take includes what the member wears and wields, because the engine takes it off.
 */
export function TransferDialog({
  mode,
  member,
  takers,
  model,
  initialKey,
  initialRecipient = '',
  initialCoins,
  returnFocus,
  onClose,
}: TransferProps) {
  const party = useParty();
  const view = usePlayerView();
  const { send, pending } = useSendCommand();
  const recipients = mode === 'take' ? takers : party.filter((m) => m.id !== member.id);
  const [chosenRecipient, setRecipient] = useState<string>(initialRecipient);
  // The recipient is worked out on every render, so a member who leaves the party never stays chosen.
  const recipient = recipients.some((m) => m.id === chosenRecipient)
    ? chosenRecipient
    : (recipients[0]?.id ?? '');
  const worn = useMemo(
    () => (mode === 'take' ? equippedEntries(model.inventory) : []),
    [mode, model.inventory],
  );
  const entries = useMemo(
    () => [
      ...model.inventory.pack,
      ...model.inventory.valuables,
      ...(mode === 'take' ? [] : equippedEntries(model.inventory).filter((e) => e.kind === 'magic')),
    ],
    [mode, model.inventory],
  );
  const [counts, setCounts] = useState<Record<string, number>>(() => {
    const first = entries.find((e) => e.key === initialKey);
    return first ? { [first.key]: 1 } : {};
  });
  const [coins, setCoins] = useState<Purse>({ pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ...initialCoins });
  const [error, setError] = useState<string | null>(null);

  const itemIds = [...worn, ...entries].flatMap((entry) =>
    Array.from({ length: Math.min(counts[entry.key] ?? 0, entry.quantity) }, () => entry.commandId),
  );
  const coinTotal = COINS.reduce((sum, c) => sum + coins[c], 0);
  const nothing = itemIds.length === 0 && coinTotal === 0;
  const noRecipient = mode !== 'drop' && recipient === '';
  const title =
    mode === 'give'
      ? `Give from ${member.name}'s pack`
      : mode === 'take'
        ? `Take from ${member.name}`
        : `Drop from ${member.name}'s pack`;
  const failure = { give: "Couldn't give items", drop: "Couldn't drop items", take: "Couldn't take items" }[
    mode
  ];

  /** One row of a list of goods: a count, or a checkbox for a worn item or one with no count to choose. */
  const pickRow = (entry: InventoryEntry, onlyOne: boolean) =>
    entry.quantity > 1 || (entry.kind === 'item' && !onlyOne) ? (
      <li key={entry.key} className={styles.pickRow}>
        <span className={styles.pickName}>
          <EntryName entry={entry} />
        </span>
        <NumberInput
          aria-label={`How many ${entry.units}`}
          incrementLabel={`More ${entry.units}`}
          decrementLabel={`Fewer ${entry.units}`}
          value={counts[entry.key] ?? 0}
          min={0}
          max={entry.quantity}
          maxReason={`${member.name} carries only ${entry.quantity} ${entry.units}.`}
          onChange={(value) => setCounts((c) => ({ ...c, [entry.key]: value ?? 0 }))}
        />
      </li>
    ) : (
      // The item's name is the checkbox's label, so a click anywhere on the row toggles it.
      <li key={entry.key} className={cx(styles.pickRow, styles.pickRowCheck)}>
        <Checkbox
          className={styles.pickCheck}
          label={<EntryName entry={entry} />}
          description={mode === 'take' ? stuckReason(entry) : stuckLine(entry, member.name, mode)}
          disabled={entry.stuck}
          checked={(counts[entry.key] ?? 0) > 0}
          onCheckedChange={(checked) => setCounts((c) => ({ ...c, [entry.key]: checked ? 1 : 0 }))}
        />
      </li>
    );

  const submit = async () => {
    setError(null);
    const coinBody = Object.fromEntries(COINS.filter((c) => coins[c] > 0).map((c) => [c, coins[c]]));
    const command =
      mode === 'give'
        ? {
            command_type: 'give_items',
            character_id: member.id,
            recipient_id: recipient,
            item_ids: itemIds,
            coins: coinBody,
          }
        : mode === 'take'
          ? {
              command_type: 'take_items',
              character_id: recipient,
              from_id: member.id,
              item_ids: itemIds,
              coins: coinBody,
            }
          : { command_type: 'drop_items', character_id: member.id, item_ids: itemIds, coins: coinBody };
    const result = await send(command, { display: 'inline' });
    if (result.status === 'accepted') onClose();
    else if (result.status === 'refused' || result.status === 'error' || result.status === 'skipped')
      setError(result.message);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      returnFocus={returnFocus}
      description={
        mode === 'give'
          ? 'Choose items or coins to hand to another party member.'
          : mode === 'take'
            ? 'Choose what to take and who takes it.'
            : 'Dropped goods stay on this square until someone picks them up.'
      }
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={pending}
            disabled={noRecipient || nothing}
            disabledReason={
              noRecipient
                ? mode === 'take'
                  ? `None of your characters can take from ${member.name}.`
                  : `${member.name} has no one to give items to. The party has no other members.`
                : 'Nothing is chosen yet.'
            }
            onClick={() => void submit()}
          >
            {mode === 'give' ? 'Give' : mode === 'take' ? 'Take' : 'Drop'}
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        {error && (
          <Banner tone="warning" title={failure}>
            {error}
          </Banner>
        )}
        {mode !== 'drop' && (
          <Field label={mode === 'take' ? 'Taken by' : 'Give to'}>
            <Select
              value={recipient}
              onValueChange={setRecipient}
              options={recipients.map((m) => ({ value: m.id, label: m.name }))}
              placeholder="Choose a party member"
            />
          </Field>
        )}
        {worn.length > 0 && (
          <fieldset className={styles.section}>
            <legend className={styles.slotLabel}>Equipped</legend>
            <ul className={styles.pickList}>{worn.map((entry) => pickRow(entry, true))}</ul>
          </fieldset>
        )}
        {entries.length > 0 && (
          <fieldset className={styles.section}>
            <legend className={styles.slotLabel}>Items</legend>
            <ul className={styles.pickList}>{entries.map((entry) => pickRow(entry, false))}</ul>
          </fieldset>
        )}
        <fieldset className={styles.section}>
          <legend className={styles.slotLabel}>Coins</legend>
          <div className={styles.formRow}>
            {COINS.filter((c) => model.inventory.purse[c] > 0).map((c) => (
              <Field key={c} label={`${COIN_NAMES[c]} (${model.inventory.purse[c]})`}>
                <NumberInput
                  incrementLabel={`More ${COIN_NAMES[c].toLowerCase()} pieces`}
                  decrementLabel={`Fewer ${COIN_NAMES[c].toLowerCase()} pieces`}
                  value={coins[c]}
                  min={0}
                  max={model.inventory.purse[c]}
                  maxReason={`${member.name} carries only ${count(model.inventory.purse[c], `${COIN_NAMES[c].toLowerCase()} piece`)}.`}
                  width={5}
                  onChange={(value) => setCoins((all) => ({ ...all, [c]: value ?? 0 }))}
                />
              </Field>
            ))}
            {COINS.every((c) => model.inventory.purse[c] === 0) && (
              <p className={styles.muted}>{member.name} has no coins.</p>
            )}
          </div>
        </fieldset>
        {mode === 'take' && view?.mode === 'encounter' && (
          <p className={styles.muted}>Taking uses the round.</p>
        )}
      </div>
    </Dialog>
  );
}

/** The distinct spells on a scroll, in the order its `spells` lists them, with how many times each is there. */
export function scrollSpells(spells: readonly string[]): Array<{ spellId: string; count: number }> {
  const counts = new Map<string, number>();
  for (const id of spells) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].map(([spellId, count]) => ({ spellId, count }));
}

const NO_MODES: readonly SpellModeView[] = [];

/**
 * Uses a magic item: drinks a potion, reads a scroll, or works a wand, staff, or rod. An identified spell scroll
 * offers the spells its `spells` lists, with the usages the view's `spell_modes` gives each one.
 */
function UseItemDialog({
  member,
  entry,
  returnFocus,
  onClose,
}: {
  member: MemberView;
  entry: InventoryEntry;
  /** Where focus goes when reading or using the item removed its row. */
  returnFocus: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const party = useParty();
  const encounter = useEncounter();
  const location = usePartyLocation();
  const view = usePlayerView();
  const ctx = useTextContext();
  const { send, pending } = useSendCommand();
  const [target, setTarget] = useState<string>('self');
  const [chosenSpell, setSpellId] = useState<string | null>(null);
  const [modeKey, setModeKey] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [readReversed, setReadReversed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onScroll = scrollSpells(entry.spells ?? []);
  const scroll = onScroll.length > 0;
  // The first spell starts chosen, because a read with no spell named takes the first one.
  const spellId = onScroll.find((s) => s.spellId === chosenSpell)?.spellId ?? onScroll[0]?.spellId ?? null;
  const spellLabel = (id: string) => capitalizeFirst(spellName(id, ctx));
  // A scroll's spell reads in its reverse only when the view names one, and the choice follows the spell chosen.
  // A view recorded before osrlib 2.11 has no map.
  const reversedNames: PlayerView['reversed_spell_names'] | undefined = view?.reversed_spell_names;
  const reversedName = spellId === null ? undefined : reversedNames?.[spellId];
  const reversed = readReversed && reversedName !== undefined;
  const modes = spellId === null ? NO_MODES : spellUsages(view, spellId, reversed);
  const mode = chosenUsage(modes, modeKey);

  const targetOptionsForDevice = [
    { value: 'self', label: `${member.name} (the user)` },
    ...party.filter((m) => m.id !== member.id).map((m) => ({ value: m.id, label: m.name })),
    ...(encounter?.groups ?? [])
      .filter((g) => !g.fled && g.count > 0)
      .map((g) => ({ value: g.id, label: capitalizeFirst(groupName(g.id, ctx)) })),
  ];
  // A scroll's spell goes at creatures by ID, as `cast_spell.targets` does: party members, and the living
  // creatures the player view lists in the encounter.
  const creatures = [
    ...party.map((m) => ({ value: m.id, label: m.name })),
    ...creatureNames(encounter?.groups)
      .filter((creature) => creature.status === 'alive')
      .map((creature) => ({ value: creature.id, label: creature.name })),
  ];
  const cell =
    location?.kind === 'dungeon' && location.position
      ? `cell:${location.dungeon_id}:${location.level_number}:${location.position[0]},${location.position[1]}`
      : null;
  const offered =
    scroll && mode
      ? usageTargets(mode, targetPlan(mode, scrollMissileCount(mode)), creatures, cell, view?.door_targets)
      : { plan: null, options: [], doors: false };
  const { plan, options } = offered;
  const targets = usageChosenTargets(offered, chosen);
  const missing = mode !== undefined && plan !== null && needsTarget(mode, plan, targets);
  const missingReason = targetsReason(offered, missing);
  const only = onScroll.length === 1 ? onScroll[0] : undefined;
  const title = only
    ? `Read ${spellLabel(only.spellId)}`
    : scroll
      ? 'Read the scroll'
      : `Use ${entry.name.toLowerCase()}`;

  const submit = async () => {
    setError(null);
    const command: Record<string, unknown> & { command_type: string } = {
      command_type: 'use_item',
      character_id: member.id,
      item_id: entry.commandId,
    };
    if (scroll) {
      if (spellId) command.spell_id = spellId;
      if (mode) command.mode = mode.key;
      if (reversed) command.reversed = true;
      command.targets = targets;
    } else if (target !== 'self') command.target_id = target;
    const result = await send(command, { display: 'inline' });
    if (result.status === 'accepted') {
      setReadReversed(false);
      onClose();
    } else if (result.status !== 'conflict') setError(result.message);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      returnFocus={returnFocus}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon="spell"
            loading={pending}
            disabled={missing}
            disabledReason={missingReason ?? undefined}
            onClick={() => void submit()}
          >
            {scroll ? 'Read scroll' : 'Use item'}
          </Button>
        </>
      }
    >
      <div className={styles.form}>
        {error && (
          <Banner tone="warning" title="Couldn't use item">
            {error}
          </Banner>
        )}
        {!scroll && (
          <Field
            label="Target"
            hint="Choose who drinks a potion, or choose a target for a wand, staff, or rod."
          >
            <Select value={target} onValueChange={setTarget} options={targetOptionsForDevice} />
          </Field>
        )}
        {onScroll.length > 1 && (
          <Field label="Spell">
            <RadioGroup
              aria-label="Spell"
              value={spellId ?? undefined}
              onValueChange={(value) => {
                setSpellId(value);
                setModeKey(null);
                setChosen([]);
              }}
              options={onScroll.map((s) => ({
                value: s.spellId,
                label: s.count > 1 ? `${spellLabel(s.spellId)} ×${s.count}` : spellLabel(s.spellId),
              }))}
            />
          </Field>
        )}
        {scroll && reversedName !== undefined && (
          <Checkbox
            label={`Read the reverse (${capitalizeFirst(reversedName)})`}
            checked={reversed}
            onCheckedChange={(checked) => {
              setReadReversed(checked);
              setModeKey(null);
              setChosen([]);
            }}
          />
        )}
        {scroll && spellId !== null && (
          <UsageChoice
            modes={modes}
            mode={mode}
            name={
              reversedName !== undefined && reversed ? capitalizeFirst(reversedName) : spellLabel(spellId)
            }
            onChange={setModeKey}
          />
        )}
        {plan && (
          <SpellTargets
            plan={plan}
            options={options}
            targets={targets}
            chosen={chosen}
            onChange={setChosen}
            affects={member.name}
            doors={offered.doors}
          />
        )}
      </div>
    </Dialog>
  );
}
