import { useIdentity } from '@/app';
import { Banner } from '@/ui';

/**
 * Why this browser has no user anymore, when it had one. Without a reason, nothing shows.
 *
 * @param invite - Whether the notice is over the name form of an invite page, where a new name is a way in too.
 */
export function SignedOutNotice({ invite = false }: { invite?: boolean }) {
  const notice = useIdentity((s) => s.notice);
  const ended = useIdentity((s) => s.ended);
  if (notice === 'retired')
    return (
      <Banner tone="info" title="You signed in from another browser">
        A referee approved your rejoin request in another browser, which signed this browser out. Keep playing
        in that browser, or open the table invite link here and choose &quot;I&apos;ve played at this table
        before&quot;.
      </Banner>
    );
  if (notice === null || ended === null) return null;
  return (
    <Banner tone="info" title={ended.title}>
      {ended.detail}
      {invite && notice === 'forgotten' && ' Entering a name here joins as someone new.'}
    </Banner>
  );
}
