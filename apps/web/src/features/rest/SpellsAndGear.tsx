import type { MemberView } from '@bxvtt/shared/bxapi';
import { PersonToken, levelClassLine, useParty, useTableUi } from '@/app';
import { Button } from '@/ui';
import styles from './rest.module.css';

/**
 * Whether a member has spells to prepare: a spell slot, a spell book, or a memorized spell. A 1st-level cleric has
 * spell levels with no slots yet, so their sheet has a Spells tab, but this page offers them no spells.
 */
function isCaster(member: MemberView): boolean {
  return (
    member.spell_slots.some((slots) => slots > 0) ||
    member.spell_book.length > 0 ||
    member.memorized_spells.length > 0
  );
}

/** ", 1 in spell book, none memorized" for a caster, and nothing for anyone else. */
function spellLine(member: MemberView): string {
  if (!isCaster(member)) return '';
  const book = member.spell_book.length > 0 ? `, ${member.spell_book.length} in spell book` : '';
  const memorized = member.memorized_spells.length;
  return `${book}, ${memorized === 0 ? 'none' : memorized} memorized`;
}

/** Each member's level, class, and spell counts, with the way to their spells or their sheet. */
export function SpellsAndGear() {
  const party = useParty();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  return (
    <ul className={styles.members}>
      {party.map((member) => {
        const caster = isCaster(member);
        return (
          <li key={member.id} className={styles.member}>
            <PersonToken id={member.id} size={32} />
            <div className={styles.memberText}>
              <span className={styles.memberName}>{member.name}</span>
              <span className={styles.memberMeta}>
                {levelClassLine(member)}
                {spellLine(member)}
              </span>
            </div>
            <Button
              size="sm"
              variant="secondary"
              icon="book"
              aria-label={`${caster ? 'Open spells' : 'Open sheet'} for ${member.name}`}
              onClick={() => (caster ? openSheet(member.id, 'spells') : openSheet(member.id))}
            >
              {caster ? 'Open spells' : 'Open sheet'}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
