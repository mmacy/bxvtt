/**
 * The item actions of an encounter, in the action bar under the map: use, ready, give, and drop, and waking a sleeper.
 */
import type { EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import { count, describeRejection, memberName, type TextContext } from '@bxvtt/shared/text';
import { useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isDeserting, toParamMap, useParty, useSendCommand } from '@/app';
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
  icon,
  variant = 'ghost',
  open,
  onOpenChange,
  children,
  ...bar
}: BarProps & {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      title={label}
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

/**
 * The member an open popover acts for. It opens on the first of the list, or on the one chosen before. Someone who can no
 * longer act, such as one who falls, is no longer chosen, and the person chooses again, so nothing happens with the
 * goods of a member they didn't pick.
 *
 * @param open - Whether the popover is open.
 * @param onReset - Clears what the person chose for a member who is no longer the one.
 */
function useChosenMember(members: readonly MemberView[], open: boolean, onReset: () => void) {
  const [chosenId, setChosenId] = useState('');
  const member = members.find((m) => m.id === chosenId);
  if (open && chosenId !== '' && member === undefined) {
    setChosenId('');
    onReset();
  }
  const choose = (id: string) => {
    setChosenId(id);
    onReset();
  };
  /** Call it when the popover opens. */
  const start = () => {
    if (member === undefined) choose(members[0]?.id ?? '');
  };
  return { member, memberId: member?.id ?? '', choose, start };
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
        placeholder="Choose a party member"
      />
    </Field>
  );
}

