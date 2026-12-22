import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithTable } from '@/app/testing/renderWithTable';
import type { TrackMember, TrackState } from './playback';
import { RangeTrack } from './RangeTrack';

function member(id: string, name: string, patch: Partial<TrackMember> = {}): TrackMember {
  return {
    id,
    name,
    classId: 'fighter',
    hp: 5,
    maxHp: 5,
    advance: 0,
    down: false,
    conditions: [],
    deserting: false,
    ...patch,
  } as TrackMember;
}

function track(...members: TrackMember[]): TrackState {
  return {
    members: Object.fromEntries(members.map((entry) => [entry.id, entry])),
    memberOrder: members.map((entry) => entry.id),
    ranks: [members.filter((entry) => !entry.down).map((entry) => entry.id)],
    rankAdvance: Object.fromEntries(members.map((entry) => [entry.id, entry.advance ?? 0])),
    groups: {},
    groupOrder: [],
  } as unknown as TrackState;
}

const wren = member('character-0001', 'Wren');
const ysolde = member('character-0005', 'Ysolde', { deserting: true, advance: -360 });
const theo = member('character-0002', 'Theo', { down: true, hp: 0 });

describe('the tray of the range track', () => {
  it('calls the people in it deserting during the battle, and deserted after it', () => {
    const { unmount } = renderWithTable(
      <RangeTrack track={track(wren, ysolde)} colors={{}} animate={false} />,
    );
    expect(screen.getByText('Deserting')).toBeInTheDocument();
    expect(screen.getByText("360'")).toBeInTheDocument();
    unmount();
    renderWithTable(<RangeTrack track={track(wren, ysolde)} colors={{}} animate={false} over />);
    expect(screen.getByText('Deserted')).toBeInTheDocument();
  });

  it('is labelled for the fallen when it has both', () => {
    renderWithTable(<RangeTrack track={track(wren, ysolde, theo)} colors={{}} animate={false} />);
    expect(screen.getByText('Fallen')).toBeInTheDocument();
    expect(screen.queryByText('Deserting')).not.toBeInTheDocument();
  });

  it('counts the deserters who don’t fit, and names them for a screen reader', () => {
    const more = ['Wat', 'Hild'].map((name, index) =>
      member(`character-001${index}`, name, { deserting: true, advance: -400 - index * 60 }),
    );
    renderWithTable(<RangeTrack track={track(wren, ysolde, ...more)} colors={{}} animate={false} />);
    expect(screen.getByText('+1')).toBeInTheDocument();
    expect(screen.getByText(/^Hild/)).toBeInTheDocument();
  });

  it('has no tray for a deserter who is still near the party', () => {
    renderWithTable(
      <RangeTrack track={track(wren, { ...ysolde, advance: -30 })} colors={{}} animate={false} />,
    );
    expect(screen.queryByText('Deserting')).not.toBeInTheDocument();
  });
});
