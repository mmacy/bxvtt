/**
 * The item actions of an encounter, in the action bar under the map: use, ready, give, and drop, and waking a sleeper.
 */
import type { EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import { audienceClause, count, describeRejection, memberName, type TextContext } from '@bxvtt/shared/text';
import { useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { toParamMap, useParty, useSendCommand } from '@/app';
import {
  ActionBarItem,
  ActionBarMenu,
  Banner,
  Button,
  Checkbox,
  Field,
  List,
  ListItem,
  NumberInput,
  Popover,
  Select,
} from '@/ui';
import { useWaking, type Waking } from '../sheet/wake';
import { readiedSentence, readyingIsFree } from './FreeReady';
import { memberGear, putAwayNote, readyOptions, readyTitle, type CarriedItem } from './model';
import { theGroup, viewLabels } from './names';
import { takesOrders } from './people';
import { useEncounterCreatures } from './text';
import type { EncounterCommands } from './useEncounterCommands';
import styles from './combat.module.css';

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What the toolbar passes to a button of its own, such as the arrow keys' tab stop. */
type BarProps = Omit<ComponentProps<typeof Button>, 'children'>;

/**
 * A button of the action bar that opens a popover. It passes the props that the toolbar gives it on to the button, so
 * the arrow keys reach it.
 */
function BarPopover({
  label,
  title = label,
  icon,
  variant = 'ghost',
  open,
  onOpenChange,
  children,
  ...bar
}: BarProps & {
  label: string;
  title?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      width="300px"
      side="top"
      trigger={
        <Button {...bar} size="sm" variant={variant} icon={icon}>
          {label}
        </Button>
      }
    >
      {children}
    </Popover>
  );
}

/**
 * What members do with their items in an encounter, for the action bar: use, ready, give, and drop, and waking a
 * sleeper. The party's own choices are in the {@link EncounterPanel}.
 */
export function EncounterItems({
  encounter,
  party,
  commands,
  ctx,
}: {
  encounter: EncounterView;
  party: readonly MemberView[];
  commands: EncounterCommands;
  ctx: TextContext;
}) {
  const waking = useWaking();
  const able = party.filter((m) => encounter.declarers.includes(m.id));
  const controllable = able.filter(
    (m) => commands.can('give_items', m.id).allowed || commands.can('use_item', m.id).allowed,
  );
  // bxapi lists what each member can ready. The members the viewer can act for who have something to ready choose.
  const readiers = able.filter(
    (m) => readyOptions(encounter, m.id).length > 0 && commands.can('ready_item', m.id).allowed,
  );
  const hasItems = controllable.length > 0;
  return (
    <>
      {hasItems && commands.legal('use_item') && (
        <ActionBarItem>
          <UseItemPopover members={controllable} encounter={encounter} ctx={ctx} />
        </ActionBarItem>
      )}
      {readiers.length > 0 && commands.legal('ready_item') && (
        <ActionBarItem>
          <ReadyItemPopover members={readiers} encounter={encounter} ctx={ctx} />
        </ActionBarItem>
      )}
      {hasItems && commands.legal('give_items') && able.length > 1 && (
        <ActionBarItem>
          <GivePopover members={controllable} all={able} ctx={ctx} />
        </ActionBarItem>
      )}
      {hasItems && commands.legal('drop_items') && (
        <ActionBarItem>
          <DropPopover members={controllable} ctx={ctx} pursuit={commands.pursuit} />
        </ActionBarItem>
      )}
      <WakeOption waking={waking} />
    </>
  );
}

/**
 * Wakes a sleeping member from the action bar, where the party panel can be out of sight. One sleeper and one
 * member who can wake them send at once, and any other number open a menu of who wakes whom. It shows only while
 * bxapi accepts a waking.
 */
function WakeOption({ waking }: { waking: Waking }) {
  const [only] = waking.pairs;
  if (only === undefined) return null;
  const busy = waking.waking !== null;
  if (waking.pairs.length === 1)
    return (
      <ActionBarItem>
        <Button
          size="sm"
          variant="ghost"
          icon="hand"
          aria-label={`Wake ${only.sleeper.name}`}
          loading={busy}
          onClick={() => void waking.wake(only)}
        >
          Wake
        </Button>
      </ActionBarItem>
    );
  return (
    <ActionBarMenu
      label="Wake"
      icon="hand"
      disabled={busy}
      items={waking.pairs.map((pair) => ({
        label: `${pair.waker.name} wakes ${pair.sleeper.name}`,
        onSelect: () => void waking.wake(pair),
      }))}
    />
  );
}

/** The gold pieces in a member's purse, from the inventory the player view reports. */
function purseGold(member: MemberView | undefined): number {
  const purse = (member?.inventory as { purse?: { gp?: number } } | null)?.purse;
  return purse?.gp ?? 0;
}

/** Why the gold field stops at the purse, as the sheet's transfer dialog says it. */
function goldReason(member: MemberView): string {
  return `${member.name} carries only ${count(purseGold(member), 'gold piece')}.`;
}

function useMemberItems(member: MemberView | undefined, ctx: TextContext): CarriedItem[] {
  return useMemo(() => (member ? memberGear(member, ctx).items : []), [member, ctx]);
}

function MemberSelect({
  members,
  value,
  onChange,
  label,
}: {
  members: readonly MemberView[];
  value: string;
  onChange: (id: string) => void;
  label: string;
}) {
  return (
    <Field label={label}>
      <Select
        size="sm"
        value={value}
        onValueChange={onChange}
        options={members.map((m) => ({ value: m.id, label: m.name }))}
      />
    </Field>
  );
}

function UseItemPopover({
  members,
  encounter,
  ctx,
  ...bar
}: {
  members: MemberView[];
  encounter: EncounterView;
  ctx: TextContext;
} & BarProps) {
  const creatures = useEncounterCreatures();
  const { send, pending } = useSendCommand();
  const [open, setOpen] = useState(false);
  // Read against the list on every render, so a seat handed to someone else never leaves a stale member chosen.
  const [chosenMember, setMemberId] = useState('');
  const member = members.find((m) => m.id === chosenMember) ?? members[0];
  const memberId = member?.id ?? '';
  const items = useMemberItems(member, ctx).filter((i) => i.magic && i.kind !== 'magic');
  const [itemId, setItemId] = useState('');
  const item = items.find((i) => i.id === itemId) ?? items[0];
  const [target, setTarget] = useState('');
  const [error, setError] = useState<string | null>(null);
  const party = useParty();
  const drinkers = encounter.declarers.filter((id) =>
    party.every((person) => person.id !== id || takesOrders(person)),
  );
  const targets =
    item?.kind === 'potion'
      ? drinkers.map((id) => ({
          value: id,
          label: id === memberId ? `${memberName(id, ctx)} drinks it` : `Give it to ${memberName(id, ctx)}`,
        }))
      : [
          { value: '', label: 'No target' },
          ...encounter.groups
            .filter((g) => !g.fled && g.count > 0)
            .map((g) => ({ value: g.id, label: `At ${theGroup(viewLabels(g))}` })),
          ...creatures
            .filter((creature) => creature.status === 'alive')
            .map((creature) => ({ value: creature.id, label: `At ${creature.name}` })),
          ...encounter.declarers.map((id) => ({ value: id, label: `On ${memberName(id, ctx)}` })),
        ];
  // The target is read against the item's own targets on every render, so a target chosen for another item, such
  // as a monster group before switching to a potion, is never sent.
  const fallback = item?.kind === 'potion' ? memberId : '';
  const chosenTarget = targets.some((t) => t.value === target) ? target : fallback;
  const use = async () => {
    if (!item) return;
    setError(null);
    const result = await send(
      {
        command_type: 'use_item',
        character_id: memberId,
        item_id: item.id,
        target_id: chosenTarget === '' ? null : chosenTarget,
      },
      { display: 'inline' },
    );
    if (result.status === 'accepted') setOpen(false);
    else if (result.status === 'refused' || result.status === 'error') setError(result.message);
  };
  return (
    <BarPopover {...bar} label="Use an item" icon="potion" open={open} onOpenChange={setOpen}>
      <div className={styles.popoverForm}>
        <MemberSelect
          members={members}
          value={memberId}
          onChange={(id) => {
            setMemberId(id);
            setItemId('');
            setTarget('');
          }}
          label="Who"
        />
        {items.length === 0 ? (
          <p className={styles.choiceHint}>
            {member?.name ?? 'This member'} carries no potion, scroll, wand, staff, or rod.
          </p>
        ) : (
          <>
            <Field label="Item">
              <Select
                size="sm"
                value={item?.id ?? ''}
                onValueChange={setItemId}
                options={items.map((i) => ({ value: i.id, label: capitalize(i.name) }))}
              />
            </Field>
            <Field label={item?.kind === 'potion' ? 'Who drinks it' : 'Target'}>
              <Select size="sm" value={chosenTarget} onValueChange={setTarget} options={targets} />
            </Field>
            <p className={styles.choiceHint}>
              Using an item takes one round, and then {audienceClause(ctx, 'act', 'acts')}.
            </p>
            {error && <Banner tone="danger">{error}</Banner>}
            <Button size="sm" variant="primary" loading={pending} onClick={() => void use()}>
              Use {item?.name ?? 'the item'}
            </Button>
          </>
        )}
      </div>
    </BarPopover>
  );
}

/**
 * Readies a weapon or shield from a member's pack before a battle starts. The list shows the items bxapi lists in
 * `ready_items` for the chosen member, in pack order, with bxapi's reason on one it refuses and what readying puts
 * away. Choosing an item sends the command at once. A refusal shows in the popover, which stays open.
 */
function ReadyItemPopover({
  members,
  encounter,
  ctx,
  ...bar
}: {
  members: MemberView[];
  encounter: EncounterView;
  ctx: TextContext;
} & BarProps) {
  const { send, pending } = useSendCommand();
  const [open, setOpen] = useState(false);
  // Read against the list on every render, so a seat handed to someone else never leaves a stale member chosen.
  const [chosenMember, setMemberId] = useState('');
  const member = members.find((m) => m.id === chosenMember) ?? members[0];
  const memberId = member?.id ?? '';
  const gear = useMemo(() => (member ? memberGear(member, ctx) : { wielded: [], items: [] }), [member, ctx]);
  const [error, setError] = useState<string | null>(null);
  // At a table where readying is free, the readying passes no round, so the popover announces what happened.
  const free = readyingIsFree(encounter);
  const [readied, setReadied] = useState('');
  const ready = async (itemId: string) => {
    if (pending) return;
    setError(null);
    const result = await send(
      { command_type: 'ready_item', character_id: memberId, item_id: itemId },
      { display: 'inline' },
    );
    if (result.status === 'accepted') {
      setOpen(false);
      if (free) setReadied(readiedSentence(result, ctx) ?? '');
    } else if (result.status === 'refused' || result.status === 'error') setError(result.message);
  };
  return (
    <>
      <BarPopover
        {...bar}
        label="Ready an item"
        icon="weapon-dagger"
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setError(null);
        }}
      >
        <div className={styles.popoverForm}>
          <MemberSelect
            members={members}
            value={memberId}
            onChange={(id) => {
              setMemberId(id);
              setError(null);
            }}
            label="Who"
          />
          <List aria-label="Items to ready" onValueChange={(itemId) => void ready(itemId)}>
            {readyOptions(encounter, memberId).map((option) => {
              const [first] = option.rejections;
              const reason = first
                ? describeRejection({ code: first.code, params: toParamMap(first.params) }, ctx)
                : null;
              return (
                <ListItem
                  key={option.item_id}
                  value={option.item_id}
                  title={readyTitle(option.item_id, gear, ctx)}
                  description={putAwayNote(option.puts_away, ctx, first?.code ?? null)}
                  disabled={reason !== null}
                  disabledReason={reason}
                />
              );
            })}
          </List>
          <p className={styles.choiceHint}>
            {free
              ? 'Readying takes no time.'
              : `Readying takes one round, and then ${audienceClause(ctx, 'act', 'acts')}.`}
          </p>
          {error && <Banner tone="danger">{error}</Banner>}
        </div>
      </BarPopover>
      {/* The bar takes each of its children for an action, so the live region sits outside it. */}
      {free &&
        createPortal(
          <span className="visually-hidden" aria-live="polite">
            {readied}
          </span>,
          document.body,
        )}
    </>
  );
}

