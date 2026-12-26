import { useMemo, useState } from 'react';
import { Badge, BrandLogo, Button, Card } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createAdminClient } from './adminClient.ts';
import { AdminActiveCallsSection } from './AdminActiveCallsSection.tsx';
import { AdminCallRulesSection } from './AdminCallRulesSection.tsx';
import { AdminChatRulesSection } from './AdminChatRulesSection.tsx';
import { AdminEventRulesSection } from './AdminEventRulesSection.tsx';
import { AdminExpenseRulesSection } from './AdminExpenseRulesSection.tsx';
import { AdminMediaRulesSection } from './AdminMediaRulesSection.tsx';
import { AdminPaymentRulesSection } from './AdminPaymentRulesSection.tsx';
import { AdminGroupsSection } from './AdminGroupsSection.tsx';
import { AdminReportsSection } from './AdminReportsSection.tsx';
import { AdminRulesSection } from './AdminRulesSection.tsx';
import { ADMIN_NAV_ITEMS, resolveSectionFromPath } from './adminNav.ts';
import { AdminUsersSection } from './AdminUsersSection.tsx';
import { AdminServiceRulesSection } from './AdminServiceRulesSection.tsx';
import { createAccountAdmin } from './accountAdmin.ts';
import { createPaymentsClient } from '../payments/paymentsClient.ts';
import './admin.css';

export interface AdminPortalPageProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

export function AdminPortalPage({ currentPath, onNavigate }: AdminPortalPageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const client = useMemo(
    () => createAdminClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const [selectedReportGroupId, setSelectedReportGroupId] = useState('');

  const accounts = useMemo(() => createAccountAdmin(authorizedFetch), [authorizedFetch]);
  const payments = useMemo(
    () => createPaymentsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const activeSection = resolveSectionFromPath(currentPath);

  function handleSelectSection(item: (typeof ADMIN_NAV_ITEMS)[number]) {
    if (item.id !== 'reports') {
      setSelectedReportGroupId('');
    }
    onNavigate(item.path);
  }

  return (
    <div className="cu-admin-shell">
      <BrandLogo size={40} withName className="cu-admin-brand" />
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
          Manage users and groups, moderate reports, configure service rules and watch live calls.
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
          {activeSection === 'users' && user && <AdminUsersSection client={accounts} selfId={user.id} />}
          {activeSection === 'auth-rules' && <AdminServiceRulesSection key="auth" {...accounts.auth} />}
          {activeSection === 'location-rules' && <AdminServiceRulesSection key="location" {...accounts.location} />}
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

          {activeSection === 'call-rules' && <AdminCallRulesSection client={client} />}

          {activeSection === 'chat-rules' && <AdminChatRulesSection client={client} />}

          {activeSection === 'event-rules' && <AdminEventRulesSection client={client} />}
          {activeSection === 'expense-rules' && <AdminExpenseRulesSection client={client} />}
          {activeSection === 'payment-rules' && <AdminPaymentRulesSection client={payments} />}
          {activeSection === 'media-rules' && <AdminMediaRulesSection client={client} />}

          {activeSection === 'calls' && <AdminActiveCallsSection client={client} />}
        </div>
      </div>
    </div>
  );
}
