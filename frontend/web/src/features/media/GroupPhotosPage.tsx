import { Card } from '../../components/ui/index.ts';
import { SharedList } from '../chat/SharedMedia.tsx';
import { SectionHeader } from '../groups/GroupHeader.tsx';
import '../groups/groupPage.css';
import './media.css';

export interface GroupPhotosPageProps {
  /** The group or personal chat. */
  groupId: string;
  onBack?: () => void;
}

/** Photos shared in the group or personal chat, separate from photo folders. */
export function GroupPhotosPage({ groupId, onBack }: GroupPhotosPageProps) {
  return (
    <div className="cu-group-page">
      <div className="cu-group-main">
        <SectionHeader
          title="Photos"
          groupName=""
          onBack={onBack ?? (() => window.history.back())}
        />
        <div className="cu-page-scroll">
          <div className="cu-page-inner">
            <Card title="Shared photos">
              <SharedList conversationId={groupId} kind="MEDIA" query="" />
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
