import type { MemberView } from '@bxvtt/shared/bxapi';
import { useState } from 'react';
import { useParty, useSendRefereeCommand } from '@/app';
import { Banner, Switch } from '@/ui';
import { useEndedGuard } from '../endedGuard';
import styles from './carryingTreasure.module.css';
import sections from './sections.module.css';

/**
 * Whether the rule that this action records applies. Under basic encumbrance a member who carries a significant
 * amount of treasure moves more slowly. Under detailed encumbrance and none the engine records the judgment and
 * ignores it, and a view from a stored game has no `encumbrance`.
 *
 * @param party - The party, the dead included.
 */
export function carriesTreasureRuleApplies(party: readonly MemberView[]): boolean {
  return party.some((member) => !member.conditions.includes('dead') && member.encumbrance?.mode === 'basic');
}

/**
 * The referee's judgment of who carries a significant amount of treasure: one switch for each living member,
 * which sends `set_carrying_treasure` at once and follows the view afterward.
 */
export function CarryingTreasureAction() {
  const party = useParty();
  const { send } = useSendRefereeCommand();
  const guard = useEndedGuard();
  const [running, setRunning] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const living = party.filter((member) => !member.conditions.includes('dead'));

  const set = async (member: MemberView, carrying: boolean) => {
    const command = { command_type: 'set_carrying_treasure', character_id: member.id, carrying };
    if (!(await guard([command]))) return;
    setRunning(member.id);
    setRefusal(null);
    const result = await send(command, { display: 'inline' });
    if (result.status === 'refused' || result.status === 'error' || result.status === 'skipped') {
      setRefusal(result.message);
    }
    // A conflict already raised the notice that the table changed, and the switch follows the refreshed view.
    setRunning(null);
  };

  return (
    <div className={sections.form}>
      <p className={sections.secondaryLine}>
        Members who carry a significant amount of treasure move more slowly.
      </p>
      {refusal !== null && (
        <Banner tone="warning" title="Couldn't change the judgment" onDismiss={() => setRefusal(null)}>
          {refusal}
        </Banner>
      )}
      <ul className={styles.list}>
        {living.map((member) => (
          <li key={member.id} className={styles.row}>
            <Switch
              className={styles.switch}
              labelPosition="start"
              label={
                <span className={styles.labelRow}>
                  <span className={styles.name}>
                    {member.name} <span className="visually-hidden-inline">carries treasure</span>
                  </span>
                  <span className={styles.rate} aria-hidden="true">
                    {member.movement_rate_feet}′
                  </span>
                </span>
              }
              checked={member.encumbrance?.carrying_treasure ?? false}
              disabled={running !== null}
              onCheckedChange={(next) => void set(member, next)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
