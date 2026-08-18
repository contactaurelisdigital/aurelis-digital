import { useState } from 'react';
import { useNavigation } from '../lib/navigation';
import { useApi, useDebounced } from './hooks';
import { Badge, Card, EmptyState, LoadingState, TextInput, formatDate } from './ui';

type CompanyRow = {
  id: number;
  name: string;
  industry: string | null;
  location: string | null;
  contactCount: number;
  leadCount: number;
  clientCount: number;
  createdAt: string;
};

export function CompaniesPage() {
  const { pathname, navigate } = useNavigation();
  const detailMatch = pathname.match(/^\/admin\/companies\/(\d+)$/);
  if (detailMatch) return <CompanyDetailPage id={Number(detailMatch[1])} onBack={() => navigate('/admin/companies')} />;

  const [query, setQuery] = useState('');
  const debounced = useDebounced(query, 300);
  const { data, loading } = useApi<{ companies: CompanyRow[] }>(`/companies${debounced ? `?q=${encodeURIComponent(debounced)}` : ''}`, [debounced]);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="os-heading text-2xl font-semibold">Companies</h1>
        <p className="mt-1 text-sm text-[var(--os-muted)]">The central record for every business Aurelis has touched.</p>
      </div>

      <TextInput placeholder="Search companies…" value={query} onChange={(e) => setQuery(e.target.value)} className="max-w-md" />

      <Card>
        {loading || !data ? (
          <LoadingState />
        ) : data.companies.length === 0 ? (
          <EmptyState>No companies found.</EmptyState>
        ) : (
          <div className="overflow-x-auto os-scrollbar">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Industry</th>
                  <th>Location</th>
                  <th>Contacts</th>
                  <th>Leads</th>
                  <th>Clients</th>
                </tr>
              </thead>
              <tbody>
                {data.companies.map((company) => (
                  <tr key={company.id} className="is-clickable" onClick={() => navigate(`/admin/companies/${company.id}`)}>
                    <td className="font-medium">{company.name}</td>
                    <td>{company.industry ?? '—'}</td>
                    <td>{company.location ?? '—'}</td>
                    <td>{company.contactCount}</td>
                    <td>{company.leadCount}</td>
                    <td>{company.clientCount}</td>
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

type CompanyDetail = { id: number; name: string; industry: string | null; website: string | null; location: string | null; notes: string | null };
type ContactRow = { id: number; name: string; designation: string | null; email: string | null; phone: string | null; isPrimary: number };
type LeadRow = { id: number; reference: string; status: string; service: string | null; assignedToName: string | null };
type ProjectRow = { id: number; reference: string; name: string; stage: string; progress: number };
type TimelineRow = { id: number; type: string; title: string; detail: string | null; occurredAt: string; actorName: string | null };

function CompanyDetailPage({ id, onBack }: { id: number; onBack: () => void }) {
  const { navigate } = useNavigation();
  const { data, loading } = useApi<{ company: CompanyDetail; contacts: ContactRow[]; leads: LeadRow[]; projects: ProjectRow[]; timeline: TimelineRow[] }>(
    `/companies/${id}`,
    [id],
  );

  if (loading || !data) return <LoadingState />;
  const { company } = data;

  return (
    <div className="flex flex-col gap-6">
      <button onClick={onBack} className="os-mono w-fit text-[11px] uppercase tracking-wider text-[var(--os-faint)] hover:text-[var(--os-ink)]">← Back</button>

      <div>
        <h1 className="os-heading text-2xl font-semibold">{company.name}</h1>
        <p className="mt-1 text-sm text-[var(--os-muted)]">{company.industry ?? 'Industry not set'} {company.location ? `· ${company.location}` : ''}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card title="Leads">
            {data.leads.length === 0 ? (
              <EmptyState>No leads yet.</EmptyState>
            ) : (
              <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
                {data.leads.map((lead) => (
                  <button key={lead.id} onClick={() => navigate(`/admin/leads/${lead.id}`)} className="flex items-center justify-between py-2.5 text-left">
                    <div>
                      <p className="text-sm font-medium">{lead.service ?? 'Lead'}</p>
                      <p className="os-mono text-xs text-[var(--os-faint)]">{lead.reference}</p>
                    </div>
                    <Badge value={lead.status} />
                  </button>
                ))}
              </div>
            )}
          </Card>
          <Card title="Projects">
            {data.projects.length === 0 ? (
              <EmptyState>No projects yet.</EmptyState>
            ) : (
              <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
                {data.projects.map((project) => (
                  <button key={project.id} onClick={() => navigate(`/admin/projects/${project.id}`)} className="flex items-center justify-between py-2.5 text-left">
                    <span className="text-sm font-medium">{project.name}</span>
                    <Badge value={project.stage} />
                  </button>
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
                    <p className="text-sm font-medium">{item.title}</p>
                    {item.detail ? <p className="mt-0.5 text-sm text-[var(--os-muted)]">{item.detail}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
        <Card title="Contacts">
          {data.contacts.length === 0 ? (
            <EmptyState>No contacts on file.</EmptyState>
          ) : (
            <div className="flex flex-col gap-3 text-sm">
              {data.contacts.map((contact) => (
                <div key={contact.id}>
                  <p className="font-medium">{contact.name}{contact.isPrimary ? ' · Primary' : ''}</p>
                  <p className="text-xs text-[var(--os-faint)]">{contact.designation}</p>
                  <p className="text-xs text-[var(--os-muted)]">{contact.email} {contact.phone}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
