import { useApi } from './hooks';
import { Card, LoadingState, StatCard, formatCurrency } from './ui';

type AnalyticsPayload = { scope: string; data: Record<string, unknown> };

export function AnalyticsPage() {
  const { data, loading } = useApi<AnalyticsPayload>('/analytics');
  if (loading || !data) return <LoadingState />;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="os-heading text-2xl font-semibold">Analytics</h1>
        <p className="mt-1 text-sm text-[var(--os-muted)]">Scoped to what your role is meant to see.</p>
      </div>
      {data.scope === 'company' ? <CompanyAnalytics data={data.data as never} /> : null}
      {data.scope === 'sales' ? <SalesAnalytics data={data.data as never} /> : null}
      {data.scope === 'technical' ? <TechnicalAnalytics data={data.data as never} /> : null}
      {data.scope === 'knowledge' ? <KnowledgeAnalytics data={data.data as never} /> : null}
    </div>
  );
}

function CompanyAnalytics({
  data,
}: {
  data: {
    leadSource: { source: string; count: number }[];
    funnel: { status: string; count: number }[];
    revenue: { total: number };
    pipelineValue: { total: number };
    delays: { count: number };
    activeClients: { count: number };
  };
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Revenue (12mo)" value={formatCurrency(data.revenue.total)} />
        <StatCard label="Open pipeline value" value={formatCurrency(data.pipelineValue.total)} />
        <StatCard label="Delayed projects" value={data.delays.count} />
        <StatCard label="Active clients" value={data.activeClients.count} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Leads by source">
          <BarList items={data.leadSource.map((r) => ({ label: r.source, value: r.count }))} />
        </Card>
        <Card title="Pipeline funnel">
          <BarList items={data.funnel.map((r) => ({ label: r.status, value: r.count }))} />
        </Card>
      </div>
    </>
  );
}

function SalesAnalytics({
  data,
}: {
  data: {
    outcomes: { outcome: string; count: number }[];
    meetings: { count: number };
    proposals: { count: number };
    conversion: { total: number; won: number; rate: number };
  };
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Meetings booked" value={data.meetings.count} />
        <StatCard label="Proposals sent" value={data.proposals.count} />
        <StatCard label="Leads won" value={data.conversion.won} />
        <StatCard label="Conversion rate" value={`${data.conversion.rate}%`} />
      </div>
      <Card title="Call outcomes">
        <BarList items={data.outcomes.map((r) => ({ label: r.outcome, value: r.count }))} />
      </Card>
    </>
  );
}

function TechnicalAnalytics({
  data,
}: {
  data: {
    activeProjects: { count: number };
    overdueTasks: { count: number };
    workload: { status: string; count: number }[];
    progress: { reference: string; name: string; progress: number }[];
  };
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Active projects" value={data.activeProjects.count} />
        <StatCard label="Overdue tasks" value={data.overdueTasks.count} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Workload by status">
          <BarList items={data.workload.map((r) => ({ label: r.status, value: r.count }))} />
        </Card>
        <Card title="Lowest progress projects">
          <div className="flex flex-col gap-2 text-sm">
            {data.progress.map((p) => (
              <div key={p.reference} className="flex items-center justify-between">
                <span>{p.name}</span>
                <span className="text-[var(--os-muted)]">{p.progress}%</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}

function KnowledgeAnalytics({ data }: { data: { byCategory: { category: string; count: number }[]; pendingRequirements: { count: number } } }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Pending requirements" value={data.pendingRequirements.count} />
      </div>
      <Card title="Documents by category">
        <BarList items={data.byCategory.map((r) => ({ label: r.category, value: r.count }))} />
      </Card>
    </>
  );
}

function BarList({ items }: { items: { label: string; value: number }[] }) {
  if (items.length === 0) return <p className="text-sm text-[var(--os-faint)]">No data yet.</p>;
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <div className="flex flex-col gap-2.5">
      {items.map((item) => (
        <div key={item.label}>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-[var(--os-muted)]">{item.label}</span>
            <span className="font-medium text-[var(--os-ink)]">{item.value}</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--os-border)]">
            <div className="h-full rounded-full bg-[var(--os-navy)]" style={{ width: `${(item.value / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
