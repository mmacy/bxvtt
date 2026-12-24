import { ActionBarItem, Button } from '@/ui';
import { formatShortcut } from '@/app';
import { useRestUi } from '@/features/rest';
import { usePartyAccess, useSetOut, useTownServices } from './hooks';
import { useTownUi } from './townUi';

/** The town's actions in the bar under the stage: resting, whose button opens the rest card, and setting out. */
export function TownActions() {
  const access = usePartyAccess('rest');
  const services = useTownServices();
  const { allowed, reason } = useSetOut();
  const setLeaveOpen = useTownUi((s) => s.setLeaveOpen);
  const show = useRestUi((s) => s.show);
  return (
    <>
      <ActionBarItem keepLabel>
        <Button
          size="sm"
          variant="secondary"
          icon="moon"
          shortcut={formatShortcut('shift+r')}
          data-rest-open=""
          disabled={!access.allowed || !services.rest}
          disabledReason={access.explanation || services.reasons.rest}
          onClick={() => show('rest')}
        >
          Rest
        </Button>
      </ActionBarItem>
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
