import { useMemo, useState } from 'react';
import { Badge, Button, Card } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createAdminClient } from './adminClient.ts';
import { AdminGroupsSection } from './AdminGroupsSection.tsx';
import { AdminReportsSection } from './AdminReportsSection.tsx';
import { AdminRulesSection } from './AdminRulesSection.tsx';
import type { AdminSectionId } from './types.ts';
import './admin.css';

export interface AdminPortalPageProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

const ADMIN_NAV_ITEMS: readonly { id: AdminSectionId; label: string; path: string }[] = [
  { id: 'groups', label: 'Groups', path: '/admin/groups' },
  { id: 'reports', label: 'Reports Queue', path: '/admin/reports' },
  { id: 'rules', label: 'Group Rules', path: '/admin/rules' },
];

function resolveSectionFromPath(currentPath: string): AdminSectionId {
  if (currentPath.startsWith('/admin/reports')) {
    return 'reports';
  }
  if (currentPath.startsWith('/admin/rules')) {
    return 'rules';
  }
  return 'groups';
}

export function AdminPortalPage({ currentPath, onNavigate }: AdminPortalPageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const client = useMemo(
    () => createAdminClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const [selectedReportGroupId, setSelectedReportGroupId] = useState('');

  const activeSection = resolveSectionFromPath(currentPath);

  function handleSelectSection(item: (typeof ADMIN_NAV_ITEMS)[number]) {
    if (item.id !== 'reports') {
      setSelectedReportGroupId('');
    }
    onNavigate(item.path);
  }

  return (
    <div className="cu-admin-shell">
      <Card
        title="Administration Console"
        subtitle={`Signed in as ${user?.name ?? 'Administrator'} (${user?.region ?? 'GLOBAL'})`}
        actions={
          <div className="cu-admin-actions">
            <Badge tone="warning">ADMIN</Badge>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('/groups')}>
              Back to Workspace
            </Button>
          </div>
        }
      >
        <span style={{ fontSize: '0.88rem', color: 'var(--text)' }}>
          Manage platform groups, moderate user reports, and configure scoped rule overrides.
        </span>
      </Card>

      <div className="cu-admin-layout">
        <aside className="cu-admin-sidebar" aria-label="Admin sections">
          <h2 className="cu-admin-sidebar-heading">Admin Sections</h2>
          <nav className="cu-admin-nav">
            {ADMIN_NAV_ITEMS.map((item) => {
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={['cu-admin-nav-btn', active ? 'cu-admin-nav-btn-active' : '']
                    .filter(Boolean)
                    .join(' ')}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => handleSelectSection(item)}
                >
                  <span>{item.label}</span>
                  {active && <Badge tone="accent">Active</Badge>}
                </button>
              );
            })}
          </nav>
        </aside>

        <div>
          {activeSection === 'groups' && (
            <AdminGroupsSection
              client={client}
              onViewGroupReports={(groupId) => {
                setSelectedReportGroupId(groupId);
                onNavigate('/admin/reports');
              }}
            />
          )}

          {activeSection === 'reports' && (
            <AdminReportsSection
              key={selectedReportGroupId || 'all'}
              client={client}
              initialGroupId={selectedReportGroupId}
            />
          )}

          {activeSection === 'rules' && <AdminRulesSection client={client} />}
        </div>
      </div>
    </div>
  );
}