/** The choice of no target. An empty value shows that nothing is chosen. */
const NO_TARGET = 'none';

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
  // `null` until the person chooses, which stands for the first item and the target that the item starts on.
  const [itemId, setItemId] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const { member, memberId, choose, start } = useChosenMember(members, open, () => {
    setItemId(null);
    setTarget(null);
  });
  const items = useMemberItems(member, ctx).filter((i) => i.magic && i.kind !== 'magic');
  // The item on screen is the chosen one from the start, so another never takes its place when it goes.
  const [firstItem] = items;
  if (open && itemId === null && firstItem !== undefined) setItemId(firstItem.id);
  const item = items.find((i) => i.id === itemId);
  const [error, setError] = useState<string | null>(null);
  const party = useParty();
  const drinkers = encounter.declarers.filter((id) =>
    party.every((person) => person.id !== id || !isDeserting(person, party)),
  );
  const targets =
    item?.kind === 'potion'
      ? drinkers.map((id) => ({
          value: id,
          label: id === memberId ? `${memberName(id, ctx)} drinks it` : `Give it to ${memberName(id, ctx)}`,
        }))
      : [
          { value: NO_TARGET, label: 'No target' },
          ...encounter.groups
            .filter((g) => !g.fled && g.count > 0)
            .map((g) => ({ value: g.id, label: `At ${theGroup(viewLabels(g))}` })),
          ...creatures
            .filter((creature) => creature.status === 'alive')
            .map((creature) => ({ value: creature.id, label: `At ${creature.name}` })),
          ...encounter.declarers.map((id) => ({ value: id, label: `On ${memberName(id, ctx)}` })),
        ];
  // A target who is gone, such as a drinker who dies, stays gone until the person chooses another.
  const targetGone = target !== null && !targets.some((t) => t.value === target);
  const chosenTarget = targetGone ? '' : (target ?? (item?.kind === 'potion' ? memberId : NO_TARGET));
  const chooseItem = (id: string) => {
    setItemId(id);
    // A target for a potion is a drinker, so it doesn't carry over to another kind of item, nor the other way.
    const potion = items.find((i) => i.id === id)?.kind === 'potion';
    if (targetGone || potion !== (item?.kind === 'potion')) setTarget(null);
  };
  const useReason = item === undefined ? 'Choose an item.' : targetGone ? 'Choose a target.' : null;
  const onOpenChange = (next: boolean) => {
    if (next) {
      start();
      if (item === undefined) setItemId(null);
      if (item === undefined || targetGone) setTarget(null);
    }
    setOpen(next);
  };
  const use = async () => {
    if (!item) return;
    setError(null);
    const result = await send(
      {
        command_type: 'use_item',
        character_id: memberId,
        item_id: item.id,
        target_id: chosenTarget === NO_TARGET ? null : chosenTarget,
      },
      { display: 'inline' },
    );
    if (result.status === 'accepted') setOpen(false);
    else setError(result.message);
  };
  return (
    <BarPopover {...bar} label="Use an item" icon="potion" open={open} onOpenChange={onOpenChange}>
      <div className={styles.popoverForm}>
        <MemberSelect members={members} value={memberId} onChange={choose} label="Who" />
        {member === undefined ? null : items.length === 0 ? (
          <p className={styles.choiceHint}>{member.name} carries no potion, scroll, wand, staff, or rod.</p>
        ) : (
          <>
            <Field label="Item">
              <Select
                size="sm"
                value={item?.id ?? ''}
                onValueChange={chooseItem}
                options={items.map((i) => ({ value: i.id, label: capitalize(i.name) }))}
                placeholder="Choose an item"
              />
            </Field>
            <Field label={item?.kind === 'potion' ? 'Who drinks it' : 'Target'}>
              <Select
                size="sm"
                value={chosenTarget}
                onValueChange={setTarget}
                options={targets}
                placeholder="Choose a target"
              />
            </Field>
            {error && <Banner tone="danger">{error}</Banner>}
            <Button
              size="sm"
              variant="primary"
              loading={pending}
              disabled={useReason !== null}
              disabledReason={useReason}
              onClick={() => void use()}
            >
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
  const [error, setError] = useState<string | null>(null);
  const { member, memberId, choose, start } = useChosenMember(members, open, () => setError(null));
  const gear = useMemo(() => (member ? memberGear(member, ctx) : { wielded: [], items: [] }), [member, ctx]);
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
    } else setError(result.message);
  };
  return (
    <>
      <BarPopover
        {...bar}
        label="Ready an item"
        icon="weapon-dagger"
        open={open}
        onOpenChange={(next) => {
          if (next) start();
          else setError(null);
          setOpen(next);
        }}
      >
        <div className={styles.popoverForm}>
          <MemberSelect members={members} value={memberId} onChange={choose} label="Who" />
          {member !== undefined && (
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
          )}
          <p className={styles.choiceHint}>
            {free ? 'Readying takes no time.' : 'Readying takes a round, enough time for monsters to act.'}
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
  const [recipientId, setRecipientId] = useState('');
  const [chosenItem, setItemId] = useState('');
  const [gold, setGold] = useState<number | null>(0);
  const [error, setError] = useState<string | null>(null);
  const {
    member: giver,
    memberId: giverId,
    choose,
    start,
  } = useChosenMember(members, open, () => {
    setItemId('');
    setGold(0);
  });
  const recipients = all.filter((m) => m.id !== giverId);
  if (open && recipientId !== '' && !recipients.some((m) => m.id === recipientId)) setRecipientId('');
  const chooseGiver = (id: string) => {
    choose(id);
    setRecipientId(all.find((m) => m.id !== id)?.id ?? '');
  };
  const onOpenChange = (next: boolean) => {
    if (next) {
      start();
      const from = giver?.id ?? members[0]?.id;
      const others = all.filter((m) => m.id !== from);
      if (!others.some((m) => m.id === recipientId)) setRecipientId(others[0]?.id ?? '');
    }
    setOpen(next);
  };
  const items = useMemberItems(giver, ctx);
  const itemId = items.some((i) => i.id === chosenItem) ? chosenItem : '';
  const giveReason =
    giverId === '' || recipientId === ''
      ? 'Choose a party member.'
      : !itemId && !gold
        ? 'Nothing is chosen.'
        : null;
  const give = async () => {
    setError(null);
    const result = await send(
      {
        command_type: 'give_items',
        character_id: giverId,
        recipient_id: recipientId,
        item_ids: itemId ? [itemId] : [],
        coins: { pp: 0, gp: gold ?? 0, ep: 0, sp: 0, cp: 0 },
      },
      { display: 'inline' },
    );
    if (result.status === 'accepted') setOpen(false);
    else setError(result.message);
  };
  return (
    <BarPopover {...bar} label="Give items" icon="hand" open={open} onOpenChange={onOpenChange}>
      <div className={styles.popoverForm}>
        <MemberSelect members={members} value={giverId} onChange={chooseGiver} label="From" />
        <MemberSelect members={recipients} value={recipientId} onChange={setRecipientId} label="To" />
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
  const [ticked, setChosen] = useState<string[]>([]);
  const [gold, setGold] = useState<number | null>(0);
  const { member, memberId, choose, start } = useChosenMember(members, open, () => {
    setChosen([]);
    setGold(0);
  });
  const items = useMemberItems(member, ctx);
  // Read against the member's items on every render, so an item given away or a member who changed never sends an
  // item the player can't see checked.
  const chosen = ticked.filter((id) => items.some((item) => item.id === id));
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
    } else setError(result.message);
  };
  return (
    <BarPopover
      {...bar}
      label={pursuit ? 'Drop bait' : 'Drop items'}
      icon="coins"
      variant={pursuit ? 'secondary' : 'ghost'}
      open={open}
      onOpenChange={(next) => {
        if (next) start();
        setOpen(next);
      }}
    >
      <div className={styles.popoverForm}>
        <MemberSelect members={members} value={memberId} onChange={choose} label="Who" />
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
        {pursuit && <p className={styles.choiceHint}>Items dropped during a chase are lost.</p>}
        {error && <Banner tone="danger">{error}</Banner>}
        <Button
          size="sm"
          variant="primary"
          loading={pending}
          disabled={member === undefined || (chosen.length === 0 && !gold)}
          disabledReason={member === undefined ? 'Choose a party member.' : 'Nothing is chosen.'}
          onClick={() => void drop()}
        >
          Drop
        </Button>
      </div>
    </BarPopover>
  );
}
