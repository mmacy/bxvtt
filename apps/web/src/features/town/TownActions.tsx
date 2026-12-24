import { ActionBarItem, ActionBarMenu, Button } from '@/ui';
import { usePartyAccess, useSetOut, useTellOutcome, useTellReason, useTownServices } from './hooks';
import { REST_ICONS, restActionLabel, useRest, useRestKinds } from './RestAndPrepare';
import { useTownUi } from './townUi';

/**
 * Runs a function once the bar's menu has closed. A menu gives focus back to its button as it goes, so a page that opened
 * before that would lose the focus on its heading.
 */
function afterMenu(run: () => void, tries = 0): void {
  requestAnimationFrame(() => {
    if (tries < 60 && document.querySelector('[role="menu"]') !== null) afterMenu(run, tries + 1);
    else setTimeout(run);
  });
}

/** The town's actions in the bar under the stage: resting, the page with each member's spells, and setting out. */
export function TownActions() {
  const access = usePartyAccess('rest');
  const services = useTownServices();
  const kinds = useRestKinds();
  const { rest, pending } = useRest();
  const { allowed, reason } = useSetOut();
  const setLeaveOpen = useTownUi((s) => s.setLeaveOpen);
  const setSection = useTownUi((s) => s.setSection);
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
        items={[
          ...kinds.map((kind) => ({
            label: restActionLabel(kind),
            icon: REST_ICONS[kind] ?? 'rest',
            onSelect: () => void run(kind),
          })),
          // The page's list of members and their spells. No card opens it, and a phone has no `Shift+R`.
          ...(onRestPage
            ? []
            : [
                { type: 'separator' as const },
                {
                  label: 'Spells and gear',
                  icon: 'book' as const,
                  onSelect: () => afterMenu(() => setSection('rest')),
                },
              ]),
        ]}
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
