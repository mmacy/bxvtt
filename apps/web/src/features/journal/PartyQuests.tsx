import { useState } from 'react';
import { useNoReferee, useReaderInput, useShownGame } from '@/app';
import { Badge, Icon } from '@/ui';
import styles from './journal.module.css';

/**
 * The party's quests in short, for under the marching order: each active quest with the first thing left to do. The
 * journal has the whole log. In a game with no referee, a step that comes while the reader watches is marked until their
 * next input. It draws nothing while the party has no quest.
 */
export function PartyQuests() {
  const quests = (useShownGame().view?.quests ?? []).filter((quest) => quest.status === 'active');
  const noReferee = useNoReferee();
  const steps = quests.map((quest) => {
    const next = quest.objectives.find((objective) => objective.state !== 'complete');
    return { quest, next, key: `${quest.id} ${next?.id ?? ''}` };
  });
  const [seen, setSeen] = useState<readonly string[]>(() => steps.map((step) => step.key));
  useReaderInput(
    (shown) => setSeen(shown ?? []),
    () => steps.map((step) => step.key),
  );
  if (quests.length === 0) return null;
  return (
    <section className={styles.partyQuests} aria-labelledby="party-quests">
      <h2 id="party-quests" className={styles.partyQuestsTitle}>
        Quests
      </h2>
      <ul className={styles.partyQuestList}>
        {steps.map(({ quest, next, key }) => (
          <li key={quest.id} className={styles.partyQuest}>
            <Icon name="flag" size={14} className={styles.partyQuestIcon} />
            <div>
              <p className={styles.partyQuestName}>
                {quest.name} {noReferee && !seen.includes(key) && <Badge tone="info">New</Badge>}
              </p>
              {next !== undefined && <p className={styles.quiet}>{next.name}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
