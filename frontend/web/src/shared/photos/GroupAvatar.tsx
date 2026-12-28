import { useContext } from 'react';
import { Avatar, type AvatarProps } from '../../components/ui/index.ts';
import { AuthContext } from '../auth/index.ts';
import { isFlagOn } from '../flags/index.ts';
import { groupPhotoUrlFor } from './profilePhotos.ts';
import { useLoadedPhoto } from './useLoadedPhoto.ts';

export interface GroupAvatarProps extends Omit<AvatarProps, 'photo'> {
  avatarUrl?: string | null;
}

/** A group's avatar: its profile photo when set, else its initials. */
export function GroupAvatar({ avatarUrl, ...props }: GroupAvatarProps) {
  const auth = useContext(AuthContext);
  const url = auth && isFlagOn('FEATURE_PROFILE_PHOTO') ? groupPhotoUrlFor(props.id, avatarUrl, auth.apiBaseUrl) : null;
  const photo = useLoadedPhoto(url);

  return <Avatar {...props} photo={photo} />;
}
