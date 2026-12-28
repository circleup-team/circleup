import { useContext } from 'react';
import { Avatar, type AvatarProps } from '../../components/ui/index.ts';
import { AuthContext } from '../auth/index.ts';
import { isFlagOn } from '../flags/index.ts';
import { MemberPhotosContext } from './memberPhotos.ts';
import { photoUrlFor } from './profilePhotos.ts';
import { useLoadedPhoto } from './useLoadedPhoto.ts';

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
  const photo = useLoadedPhoto(url);

  return <Avatar {...props} photo={photo} />;
}
