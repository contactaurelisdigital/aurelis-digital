import { useState } from 'react';
import { useNavigation } from '../lib/navigation';
import { useApi } from './hooks';
import { api } from './api';
import { Badge, Button, Card, EmptyState, Field, LoadingState, Modal, Select, TextInput } from './ui';
import { PRIORITIES } from '../../shared/types';

type HandoffRow = {
  id: number;
  projectName: string;
  scope: string | null;
  requirements: string | null;
  expectations: string | null;
  deliverables: string | null;
  timeline: string | null;
  status: string;
  companyName: string;
  clientReference: string;
  submittedByName: string | null;
  projectId: number | null;
};

export function HandoffsPage() {
  const { navigate } = useNavigation();
  const { data, loading, reload } = useApi<{ handoffs: HandoffRow[] }>('/handoffs');
  const [accepting, setAccepting] = useState<HandoffRow | null>(null);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="os-heading text-2xl font-semibold">Sales Handoffs</h1>
        <p className="mt-1 text-sm text-[var(--os-muted)]">Won deals waiting to become delivery projects.</p>
      </div>

      {loading || !data ? (
        <LoadingState />
      ) : data.handoffs.length === 0 ? (
        <Card><EmptyState>No handoffs yet.</EmptyState></Card>
      ) : (
        <div className="flex flex-col gap-3">
          {data.handoffs.map((handoff) => (
            <Card key={handoff.id}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="os-heading font-semibold">{handoff.projectName}</span>
                    <Badge value={handoff.status} />
                  </div>
                  <p className="mt-0.5 text-sm text-[var(--os-muted)]">{handoff.companyName} · {handoff.clientReference} · submitted by {handoff.submittedByName ?? '—'}</p>
                  {handoff.requirements ? <p className="mt-2 text-sm text-[var(--os-ink)]">{handoff.requirements}</p> : null}
                  {handoff.timeline ? <p className="mt-1 text-xs text-[var(--os-faint)]">Timeline: {handoff.timeline}</p> : null}
                </div>
                {handoff.status === 'SUBMITTED' ? (
                  <Button variant="primary" onClick={() => setAccepting(handoff)}>Accept handoff</Button>
                ) : handoff.projectId ? (
                  <Button variant="secondary" onClick={() => navigate(`/admin/projects/${handoff.projectId}`)}>View project</Button>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      )}

      {accepting ? (
        <AcceptHandoffModal
          handoff={accepting}
          onClose={() => setAccepting(null)}
          onAccepted={(projectId) => {
            setAccepting(null);
            reload();
            navigate(`/admin/projects/${projectId}`);
          }}
        />
      ) : null}
    </div>
  );
}

function AcceptHandoffModal({ handoff, onClose, onAccepted }: { handoff: HandoffRow; onClose: () => void; onAccepted: (projectId: number) => void }) {
  const [deadline, setDeadline] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [submitting, setSubmitting] = useState(false);

  const handleAccept = async () => {
    setSubmitting(true);
    try {
      const result = await api.post<{ projectId: number }>(`/handoffs/${handoff.id}/accept`, { deadline: deadline || undefined, priority });
      onAccepted(result.projectId);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title={`Accept — ${handoff.projectName}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {handoff.scope ? <Detail label="Scope" value={handoff.scope} /> : null}
        {handoff.deliverables ? <Detail label="Deliverables" value={handoff.deliverables} /> : null}
        {handoff.expectations ? <Detail label="Client expectations" value={handoff.expectations} /> : null}

        <Field label="Deadline">
          <TextInput type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </Field>
        <Field label="Priority">
          <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </Select>
        </Field>
        <p className="text-xs text-[var(--os-faint)]">
          Accepting creates the project with a standard delivery milestone set and moves the client to Active.
        </p>
        <div className="flex justify-end gap-3 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={submitting} onClick={handleAccept}>{submitting ? 'Accepting…' : 'Accept & create project'}</Button>
        </div>
      </div>
    </Modal>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="os-label">{label}</p>
      <p className="mt-0.5 text-sm text-[var(--os-ink)]">{value}</p>
    </div>
  );
}
