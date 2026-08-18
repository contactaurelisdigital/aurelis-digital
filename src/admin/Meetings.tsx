import { useState, type FormEvent } from 'react';
import { useApi } from './hooks';
import { api, ApiError } from './api';
import { Badge, Button, Card, EmptyState, Field, LoadingState, Modal, Select, TextArea, TextInput, formatDate } from './ui';

type MeetingRow = {
  id: number;
  title: string;
  scheduledFor: string;
  durationMin: number;
  location: string | null;
  agenda: string | null;
  status: string;
  companyId: number;
  companyName: string;
  ownerName: string | null;
};

export function MeetingsPage() {
  const { data, loading, reload } = useApi<{ meetings: MeetingRow[] }>('/meetings');
  const [createOpen, setCreateOpen] = useState(false);
  const [active, setActive] = useState<MeetingRow | null>(null);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="os-heading text-2xl font-semibold">Meetings</h1>
          <p className="mt-1 text-sm text-[var(--os-muted)]">Scheduled conversations across every company you can see.</p>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>+ Schedule meeting</Button>
      </div>

      <Card>
        {loading || !data ? (
          <LoadingState />
        ) : data.meetings.length === 0 ? (
          <EmptyState>No meetings scheduled.</EmptyState>
        ) : (
          <div className="overflow-x-auto os-scrollbar">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Company</th>
                  <th>When</th>
                  <th>Owner</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.meetings.map((meeting) => (
                  <tr key={meeting.id} className="is-clickable" onClick={() => setActive(meeting)}>
                    <td className="font-medium">{meeting.title}</td>
                    <td>{meeting.companyName}</td>
                    <td>{formatDate(meeting.scheduledFor, true)}</td>
                    <td>{meeting.ownerName ?? '—'}</td>
                    <td><Badge value={meeting.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {createOpen ? (
        <ScheduleMeetingModal onClose={() => setCreateOpen(false)} onCreated={() => { setCreateOpen(false); reload(); }} />
      ) : null}

      {active ? (
        <MeetingDetailModal
          meeting={active}
          onClose={() => setActive(null)}
          onSaved={() => { setActive(null); reload(); }}
        />
      ) : null}
    </div>
  );
}

function ScheduleMeetingModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [companyId, setCompanyId] = useState('');
  const [title, setTitle] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [location, setLocation] = useState('');
  const [agenda, setAgenda] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.post('/meetings', {
        companyId: Number(companyId),
        title,
        scheduledFor: new Date(scheduledFor).toISOString(),
        location,
        agenda,
      });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title="Schedule a meeting" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label="Company ID">
          <TextInput type="number" required value={companyId} onChange={(e) => setCompanyId(e.target.value)} placeholder="Find the ID on the company page" />
        </Field>
        <Field label="Title">
          <TextInput required value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date & time">
            <TextInput type="datetime-local" required value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} />
          </Field>
          <Field label="Location">
            <TextInput value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Google Meet / Office" />
          </Field>
        </div>
        <Field label="Agenda">
          <TextArea value={agenda} onChange={(e) => setAgenda(e.target.value)} />
        </Field>
        {error ? <p className="os-error">{error}</p> : null}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Scheduling…' : 'Schedule'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function MeetingDetailModal({ meeting, onClose, onSaved }: { meeting: MeetingRow; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState(meeting.status);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSave = async () => {
    setSubmitting(true);
    try {
      await api.patch(`/meetings/${meeting.id}`, { status, notes: notes || undefined });
      onSaved();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title={meeting.title} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-[var(--os-muted)]">
          {meeting.companyName} · {formatDate(meeting.scheduledFor, true)}
        </p>
        {meeting.agenda ? <p className="text-sm text-[var(--os-ink)]">{meeting.agenda}</p> : null}
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            {['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </Select>
        </Field>
        <Field label="Add notes">
          <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What was discussed?" />
        </Field>
        <div className="flex justify-end gap-3 pt-2">
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button variant="primary" disabled={submitting} onClick={handleSave}>{submitting ? 'Saving…' : 'Save'}</Button>
        </div>
      </div>
    </Modal>
  );
}
