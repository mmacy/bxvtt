import { useId } from 'react';
import { useFocusRescue } from '@/app';
import { SectionLabel } from '@/ui';
import { useActionContext } from './hooks';
import { NewsBadge, Row } from './SceneThings';
import { ThingUses } from './ThingUses';
import styles from './explore.module.css';

/**
 * The people and places in town that the party can read about or do something with, under the town's text. Each has its
 * uses as buttons under its description, because **Use** isn't what a party does with a person.
 */
export function TownPeople() {
  const ctx = useActionContext();
  const rescue = useFocusRescue();
  const baseId = useId();
  const people = ctx?.view.location.kind === 'town' ? ctx.view.town_features : [];
  return (
    // The element stays while the rows come and go, so focus finds its way when a use takes its own button away.
    <div ref={rescue}>
      {ctx !== null && people.length > 0 && (
        <section aria-labelledby={baseId}>
          <SectionLabel id={baseId}>People and places</SectionLabel>
          <ul className={styles.sceneList}>
            {people.map((person) => {
              const descriptionId = `${baseId}-${person.id}`;
              return (
                <Row key={person.id} icon={person.uses.length > 0 ? 'hand' : 'eye'}>
                  <span className={styles.sceneLine}>
                    <span id={descriptionId}>{person.description}</span>
                    <NewsBadge id={person.id} />
                  </span>
                  <ThingUses ctx={ctx} thing={person} describedBy={descriptionId} list />
                </Row>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
