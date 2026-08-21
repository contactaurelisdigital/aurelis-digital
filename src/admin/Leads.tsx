import { useMemo, useState, type FormEvent } from 'react';
import { useNavigation } from '../lib/navigation';
import { useApi } from './hooks';
import { api, ApiError } from './api';
import { useAuth } from './auth';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  LoadingState,
  Modal,
  PillTabs,
  Select,
  TextArea,
  TextInput,
  formatCurrency,
  formatDate,
  humanize,
} from './ui';
import { apiUrl } from './config';
import {
  CALL_OUTCOMES,
  INTEREST_LEVELS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  NEXT_ACTIONS,
  PRIORITIES,
  type LeadStatus,
} from '../../shared/types';

type LeadListItem = {
  id: number;
  reference: string;
  status: LeadStatus;
  source: string;
  service: string | null;
  estimatedValue: number | null;
  priority: string;
  interestLevel: string;
  companyName: string;
  assignedToName: string | null;
  nextFollowUpAt: string | null;
  updatedAt: string;
};

/** Cold Calls is the same lead list, scoped to source = COLD_CALL, with its own creation defaults. */
export function LeadsPage({ coldCallMode = false }: { coldCallMode?: boolean }) {
  const { pathname, navigate } = useNavigation();
  const detailMatch = pathname.match(/^\/admin\/(?:leads|cold-calls)\/(\d+)$/);

  if (detailMatch) {
    return <LeadDetailPage id={Number(detailMatch[1])} onBack={() => navigate(coldCallMode ? '/admin/cold-calls' : '/admin/leads')} />;
  }
  return <LeadsListPage coldCallMode={coldCallMode} />;
}

