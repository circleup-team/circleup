import { GroupPhotosPage } from './GroupPhotosPage.tsx';
export { filterVideoMessages, SharedVideosList } from './SharedVideosList.tsx';

export interface GroupVideosPageProps {
  /** The group or personal chat. */
  groupId: string;
  onBack?: () => void;
}

/** Direct route wrapper opening the unified Media page on the Videos tab. */
export function GroupVideosPage({ groupId, onBack }: GroupVideosPageProps) {
  return <GroupPhotosPage groupId={groupId} onBack={onBack} initialTab="videos" />;
}
