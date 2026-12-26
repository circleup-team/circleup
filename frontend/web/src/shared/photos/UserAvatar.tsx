import { useContext, useEffect, useState } from 'react';
import { Avatar, type AvatarProps } from '../../components/ui/index.ts';
import { AuthContext } from '../auth/index.ts';
import { isFlagOn } from '../flags/index.ts';
import { MemberPhotosContext } from './memberPhotos.ts';
import { loadPhoto, photoUrlFor } from './profilePhotos.ts';

/**
 * A person's avatar: their photo when they have one, else their initials. The address comes from
 * the signed-in user's profile, or from {@link MemberPhotosContext} for everyone else.
 */
export function UserAvatar(props: Omit<AvatarProps, 'photo'>) {
  const auth = useContext(AuthContext);
  const members = useContext(MemberPhotosContext);
  const viewer = auth?.user;
  const address = viewer?.id === props.id ? viewer.avatarUrl : members.get(props.id);
  const url = auth && isFlagOn('FEATURE_PROFILE_PHOTO') ? photoUrlFor(props.id, address, auth.apiBaseUrl) : null;
  const viewerId = viewer?.id;
  const authorizedFetch = auth?.authorizedFetch;
  const [photo, setPhoto] = useState<{ url: string; src: string } | null>(null);

  useEffect(() => {
    if (!url || !viewerId || !authorizedFetch) return;
    let active = true;
    void loadPhoto(viewerId, url, authorizedFetch).then((src) => {
      if (active && src) setPhoto({ url, src });
    });
    return () => {
      active = false;
    };
  }, [url, viewerId, authorizedFetch]);

  return <Avatar {...props} photo={photo && photo.url === url ? photo.src : undefined} />;
}
