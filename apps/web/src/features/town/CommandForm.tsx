/**
 * A small form for any town command that has no custom control. It builds its fields from the command's schema
 * with the text layer's field labels, so a command that bxapi adds to town is still reachable. Choices that name
 * people, items, and spells show their names, never their IDs.
 */
import {
  commandFieldOptionLabel,
  commandFieldText,
  commandInfo,
  describeEvents,
  joinList,
} from '@bxvtt/shared/text';
import { useMemo, useState } from 'react';
import {
  useCommandSchema,
  useParty,
  usePlayerView,
  useSendCommand,
  useSpellCatalog,
  useTextContext,
} from '@/app';
import {
  Banner,
  Button,
  Checkbox,
  Combobox,
  Field,
  IconButton,
  NumberInput,
  Select,
  Skeleton,
  Switch,
  TextInput,
  Textarea,
} from '@/ui';
import { buildCommand, missingRequired, readFields, type FieldSpec, type FieldValue } from './schemaForm';
import { goodsOf, stuckReason, takeSources } from '../sheet/take';
import { readInventory } from './inventory';
import { useShoppers } from './hooks';
import styles from './CommandForm.module.css';

const COIN_ORDER = ['pp', 'gp', 'ep', 'sp', 'cp'] as const;
const COIN_NAMES: Record<(typeof COIN_ORDER)[number], string> = {
  pp: 'Platinum',
  gp: 'Gold',
  ep: 'Electrum',
  sp: 'Silver',
  cp: 'Copper',
};

