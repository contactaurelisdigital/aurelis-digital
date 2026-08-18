import { useAuth } from './auth';
import { useApi, useLiveNotifications } from './hooks';
import { Card, LoadingState, StatCard, formatCurrency, formatDate } from './ui';
import { useNavigation } from '../lib/navigation';

type Alert = { type: string; severity: 'info' | 'warning' | 'critical'; message: string; href: string };
type ActivityRow = { id: number; type: string; title: string; detail: string | null; occurredAt: string; actorName: string | null };

type DashboardPayload = {
  role: string;
  company?: {
    business: {
      totalLeads: number;
      newLeads: number;
      activeClients: number;
      ongoingProjects: number;
      completedProjects: number;
      pipelineValue: number;
      amountCollected: number;
      amountPending: number;
      followUpsDue: number;
      projectsNearDeadline: number;
      conversionRate: number;
    };
    sales: { newLeads: number; coldCalls: number; meetings: number; proposals: number; conversions: number };
    today: { overdueFollowUps: number; todaysCalls: number; newWebsiteLeads: number; upcomingMeetings: number };
    team: { salesActivity: number; technicalWorkload: number; knowledgeWorkload: number };
    recentActivity: ActivityRow[];
    alerts: Alert[];
  };
  sales?: {
    myLeads: { myLeads: number; newToday: number };
    followUps: { today: number; overdue: number; upcoming: number };
    upcomingMeetings: { count: number };
    pipeline: { status: string; count: number }[];
    performance: Record<string, number>;
    showValue: boolean;
  };
  technical?: {
    activeProjects: number;
    myProjects: number;
    tasksDueToday: number;
    overdueTasks: number;
    averageProgress: number;
    upcomingDeadlines: { id: number; name: string; deadline: string; progress: number }[];
    blockedProjects: { id: number; name: string }[];
    newHandoffs: number;
  };
  knowledge?: {
    clients: number;
    pendingRequirements: number;
    pendingDocuments: number;
    meetingNotesNeeded: number;
    knowledgeBaseSize: number;
    recentlyUpdated: { id: number; name: string; reference: string; updatedAt: string }[];
  };
};

export function DashboardPage() {
  const { user } = useAuth();
  const { navigate } = useNavigation();
  const { data, loading, reload } = useApi<DashboardPayload>('/dashboard');
  useLiveNotifications(reload);

  if (loading || !data) return <LoadingState />;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="os-heading text-2xl font-semibold text-[var(--os-ink)]">
          {greeting()}, {user?.name.split(' ')[0]}.
        </h1>
        <p className="mt-1 text-sm text-[var(--os-muted)]">{questionFor(user?.role)}</p>
      </div>

      {data.company ? <CompanyDashboard data={data.company} navigate={navigate} /> : null}
      {data.sales ? <SalesDashboard data={data.sales} navigate={navigate} /> : null}
      {data.technical ? <TechnicalDashboard data={data.technical} navigate={navigate} /> : null}
      {data.knowledge ? <KnowledgeDashboard data={data.knowledge} navigate={navigate} /> : null}
    </div>
  );
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function questionFor(role: string | undefined) {
  switch (role) {
    case 'CEO':
      return 'What is happening across Aurelis?';
    case 'SALES':
      return 'Who should you contact today?';
    case 'TECHNICAL':
      return 'What needs to be delivered?';
    case 'KNOWLEDGE':
      return 'What information needs to be documented?';
    default:
      return '';
  }
}

const ALERT_TONE: Record<Alert['severity'], string> = {
  critical: 'border-l-[var(--os-bad)]',
  warning: 'border-l-[var(--os-warn)]',
  info: 'border-l-[var(--os-accent)]',
};

