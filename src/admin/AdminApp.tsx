import './admin.css';
import { useNavigation } from '../lib/navigation';
import { AuthProvider, useAuth } from './auth';
import { AdminShell } from './Shell';
import { LoginPage } from './Login';
import { DashboardPage } from './Dashboard';
import { CompaniesPage } from './Companies';
import { LeadsPage } from './Leads';
import { FollowUpsPage } from './FollowUps';
import { PipelinePage } from './Pipeline';
import { MeetingsPage } from './Meetings';
import { ClientsPage } from './Clients';
import { ProjectsPage, DeliveryBoardPage } from './Projects';
import { HandoffsPage } from './Handoffs';
import { TasksPage } from './Tasks';
import { KnowledgeBasePage } from './Documents';
import { TeamPage } from './Team';
import { AuditPage } from './Audit';
import { SettingsPage } from './Settings';
import { AnalyticsPage } from './Analytics';
import { LoadingState } from './ui';

export function AdminApp() {
  return (
    <AuthProvider>
      <AdminGate />
    </AuthProvider>
  );
}

function AdminGate() {
  const { pathname, navigate } = useNavigation();
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="os flex min-h-screen items-center justify-center">
        <LoadingState label="Loading Aurelis OS…" />
      </div>
    );
  }

  if (!user) {
    if (pathname !== '/admin/login') {
      // Preserve the intended destination isn't necessary here — /admin is the only real landing page.
      queueMicrotask(() => navigate('/admin/login'));
    }
    return <LoginPage />;
  }

  if (pathname === '/admin/login') {
    queueMicrotask(() => navigate('/admin'));
    return null;
  }

  return (
    <AdminShell>
      <AdminRoutes pathname={pathname} />
    </AdminShell>
  );
}

function AdminRoutes({ pathname }: { pathname: string }) {
  if (pathname === '/admin') return <DashboardPage />;
  if (pathname.startsWith('/admin/companies')) return <CompaniesPage />;
  if (pathname.startsWith('/admin/leads')) return <LeadsPage />;
  if (pathname.startsWith('/admin/cold-calls')) return <LeadsPage coldCallMode />;
  if (pathname.startsWith('/admin/follow-ups')) return <FollowUpsPage />;
  if (pathname.startsWith('/admin/pipeline')) return <PipelinePage />;
  if (pathname.startsWith('/admin/meetings')) return <MeetingsPage />;
  if (pathname.startsWith('/admin/clients')) return <ClientsPage />;
  if (pathname.startsWith('/admin/delivery')) return <DeliveryBoardPage />;
  if (pathname.startsWith('/admin/handoffs')) return <HandoffsPage />;
  if (pathname.startsWith('/admin/projects')) return <ProjectsPage />;
  if (pathname.startsWith('/admin/tasks')) return <TasksPage />;
  if (pathname.startsWith('/admin/knowledge')) return <KnowledgeBasePage />;
  if (pathname.startsWith('/admin/team')) return <TeamPage />;
  if (pathname.startsWith('/admin/audit')) return <AuditPage />;
  if (pathname.startsWith('/admin/analytics')) return <AnalyticsPage />;
  if (pathname.startsWith('/admin/settings')) return <SettingsPage />;
  return <NotFound />;
}

function NotFound() {
  return (
    <div className="os-card os-card-pad">
      <p className="os-heading text-lg font-semibold">Page not found</p>
      <p className="mt-1 text-sm text-[var(--os-muted)]">This section doesn't exist, or you don't have access to it.</p>
    </div>
  );
}
