/**
 * Reads a bxapi command's JSON schema into a short list of fields, such as the kinds of rest that `rest` allows.
 *
 * It reads structure only: which fields exist, which are required, and what type each has. It never decides
 * whether a value is legal. bxapi does that when the command is sent.
 */

/** The kinds of value a field takes. */
export type FieldKind = 'enum' | 'text' | 'integer' | 'boolean' | 'coins' | 'list' | 'json';

/** One field of a command. */
export interface FieldSpec {
  name: string;
  kind: FieldKind;
  required: boolean;
  /** The allowed values of an `enum` field. */
  options: string[];
}

type Json = Record<string, unknown>;

function record(value: unknown): Json | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

/** Follows a local `$ref` such as `#/$defs/Coins` in the schema. */
function resolve(schema: Json, root: Json): Json {
  const ref = schema.$ref;
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return schema;
  let node: unknown = root;
  for (const part of ref.slice(2).split('/')) node = record(node)?.[part];
  return record(node) ?? schema;
}

/** Picks the first non-null branch of an `anyOf`, which is how bxapi writes an optional field. */
function unwrap(schema: Json, root: Json): Json {
  const branches = Array.isArray(schema.anyOf) ? schema.anyOf : null;
  if (branches === null) return resolve(schema, root);
  for (const branch of branches) {
    const candidate = record(branch);
    if (candidate !== null && candidate.type !== 'null') return resolve(candidate, root);
  }
  return schema;
}

function kindOf(schema: Json, root: Json): { kind: FieldKind; options: string[] } {
  const node = unwrap(schema, root);
  if (Array.isArray(node.enum)) {
    return { kind: 'enum', options: node.enum.filter((value): value is string => typeof value === 'string') };
  }
  const properties = record(node.properties);
  if (properties !== null && ['pp', 'gp', 'ep', 'sp', 'cp'].every((coin) => coin in properties)) {
    return { kind: 'coins', options: [] };
  }
  switch (node.type) {
    case 'string':
      return { kind: 'text', options: [] };
    case 'integer':
    case 'number':
      return { kind: 'integer', options: [] };
    case 'boolean':
      return { kind: 'boolean', options: [] };
    case 'array': {
      const items = unwrap(record(node.items) ?? {}, root);
      return { kind: items.type === 'string' ? 'list' : 'json', options: [] };
    }
    default:
      return { kind: 'json', options: [] };
  }
}

/**
 * Reads the fields of a command's schema, required fields first.
 *
 * @param schema - The `json_schema` of a bxapi command.
 */
export function readFields(schema: Record<string, unknown>): FieldSpec[] {
  const properties = record(schema.properties) ?? {};
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const fields: FieldSpec[] = [];
  for (const [name, value] of Object.entries(properties)) {
    if (name === 'command_type' || name === 'source') continue;
    const { kind, options } = kindOf(record(value) ?? {}, schema);
    fields.push({ name, kind, required: required.has(name), options });
  }
  return fields.sort((a, b) => Number(b.required) - Number(a.required));
}
