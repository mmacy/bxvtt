/** What a class may wear and wield, in the words the character wizard and the choice of a class share. */
import type { EquipmentSummary } from '@bxvtt/shared/bxapi';
import { emptyContext, joinList, resolveItemNoun } from '@bxvtt/shared/text';
import type { ClassDetail } from '@/app';

/** The class's armour rule, as its entry states it. */
export function armourText(detail: ClassDetail): string {
  const shields = detail.armour.shields_allowed ? 'shields allowed' : 'no shields';
  switch (detail.armour.kind) {
    case 'any':
      return `Any armour, ${shields}`;
    case 'leather_only':
      return `Leather armour only, ${shields}`;
    case 'none':
      return detail.armour.shields_allowed ? 'No armour, shields allowed' : 'No armour or shields';
    default:
      return `See class description for armour, ${shields}`;
  }
}

/** The class's weapon rule, as its entry states it. */
export function weaponText(detail: ClassDetail, equipment: readonly EquipmentSummary[] | null): string {
  const ctx = emptyContext();
  const names = detail.weapons.weapon_ids.map(
    (id) => resolveItemNoun(id, ctx, { name: equipment?.find((item) => item.id === id)?.name }).one,
  );
  switch (detail.weapons.kind) {
    case 'any':
      return 'Any weapon';
    case 'allowed':
      return `Only ${joinList(names, 'or')}`;
    case 'forbidden':
      return `Any weapon except ${joinList(names, 'or')}`;
    default:
      return names.length > 0 ? joinList(names) : 'See the class description';
  }
}
