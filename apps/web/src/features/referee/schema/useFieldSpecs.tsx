/**
 * What a purpose-built referee form reads from a command's JSON schema: the limits of a number, the values of an
 * enumerated field, and a field's default. A form that reads them here never lists a value that bxapi's schema
 * already states.
 */
import { useMemo, type ReactNode } from 'react';
import { useCommandSchema } from '@/app';
import { Banner, Button, Skeleton } from '@/ui';
import styles from '../referee.module.css';
import { commandFields, type FieldNode, type FieldSpec, type JsonSchema } from './model';

/** A command's fields by name. */
export type FieldSpecs = ReadonlyMap<string, FieldSpec>;

/** What loading a set of command schemas has come to. */
export type SchemasState =
  | { status: 'loading' }
  | { status: 'error'; detail: string; retry: () => void }
  | { status: 'ready'; specs: Readonly<Record<string, FieldSpecs>> };

/**
 * Reads the schemas of one to three commands.
 *
 * @param first - The first command's type.
 * @param second - The second command's type, or `null`.
 * @returns The state of the load. While it is ready, `specs` holds each command's fields by name.
 */
export function useCommandSpecs(first: string, second: string | null = null): SchemasState {
  const one = useCommandSchema(first);
  const two = useCommandSchema(second);
  const oneData = one.data;
  const twoData = two.data;
  const specs = useMemo(() => {
    const out: Record<string, FieldSpecs> = {};
    for (const detail of [oneData, twoData]) {
      if (!detail) continue;
      const fields = commandFields(detail.json_schema as unknown as JsonSchema);
      out[detail.command_type] = new Map(fields.map((field) => [field.name, field]));
    }
    return out;
  }, [oneData, twoData]);
  if (one.error || two.error) {
    const failed = one.error ? one : two;
    return {
      status: 'error',
      detail: failed.error?.detail ?? 'Try again in a moment.',
      retry: () => {
        if (one.error) one.retry();
        if (two.error) two.retry();
      },
    };
  }
  if (one.loading || two.loading || !oneData || (second !== null && !twoData)) return { status: 'loading' };
  return { status: 'ready', specs };
}

/** Shows a placeholder while schemas load and a retry when they fail, and the form once they are ready. */
export function SchemasGate({
  state,
  children,
}: {
  state: SchemasState;
  children: (specs: Readonly<Record<string, FieldSpecs>>) => ReactNode;
}) {
  if (state.status === 'loading') {
    return (
      <div className={styles.form} aria-busy="true">
        <Skeleton lines={3} />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <Banner
        tone="danger"
        title="Couldn't load command form"
        actions={
          <Button size="sm" variant="secondary" onClick={state.retry}>
            Try again
          </Button>
        }
      >
        {state.detail}
      </Banner>
    );
  }
  return <>{children(state.specs)}</>;
}

/** The node of a field without the nullable wrapper that marks it optional. */
export function unwrapNode(node: FieldNode): FieldNode {
  return node.kind === 'nullable' ? node.inner : node;
}

/** The smallest and largest value a whole-number field states, either of which can be absent. */
export function integerLimits(field: FieldSpec | undefined): { min?: number; max?: number } {
  const node = field ? unwrapNode(field.node) : null;
  if (node === null || (node.kind !== 'integer' && node.kind !== 'number')) return {};
  return { min: node.minimum, max: node.maximum };
}

/** The values a field allows, in the schema's order, or an empty list for a field that isn't an enumeration. */
export function enumValues(field: FieldSpec | undefined): string[] {
  const node = field ? unwrapNode(field.node) : null;
  return node?.kind === 'enum' ? node.options.map(String) : [];
}

/** A field's default as text, or `undefined` when the schema states none. */
export function defaultText(field: FieldSpec | undefined): string | undefined {
  return field?.hasDefault && typeof field.default === 'string' ? field.default : undefined;
}

const NUMBER = new Intl.NumberFormat('en-US');

/** A number with thousands separators, such as `1,000`. */
export function formatLimit(value: number): string {
  return NUMBER.format(value);
}

/** "Enter 1 to 1,000.", from the limits a schema states, or "Enter a number." for a field without both. */
export function rangeSentence(limits: { min?: number; max?: number }): string {
  const { min, max } = limits;
  if (min !== undefined && max !== undefined) return `Enter ${formatLimit(min)} to ${formatLimit(max)}.`;
  if (min !== undefined) return `Enter ${formatLimit(min)} or more.`;
  if (max !== undefined) return `Enter ${formatLimit(max)} or less.`;
  return 'Enter a number.';
}
