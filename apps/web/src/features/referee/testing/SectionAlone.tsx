import type { ComponentType } from 'react';
import { DetailsProvider } from '../details';
import { EndedGuardProvider } from '../endedGuard';
import { RevealGuardProvider } from '../revealGuard';
import { useRefereeData, type RefereeData } from '../useReferee';

/**
 * One section of the referee panel, inside the providers the panel gives it. The panel keeps the adventure key, the
 * generators, and the notes mounted behind the open tab, which takes most of the time of a test that renders it. A test
 * of what one section does renders the section alone, and a test of the tabs or the panel renders `RefereePanel`.
 */
export function SectionAlone({ section: Section }: { section: ComponentType<{ data: RefereeData }> }) {
  const data = useRefereeData();
  if (data.state === null) throw new Error('The snapshot has no running game for the section to show.');
  return (
    <DetailsProvider>
      <EndedGuardProvider>
        <RevealGuardProvider>
          <Section data={data} />
        </RevealGuardProvider>
      </EndedGuardProvider>
    </DetailsProvider>
  );
}
