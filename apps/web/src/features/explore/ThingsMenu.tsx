import { Button, DropdownMenu } from '@/ui';
import { useActionContext } from './hooks';
import { thingsHere } from './ScenePanel';
import { useThings } from './SceneThings';
import { entriesForThings, thingsBesideCalm } from './uses';

/**
 * What the party can do with the things in the room beside calm creatures, in one menu. Its button has the number of all
 * the things here, as the folded scene panel's has. It is for a screen where the encounter takes the place of the room's
 * list, such as a phone. It renders nothing beside creatures that aren't calm, and where no thing has a use.
 */
export function ThingsMenu() {
  const ctx = useActionContext();
  const here = useThings();
  if (ctx === null || here === null) return null;
  const things = thingsBesideCalm(ctx);
  if (things.length === 0) return null;
  return (
    <DropdownMenu
      align="end"
      items={entriesForThings(ctx, things)}
      trigger={
        <Button size="sm" variant="secondary" icon="more">
          {thingsHere(here.count)}
        </Button>
      }
    />
  );
}
