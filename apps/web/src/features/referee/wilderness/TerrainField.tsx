import type { WildernessRules } from '@bxvtt/shared/bxapi';
import { terrainLabel } from '@/hexmap';
import { Field, Select } from '@/ui';
export function TerrainField({
  rules,
  value,
  onChange,
}: {
  rules: WildernessRules;
  value: string;
  onChange: (terrain: string) => void;
}) {
  return (
    <Field label="Terrain">
      <Select
        value={value}
        onValueChange={onChange}
        options={Object.entries(rules.terrains)
          .filter(([, rule]) => rule.column != null)
          .map(([id]) => ({ value: id, label: terrainLabel(id) }))}
      />
    </Field>
  );
}
