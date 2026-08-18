import { useState, type FormEvent } from 'react';
import { useApi, useDebounced } from './hooks';
import { api, ApiError } from './api';
import { Badge, Button, Card, EmptyState, Field, LoadingState, Modal, Select, TextArea, TextInput, formatDate, humanize } from './ui';
import { DOCUMENT_CATEGORIES } from '../../shared/types';

type DocumentRow = {
  id: number;
  title: string;
  category: string;
  summary: string | null;
  externalUrl: string | null;
  createdAt: string;
  companyName: string | null;
  projectName: string | null;
  createdByName: string | null;
};

/**
 * The knowledge base: client requirements, industry information, SOPs,
 * case studies, lessons learned, and internal documentation, all searchable
 * from one place and organized by category.
 */
export function KnowledgeBasePage() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const debounced = useDebounced(query, 300);

  const params = new URLSearchParams();
  if (debounced.trim()) params.set('q', debounced.trim());
  if (category) params.set('category', category);
  const queryString = params.toString();

  const { data, loading, reload } = useApi<{ documents: DocumentRow[] }>(`/documents${queryString ? `?${queryString}` : ''}`, [queryString]);
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="os-heading text-2xl font-semibold">Knowledge Base</h1>
          <p className="mt-1 text-sm text-[var(--os-muted)]">Requirements, SOPs, case studies, and everything the team has learned.</p>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>+ New entry</Button>
      </div>

      <div className="flex flex-wrap gap-3">
        <TextInput placeholder="Search the knowledge base…" value={query} onChange={(e) => setQuery(e.target.value)} className="max-w-sm flex-1" />
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-auto">
          <option value="">All categories</option>
          {DOCUMENT_CATEGORIES.map((c) => (
            <option key={c} value={c}>{humanize(c)}</option>
          ))}
        </Select>
      </div>

      <Card>
        {loading || !data ? (
          <LoadingState />
        ) : data.documents.length === 0 ? (
          <EmptyState>Nothing matches yet.</EmptyState>
        ) : (
          <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
            {data.documents.map((doc) => (
              <div key={doc.id} className="flex items-start justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{doc.title}</p>
                  <p className="mt-0.5 text-xs text-[var(--os-faint)]">
                    {doc.companyName ?? doc.projectName ?? 'General'} · {formatDate(doc.createdAt)} · {doc.createdByName ?? '—'}
                  </p>
                  {doc.summary ? <p className="mt-1 text-sm text-[var(--os-muted)]">{doc.summary}</p> : null}
                  {doc.externalUrl ? (
                    <a href={doc.externalUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-[var(--os-accent)]">
                      Open link →
                    </a>
                  ) : null}
                </div>
                <Badge value={doc.category} />
              </div>
            ))}
          </div>
        )}
      </Card>

      {createOpen ? (
        <CreateDocumentModal onClose={() => setCreateOpen(false)} onCreated={() => { setCreateOpen(false); reload(); }} />
      ) : null}
    </div>
  );
}

function CreateDocumentModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(DOCUMENT_CATEGORIES[0]);
  const [summary, setSummary] = useState('');
  const [body, setBody] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.post('/documents', {
        title,
        category,
        summary,
        body: body || undefined,
        externalUrl: externalUrl || undefined,
        companyId: companyId ? Number(companyId) : undefined,
        projectId: projectId ? Number(projectId) : undefined,
      });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title="Add a knowledge base entry" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label="Title">
          <TextInput required value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Category">
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {DOCUMENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>{humanize(c)}</option>
            ))}
          </Select>
        </Field>
        <Field label="Summary">
          <TextArea value={summary} onChange={(e) => setSummary(e.target.value)} />
        </Field>
        <Field label="Full content (searchable)">
          <TextArea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write the SOP, case study, or requirement in full — this is what search matches against." />
        </Field>
        <Field label="External URL (Drive, Figma, Notion…)">
          <TextInput type="url" value={externalUrl} onChange={(e) => setExternalUrl(e.target.value)} placeholder="https://…" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company ID (optional)">
            <TextInput type="number" value={companyId} onChange={(e) => setCompanyId(e.target.value)} />
          </Field>
          <Field label="Project ID (optional)">
            <TextInput type="number" value={projectId} onChange={(e) => setProjectId(e.target.value)} />
          </Field>
        </div>
        <p className="text-xs text-[var(--os-faint)]">
          File uploads will attach here once an object-storage provider is configured — for now, link to the file's Drive/Figma URL.
        </p>
        {error ? <p className="os-error">{error}</p> : null}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Saving…' : 'Save entry'}</Button>
        </div>
      </form>
    </Modal>
  );
}
