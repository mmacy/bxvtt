import { LinkButton, Parchment, SectionLabel, cx, type BadgeProps } from '@/ui';
import { Badge } from '@/ui';
import { useEffect, useRef, type ReactNode } from 'react';
import styles from './book.module.css';
import { anchorId, sectionInfo, type EntryKind, type SectionId } from './model';
import { useNavigation } from './navigation';
import { proseBlocks, proseLines, splitLabel } from './typeset';

/** A cross-link to another entry. It is a button, so it works with the keyboard and keeps the drawer open. */
export function EntryLink({
  kind,
  id,
  anchor,
  children,
  tooltip,
  tone = 'inline',
}: {
  kind: EntryKind;
  id: string;
  anchor?: string;
  children: ReactNode;
  tooltip?: string;
  tone?: 'inline' | 'quiet';
}) {
  const { go } = useNavigation();
  return (
    <LinkButton
      tone={tone}
      tooltip={tooltip}
      onClick={() => go({ page: 'entry', kind, id, ...(anchor ? { anchor } : {}) })}
    >
      {children}
    </LinkButton>
  );
}

/** A cross-link to a section index. */
export function SectionLink({ section, children }: { section: SectionId; children?: ReactNode }) {
  const { go } = useNavigation();
  return (
    <LinkButton onClick={() => go({ page: 'section', section })}>
      {children ?? sectionInfo(section).label}
    </LinkButton>
  );
}

/** A comma-separated list of nodes, with the separator outside the links. */
export function Inline({ items, separator = ', ' }: { items: readonly ReactNode[]; separator?: string }) {
  return (
    <span>
      {items.map((node, index) => (
        <span key={index}>
          {index > 0 && separator}
          {node}
        </span>
      ))}
    </span>
  );
}

/** A pipe table from catalog prose, with its first column as row headers. */
function ProseTable({ header, rows }: { header: readonly string[]; rows: readonly string[][] }) {
  return (
    <ScrollTable label={header.length > 0 ? `Table: ${header.join(', ')}` : 'Table'}>
      <table className={styles.ruleTable}>
        {header.length > 0 && (
          <thead>
            <tr>
              {header.map((cell, index) => (
                <th key={index} scope="col">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) =>
                index === 0 ? (
                  <th key={index} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={index}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollTable>
  );
}

/**
 * Catalog prose: one paragraph per line, with a `Label:` at the start of a line set as a run-in head, and each run
 * of pipe-table lines as a table. The compendium, the character sheet, and the wizard all show spell text with it.
 */
export function CatalogProse({
  text,
  lines,
  className,
  compact = false,
}: {
  text?: string;
  lines?: readonly string[];
  className?: string;
  /** Sets the prose at the surrounding text size and width, for a popover or a dialog. */
  compact?: boolean;
}) {
  const blocks = proseBlocks(lines ?? proseLines(text ?? ''));
  return (
    <div className={cx(styles.prose, compact && styles.proseCompact, className)}>
      {blocks.map((block, index) => {
        if (block.kind === 'table') return <ProseTable key={index} header={block.header} rows={block.rows} />;
        const { label, text: body } = splitLabel(block.text.trim());
        return (
          <p key={index}>
            {label !== null && <strong className={styles.runIn}>{label}.</strong>} {body}
          </p>
        );
      })}
    </div>
  );
}

/** The page of an entry on parchment, with the title block at the top. */
export function EntryPage({
  kicker,
  title,
  badges,
  lede,
  children,
  className,
}: {
  kicker?: ReactNode;
  title: ReactNode;
  badges?: ReactNode;
  lede?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Parchment variant="plain" className={cx(styles.page, className)} data-entry-page="">
      <header className={styles.pageHeader}>
        {kicker && (
          <SectionLabel level="none" tone="paper">
            {kicker}
          </SectionLabel>
        )}
        <div className={styles.titleRow}>
          <h2 className={styles.title}>{title}</h2>
          {badges && <div className={styles.badges}>{badges}</div>}
        </div>
        {lede && <p className={styles.lede}>{lede}</p>}
      </header>
      {children}
    </Parchment>
  );
}

/** A titled part of a page, with the rule under its heading that a rulebook draws. */
export function Block({
  title,
  id,
  count,
  children,
  className,
}: {
  title: ReactNode;
  id?: string;
  count?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx(styles.block, className)} id={id ? anchorId(id) : undefined} data-anchor={id}>
      <h3 className={styles.blockTitle}>
        <span>{title}</span>
        {count !== undefined && <span className={styles.blockCount}>{count}</span>}
      </h3>
      {children}
    </section>
  );
}

/** A stat with its small-caps label, for the grid of a stat block or a fact sheet. */
export function Stat({
  label,
  children,
  span,
}: {
  label: string;
  children: ReactNode;
  span?: 2 | 3 | 'full';
}) {
  return (
    <div className={cx(styles.stat, span !== undefined && styles[`span-${span}`])}>
      <dt className={styles.statLabel}>
        <SectionLabel level="none" tone="paper">
          {label}
        </SectionLabel>
      </dt>
      <dd className={styles.statValue}>{children}</dd>
    </div>
  );
}

/** A table that scrolls sideways inside the page when it is wider than the drawer. */
export function ScrollTable({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx(styles.scrollTable, className)} role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

export function PageBadge(props: BadgeProps) {
  return <Badge appearance="outline" {...props} />;
}

/** Scrolls to an anchor inside the page when it appears, and marks it for a moment. */
export function useAnchorScroll(anchor: string | undefined, ready: boolean): void {
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!anchor || !ready || done.current === anchor) return;
    const target = document.getElementById(anchorId(anchor));
    if (!target) return;
    done.current = anchor;
    target.scrollIntoView({ block: 'start' });
    target.setAttribute('data-flash', '');
    const timer = setTimeout(() => target.removeAttribute('data-flash'), 1600);
    return () => clearTimeout(timer);
  }, [anchor, ready]);
}

/** The mark for an empty cell in a table. Screen readers hear "none". */
export function Nothing() {
  return (
    <span className={styles.nothing} role="img" aria-label="none">
      -
    </span>
  );
}
