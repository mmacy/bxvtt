import { MarkedText, type FindTerms } from '../sections/TextMarks';
import { MatchOwner, useCurrentMatch } from './matches';

/** A line of the referee's interface, such as a name, whose matches the find counts as one text. */
export function OwnedText({ owner, text: value, terms }: { owner: string; text: string; terms: FindTerms }) {
  const current = useCurrentMatch(owner);
  return (
    <MatchOwner id={owner}>
      <MarkedText text={value} highlight={terms} currentMatch={current} />
    </MatchOwner>
  );
}
