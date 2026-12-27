/** What the wording of one event gives [`describeEvent`][describeEvent], which adds the event's code, type, and visibility. */

import type { EventCategory, EventIcon, EventLine, EventTone } from './types';

export interface Parts {
  text: string;
  category: EventCategory;
  tone: EventTone;
  icon: EventIcon;
  detail?: string | undefined;
  detailLines?: EventLine['detailLines'];
  refereeDetail?: string | undefined;
  importance?: EventLine['importance'];
  ids?: ReadonlyArray<string | null | undefined>;
  amount?: number | undefined;
}