function LeadsListPage({ coldCallMode }: { coldCallMode: boolean }) {
  const { navigate } = useNavigation();
  const [statusFilter, setStatusFilter] = useState<string>('OPEN');
  const [createOpen, setCreateOpen] = useState(false);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (coldCallMode) params.set('source', 'COLD_CALL');
    if (statusFilter === 'OPEN') params.set('status', LEAD_STATUSES.filter((s) => s !== 'CONVERTED' && s !== 'LOST').join(','));
    else if (statusFilter !== 'ALL') params.set('status', statusFilter);
    return params.toString();
  }, [coldCallMode, statusFilter]);

  const { data, loading, reload } = useApi<{ leads: LeadListItem[] }>(`/leads?${query}`, [query]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="os-heading text-2xl font-semibold">{coldCallMode ? 'Cold Calls' : 'Leads'}</h1>
          <p className="mt-1 text-sm text-[var(--os-muted)]">
            {coldCallMode ? 'Outreach you initiated — manage cadence and call documentation.' : 'Every lead across every source, scoped to what you can see.'}
          </p>
        </div>
        <div className="flex gap-2">
          <a href={apiUrl('/leads/export.csv')} className="os-btn os-btn-secondary">Export CSV</a>
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            {coldCallMode ? '+ New cold-call lead' : '+ New lead'}
          </Button>
        </div>
      </div>

      <PillTabs
        value={statusFilter}
        onChange={setStatusFilter}
        options={[
          { value: 'OPEN', label: 'Open' },
          { value: 'CONVERTED', label: 'Converted' },
          { value: 'LOST', label: 'Lost' },
          { value: 'ALL', label: 'All' },
        ]}
      />

      <Card>
        {loading ? (
          <LoadingState />
        ) : !data || data.leads.length === 0 ? (
          <EmptyState>No leads match this view yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto os-scrollbar">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Reference</th>
                  <th>Status</th>
                  <th>Source</th>
                  <th>Priority</th>
                  <th>Interest</th>
                  <th>Value</th>
                  <th>Owner</th>
                  <th>Next follow-up</th>
                </tr>
              </thead>
              <tbody>
                {data.leads.map((lead) => (
                  <tr
                    key={lead.id}
                    className="is-clickable"
                    onClick={() => navigate(`/admin/${coldCallMode ? 'cold-calls' : 'leads'}/${lead.id}`)}
                  >
                    <td className="font-medium text-[var(--os-ink)]">{lead.companyName}</td>
                    <td className="os-mono text-[var(--os-faint)]">{lead.reference}</td>
                    <td><Badge value={lead.status} /></td>
                    <td>{humanize(lead.source)}</td>
                    <td><Badge value={lead.priority} /></td>
                    <td><Badge value={lead.interestLevel} /></td>
                    <td>{formatCurrency(lead.estimatedValue)}</td>
                    <td>{lead.assignedToName ?? '—'}</td>
                    <td>{lead.nextFollowUpAt ? formatDate(lead.nextFollowUpAt) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {createOpen ? (
        <CreateLeadModal
          coldCallMode={coldCallMode}
          onClose={() => setCreateOpen(false)}
          onCreated={(id) => {
            setCreateOpen(false);
            reload();
            navigate(`/admin/${coldCallMode ? 'cold-calls' : 'leads'}/${id}`);
          }}
        />
      ) : null}
    </div>
  );
}

function CreateLeadModal({ coldCallMode, onClose, onCreated }: { coldCallMode: boolean; onClose: () => void; onCreated: (id: number) => void }) {
  const [form, setForm] = useState({
    companyName: '',
    industry: '',
    location: '',
    contactName: '',
    contactPhone: '',
    contactEmail: '',
    source: coldCallMode ? 'COLD_CALL' : 'REFERRAL',
    service: '',
    estimatedValue: '',
    priority: 'MEDIUM',
    notes: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const set = (field: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [field]: event.target.value }));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setErrors({});
    try {
      const result = await api.post<{ lead: { id: number } }>('/leads', {
        ...form,
        estimatedValue: form.estimatedValue ? Number(form.estimatedValue) : undefined,
      });
      onCreated(result.lead.id);
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.details ?? { _: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title={coldCallMode ? 'New cold-call lead' : 'New lead'} onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name" error={errors.companyName}>
            <TextInput required value={form.companyName} onChange={set('companyName')} />
          </Field>
          <Field label="Industry">
            <TextInput value={form.industry} onChange={set('industry')} />
          </Field>
          <Field label="Location">
            <TextInput value={form.location} onChange={set('location')} />
          </Field>
          <Field label="Source" error={errors.source}>
            <Select value={form.source} onChange={set('source')}>
              {LEAD_SOURCES.map((source) => (
                <option key={source} value={source}>
                  {humanize(source)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Contact name">
            <TextInput value={form.contactName} onChange={set('contactName')} />
          </Field>
          <Field label="Contact phone">
            <TextInput value={form.contactPhone} onChange={set('contactPhone')} />
          </Field>
          <Field label="Contact email" error={errors.contactEmail}>
            <TextInput type="email" value={form.contactEmail} onChange={set('contactEmail')} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Service">
            <TextInput value={form.service} onChange={set('service')} placeholder="Premium Website" />
          </Field>
          <Field label="Estimated value (₹)">
            <TextInput type="number" min={0} value={form.estimatedValue} onChange={set('estimatedValue')} />
          </Field>
          <Field label="Priority">
            <Select value={form.priority} onChange={set('priority')}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {humanize(p)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Notes">
          <TextArea value={form.notes} onChange={set('notes')} />
        </Field>
        {errors._ ? <p className="os-error">{errors._}</p> : null}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Creating…' : 'Create lead'}</Button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ *
 * Lead detail                                                         *
 * ------------------------------------------------------------------ */

type LeadDetail = {
  id: number;
  reference: string;
  status: LeadStatus;
  source: string;
  service: string | null;
  budget: number | null;
  estimatedValue: number | null;
  priority: string;
  interestLevel: string;
  callCount: number;
  sequenceDone: number;
  notes: string | null;
  lostReason: string | null;
  convertedClientId: number | null;
  companyId: number;
  companyName: string;
  industry: string | null;
  location: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  assignedTo: number | null;
  assignedToName: string | null;
  strategyCode: string | null;
  strategyName: string | null;
};

type CallRow = {
  id: number;
  callNumber: number;
  outcome: string;
  interest: string;
  notes: string | null;
  nextAction: string;
  calledAt: string;
  calledByName: string | null;
};

type FollowUpRow = {
  id: number;
  action: string;
  callNumber: number | null;
  scheduledFor: string;
  status: string;
  autoGenerated: number;
  notes: string | null;
};

type TimelineRow = { id: number; type: string; title: string; detail: string | null; occurredAt: string; actorName: string | null };

function LeadDetailPage({ id, onBack }: { id: number; onBack: () => void }) {
  const { navigate } = useNavigation();
  const { data, loading, reload } = useApi<{
    lead: LeadDetail;
    calls: CallRow[];
    followUps: FollowUpRow[];
    timeline: TimelineRow[];
  }>(`/leads/${id}`, [id]);
  const [callModalOpen, setCallModalOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);

  if (loading || !data) return <LoadingState />;
  const { lead } = data;
  const pendingFollowUp = data.followUps.find((f) => f.status === 'PENDING');

  const changeStatus = async (status: LeadStatus) => {
    const result = await api.post<{ offerConversion?: boolean }>(`/leads/${id}/status`, { status });
    await reload();
    if (result.offerConversion) setConvertOpen(true);
  };

  return (
    <div className="flex flex-col gap-6">
      <button onClick={onBack} className="os-mono w-fit text-[11px] uppercase tracking-wider text-[var(--os-faint)] hover:text-[var(--os-ink)]">
        ← Back
      </button>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="os-heading text-2xl font-semibold">{lead.companyName}</h1>
            <Badge value={lead.status} />
          </div>
          <p className="os-mono mt-1 text-xs text-[var(--os-faint)]">{lead.reference} · {humanize(lead.source)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {lead.convertedClientId ? (
            <Button variant="secondary" onClick={() => navigate(`/admin/clients/${lead.convertedClientId}`)}>View client</Button>
          ) : lead.status === 'CONVERTED' ? (
            <Button variant="primary" onClick={() => setConvertOpen(true)}>Convert to client</Button>
          ) : null}
          {!['CONVERTED', 'LOST'].includes(lead.status) ? (
            <Button variant="primary" onClick={() => setCallModalOpen(true)}>Log a call</Button>
          ) : null}
          <StatusMenu current={lead.status} onChange={changeStatus} />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card title="Contact">
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              <Detail label="Contact" value={lead.contactName} />
              <Detail label="Phone" value={lead.contactPhone} />
              <Detail label="Email" value={lead.contactEmail} />
              <Detail label="Location" value={lead.location} />
              <Detail label="Industry" value={lead.industry} />
              <Detail label="Service" value={lead.service} />
              <Detail label="Estimated value" value={formatCurrency(lead.estimatedValue)} />
              <Detail label="Owner" value={lead.assignedToName} />
            </dl>
            {lead.notes ? <p className="mt-4 rounded-lg bg-[#fafbfc] p-3 text-sm text-[var(--os-muted)]">{lead.notes}</p> : null}
          </Card>

          <Card title="Call history">
            {data.calls.length === 0 ? (
              <EmptyState>No calls logged yet.</EmptyState>
            ) : (
              <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
                {data.calls.map((call) => (
                  <div key={call.id} className="py-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">Call #{call.callNumber} — {humanize(call.outcome)}</span>
                      <span className="text-xs text-[var(--os-faint)]">{formatDate(call.calledAt, true)}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <Badge value={call.interest} />
                      <span className="text-xs text-[var(--os-faint)]">{call.calledByName}</span>
                    </div>
                    {call.notes ? <p className="mt-1.5 text-sm text-[var(--os-muted)]">{call.notes}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Timeline">
            {data.timeline.length === 0 ? (
              <EmptyState>Nothing recorded yet.</EmptyState>
            ) : (
              <div>
                {data.timeline.map((item) => (
                  <div key={item.id} className="os-timeline-item">
                    <p className="text-xs text-[var(--os-faint)]">{formatDate(item.occurredAt, true)} · {item.actorName ?? 'System'}</p>
                    <p className="text-sm font-medium text-[var(--os-ink)]">{item.title}</p>
                    {item.detail ? <p className="mt-0.5 text-sm text-[var(--os-muted)]">{item.detail}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card title="Follow-ups">
            {data.followUps.length === 0 ? (
              <EmptyState>No follow-ups scheduled.</EmptyState>
            ) : (
              <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
                {data.followUps.map((followUp) => (
                  <div key={followUp.id} className="py-2.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{followUp.action === 'CALL' ? `Call #${followUp.callNumber}` : humanize(followUp.action)}</span>
                      <Badge value={followUp.status} />
                    </div>
                    <p className="mt-0.5 text-xs text-[var(--os-faint)]">
                      {formatDate(followUp.scheduledFor, true)}
                      {!followUp.autoGenerated ? ' · manually set' : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Cadence">
            <Detail label="Strategy" value={lead.strategyName} />
            <div className="mt-3">
              <Detail label="Calls made" value={String(lead.callCount)} />
            </div>
            <div className="mt-3">
              <Detail label="Sequence" value={lead.sequenceDone ? 'Complete' : 'Active'} />
            </div>
          </Card>
        </div>
      </div>

      {callModalOpen ? (
        <LogCallModal
          leadId={id}
          pendingFollowUpId={pendingFollowUp?.id ?? null}
          onClose={() => setCallModalOpen(false)}
          onLogged={() => {
            setCallModalOpen(false);
            reload();
          }}
        />
      ) : null}

      {convertOpen && lead.status === 'CONVERTED' && !lead.convertedClientId ? (
        <ConvertLeadModal
          leadId={id}
          companyName={lead.companyName}
          estimatedValue={lead.estimatedValue}
          onClose={() => setConvertOpen(false)}
          onConverted={(clientId) => {
            setConvertOpen(false);
            navigate(`/admin/clients/${clientId}`);
          }}
        />
      ) : null}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div>
      <dt className="os-label">{label}</dt>
      <dd className="mt-0.5 text-[var(--os-ink)]">{value || '—'}</dd>
    </div>
  );
}

function StatusMenu({ current, onChange }: { current: LeadStatus; onChange: (status: LeadStatus) => void }) {
  return (
    <Select value={current} onChange={(event) => onChange(event.target.value as LeadStatus)} className="w-auto">
      {LEAD_STATUSES.map((status) => (
        <option key={status} value={status}>
          {humanize(status)}
        </option>
      ))}
    </Select>
  );
}

function LogCallModal({
  leadId,
  pendingFollowUpId,
  onClose,
  onLogged,
}: {
  leadId: number;
  pendingFollowUpId: number | null;
  onClose: () => void;
  onLogged: () => void;
}) {
  const [outcome, setOutcome] = useState('INTERESTED');
  const [interest, setInterest] = useState('WARM');
  const [notes, setNotes] = useState('');
  const [nextAction, setNextAction] = useState('CALL');
  const [useOverride, setUseOverride] = useState(false);
  const [overrideDate, setOverrideDate] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.post(`/leads/${leadId}/calls`, {
        outcome,
        interest,
        notes,
        nextAction,
        followUpId: pendingFollowUpId,
        override:
          useOverride && overrideDate
            ? { scheduledFor: new Date(overrideDate).toISOString(), reason: overrideReason }
            : undefined,
      });
      onLogged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title="Document this call" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Call outcome">
            <Select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              {CALL_OUTCOMES.map((o) => (
                <option key={o} value={o}>{humanize(o)}</option>
              ))}
            </Select>
          </Field>
          <Field label="Interest">
            <Select value={interest} onChange={(e) => setInterest(e.target.value)}>
              {INTEREST_LEVELS.map((i) => (
                <option key={i} value={i}>{humanize(i)}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Notes">
          <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What did they say?" />
        </Field>
        <Field label="Next action">
          <Select value={nextAction} onChange={(e) => setNextAction(e.target.value)}>
            {NEXT_ACTIONS.map((a) => (
              <option key={a} value={a}>{humanize(a)}</option>
            ))}
          </Select>
        </Field>

        <label className="flex items-center gap-2 text-sm text-[var(--os-muted)]">
          <input type="checkbox" checked={useOverride} onChange={(e) => setUseOverride(e.target.checked)} />
          Prospect asked for a specific date (overrides the automatic cadence)
        </label>
        {useOverride ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Follow up on">
              <TextInput type="datetime-local" value={overrideDate} onChange={(e) => setOverrideDate(e.target.value)} required={useOverride} />
            </Field>
            <Field label="Reason">
              <TextInput value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Call me next Friday" />
            </Field>
          </div>
        ) : (
          <p className="text-xs text-[var(--os-faint)]">
            Leave unchecked to auto-schedule the next call using the lead's cadence.
          </p>
        )}

        {error ? <p className="os-error">{error}</p> : null}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Saving…' : 'Save call'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function ConvertLeadModal({
  leadId,
  companyName,
  estimatedValue,
  onClose,
  onConverted,
}: {
  leadId: number;
  companyName: string;
  estimatedValue: number | null;
  onClose: () => void;
  onConverted: (clientId: number) => void;
}) {
  const [contractValue, setContractValue] = useState(estimatedValue ? String(estimatedValue) : '');
  const [projectName, setProjectName] = useState('');
  const [scope, setScope] = useState('');
  const [requirements, setRequirements] = useState('');
  const [expectations, setExpectations] = useState('');
  const [deliverables, setDeliverables] = useState('');
  const [timeline, setTimeline] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const result = await api.post<{ clientId: number }>(`/leads/${leadId}/convert`, {
        contractValue: contractValue ? Number(contractValue) : undefined,
        handoff: projectName
          ? { projectName, scope, requirements, expectations, deliverables, timeline, submit: true }
          : undefined,
      });
      onConverted(result.clientId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title={`Convert ${companyName} into a client`} onClose={onClose} wide>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label="Contract value (₹)">
          <TextInput type="number" min={0} value={contractValue} onChange={(e) => setContractValue(e.target.value)} />
        </Field>

        <div className="rounded-lg border border-[var(--os-border)] p-4">
          <p className="os-heading mb-3 text-[13.5px] font-semibold">Sales handoff to delivery (optional but recommended)</p>
          <div className="flex flex-col gap-4">
            <Field label="Project name">
              <TextInput value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Website relaunch" />
            </Field>
            <Field label="Scope">
              <TextArea value={scope} onChange={(e) => setScope(e.target.value)} />
            </Field>
            <Field label="Requirements">
              <TextArea value={requirements} onChange={(e) => setRequirements(e.target.value)} />
            </Field>
            <Field label="Client expectations">
              <TextArea value={expectations} onChange={(e) => setExpectations(e.target.value)} />
            </Field>
            <Field label="Agreed deliverables">
              <TextArea value={deliverables} onChange={(e) => setDeliverables(e.target.value)} />
            </Field>
            <Field label="Timeline">
              <TextInput value={timeline} onChange={(e) => setTimeline(e.target.value)} placeholder="6 weeks" />
            </Field>
          </div>
        </div>

        {error ? <p className="os-error">{error}</p> : null}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Converting…' : 'Convert to client'}</Button>
        </div>
      </form>
    </Modal>
  );
}
