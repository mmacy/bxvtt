import { EntryPage, Block } from '../Parts';
import styles from '../book.module.css';
import { rulePage } from '../rulesText';
import { RulesSection } from '../sections/RulesSection';

/** A page of the Rules section, such as "Battles on a grid". An ID that names no page opens the section. */
export function RuleEntry({ id }: { id: string }) {
  const page = rulePage(id);
  if (page === undefined) return <RulesSection />;
  return (
    <EntryPage kicker="Rules" title={page.title} lede={page.lede}>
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
