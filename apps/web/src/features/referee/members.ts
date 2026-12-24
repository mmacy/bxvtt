/**
 * Everyone in the party as the referee's forms name them, the companions the referee runs included. The player view has
 * no hit points or true class for those companions, so both come from the referee state.
 */
import { classLevelLabel } from '@bxvtt/shared/text';
import { useMemo } from 'react';
import { levelClassLine, useCompany, useRefereeState } from '@/app';
import { sheetClassName } from './model/adventure';

/** One person of the party for a referee's form. */
export interface RefereeMember {
  id: string;
  name: string;
  /** The true class and level: `Level 2 Thief`. */
  classLine: string;
  current_hp: number;
  max_hp: number;
  conditions: readonly string[];
  /** Whether the referee runs this companion, so the players don't see what the pack holds. */
  packHidden: boolean;
  /** Whether the person keeps only a part of an experience award: a retainer or a companion. */
  sharesAwards: boolean;
  /** Whether bxapi rolls a loyalty check for the person: a retainer who isn't dead or deserting. */
  checksLoyalty: boolean;
}

/** The whole party in marching order, for a referee's form. */
export function useRefereeMembers(): readonly RefereeMember[] {
  const company = useCompany();
  const sheets = useRefereeState()?.party.members;
  return useMemo(
    () =>
      company.flatMap((person): RefereeMember[] => {
        const facts = {
          id: person.id,
          name: person.name,
          sharesAwards: person.kind !== 'player_character',
          checksLoyalty:
            person.kind === 'retainer' && !person.dead && person.member?.retainer?.deserting !== true,
        };
        if (person.member !== null) {
          const { current_hp, max_hp, conditions } = person.member;
          return [
            {
              ...facts,
              classLine: levelClassLine(person.member),
              current_hp,
              max_hp,
              conditions,
              packHidden: false,
            },
          ];
        }
        const sheet = sheets?.find((member) => member.id === person.id);
        if (sheet === undefined) return [];
        return [
          {
            ...facts,
            classLine: classLevelLabel(sheet.level, sheetClassName(sheet)),
            current_hp: sheet.current_hp,
            max_hp: sheet.max_hp,
            conditions: person.companion.conditions,
            packHidden: true,
          },
        ];
      }),
    [company, sheets],
  );
}

/** The commands that put goods in a pack or take them out. */
export const PACK_COMMANDS: ReadonlySet<string> = new Set([
  'grant_item',
  'grant_coins',
  'grant_valuable',
  'remove_item',
  'remove_coins',
]);

/**
 * What a form that puts something in a pack says about a companion the referee runs, or `null` for anyone else. The
 * players don't see that pack.
 */
export function unseenPackHint(
  members: readonly RefereeMember[],
  id: string | null | undefined,
): string | null {
  const member = members.find((entry) => entry.id === id);
  if (member === undefined || !member.packHidden) return null;
  return `The players see only what ${member.name} wears and holds. If ${member.name} leaves, coins, treasure, and magic items stay with the party.`;
}