export function CommandForm({ commandType }: { commandType: string }) {
  const schema = useCommandSchema(commandType);
  const party = useParty();
  const takeRejections = usePlayerView()?.take_items_rejections;
  const shoppers = useShoppers();
  const spells = useSpellCatalog();
  const ctx = useTextContext();
  const { send, pending } = useSendCommand();
  const [chosen, setValues] = useState<Record<string, FieldValue>>({});
  const [outcome, setOutcome] = useState<{ tone: 'success' | 'warning'; text: string[] } | null>(null);

  const fields = useMemo(() => (schema.data ? readFields(schema.data.json_schema) : []), [schema.data]);
  const info = commandInfo(commandType);
  // The member whose goods the form lists: the one they are taken from, or the acting member.
  const goodsField = fields.some((field) => field.name === 'from_id') ? 'from_id' : 'character_id';
  const set = (name: string, value: FieldValue) =>
    setValues((previous) => {
      const next = { ...previous, [name]: value };
      // The items chosen were another member's.
      if (name === goodsField) delete next.item_ids;
      return next;
    });
  // What the form shows: the player's choices, and for a field with one possible value, that value. A character
  // field starts on the only character the player can act for, and the marching order starts as the order on screen.
  const only = shoppers.length === 1 ? shoppers[0] : undefined;
  const values: Record<string, FieldValue> = {
    ...(only !== undefined && fields.some((field) => field.name === 'character_id')
      ? { character_id: only.id }
      : {}),
    ...(fields.some((field) => field.name === 'order') ? { order: party.map((member) => member.id) } : {}),
    ...chosen,
  };
  // A choice that its select no longer lists, such as a recipient who became the giver, shows as empty, so the
  // form doesn't send it either.
  if (
    typeof values.character_id === 'string' &&
    !shoppers.some((member) => member.id === values.character_id)
  )
    delete values.character_id;
  if (
    typeof values.recipient_id === 'string' &&
    (values.recipient_id === values.character_id ||
      !party.some((member) => member.id === values.recipient_id))
  )
    delete values.recipient_id;

  const actorId = typeof values.character_id === 'string' ? values.character_id : null;
  const sources = takeSources(party, takeRejections, actorId);
  if (typeof values.from_id === 'string' && !sources.some((member) => member.id === values.from_id)) {
    delete values.from_id;
    delete values.item_ids;
  }
  const owner = party.find((member) => member.id === values[goodsField]) ?? null;
  const ownedItems = owner
    ? readInventory(owner).items.filter((item) => item.itemType !== 'magic_item' || item.id)
    : [];
  const goods = owner ? goodsOf(owner, ctx) : [];

  const submit = async () => {
    setOutcome(null);
    const built = buildCommand(commandType, fields, values);
    if ('error' in built) {
      setOutcome({ tone: 'warning', text: [built.error] });
      return;
    }
    const result = await send(built.command, { display: 'inline' });
    if (result.status === 'accepted') {
      const lines = describeEvents(result.result.events, ctx, {
        messages: result.result.messages,
        only: 'player',
      });
      setOutcome({ tone: 'success', text: lines.length > 0 ? lines.map((line) => line.text) : ['Done.'] });
    } else if (result.status === 'refused' || result.status === 'error' || result.status === 'skipped') {
      setOutcome({ tone: 'warning', text: [result.message] });
    }
  };

  const control = (field: FieldSpec) => {
    const text = commandFieldText(commandType, field.name);
    const value = values[field.name];
    if (field.name === 'character_id' || field.name === 'recipient_id' || field.name === 'from_id') {
      // A character can't hand something to themselves, so the recipient list leaves out the giver.
      const choices =
        field.name === 'character_id'
          ? shoppers
          : field.name === 'from_id'
            ? sources
            : party.filter((member) => member.id !== actorId);
      return (
        <Select
          value={
            typeof value === 'string' && choices.some((member) => member.id === value) ? value : undefined
          }
          onValueChange={(next) => set(field.name, next)}
          placeholder="Choose a character"
          options={choices.map((member) => ({ value: member.id, label: member.name }))}
        />
      );
    }
    if (field.name === 'item_id') {
      return (
        <Select
          value={typeof value === 'string' ? value : undefined}
          onValueChange={(next) => set(field.name, next)}
          disabled={owner === null}
          placeholder={owner === null ? 'Choose a character first' : 'Choose an item'}
          options={ownedItems.map((item) => ({ value: item.id, label: item.name }))}
        />
      );
    }
    if (field.name === 'item_ids' && field.kind === 'list') {
      const chosen = Array.isArray(value) ? value : [];
      return owner === null ? (
        <p className={styles.note}>Choose a character first.</p>
      ) : (
        <ul className={styles.items}>
          {goods.map((item) => {
            const count = chosen.filter((id) => id === item.id).length;
            const choose = (next: number) =>
              set(field.name, [
                ...chosen.filter((id) => id !== item.id),
                ...Array.from({ length: next }, () => item.id),
              ]);
            return (
              <li key={item.id} className={styles.itemRow}>
                {item.quantity > 1 ? (
                  <>
                    <span>{item.name}</span>
                    <NumberInput
                      value={count}
                      min={0}
                      max={item.quantity}
                      aria-label={`How many ${item.units} to ${goodsField === 'from_id' ? 'take' : 'hand over'}`}
                      onChange={(next) => choose(next ?? 0)}
                    />
                  </>
                ) : (
                  <Checkbox
                    label={item.name}
                    description={stuckReason(item)}
                    disabled={item.stuck}
                    checked={count > 0}
                    onCheckedChange={(checked) => choose(checked ? 1 : 0)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      );
    }
    if (field.name === 'spell_id') {
      return (
        <Combobox
          value={typeof value === 'string' ? value : null}
          onChange={(next) => set(field.name, next)}
          placeholder={spells.loading ? 'Loading spells…' : 'Search spells'}
          options={(spells.data ?? []).map((spell) => ({
            value: spell.id,
            label: spell.name,
            description: `Level ${spell.level}`,
          }))}
        />
      );
    }
    if (field.name === 'order') {
      const order = Array.isArray(value) ? value : [];
      const move = (index: number, by: -1 | 1) => {
        const next = [...order];
        const target = index + by;
        const [item] = next.splice(index, 1);
        if (item === undefined || target < 0 || target > next.length) return;
        next.splice(target, 0, item);
        set(field.name, next);
      };
      return (
        <ol className={styles.order}>
          {order.map((id, index) => {
            const name = party.find((member) => member.id === id)?.name;
            return (
              <li key={id} className={styles.orderRow}>
                <span className={styles.rank}>{index + 1}</span>
                <span className={styles.orderName}>{name ?? 'A character'}</span>
                <IconButton
                  icon="arrow-up"
                  label={`Move ${name ?? 'character'} forward`}
                  size="sm"
                  disabled={index === 0}
                  disabledReason={`${name ?? 'This character'} is already first in the marching order.`}
                  onClick={() => move(index, -1)}
                />
                <IconButton
                  icon="arrow-down"
                  label={`Move ${name ?? 'character'} back`}
                  size="sm"
                  disabled={index === order.length - 1}
                  disabledReason={`${name ?? 'This character'} is already last in the marching order.`}
                  onClick={() => move(index, 1)}
                />
              </li>
            );
          })}
        </ol>
      );
    }
    switch (field.kind) {
      case 'enum':
        return (
          <Select
            value={typeof value === 'string' ? value : undefined}
            onValueChange={(next) => set(field.name, next)}
            placeholder="Choose an option"
            options={field.options.map((option) => ({
              value: option,
              label: commandFieldOptionLabel(commandType, field.name, option),
            }))}
          />
        );
      case 'integer':
        return (
          <NumberInput
            value={typeof value === 'number' ? value : null}
            onChange={(next) => set(field.name, next)}
            aria-label={text.label}
          />
        );
      case 'boolean':
        return (
          <Switch
            checked={value === true}
            onCheckedChange={(next) => set(field.name, next)}
            label={text.label}
          />
        );
      case 'coins': {
        const coins = (value as Record<string, number> | undefined) ?? {};
        return (
          <div className={styles.coins}>
            {COIN_ORDER.map((coin) => (
              <Field key={coin} label={COIN_NAMES[coin]}>
                <NumberInput
                  value={coins[coin] ?? 0}
                  min={0}
                  onChange={(next) => set(field.name, { ...coins, [coin]: next ?? 0 })}
                />
              </Field>
            ))}
          </div>
        );
      }
      case 'list':
        return (
          <Textarea
            rows={3}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => set(field.name, event.target.value)}
            placeholder="One value per line"
          />
        );
      case 'json':
        return (
          <Textarea
            rows={4}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => set(field.name, event.target.value)}
          />
        );
      default:
        return (
          <TextInput
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => set(field.name, event.target.value)}
          />
        );
    }
  };

  if (schema.loading) return <Skeleton lines={3} />;
  if (schema.error)
    return (
      <Banner
        tone="warning"
        title="Couldn't load this form"
        actions={
          <Button size="sm" variant="secondary" onClick={schema.retry}>
            Try again
          </Button>
        }
      >
        {schema.error.detail}
      </Banner>
    );

  const missing = missingRequired(fields, values);
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p className={styles.description}>{info.description}</p>
      {fields.map((field) => {
        const text = commandFieldText(commandType, field.name);
        if (field.kind === 'boolean') {
          return (
            <Field key={field.name} label={text.label} hint={text.help}>
              {control(field)}
            </Field>
          );
        }
        return (
          <Field key={field.name} label={text.label} hint={text.help} required={field.required}>
            {control(field)}
          </Field>
        );
      })}
      {outcome !== null && (
        <Banner tone={outcome.tone}>
          {outcome.text.map((line) => (
            <span key={line} className={styles.line}>
              {line}
            </span>
          ))}
        </Banner>
      )}
      <div>
        <Button
          type="submit"
          variant="secondary"
          loading={pending}
          disabled={missing.length > 0}
          disabledReason={
            missing.length > 0
              ? `Fill in ${joinList(missing.map((name) => commandFieldText(commandType, name).label))} first.`
              : undefined
          }
        >
          {info.button}
        </Button>
      </div>
    </form>
  );
}
