/**
 * Small conversions from bxapi values to what kit components and view text take.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { classInLabel, classLabel, classLevelLabel, classShortLabel } from '@bxvtt/shared/text';
import type { CharacterClassKey } from '@/ui';

const CLASS_KEYS: Record<string, CharacterClassKey> = {
  cleric: 'cleric',
  dwarf: 'dwarf',
  elf: 'elf',
  fighter: 'fighter',
  halfling: 'halfling',
  magic_user: 'magic-user',
  thief: 'thief',
  normal_human: 'normal-human',
};

/**
 * The kit's class icon key for a bxapi class ID, such as `magic_user`, or `undefined` for a class the kit has no
 * icon for. Pass it to `TokenPortrait` as `characterClass`.
 *
 * @param classId - The bxapi class ID.
 */
export function tokenClass(classId: string | null | undefined): CharacterClassKey | undefined {
  return classId === null || classId === undefined ? undefined : CLASS_KEYS[classId];
}

/**
 * The parts of a person that name their class: a member of the party, an applicant in town, or a companion the
 * referee controls, whose entry has no level.
 */
export type ClassedPerson = Pick<MemberView, 'class_id' | 'class_name'> & { level?: number | null };

/**
 * The name of a person's class, such as `Fighter`. The player view states it from the class definition the
 * character uses, so it is right for a class the adventure or the referee wrote. The catalog names the class
 * only for a view from before bxapi stated it.
 *
 * This is the label form: the first letter is a capital, and the rest reads as written, except that a normal human
 * reads `Normal human`. Pass it to `classInSentence` to put the name inside a sentence.
 */
export function memberClassName(person: ClassedPerson): string {
  return classInLabel(person.class_name || classLabel(person.class_id));
}

/**
 * The level and class under a person's name: `Level 3 Fighter`. A normal human has no level, and the players don't see
 * the level of a companion the referee controls, so both read by the class alone.
 */
export function levelClassLine(person: ClassedPerson): string {
  return classLevelLabel(person.level ?? 0, memberClassName(person));
}

/** The short form of {@link levelClassLine}, for a crowded row: `Fighter 3`. */
export function shortClassLine(person: ClassedPerson): string {
  return classShortLabel(person.level ?? 0, memberClassName(person));
}
