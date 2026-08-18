import { useNavigation } from '../lib/navigation';
import { useApi } from './hooks';
import { Badge, LoadingState, formatCurrency, humanize } from './ui';
import { LEAD_STATUSES } from '../../shared/types';

type StageLead = {
  id: number;
  reference: string;
  companyName: string;
  assignedToName: string | null;
  priority: string;
  interestLevel: string;
  estimatedValue: number | null;
};

type PipelinePayload = {
  stages: { status: string; leads: StageLead[] }[];
  totals: { open: number; openValue: number | null };
};

export function PipelinePage() {
  const { navigate } = useNavigation();
  const { data, loading } = useApi<PipelinePayload>('/pipeline');

  if (loading || !data) return <LoadingState />;

  const openStages = data.stages.filter((s) => LEAD_STATUSES.indexOf(s.status as never) < LEAD_STATUSES.indexOf('CONVERTED' as never));

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="os-heading text-2xl font-semibold">Sales Pipeline</h1>
          <p className="mt-1 text-sm text-[var(--os-muted)]">
            {data.totals.open} open leads{data.totals.openValue !== null ? ` · ${formatCurrency(data.totals.openValue)} in flight` : ''}
          </p>
        </div>
      </div>

      <div className="os-kanban os-scrollbar">
        {openStages.map((stage) => (
          <div key={stage.status} className="os-kanban-col">
            <div className="flex items-center justify-between px-1">
              <span className="os-mono text-[11px] uppercase tracking-wider text-[var(--os-muted)]">{humanize(stage.status)}</span>
              <span className="os-badge os-badge-neutral">{stage.leads.length}</span>
            </div>
            {stage.leads.map((lead) => (
              <button
                key={lead.id}
                onClick={() => navigate(`/admin/leads/${lead.id}`)}
                className="os-card os-card-pad flex flex-col gap-1.5 text-left"
              >
                <span className="text-[13.5px] font-medium text-[var(--os-ink)]">{lead.companyName}</span>
                <span className="os-mono text-[10px] text-[var(--os-faint)]">{lead.reference}</span>
                <div className="flex items-center justify-between">
                  <Badge value={lead.interestLevel} />
                  {lead.estimatedValue !== undefined ? (
                    <span className="text-xs text-[var(--os-muted)]">{formatCurrency(lead.estimatedValue)}</span>
                  ) : null}
                </div>
                {lead.assignedToName ? <span className="text-[11px] text-[var(--os-faint)]">{lead.assignedToName}</span> : null}
              </button>
            ))}
            {stage.leads.length === 0 ? <p className="px-1 text-xs text-[var(--os-faint)]">Empty</p> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