function GivePopover({
  members,
  all,
  ctx,
  ...bar
}: { members: MemberView[]; all: MemberView[]; ctx: TextContext } & BarProps) {
  const { send, pending } = useSendCommand();
  const [open, setOpen] = useState(false);
  // The choices are read against the lists on every render, so a list that changes after the popover mounts, such
  // as a seat handed to someone else, never leaves a stale giver or recipient selected.
  const [chosenGiver, setGiverId] = useState('');
  const giver = members.find((m) => m.id === chosenGiver) ?? members[0];
  const giverId = giver?.id ?? '';
  const items = useMemberItems(giver, ctx);
  const recipients = all.filter((m) => m.id !== giverId);
  const [recipientId, setRecipientId] = useState('');
  const [chosenItem, setItemId] = useState('');
  const itemId = items.some((i) => i.id === chosenItem) ? chosenItem : '';
  const [gold, setGold] = useState<number | null>(0);
  const [error, setError] = useState<string | null>(null);
  const recipient = (recipients.find((m) => m.id === recipientId) ?? recipients[0])?.id ?? '';
  const giveReason =
    recipient === '' ? 'Choose who gets it.' : !itemId && !gold ? 'Nothing is chosen yet.' : null;
  const give = async () => {
    setError(null);
    const result = await send(
      {
        command_type: 'give_items',
        character_id: giverId,
        recipient_id: recipient,
        item_ids: itemId ? [itemId] : [],
        coins: { pp: 0, gp: gold ?? 0, ep: 0, sp: 0, cp: 0 },
      },
      { display: 'inline' },
    );
    if (result.status === 'accepted') setOpen(false);
    else if (result.status === 'refused' || result.status === 'error') setError(result.message);
  };
  return (
    <BarPopover {...bar} label="Give items" icon="hand" open={open} onOpenChange={setOpen}>
      <div className={styles.popoverForm}>
        <MemberSelect
          members={members}
          value={giverId}
          onChange={(id) => {
            setGiverId(id);
            setItemId('');
            setRecipientId('');
          }}
          label="From"
        />
        <MemberSelect members={recipients} value={recipient} onChange={setRecipientId} label="To" />
        <Field label="Item">
          <Select
            size="sm"
            value={itemId || 'none'}
            onValueChange={(value) => setItemId(value === 'none' ? '' : value)}
            options={[
              { value: 'none', label: 'No item' },
              ...items.map((i) => ({ value: i.id, label: capitalize(i.name) })),
            ]}
          />
        </Field>
        <Field label="Gold pieces">
          <NumberInput
            value={gold}
            onChange={setGold}
            min={0}
            max={purseGold(giver)}
            maxReason={giver ? goldReason(giver) : undefined}
            width={6}
          />
        </Field>
        <p className={styles.choiceHint}>Giving items takes one round.</p>
        {error && <Banner tone="danger">{error}</Banner>}
        <Button
          size="sm"
          variant="primary"
          loading={pending}
          disabled={giveReason !== null}
          disabledReason={giveReason}
          onClick={() => void give()}
        >
          Give
        </Button>
      </div>
    </BarPopover>
  );
}

