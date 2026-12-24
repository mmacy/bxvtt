/** The town square's panels: what the town offers, and the ready checklist. */
import { useId, useMemo, useState } from 'react';
import { useHungerRule, useParty, usePlayerView } from '@/app';
import { Button, Icon, Panel, Prose } from '@/ui';
import { gaps, readinessChecklist } from './checklist';
import { ExchangeDialog, useExchangers } from './ExchangeDialog';
import { usePlaceTitle, useTownServices } from './hooks';
import { hasSpellAdvice, useSpellAdvice } from './SpellAdvice';
import { townCards } from './services';
import { useTownUi } from './townUi';
import styles from './Glance.module.css';

/**
 * The places in town, each with the author's name and text and a button for what the party does there. The button opens the
 * place's page, or the exchange dialog at the money changer's. The wrapper's `data-town-services` and each button's
 * `data-town-card` let `TownStage` return focus here from a page.
 */
export function ServicesPanel() {
  const view = usePlayerView();
  const services = useTownServices();
  const exchange = useExchangers();
  const [exchanging, setExchanging] = useState(false);
  const setSection = useTownUi((s) => s.setSection);
  const cards = view === null ? [] : townCards(view);
  if (cards.length === 0) return null;
  return (
    <div data-town-services="">
      <Panel title="Town services">
        <ul className={styles.services}>
          {cards.map((card, index) => {
            const { page } = card;
            const reason = page === null ? exchange.reason : services.reasons[page];
            return (
              // Two places can share a name, so the list is keyed by position.
              <li key={index} className={styles.service}>
                <span className={styles.serviceIcon}>
                  <Icon name={card.icon} size={20} />
                </span>
                <div className={styles.serviceText}>
                  <h3 className={styles.serviceName}>{card.name}</h3>
                  {card.description !== '' && (
                    <Prose className={styles.serviceProse} text={card.description} variant="card" />
                  )}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`${card.verb} at ${card.name}`}
                  data-town-card={index}
                  disabled={reason !== null}
                  disabledReason={reason}
                  onClick={() => {
                    if (page === null) setExchanging(true);
                    else setSection(page, index);
                  }}
                >
                  {card.verb}
                </Button>
              </li>
            );
          })}
        </ul>
      </Panel>
      {exchanging && <ExchangeDialog members={exchange.members} onClose={() => setExchanging(false)} />}
    </div>
  );
}

/**
 * The "ready for the dungeon?" checklist, with a button that sends you shopping for what is missing, and one for the
 * temple. The banner above it has the spells to prepare, so the checklist has no line for them.
 */
export function ChecklistPanel() {
  const party = useParty();
  const services = useTownServices();
  const setSection = useTownUi((s) => s.setSection);
  const setSearch = useTownUi((s) => s.setOutfitterSearch);
  const spells = hasSpellAdvice(useSpellAdvice());
  const view = usePlayerView();
  const supplies = view?.supplies ?? null;
  const temple = usePlaceTitle('temple');
  const hunger = useHungerRule();
  const checklist = useMemo(
    () => readinessChecklist(party, undefined, { supplies, hunger }),
    [party, supplies, hunger],
  );
  const missing = gaps(checklist).length;
  const baseId = useId();
  const shop = (search: string) => {
    setSearch(search);
    setSection('outfitter');
  };
  const meta = missing > 0 ? `${missing} to check` : spells ? undefined : 'Ready';
  return (
    <Panel title="Ready for the dungeon?" meta={meta}>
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
              {line.detail !== '' && <span className={styles.checkDetail}>{line.detail}</span>}
            </div>
            {line.key === 'health' && services.temple && (
              <Button size="sm" variant="ghost" onClick={() => setSection('temple')}>
                {temple}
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
