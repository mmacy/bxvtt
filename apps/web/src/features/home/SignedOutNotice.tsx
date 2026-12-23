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
      <Banner tone="info" title="This browser is signed out">
        A referee let you rejoin from another browser. Keep playing there.
      </Banner>
    );
  if (notice === null || ended === null) return null;
  return (
    <Banner tone="info" title={ended.title}>
      {notice === 'signed_out'
        ? ended.detail
        : invite
          ? `${ended.detail} Entering a name here joins as someone new.`
          : 'Open your return link.'}
    </Banner>
  );
}
