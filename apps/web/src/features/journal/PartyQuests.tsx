import { usePlayerView } from '@/app';
import { Icon } from '@/ui';
import styles from './journal.module.css';

/**
 * The party's quests in short, for under the marching order: each active quest with the first thing left to do. The
 * journal has the whole log. It draws nothing while the party has no quest.
 */
export function PartyQuests() {
  const quests = (usePlayerView()?.quests ?? []).filter((quest) => quest.status === 'active');
  if (quests.length === 0) return null;
  return (
    <section className={styles.partyQuests} aria-labelledby="party-quests">
      <h2 id="party-quests" className={styles.partyQuestsTitle}>
        Quests
      </h2>
      <ul className={styles.partyQuestList}>
        {quests.map((quest) => {
          const next = quest.objectives.find((objective) => objective.state !== 'complete');
          return (
            <li key={quest.id} className={styles.partyQuest}>
              <Icon name="flag" size={14} className={styles.partyQuestIcon} />
              <div>
                <p className={styles.partyQuestName}>{quest.name}</p>
                {next !== undefined && <p className={styles.quiet}>{next.name}</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
