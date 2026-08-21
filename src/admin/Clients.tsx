import { useState, type FormEvent } from 'react';
import { useNavigation } from '../lib/navigation';
import { useApi } from './hooks';
import { api, ApiError } from './api';
import { useAuth } from './auth';
import { Badge, Button, Card, EmptyState, Field, LoadingState, Modal, Select, TextArea, TextInput, formatCurrency, formatDate } from './ui';
import { apiUrl } from './config';
import { PAYMENT_METHODS } from '../../shared/types';

type ClientRow = {
  id: number;
  reference: string;
  status: string;
  contractValue: number | null;
  amountPaid?: number;
  amountPending?: number | null;
  startDate: string | null;
  companyName: string;
  industry: string | null;
  accountManagerName: string | null;
  projectCount: number;
  averageProgress: number | null;
  redacted?: boolean;
};

export function ClientsPage() {
  const { pathname, navigate } = useNavigation();
  const detailMatch = pathname.match(/^\/admin\/clients\/(\d+)$/);
  if (detailMatch) return <ClientDetailPage id={Number(detailMatch[1])} onBack={() => navigate('/admin/clients')} />;

  const { user } = useAuth();
  const { data, loading } = useApi<{ clients: ClientRow[] }>('/clients');

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="os-heading text-2xl font-semibold">Clients</h1>
          <p className="mt-1 text-sm text-[var(--os-muted)]">Every business Aurelis is actively delivering for.</p>
        </div>
        {user?.role === 'CEO' ? (
          <a href={apiUrl('/clients/export.csv')} className="os-btn os-btn-secondary">Export CSV</a>
        ) : null}
      </div>

      <Card>
        {loading || !data ? (
          <LoadingState />
        ) : data.clients.length === 0 ? (
          <EmptyState>No clients yet. Mark a lead as Converted to create the first one.</EmptyState>
        ) : (
          <div className="overflow-x-auto os-scrollbar">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Reference</th>
                  <th>Status</th>
                  <th>Projects</th>
                  <th>Avg. progress</th>
                  <th>Contract value</th>
                  <th>Pending</th>
                  <th>Account manager</th>
                  <th>Start date</th>
                </tr>
              </thead>
              <tbody>
                {data.clients.map((client) => (
                  <tr key={client.id} className="is-clickable" onClick={() => navigate(`/admin/clients/${client.id}`)}>
                    <td className="font-medium">{client.companyName}</td>
                    <td className="os-mono text-[var(--os-faint)]">{client.reference}</td>
                    <td><Badge value={client.status} /></td>
                    <td>{client.projectCount}</td>
                    <td>{client.averageProgress !== null ? `${Math.round(client.averageProgress)}%` : '—'}</td>
                    <td>{client.redacted ? '—' : formatCurrency(client.contractValue)}</td>
                    <td>{client.redacted ? '—' : formatCurrency(client.amountPending ?? null)}</td>
                    <td>{client.accountManagerName ?? '—'}</td>
                    <td>{formatDate(client.startDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

type ClientDetail = {
  id: number;
  reference: string;
  status: string;
  contractValue: number | null;
  amountPaid: number;
  amountPending: number | null;
  startDate: string | null;
  notes: string | null;
  companyName: string;
  industry: string | null;
  website: string | null;
  accountManagerName: string | null;
  redacted?: boolean;
};

type ProjectRow = { id: number; reference: string; name: string; stage: string; status: string; progress: number };
type TimelineRow = { id: number; type: string; title: string; detail: string | null; occurredAt: string; actorName: string | null };
type PaymentRow = { id: number; amount: number; method: string; note: string | null; receivedAt: string; projectId: number | null; recordedByName: string | null };

function ClientDetailPage({ id, onBack }: { id: number; onBack: () => void }) {
  const { navigate } = useNavigation();
  const { user } = useAuth();
  const { data, loading, reload } = useApi<{
    client: ClientDetail;
    projects: ProjectRow[];
    contacts: { id: number; name: string; designation: string | null; email: string | null; phone: string | null }[];
    timeline: TimelineRow[];
    payments: PaymentRow[];
  }>(`/clients/${id}`, [id]);
  const [paymentOpen, setPaymentOpen] = useState(false);

  if (loading || !data) return <LoadingState />;
  const { client } = data;

  return (
    <div className="flex flex-col gap-6">
      <button onClick={onBack} className="os-mono w-fit text-[11px] uppercase tracking-wider text-[var(--os-faint)] hover:text-[var(--os-ink)]">← Back</button>

      <div className="flex items-center gap-3">
        <h1 className="os-heading text-2xl font-semibold">{client.companyName}</h1>
        <Badge value={client.status} />
      </div>
      <p className="os-mono -mt-4 text-xs text-[var(--os-faint)]">{client.reference}</p>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card title="Projects">
            {data.projects.length === 0 ? (
              <EmptyState>No projects yet.</EmptyState>
            ) : (
              <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
                {data.projects.map((project) => (
                  <button
                    key={project.id}
                    onClick={() => navigate(`/admin/projects/${project.id}`)}
                    className="flex items-center justify-between py-3 text-left"
                  >
                    <div>
                      <p className="text-sm font-medium">{project.name}</p>
                      <p className="os-mono text-xs text-[var(--os-faint)]">{project.reference}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge value={project.stage} />
                      <span className="text-sm text-[var(--os-muted)]">{project.progress}%</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Card>

          {!client.redacted ? (
            <Card title="Payments" action={user?.role === 'CEO' ? <Button size="sm" variant="secondary" onClick={() => setPaymentOpen(true)}>+ Record payment</Button> : undefined}>
              {data.payments.length === 0 ? (
                <EmptyState>No payments recorded yet.</EmptyState>
              ) : (
                <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
                  {data.payments.map((payment) => (
                    <div key={payment.id} className="flex items-center justify-between py-2.5 text-sm">
                      <div>
                        <p className="font-medium">{formatCurrency(payment.amount)}</p>
                        <p className="text-xs text-[var(--os-faint)]">{formatDate(payment.receivedAt)} · {payment.method.replace(/_/g, ' ')} · {payment.recordedByName ?? '—'}</p>
                        {payment.note ? <p className="mt-0.5 text-xs text-[var(--os-muted)]">{payment.note}</p> : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ) : null}

          <Card title="Timeline">
            {data.timeline.length === 0 ? (
              <EmptyState>Nothing recorded yet.</EmptyState>
            ) : (
              <div>
                {data.timeline.map((item) => (
                  <div key={item.id} className="os-timeline-item">
                    <p className="text-xs text-[var(--os-faint)]">{formatDate(item.occurredAt, true)} · {item.actorName ?? 'System'}</p>
                    <p className="text-sm font-medium">{item.title}</p>
                    {item.detail ? <p className="mt-0.5 text-sm text-[var(--os-muted)]">{item.detail}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card title="Details">
            <dl className="flex flex-col gap-3 text-sm">
              <div><dt className="os-label">Industry</dt><dd className="mt-0.5">{client.industry ?? '—'}</dd></div>
              <div><dt className="os-label">Website</dt><dd className="mt-0.5">{client.website ?? '—'}</dd></div>
              <div><dt className="os-label">Account manager</dt><dd className="mt-0.5">{client.accountManagerName ?? '—'}</dd></div>
              <div><dt className="os-label">Start date</dt><dd className="mt-0.5">{formatDate(client.startDate)}</dd></div>
            </dl>
          </Card>
          {!client.redacted ? (
            <Card title="Finance">
              <dl className="flex flex-col gap-3 text-sm">
                <div><dt className="os-label">Contract value</dt><dd className="mt-0.5">{formatCurrency(client.contractValue)}</dd></div>
                <div><dt className="os-label">Amount collected</dt><dd className="mt-0.5">{formatCurrency(client.amountPaid)}</dd></div>
                <div><dt className="os-label">Amount pending</dt><dd className="mt-0.5">{formatCurrency(client.amountPending)}</dd></div>
              </dl>
            </Card>
          ) : null}
          <Card title="Contacts">
            {data.contacts.length === 0 ? (
              <EmptyState>No contacts on file.</EmptyState>
            ) : (
              <div className="flex flex-col gap-3 text-sm">
                {data.contacts.map((contact) => (
                  <div key={contact.id}>
                    <p className="font-medium">{contact.name}</p>
                    <p className="text-xs text-[var(--os-faint)]">{contact.designation}</p>
                    <p className="text-xs text-[var(--os-muted)]">{contact.email} {contact.phone}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {paymentOpen ? (
        <RecordPaymentModal
          clientId={id}
          projects={data.projects}
          onClose={() => setPaymentOpen(false)}
          onRecorded={() => {
            setPaymentOpen(false);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}

function RecordPaymentModal({
  clientId,
  projects,
  onClose,
  onRecorded,
}: {
  clientId: number;
  projects: ProjectRow[];
  onClose: () => void;
  onRecorded: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<string>('BANK_TRANSFER');
  const [note, setNote] = useState('');
  const [projectId, setProjectId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.post(`/clients/${clientId}/payments`, {
        amount: Number(amount),
        method,
        note: note || undefined,
        projectId: projectId ? Number(projectId) : undefined,
      });
      onRecorded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title="Record a payment" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label="Amount (₹)">
          <TextInput type="number" min={0} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Method">
          <Select value={method} onChange={(e) => setMethod(e.target.value)}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>
            ))}
          </Select>
        </Field>
        {projects.length > 0 ? (
          <Field label="Project (optional)">
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">General / not project-specific</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label="Note">
          <TextArea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Invoice reference, milestone, etc." />
        </Field>
        {error ? <p className="os-error">{error}</p> : null}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Saving…' : 'Record payment'}</Button>
        </div>
      </form>
    </Modal>
  );
}
