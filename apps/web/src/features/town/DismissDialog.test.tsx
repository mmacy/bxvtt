import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { DismissDialog, dismissalText } from './DismissDialog';
import { accepted, addRetainer, type RetainerFixture } from './testKit';

const GEAR = 'They keep their own gear, and the party keeps any coins, treasure, and magic items they carry.';

function town(fixture: RetainerFixture = {}): Snapshot {
  const snapshot = fixtureSnapshot('town', 'player');
  addRetainer(snapshot, 'Brenna', fixture);
  return snapshot;
}

function said(fixture: RetainerFixture, fundsCp: number, reputation = 0): string {
  const party = town(fixture).game?.view.party ?? [];
  const retainer = party.at(-1);
  if (retainer === undefined) throw new Error('No retainer.');
  return dismissalText(retainer, { name: 'Brenna', reputation }, fundsCp);
}

describe('what dismissing a retainer does', () => {
  it('says what the party pays and who keeps what', () => {
    expect(said({}, 0)).toBe(`They leave the party for good. ${GEAR}`);
    expect(said({ owed: 300 }, 300)).toBe(
      `The party pays the 3 gp it owes them, and they leave for good. ${GEAR}`,
    );
  });

  it("warns about the employer's reputation while it can still get worse", () => {
    expect(said({ owed: 300 }, 120)).toBe(
      `The party can pay only 1 gp and 2 sp of the 3 gp it owes them, so Brenna's reputation as an employer gets worse. ${GEAR}`,
    );
    expect(said({ owed: 300 }, 0, -1)).toBe(
      `The party can't pay the 3 gp it owes them, so Brenna's reputation as an employer gets worse. ${GEAR}`,
    );
    expect(said({ owed: 300 }, 120, -2)).toBe(
      `The party can pay only 1 gp and 2 sp of the 3 gp it owes them. ${GEAR}`,
    );
  });

  it('pays nothing to someone turned to stone, who keeps everything', () => {
    expect(said({ owed: 300, conditions: ['petrified'] }, 1000)).toBe(
      "They're turned to stone. The party leaves them behind with everything they carry.",
    );
  });
});

describe('DismissDialog', () => {
  it('dismisses the retainer and closes', async () => {
    const snapshot = town({ id: 'character-0005' });
    const onOpenChange = vi.fn();
    const { api, user } = renderWithTable(
      <DismissDialog memberId="character-0005" open onOpenChange={onOpenChange} />,
      { snapshot },
    );
    const { game } = snapshot;
    if (game === null) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(
      accepted(game, [], { party: game.view.party.filter((member) => member.id !== 'character-0005') }),
    );
    const dialog = screen.getByRole('alertdialog', { name: 'Dismiss Ysolde Fenn?' });
    await user.click(within(dialog).getByRole('button', { name: 'Dismiss' }));
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'dismiss_retainer',
      member_id: 'character-0005',
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('closes when the retainer leaves some other way', () => {
    const snapshot = town({ id: 'character-0005' });
    const onOpenChange = vi.fn();
    const { store } = renderWithTable(
      <DismissDialog memberId="character-0005" open onOpenChange={onOpenChange} />,
      { snapshot },
    );
    const { game } = snapshot;
    if (game === null) throw new Error('No game.');
    const without = { party: game.view.party.filter((member) => member.id !== 'character-0005') };
    act(() => store.getState().receiveGame(accepted(game, [], without).game));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
