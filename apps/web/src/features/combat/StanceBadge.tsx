import type { EncounterView } from '@bxvtt/shared/bxapi';
import { stanceLabel } from '@bxvtt/shared/text';
import { Badge, type BadgeTone } from '@/ui';

const STANCE_TONE: Record<string, BadgeTone> = {
  attacks: 'danger',
  hostile: 'danger',
  uncertain: 'warning',
  indifferent: 'neutral',
  friendly: 'success',
};

/** The mood of the monsters the party meets, or of a calm group in the room. */
export function StanceBadge({ stance }: { stance: NonNullable<EncounterView['stance']> }) {
  return <Badge tone={STANCE_TONE[stance] ?? 'neutral'}>{stanceLabel(stance)}</Badge>;
}
