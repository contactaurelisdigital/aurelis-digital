import { useState } from 'react';
import { useApi } from './hooks';
import { useDebounced } from './hooks';
import { Card, EmptyState, LoadingState, TextInput, formatDate } from './ui';

type AuditEntry = {
  id: number;
  actorName: string | null;
  action: string;
  summary: string;
  entityType: string | null;
  createdAt: string;
};

export function AuditPage() {
  const [query, setQuery] = useState('');
  const debounced = useDebounced(query, 300);
  const { data, loading } = useApi<{ entries: AuditEntry[] }>(`/audit-logs${debounced ? `?q=${encodeURIComponent(debounced)}` : ''}`, [debounced]);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="os-heading text-2xl font-semibold">Audit Logs</h1>
        <p className="mt-1 text-sm text-[var(--os-muted)]">An immutable record of everything that changes in Aurelis OS.</p>
      </div>

      <TextInput placeholder="Search actions and summaries…" value={query} onChange={(e) => setQuery(e.target.value)} className="max-w-md" />

      <Card>
        {loading || !data ? (
          <LoadingState />
        ) : data.entries.length === 0 ? (
          <EmptyState>No matching entries.</EmptyState>
        ) : (
          <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
            {data.entries.map((entry) => (
              <div key={entry.id} className="py-3">
                <p className="text-sm text-[var(--os-ink)]">{entry.summary}</p>
                <p className="os-mono mt-0.5 text-[10.5px] uppercase tracking-wide text-[var(--os-faint)]">
                  {entry.action} · {formatDate(entry.createdAt, true)}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
