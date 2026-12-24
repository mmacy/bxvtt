import { commandInfo } from '@bxvtt/shared/text';
import { Fragment, useState } from 'react';
import { usePlaceNews } from '@/app';
import { Badge, Button, DropdownMenu, cx } from '@/ui';
import type { ActionContext } from './actions';
import { focusMapAfterAct } from './mapFocus';
import { entryForUse, usesRefusal, type UsableThing } from './uses';
import styles from './explore.module.css';

/** The handles of the uses that this browser hasn't shown on the thing before, until the reader's next input. */
function useFreshUses(thing: UsableThing): string[] {
  const added = usePlaceNews((s) => s.news?.uses);
  return thing.uses.flatMap(({ id }) => (added?.includes(id) === true ? [id] : []));
}

/** One use of a thing as a button, or as a menu of members when only some of them can do it. */
function UseButton({
  ctx,
  thing,
  use,
  refusal,
  describedBy,
}: {
  ctx: ActionContext;
  thing: UsableThing;
  use: UsableThing['uses'][number];
  refusal: string | null;
  describedBy: string | undefined;
}) {
  const entry = entryForUse(ctx, thing, use);
  const off = refusal ?? (entry.disabled === true ? (entry.disabledReason ?? null) : null);
  const button = {
    size: 'sm',
    variant: 'secondary',
    className: styles.useButton,
    'aria-describedby': describedBy,
  } as const;
  return entry.type === 'submenu' && off === null ? (
    <DropdownMenu
      align="end"
      items={entry.items}
      trigger={
        <Button {...button} iconEnd="chevron-down">
          {entry.label}
        </Button>
      }
    />
  ) : (
    <Button
      {...button}
      disabled={off !== null}
      disabledReason={off}
      onClick={() => {
        if (entry.type !== 'submenu') entry.onSelect?.();
      }}
    >
      {entry.label}
    </Button>
  );
}

/**
 * The control on a thing's row for what the party can do with it: a button for one use, with the author's label and the
 * price, and one menu for several. A use that only some members can do lists the members. A room's things have it, and it
 * reads nothing of the room, so that a person or a place in town can have it too. While the party explores, focus goes to
 * the map after an act, so the arrow keys move the party.
 *
 * @param thing - The thing and its uses, which are the ones bxapi offers now.
 * @param blocked - Why nothing here can be done, which turns the control off, or `null`.
 * @param describedBy - The ID of the element with the thing's description.
 * @param list - Whether several uses show as buttons and not as a menu, as they do for a person in town.
 */
export function ThingUses({
  ctx,
  thing,
  blocked = null,
  describedBy,
  list = false,
}: {
  ctx: ActionContext;
  thing: UsableThing;
  blocked?: string | null;
  describedBy?: string;
  list?: boolean;
}) {
  const fresh = useFreshUses(thing);
  // The click that opens the menu takes the marks off the page, so the menu remembers them until it closes.
  const [marked, setMarked] = useState<readonly string[]>([]);
  if (fresh.length > 0 && fresh.some((id) => !marked.includes(id))) setMarked(fresh);
  const acting: ActionContext = {
    ...ctx,
    run: (command, options) => {
      ctx.run(command, options);
      if (ctx.view.mode === 'exploring') focusMapAfterAct();
    },
  };
  const [only] = thing.uses;
  if (only === undefined) return null;
  const refusal = blocked ?? usesRefusal(ctx, thing);
  if (list || thing.uses.length === 1)
    return (
      <div className={cx(styles.sceneRowButtons, list && styles.useList)}>
        {thing.uses.map((use) => (
          <Fragment key={use.id}>
            {fresh.includes(use.id) && <Badge tone="accent">New</Badge>}
            <UseButton ctx={acting} thing={thing} use={use} refusal={refusal} describedBy={describedBy} />
          </Fragment>
        ))}
      </div>
    );
  return (
    <div className={styles.sceneRowButtons}>
      {fresh.length > 0 && <Badge tone="accent">New</Badge>}
      <DropdownMenu
        align="end"
        items={thing.uses.map((use) => entryForUse(acting, thing, use, marked.includes(use.id)))}
        onOpenChange={(open) => {
          if (!open) setMarked([]);
        }}
        trigger={
          <Button
            size="sm"
            variant="secondary"
            className={styles.useButton}
            aria-describedby={describedBy}
            iconEnd="chevron-down"
            disabled={refusal !== null}
            disabledReason={refusal}
          >
            {commandInfo('use_feature').button}
          </Button>
        }
      />
    </div>
  );
}
