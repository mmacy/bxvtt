import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useRefereePerson } from '@/app';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { RefereePanel } from '../RefereePanel';
import { HILD, MIREL, peopleApi, peopleSnapshot } from '../testing/people';

describe('A request to open a person', () => {
  it('turns to the Act tab, opens the person, moves focus to them, and ends the request', async () => {
    renderWithTable(<RefereePanel />, { snapshot: peopleSnapshot(), api: peopleApi() });
    expect(screen.getByRole('tab', { name: 'Quick actions' })).toHaveAttribute('aria-selected', 'false');
    act(() => useRefereePerson.getState().show(MIREL));
    const item = await screen.findByRole('button', { name: /^Mirel/ });
    expect(item).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Players see')).toBeVisible();
    await waitFor(() => expect(useRefereePerson.getState().request).toBeNull());
    expect(item).toHaveFocus();
  });

  it('opens on a person who was asked for before the panel mounted', async () => {
    const { rerender } = renderWithTable(<p />, { snapshot: peopleSnapshot(), api: peopleApi() });
    act(() => useRefereePerson.getState().show(HILD));
    rerender(<RefereePanel />);
    const item = await screen.findByRole('button', { name: /^Hild/ });
    expect(item).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(item).toHaveFocus());
  });
});

describe('Retainers and companions', () => {
  it('lists them in marching order, each with their loyalty or that they are a companion', async () => {
    const { user } = renderWithTable(<RefereePanel />, { snapshot: peopleSnapshot(), api: peopleApi() });
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    const group = screen.getByRole('region', { name: 'Retainers and companions' });
    const names = [...group.querySelectorAll('h3 > button')].map((button) => button.textContent);
    expect(names.slice(0, 2)).toEqual(['Hild,Loyalty 8', 'Mirel,Companion']);
  });
});
