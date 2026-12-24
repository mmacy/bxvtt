/** The temple: each healing service with its price, who is treated, and who pays. */
import {
  describeEvents,
  describeRejection,
  formatCoins,
  formatGold,
  healingServiceDescription,
  healingServiceLabel,
} from '@bxvtt/shared/text';
import type { MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import { useId, useState } from 'react';
import {
  canSendCommand,
  toParamMap,
  useParty,
  usePermissionContext,
  usePlayerView,
  useSendCommand,
  useTextContext,
} from '@/app';
import { Badge, Banner, Button, CoinPurse, ConditionChip, EmptyState, HpBar, Panel } from '@/ui';
import { readInventory, readPurse } from './inventory';
import { memberStatus } from './members';
import { bringIntoView, MemberChooser, PlaceHeader } from './parts';
import { usePlaceTitle, useTownServices } from './hooks';
import { useTownUi } from './townUi';
import styles from './Temple.module.css';

const SERVICE_ORDER = [
  'cure_light_wounds',
  'cure_serious_wounds',
  'cure_disease',
  'neutralize_poison',
  'remove_curse',
  'raise_dead',
];

type Rejection = { code: string; params?: Record<string, unknown> };

/** One thing the patient can buy: a service in its first usage, or another usage of it, such as cure paralysis. */
interface ServiceRow {
  key: string;
  service: string;
  /** The usage to send as `spell_mode`, or `null` for the service's first usage. */
  mode: string | null;
  title: string;
  detail: string;
  /** Why the temple would refuse it, or `undefined` when the view doesn't say (a stored view). */
  rejections: readonly Rejection[] | undefined;
}

/**
 * The rows for one patient: one per service, plus one per extra usage directly after its service. The order never
 * changes, so a purchase doesn't move the next button. Every answer comes from the view.
 */
function serviceRows(view: PlayerView | null, memberId: string): ServiceRow[] {
  const prices = view?.town_healing_prices ?? {};
  const known = SERVICE_ORDER.filter((service) => service in prices);
  const others = Object.keys(prices).filter((service) => !SERVICE_ORDER.includes(service));
  const rejections = view?.town_healing_rejections?.[memberId];
  const modeRejections = view?.town_healing_mode_rejections?.[memberId];
  const rows: ServiceRow[] = [];
  for (const service of [...known, ...others]) {
    const label = healingServiceLabel(service);
    rows.push({
      key: service,
      service,
      mode: null,
      title: label,
      detail: healingServiceDescription(service),
      rejections: rejections?.[service],
    });
    const modes = Object.entries(view?.town_healing_mode_names?.[service] ?? {});
    for (const [mode, name] of modes.slice(1)) {
      rows.push({
        key: `${service}:${mode}`,
        service,
        mode,
        title: name,
        detail: `Uses the ${label.toLowerCase()} spell.`,
        rejections: modeRejections?.[service]?.[mode],
      });
    }
  }
  return rows;
}

export function Temple() {
  const view = usePlayerView();
  const title = usePlaceTitle('temple');
  const party = useParty();
  const permissionContext = usePermissionContext();
  const ctx = useTextContext();
  const { send, pending } = useSendCommand();
  const [patientId, setPatientId] = useState<string | null>(null);
  const setSection = useTownUi((s) => s.setSection);
  const services = useTownServices();
  const fundsId = useId();
  const [outcome, setOutcome] = useState<{
    tone: 'success' | 'warning';
    title: string;
    lines?: string[];
  } | null>(null);

  const prices = view?.town_healing_prices ?? {};
  const canAct = (member: MemberView) => canSendCommand(permissionContext, 'purchase_healing', member.id);
  // The view says whom the temple can treat, and nothing says who needs it most. So each visit opens on the first member in
  // marching order whom the temple can treat.
  const canTreat = (member: MemberView) =>
    serviceRows(view, member.id).some((row) => row.rejections?.length === 0);
  const patient =
    party.find((member) => member.id === patientId) ??
    party.find((member) => canAct(member).allowed && canTreat(member)) ??
    party.find((member) => canAct(member).allowed) ??
    party[0] ??
    null;
  const funds = view?.town_healing_funds_gp ?? null;

  if (patient === null) return <EmptyState icon="heart" title="No party members to treat" />;
  const permission = canAct(patient);
  const status = memberStatus(patient);

  const buy = async (row: ServiceRow) => {
    setOutcome(null);
    setPatientId(patient.id);
    const command: { command_type: string } & Record<string, unknown> = {
      command_type: 'purchase_healing',
      character_id: patient.id,
      service: row.service,
    };
    if (row.mode !== null) command.spell_mode = row.mode;
    else {
      const level = view?.town_healing_caster_levels?.[patient.id]?.[row.service];
      if (level !== undefined) command.caster_level = level;
    }
    const result = await send(command, { display: 'inline' });
    if (result.status === 'accepted') {
      const lines = describeEvents(result.result.events, ctx, {
        messages: result.result.messages,
        only: 'player',
      }).map((line) => line.text);
      setOutcome({
        tone: 'success',
        title: `${row.title} for ${patient.name}`,
        lines: lines.length > 0 ? lines : ['Service complete.'],
      });
    } else if (result.status === 'conflict') {
      if (result.message !== null) setOutcome({ tone: 'warning', title: result.message });
    } else {
      setOutcome({
        tone: 'warning',
        title: `Couldn't treat ${patient.name}`,
        lines: [result.message],
      });
    }
  };

  const rows = serviceRows(view, patient.id);
  // A way to raise the coin, beside the first service that only the coin keeps from the patient.
  const mayNeedCoin =
    permission.allowed &&
    services.treasure &&
    party.some(
      (member) =>
        readInventory(member).valuables.length > 0 &&
        canSendCommand(permissionContext, 'sell_treasure', member.id).allowed,
    );
  const tooDear = (row: ServiceRow) =>
    (row.rejections ?? []).length === 0 && funds !== null && (prices[row.service] ?? 0) > funds;
  const sellBeside = mayNeedCoin ? rows.find(tooDear)?.key : undefined;

  return (
    <div className={styles.temple}>
      <PlaceHeader icon="heart" title={title} />
      <div className={styles.patients}>
        <span className={styles.label}>Patient</span>
        <MemberChooser
          label="Patient"
          members={party}
          value={patient.id}
          onChange={setPatientId}
          meta={(member) => {
            const s = memberStatus(member);
            if (s.dead) return 'Dead';
            return `${member.current_hp} of ${member.max_hp} hp${s.afflictions.length > 0 ? `, ${s.afflictions.join(', ').toLowerCase()}` : ''}`;
          }}
          description={(member) => {
            const s = memberStatus(member);
            if (s.dead) return 'dead';
            const state = s.afflictions.length > 0 ? ', afflicted' : s.hurt ? ', hurt' : '';
            return `${member.current_hp} of ${member.max_hp} hp${s.afflictions.length > 0 ? `, ${s.afflictions.join(', ').toLowerCase()}` : ''}${state}`;
          }}
          badge={(member) =>
            memberStatus(member).dead ? null : memberStatus(member).afflictions.length > 0 ? (
              <Badge tone="warning">Afflicted</Badge>
            ) : memberStatus(member).hurt ? (
              <Badge tone="warning">Hurt</Badge>
            ) : null
          }
        />
      </div>

      {outcome !== null && (
        <div ref={bringIntoView}>
          <Banner tone={outcome.tone} title={outcome.title} onDismiss={() => setOutcome(null)}>
            {outcome.lines?.map((line) => (
              <span key={line} className={styles.line}>
                {line}
              </span>
            ))}
          </Banner>
        </div>
      )}

      <div className={styles.grid}>
        <Panel title="Services" meta={`For ${patient.name}`}>
          {funds !== null && Object.values(prices).some((price) => price > 0) && (
            <p id={fundsId} className={styles.funds}>{`The party can pay ${formatGold(funds)}.`}</p>
          )}
          <ul className={styles.services}>
            {rows.map((row) => {
              const price = prices[row.service] ?? 0;
              const rejection = row.rejections?.[0];
              const reason = !permission.allowed
                ? permission.reason
                : rejection !== undefined
                  ? describeRejection({ code: rejection.code, params: toParamMap(rejection.params) }, ctx)
                  : null;
              const beyond = reason === null && tooDear(row);
              return (
                <li key={row.key} className={styles.service}>
                  <div className={styles.serviceText}>
                    <h3 className={styles.serviceName}>{row.title}</h3>
                    {row.detail !== '' && <p className={styles.serviceDetail}>{row.detail}</p>}
                  </div>
                  <span className={styles.price}>{price === 0 ? 'Free' : formatGold(price)}</span>
                  <Button
                    variant="secondary"
                    icon="heart"
                    loading={pending}
                    disabled={reason !== null || beyond}
                    disabledReason={reason ?? undefined}
                    disabledBy={beyond ? fundsId : undefined}
                    aria-label={`Buy ${row.title.toLowerCase()} for ${patient.name}`}
                    onClick={() => void buy(row)}
                  >
                    Buy
                  </Button>
                  {row.key === sellBeside && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="gem"
                      className={styles.sell}
                      onClick={() => setSection('treasure')}
                    >
                      Sell treasure
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>

        <div className={styles.side}>
          <Panel title={patient.name}>
            <div className={styles.patient}>
              {status.dead ? (
                <div className={styles.deadNote}>
                  <Badge tone="danger">Dead</Badge>
                </div>
              ) : (
                <HpBar
                  current={patient.current_hp}
                  max={patient.max_hp}
                  showValue
                  label={`${patient.name}'s hit points`}
                />
              )}
              {status.afflictions.length > 0 && (
                <div className={styles.chips}>
                  {status.afflictions.map((label) => (
                    <ConditionChip key={label} label={label} tone="harm" />
                  ))}
                </div>
              )}
              <div className={styles.purseRow}>
                <span className={styles.label}>{`${patient.name} carries`}</span>
                <CoinPurse coins={readPurse(patient)} />
              </div>
            </div>
          </Panel>
          <Panel title="Who pays">
            <p className={styles.pays}>The whole party shares the fees.</p>
            <ul className={styles.purses}>
              {party.map((member) => (
                <li key={member.id} className={styles.purseLine}>
                  <span>{member.name}</span>
                  <span className={styles.gold}>{formatCoins(readPurse(member))}</span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}
