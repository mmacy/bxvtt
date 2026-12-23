import { ActionBarItem, ActionBarMenu, Button } from '@/ui';
import { usePartyAccess, useSetOut, useTellOutcome, useTellReason, useTownServices } from './hooks';
import { REST_ICONS, restActionLabel, useRest, useRestKinds } from './RestAndPrepare';
import { useTownUi } from './townUi';

/** The town's actions in the bar under the stage: resting, and setting out. */
export function TownActions() {
  const access = usePartyAccess('rest');
  const services = useTownServices();
  const kinds = useRestKinds();
  const { rest, pending } = useRest();
  const { allowed, reason } = useSetOut();
  const setLeaveOpen = useTownUi((s) => s.setLeaveOpen);
  const onRestPage = useTownUi((s) => s.section === 'rest');
  const tell = useTellReason();
  const tellOutcome = useTellOutcome();
  const run = async (kind: string) => {
    const result = await rest(kind);
    if (result.ok) tellOutcome(result.outcome);
    // The rest page shows a refusal itself.
    else if (!onRestPage) tell(result.message);
  };
  return (
    <>
      <ActionBarMenu
        label="Rest"
        icon="moon"
        tooltip={null}
        items={kinds.map((kind) => ({
          label: restActionLabel(kind),
          icon: REST_ICONS[kind] ?? 'rest',
          onSelect: () => void run(kind),
        }))}
        disabled={!access.allowed || !services.rest}
        disabledReason={access.explanation || services.reasons.rest}
        loading={pending}
      />
      <ActionBarItem keepLabel>
        <Button
          size="sm"
          variant="secondary"
          icon="footprints"
          shortcut="G"
          disabled={!allowed}
          disabledReason={reason}
          onClick={() => setLeaveOpen(true)}
        >
          Set out
        </Button>
      </ActionBarItem>
    </>
  );
}
