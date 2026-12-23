/** The town square's panels: what the town offers, and the ready checklist. */
import { useId, useMemo } from 'react';
import { useHungerRule, useParty, usePlayerView } from '@/app';
import { Button, Icon, Panel, type IconName } from '@/ui';
import { gaps, readinessChecklist } from './checklist';
import { useTownServices } from './hooks';
import { SpellActions, spellsForChecklist, useSpellAdvice } from './SpellAdvice';
import { townCards, type ServiceSection } from './services';
import { useTownUi } from './townUi';
import styles from './Glance.module.css';

const SECTION_ICON: Record<ServiceSection, IconName> = {
  outfitter: 'chest',
  temple: 'heart',
  treasure: 'gem',
  rest: 'rest',
  retainers: 'users',
};

/**
 * The places in town: each line of the adventure's text, then each service the party can use that no line describes. A
 * card's button opens the page that does its job, and a place that does two jobs has a button for each. A place without a
 * page, such as a guild hall, has no button. The wrapper's `data-town-services` and each button's `data-town-card` and
 * `data-town-use` let `TownStage` return focus here from a page.
 */
export function ServicesPanel() {
  const view = usePlayerView();
  const services = useTownServices();
  const setSection = useTownUi((s) => s.setSection);
  const cards = townCards(view?.town_services ?? [], services);
  if (cards.length === 0) return null;
  return (
    <div data-town-services="">
      <Panel title="Town services">
        <ul className={styles.services}>
          {cards.map((card, index) => (
            // Two lines can share a name, so the list is keyed by position.
            <li key={index} className={styles.service}>
              <span className={styles.serviceIcon}>
                <Icon name={card.section ? SECTION_ICON[card.section] : 'town'} size={20} />
              </span>
              <div className={styles.serviceText}>
                <h3 className={styles.serviceName}>{card.name}</h3>
                {card.offer !== '' && <p className={styles.serviceOffer}>{card.offer}</p>}
              </div>
              {card.uses.length > 0 && (
                <div className={styles.serviceUses}>
                  {card.uses.map((use) => (
                    <Button
                      key={use.section}
                      size="sm"
                      variant="secondary"
                      aria-label={use.name}
                      data-town-card={index}
                      data-town-use={use.section}
                      disabled={use.reason !== null}
                      disabledReason={use.reason}
                      onClick={() => setSection(use.section, card.name, index)}
                    >
                      {use.label}
                    </Button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

/**
 * The "ready for the dungeon?" checklist, with a button that sends you shopping for what is missing, and one for the
 * temple. Pass `spellBanner` where the spells banner shows the same advice above, and the spells line keeps only its title and
 * status, so the advice and its buttons appear once.
 */
export function ChecklistPanel({
  onShop,
  spellBanner = false,
}: {
  onShop?: (search: string) => void;
  spellBanner?: boolean;
}) {
  const party = useParty();
  const services = useTownServices();
  const setSection = useTownUi((s) => s.setSection);
  const setSearch = useTownUi((s) => s.setOutfitterSearch);
  const advice = useSpellAdvice();
  const supplies = usePlayerView()?.supplies ?? null;
  const hunger = useHungerRule();
  const checklist = useMemo(
    () => readinessChecklist(party, spellsForChecklist(advice), { supplies, hunger }),
    [party, advice, supplies, hunger],
  );
  const missing = gaps(checklist).length;
  const baseId = useId();
  const shop = (search: string) => {
    if (onShop) onShop(search);
    else {
      setSearch(search);
      setSection('outfitter', null, null);
    }
  };
  return (
    <Panel title="Ready for the dungeon?" meta={missing === 0 ? 'Ready' : `${missing} to check`}>
      <ul className={styles.checklist}>
        {checklist.map((line) => (
          <li key={line.key} className={styles.check} data-covered={line.covered}>
            <span className={styles.checkMark} aria-hidden="true">
              <Icon name={line.covered ? 'check' : 'minus'} size={14} />
            </span>
            <div className={styles.checkText}>
              <span id={`${baseId}-${line.key}`} className={styles.checkTitle}>
                {line.title}
                {line.status !== '' && (
                  <span className="visually-hidden">
                    {line.status ? `: ${line.status}` : line.covered ? ': carried' : ': missing'}
                  </span>
                )}
              </span>
              {!(spellBanner && line.key === 'spells') && line.detail !== '' && (
                <span className={styles.checkDetail}>{line.detail}</span>
              )}
            </div>
            {line.key === 'spells' && !spellBanner && (
              <div className={styles.checkActions}>
                <SpellActions advice={advice} />
              </div>
            )}
            {line.key === 'health' && services.temple && (
              <Button size="sm" variant="ghost" onClick={() => setSection('temple', null, null)}>
                Temple
              </Button>
            )}
            {!line.covered && line.search !== '' && services.outfitter && (
              <Button
                size="sm"
                variant="ghost"
                // Every row's button says the same, so the row's title describes it.
                aria-describedby={`${baseId}-${line.key}`}
                onClick={() => shop(line.search)}
              >
                Shop
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
