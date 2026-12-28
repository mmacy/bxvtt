import { useRulePages } from '../catalogs';
import { PageSkeleton } from '../Frame';
import { EntryPage, Block, Stat } from '../Parts';
import styles from '../book.module.css';
import { RulesSection } from '../sections/RulesSection';

/**
 * A page of the Rules section, such as "Battles on a grid" or a terrain. An ID that names no page opens the section, once
 * the terrains have loaded or failed to.
 */
export function RuleEntry({ id }: { id: string }) {
  const { pages, loading } = useRulePages();
  const page = pages.find((candidate) => candidate.id === id);
  if (page === undefined) return loading ? <PageSkeleton /> : <RulesSection />;
  return (
    <EntryPage kicker="Rules" title={page.title} lede={page.lede}>
      {page.after !== undefined && (
        <div className={styles.prose}>
          <p>{page.after}</p>
        </div>
      )}
      {page.facts !== undefined && (
        <dl className={styles.statGrid}>
          {page.facts.map((fact) => (
            <Stat key={fact.label} label={fact.label} span="full">
              {fact.value}
            </Stat>
          ))}
        </dl>
      )}
      {page.blocks.map((block) => (
        <Block key={block.title} title={block.title}>
          <div className={styles.prose}>
            {block.parts.map((part, index) =>
              part.type === 'paragraph' ? (
                <p key={index}>{part.text}</p>
              ) : (
                <ul key={index} className={styles.ruleList}>
                  {part.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ),
            )}
          </div>
        </Block>
      ))}
    </EntryPage>
  );
}