function CompanyDashboard({ data, navigate }: { data: NonNullable<DashboardPayload['company']>; navigate: (href: string) => void }) {
  return (
    <>
      <section>
        <SectionLabel>Business</SectionLabel>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard label="Total leads" value={data.business.totalLeads} sub={`${data.business.newLeads} new (30d)`} />
          <StatCard label="Active clients" value={data.business.activeClients} />
          <StatCard label="Ongoing projects" value={data.business.ongoingProjects} />
          <StatCard label="Completed projects" value={data.business.completedProjects} />
        </div>
      </section>

      <section>
        <SectionLabel>Finance</SectionLabel>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard label="Pipeline value" value={formatCurrency(data.business.pipelineValue)} />
          <StatCard label="Amount collected" value={formatCurrency(data.business.amountCollected)} />
          <StatCard label="Amount pending" value={formatCurrency(data.business.amountPending)} />
          <StatCard label="Conversion rate" value={`${data.business.conversionRate}%`} />
        </div>
      </section>

      <section>
        <SectionLabel>Today</SectionLabel>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <button onClick={() => navigate('/admin/follow-ups')} className="text-left">
            <StatCard label="Follow-ups due" value={data.business.followUpsDue} />
          </button>
          <button onClick={() => navigate('/admin/leads?source=WEBSITE')} className="text-left">
            <StatCard label="New website leads" value={data.today.newWebsiteLeads} />
          </button>
          <button onClick={() => navigate('/admin/meetings')} className="text-left">
            <StatCard label="Upcoming meetings" value={data.today.upcomingMeetings} />
          </button>
          <button onClick={() => navigate('/admin/projects')} className="text-left">
            <StatCard label="Projects near deadline" value={data.business.projectsNearDeadline} sub={data.business.projectsNearDeadline > 0 ? 'Needs attention' : undefined} />
          </button>
        </div>
      </section>

      <section>
        <SectionLabel>Team workload</SectionLabel>
        <div className="grid grid-cols-3 gap-4">
          <StatCard label="Sales activity (7d)" value={data.team.salesActivity} />
          <StatCard label="Technical workload" value={data.team.technicalWorkload} />
          <StatCard label="Knowledge workload" value={data.team.knowledgeWorkload} />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Recent activity">
          {data.recentActivity.length === 0 ? (
            <p className="text-sm text-[var(--os-faint)]">Nothing yet — activity will show up here as your team works.</p>
          ) : (
            <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
              {data.recentActivity.map((item) => (
                <div key={item.id} className="py-2.5 text-sm">
                  <p className="text-[var(--os-ink)]">{item.title}</p>
                  <p className="text-xs text-[var(--os-faint)]">{formatDate(item.occurredAt, true)} · {item.actorName ?? 'System'}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Business alerts">
          {data.alerts.length === 0 ? (
            <p className="text-sm text-[var(--os-faint)]">No open alerts — everything is on track.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {data.alerts.map((alert, index) => (
                <button
                  key={index}
                  onClick={() => navigate(alert.href)}
                  className={`rounded-lg border-l-4 bg-[#fafbfc] px-3 py-2 text-left text-sm ${ALERT_TONE[alert.severity]}`}
                >
                  {alert.message}
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

function SalesDashboard({ data, navigate }: { data: NonNullable<DashboardPayload['sales']>; navigate: (href: string) => void }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="My leads" value={data.myLeads.myLeads} sub={`${data.myLeads.newToday} new today`} />
        <button onClick={() => navigate('/admin/follow-ups?tab=today')} className="text-left">
          <StatCard label="Today's follow-ups" value={data.followUps.today} />
        </button>
        <button onClick={() => navigate('/admin/follow-ups?tab=overdue')} className="text-left">
          <StatCard label="Overdue follow-ups" value={data.followUps.overdue} />
        </button>
        <StatCard label="Meetings (7d)" value={data.upcomingMeetings.count} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Sales pipeline">
          {data.pipeline.length === 0 ? (
            <p className="text-sm text-[var(--os-faint)]">No open leads yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {data.pipeline.map((row) => (
                <div key={row.status} className="flex items-center justify-between text-sm">
                  <span className="text-[var(--os-muted)]">{row.status}</span>
                  <span className="os-heading font-semibold">{row.count}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Performance this month">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <Metric label="Calls" value={data.performance.callsThisMonth} />
            <Metric label="Conversations" value={data.performance.conversations} />
            <Metric label="Meetings" value={data.performance.meetingsThisMonth} />
            <Metric label="Proposals" value={data.performance.proposalsThisMonth} />
            <Metric label="Conversions" value={data.performance.conversionsThisMonth} />
            <Metric label="Conversion rate" value={`${data.performance.conversionRate}%`} />
          </div>
        </Card>
      </div>
    </>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <p className="text-xs text-[var(--os-faint)]">{label}</p>
      <p className="os-heading text-lg font-semibold">{value}</p>
    </div>
  );
}

function TechnicalDashboard({ data, navigate }: { data: NonNullable<DashboardPayload['technical']>; navigate: (href: string) => void }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Active projects" value={data.activeProjects} />
        <StatCard label="My projects" value={data.myProjects} />
        <button onClick={() => navigate('/admin/tasks?status=TODO')} className="text-left">
          <StatCard label="Tasks due today" value={data.tasksDueToday} />
        </button>
        <StatCard label="Overdue tasks" value={data.overdueTasks} sub={data.overdueTasks > 0 ? 'Needs attention' : undefined} />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <StatCard label="Average progress" value={`${data.averageProgress}%`} />
        <button onClick={() => navigate('/admin/handoffs')} className="text-left">
          <StatCard label="New handoffs" value={data.newHandoffs} />
        </button>
        <StatCard label="Blocked projects" value={data.blockedProjects.length} sub={data.blockedProjects.length > 0 ? 'Needs attention' : undefined} />
      </div>
      <Card title="Upcoming deadlines">
        {data.upcomingDeadlines.length === 0 ? (
          <p className="text-sm text-[var(--os-faint)]">Nothing due in the next two weeks.</p>
        ) : (
          <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
            {data.upcomingDeadlines.map((project) => (
              <button
                key={project.id}
                onClick={() => navigate(`/admin/projects/${project.id}`)}
                className="flex items-center justify-between py-2.5 text-left text-sm"
              >
                <span className="font-medium">{project.name}</span>
                <span className="text-[var(--os-faint)]">
                  {formatDate(project.deadline)} · {project.progress}%
                </span>
              </button>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

function KnowledgeDashboard({ data, navigate }: { data: NonNullable<DashboardPayload['knowledge']>; navigate: (href: string) => void }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Clients" value={data.clients} />
        <StatCard label="Pending requirements" value={data.pendingRequirements} />
        <StatCard label="Pending documents" value={data.pendingDocuments} />
        <StatCard label="Meeting notes needed" value={data.meetingNotesNeeded} />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <button onClick={() => navigate('/admin/knowledge')} className="text-left">
          <StatCard label="Knowledge base entries" value={data.knowledgeBaseSize} />
        </button>
      </div>
      <Card title="Recently updated projects">
        {data.recentlyUpdated.length === 0 ? (
          <p className="text-sm text-[var(--os-faint)]">Nothing updated recently.</p>
        ) : (
          <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
            {data.recentlyUpdated.map((project) => (
              <button
                key={project.id}
                onClick={() => navigate(`/admin/projects/${project.id}`)}
                className="flex items-center justify-between py-2.5 text-left text-sm"
              >
                <span className="font-medium">{project.name}</span>
                <span className="text-[var(--os-faint)]">{formatDate(project.updatedAt, true)}</span>
              </button>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="os-mono mb-3 text-[11px] uppercase tracking-wider text-[var(--os-faint)]">{children}</p>;
}
