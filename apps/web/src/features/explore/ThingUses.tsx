import { commandInfo } from '@bxvtt/shared/text';
import { useState } from 'react';
import { usePlaceNews } from '@/app';
import { Badge, Button, DropdownMenu } from '@/ui';
import type { ActionContext } from './actions';
import { focusMapAfterAct } from './mapFocus';
import { entryForUse, usesRefusal, type UsableThing } from './uses';
import styles from './explore.module.css';

/** The handles of the uses that this browser hasn't shown on the thing before, until the reader's next input. */
function useFreshUses(thing: UsableThing): string[] {
  const added = usePlaceNews((s) => s.news?.uses);
  return thing.uses.flatMap(({ id }) => (added?.includes(id) === true ? [id] : []));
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
 */
export function ThingUses({
  ctx,
  thing,
  blocked = null,
  describedBy,
}: {
  ctx: ActionContext;
  thing: UsableThing;
  blocked?: string | null;
  describedBy?: string;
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
  const badge = fresh.length > 0 && <Badge tone="accent">New</Badge>;
  const button = {
    size: 'sm',
    variant: 'secondary',
    className: styles.useButton,
    'aria-describedby': describedBy,
  } as const;
  if (thing.uses.length === 1) {
    const entry = entryForUse(acting, thing, only);
    const off = refusal ?? (entry.disabled === true ? (entry.disabledReason ?? null) : null);
    return (
      <div className={styles.sceneRowButtons}>
        {badge}
        {entry.type === 'submenu' && off === null ? (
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
        )}
      </div>
    );
  }
  return (
    <div className={styles.sceneRowButtons}>
      {badge}
      <DropdownMenu
        align="end"
        items={thing.uses.map((use) => entryForUse(acting, thing, use, marked.includes(use.id)))}
        onOpenChange={(open) => {
          if (!open) setMarked([]);
        }}
        trigger={
          <Button {...button} iconEnd="chevron-down" disabled={refusal !== null} disabledReason={refusal}>
            {commandInfo('use_feature').button}
          </Button>
        }
      />
    </div>
  );
}
