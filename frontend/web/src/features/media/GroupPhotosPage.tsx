import { useState } from 'react';
import { Card, Tabs } from '../../components/ui/index.ts';
import { SharedList } from '../chat/SharedMedia.tsx';
import { SectionHeader } from '../groups/GroupHeader.tsx';
import { SharedVideosList } from './SharedVideosList.tsx';
import '../groups/groupPage.css';
import './media.css';

export type GroupMediaTab = 'photos' | 'videos' | 'audio';

const MEDIA_TABS: readonly { id: GroupMediaTab; label: string }[] = [
  { id: 'photos', label: 'Photos' },
  { id: 'videos', label: 'Videos' },
  { id: 'audio', label: 'Audio' },
];

const MEDIA_TITLES: Record<GroupMediaTab, string> = {
  photos: 'Shared photos',
  videos: 'Shared videos',
  audio: 'Shared audio',
};

export interface GroupPhotosPageProps {
  /** The group or personal chat. */
  groupId: string;
  onBack?: () => void;
  /** Optional starting media section (defaults to photos). */
  initialTab?: GroupMediaTab;
}

/** Unified Media page for a group or personal chat: switch between Photos, Videos, and Audio. */
export function GroupPhotosPage({ groupId, onBack, initialTab = 'photos' }: GroupPhotosPageProps) {
  const [tab, setTab] = useState<GroupMediaTab>(initialTab);

  return (
    <div className="cu-group-page">
      <div className="cu-group-main">
        <SectionHeader
          title="Media"
          groupName=""
          onBack={onBack ?? (() => window.history.back())}
        />
        <div className="cu-page-scroll">
          <div className="cu-page-inner">
            <Card title={MEDIA_TITLES[tab]}>
              <div className="cu-shared-top">
                <Tabs
                  items={MEDIA_TABS}
                  value={tab}
                  onChange={setTab}
                  ariaLabel="Media type"
                />
              </div>
              {tab === 'photos' && (
                <SharedList key={`${groupId}:MEDIA`} conversationId={groupId} kind="MEDIA" query="" />
              )}
              {tab === 'videos' && (
                <SharedVideosList key={`${groupId}:VIDEOS`} groupId={groupId} />
              )}
              {tab === 'audio' && (
                <SharedList key={`${groupId}:AUDIO`} conversationId={groupId} kind="AUDIO" query="" />
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