function DropPopover({
  members,
  ctx,
  pursuit,
  ...bar
}: {
  members: MemberView[];
  ctx: TextContext;
  pursuit: boolean;
} & BarProps) {
  const { send, pending } = useSendCommand();
  const [open, setOpen] = useState(false);
  // Read against the list on every render, so a seat handed to someone else never leaves a stale member chosen.
  const [chosenMember, setMemberId] = useState('');
  const member = members.find((m) => m.id === chosenMember) ?? members[0];
  const memberId = member?.id ?? '';
  const items = useMemberItems(member, ctx);
  const [ticked, setChosen] = useState<string[]>([]);
  // Read against the member's items on every render, so an item given away or a member who changed never sends an
  // item the player can't see checked.
  const chosen = ticked.filter((id) => items.some((item) => item.id === id));
  const [gold, setGold] = useState<number | null>(0);
  const [error, setError] = useState<string | null>(null);
  const drop = async () => {
    setError(null);
    const result = await send(
      {
        command_type: 'drop_items',
        character_id: memberId,
        item_ids: chosen,
        coins: { pp: 0, gp: gold ?? 0, ep: 0, sp: 0, cp: 0 },
      },
      { display: 'inline' },
    );
    if (result.status === 'accepted') {
      setOpen(false);
      setChosen([]);
    } else if (result.status === 'refused' || result.status === 'error') setError(result.message);
  };
  return (
    <BarPopover
      {...bar}
      label={pursuit ? 'Drop bait' : 'Drop items'}
      title={pursuit ? 'Drop bait for pursuers' : 'Drop items'}
      icon="coins"
      variant={pursuit ? 'secondary' : 'ghost'}
      open={open}
      onOpenChange={setOpen}
    >
      <div className={styles.popoverForm}>
        <MemberSelect
          members={members}
          value={memberId}
          onChange={(id) => {
            setMemberId(id);
            setChosen([]);
          }}
          label="Who"
        />
        <div className={styles.checkList}>
          {items.map((item) => (
            <Checkbox
              key={item.id}
              label={`${capitalize(item.name)}${item.quantity > 1 ? ` (one of ${item.quantity})` : ''}`}
              checked={chosen.includes(item.id)}
              onCheckedChange={(checked) =>
                setChosen((list) => (checked ? [...list, item.id] : list.filter((id) => id !== item.id)))
              }
            />
          ))}
        </div>
        <Field label="Gold pieces">
          <NumberInput
            value={gold}
            onChange={setGold}
            min={0}
            max={purseGold(member)}
            maxReason={member ? goldReason(member) : undefined}
            width={6}
          />
        </Field>
        <p className={styles.choiceHint}>
          {pursuit ? 'Items dropped during a chase are lost.' : 'Dropping items takes one round.'}
        </p>
        {error && <Banner tone="danger">{error}</Banner>}
        <Button
          size="sm"
          variant="primary"
          loading={pending}
          disabled={chosen.length === 0 && !gold}
          disabledReason="Nothing is chosen yet."
          onClick={() => void drop()}
        >
          Drop
        </Button>
      </div>
    </BarPopover>
  );
}
