import { useState, type FormEvent } from 'react';
import { useNavigation } from '../lib/navigation';
import { useApi } from './hooks';
import { api, ApiError } from './api';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  LoadingState,
  Modal,
  Select,
  TextArea,
  TextInput,
  formatCurrency,
  formatDate,
  humanize,
} from './ui';
import { PROJECT_STAGES, TASK_STATUSES } from '../../shared/types';

type ProjectRow = {
  id: number;
  reference: string;
  name: string;
  stage: string;
  status: string;
  priority: string;
  progress: number;
  companyName: string;
  ownerName: string | null;
  deadline: string | null;
  openTasks: number;
  contractValue?: number | null;
  redacted?: boolean;
};

export function ProjectsPage() {
  const { pathname, navigate } = useNavigation();
  const detailMatch = pathname.match(/^\/admin\/projects\/(\d+)$/);
  if (detailMatch) return <ProjectDetailPage id={Number(detailMatch[1])} onBack={() => navigate('/admin/projects')} />;

  const { data, loading } = useApi<{ projects: ProjectRow[] }>('/projects');

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="os-heading text-2xl font-semibold">Projects</h1>
        <p className="mt-1 text-sm text-[var(--os-muted)]">Everything currently in delivery.</p>
      </div>

      <Card>
        {loading || !data ? (
          <LoadingState />
        ) : data.projects.length === 0 ? (
          <EmptyState>No projects yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto os-scrollbar">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Client</th>
                  <th>Stage</th>
                  <th>Progress</th>
                  <th>Priority</th>
                  <th>Owner</th>
                  <th>Deadline</th>
                  <th>Open tasks</th>
                </tr>
              </thead>
              <tbody>
                {data.projects.map((project) => (
                  <tr key={project.id} className="is-clickable" onClick={() => navigate(`/admin/projects/${project.id}`)}>
                    <td className="font-medium">{project.name}</td>
                    <td>{project.companyName}</td>
                    <td><Badge value={project.stage} /></td>
                    <td>{project.progress}%</td>
                    <td><Badge value={project.priority} /></td>
                    <td>{project.ownerName ?? '—'}</td>
                    <td>{formatDate(project.deadline)}</td>
                    <td>{project.openTasks}</td>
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

export function DeliveryBoardPage() {
  const { navigate } = useNavigation();
  const { data, loading } = useApi<{ stages: { stage: string; projects: ProjectRow[] }[] }>('/projects/board');

  if (loading || !data) return <LoadingState />;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="os-heading text-2xl font-semibold">Delivery Pipeline</h1>
        <p className="mt-1 text-sm text-[var(--os-muted)]">Won → Kickoff → Requirements → UI/UX → Development → Testing → Deployment → Completed.</p>
      </div>

      <div className="os-kanban os-scrollbar">
        {data.stages.map((stage) => (
          <div key={stage.stage} className="os-kanban-col">
            <div className="flex items-center justify-between px-1">
              <span className="os-mono text-[11px] uppercase tracking-wider text-[var(--os-muted)]">{humanize(stage.stage)}</span>
              <span className="os-badge os-badge-neutral">{stage.projects.length}</span>
            </div>
            {stage.projects.map((project) => (
              <button key={project.id} onClick={() => navigate(`/admin/projects/${project.id}`)} className="os-card os-card-pad flex flex-col gap-1.5 text-left">
                <span className="text-[13.5px] font-medium text-[var(--os-ink)]">{project.name}</span>
                <span className="text-xs text-[var(--os-faint)]">{project.companyName}</span>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--os-border)]">
                  <div className="h-full rounded-full bg-[var(--os-navy)]" style={{ width: `${project.progress}%` }} />
                </div>
                <span className="text-[11px] text-[var(--os-faint)]">{project.progress}% · {project.ownerName ?? 'Unassigned'}</span>
              </button>
            ))}
            {stage.projects.length === 0 ? <p className="px-1 text-xs text-[var(--os-faint)]">Empty</p> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

type ProjectDetail = ProjectRow & { description: string | null; startDate: string | null; amountPaid?: number };
type Milestone = { id: number; name: string; position: number; progress: number; dueDate: string | null };
type TaskRow = { id: number; title: string; description: string | null; status: string; priority: string; deadline: string | null; assigneeId: number | null; assigneeName: string | null };
type Requirement = { id: number; title: string; detail: string | null; status: string; source: string | null };
type TimelineRow = { id: number; type: string; title: string; detail: string | null; occurredAt: string; actorName: string | null };
type PaymentRow = { id: number; amount: number; method: string; note: string | null; receivedAt: string };

function ProjectDetailPage({ id, onBack }: { id: number; onBack: () => void }) {
  const { data, loading, reload } = useApi<{
    project: ProjectDetail;
    milestones: Milestone[];
    tasks: TaskRow[];
    requirements: Requirement[];
    team: { id: number; name: string; role: string; roleLabel: string | null }[];
    timeline: TimelineRow[];
    payments: PaymentRow[];
  }>(`/projects/${id}`, [id]);
  const [taskModalOpen, setTaskModalOpen] = useState(false);

  if (loading || !data) return <LoadingState />;
  const { project } = data;

  const updateStage = async (stage: string) => {
    await api.patch(`/projects/${id}`, { stage });
    reload();
  };

  const updateMilestone = async (milestoneId: number, progress: number) => {
    await api.patch(`/projects/${id}/milestones/${milestoneId}`, { progress });
    reload();
  };

  return (
    <div className="flex flex-col gap-6">
      <button onClick={onBack} className="os-mono w-fit text-[11px] uppercase tracking-wider text-[var(--os-faint)] hover:text-[var(--os-ink)]">← Back</button>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="os-heading text-2xl font-semibold">{project.name}</h1>
            <Badge value={project.stage} />
          </div>
          <p className="os-mono mt-1 text-xs text-[var(--os-faint)]">{project.reference} · {project.companyName}</p>
        </div>
        {!project.redacted ? (
          <Select value={project.stage} onChange={(e) => updateStage(e.target.value)} className="w-auto">
            {PROJECT_STAGES.map((stage) => (
              <option key={stage} value={stage}>{humanize(stage)}</option>
            ))}
          </Select>
        ) : null}
      </div>

      {project.redacted ? (
        <Card>
          <p className="text-sm text-[var(--os-muted)]">
            You have a commercial view of this project only. Technical detail, tasks and requirements are managed by the delivery team.
          </p>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="flex flex-col gap-6 lg:col-span-2">
            <Card title="Milestones">
              {data.milestones.length === 0 ? (
                <EmptyState>No milestones yet.</EmptyState>
              ) : (
                <div className="flex flex-col gap-3">
                  {data.milestones.map((milestone) => (
                    <div key={milestone.id}>
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium">{milestone.name}</span>
                        <span className="text-[var(--os-muted)]">{milestone.progress}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={10}
                        defaultValue={milestone.progress}
                        onMouseUp={(e) => updateMilestone(milestone.id, Number((e.target as HTMLInputElement).value))}
                        onTouchEnd={(e) => updateMilestone(milestone.id, Number((e.target as HTMLInputElement).value))}
                        className="mt-1.5 w-full"
                      />
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card title="Tasks" action={<Button size="sm" variant="secondary" onClick={() => setTaskModalOpen(true)}>+ Add task</Button>}>
              {data.tasks.length === 0 ? (
                <EmptyState>No tasks yet.</EmptyState>
              ) : (
                <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
                  {data.tasks.map((task) => (
                    <TaskListItem key={task.id} task={task} onChanged={reload} />
                  ))}
                </div>
              )}
            </Card>

            <Card title="Requirements">
              {data.requirements.length === 0 ? (
                <EmptyState>No requirements documented yet.</EmptyState>
              ) : (
                <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
                  {data.requirements.map((req) => (
                    <div key={req.id} className="py-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium">{req.title}</span>
                        <Badge value={req.status} />
                      </div>
                      {req.detail ? <p className="mt-1 text-sm text-[var(--os-muted)]">{req.detail}</p> : null}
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
                <div><dt className="os-label">Owner</dt><dd className="mt-0.5">{project.ownerName ?? '—'}</dd></div>
                <div><dt className="os-label">Deadline</dt><dd className="mt-0.5">{formatDate(project.deadline)}</dd></div>
                <div><dt className="os-label">Start date</dt><dd className="mt-0.5">{formatDate(project.startDate)}</dd></div>
                <div><dt className="os-label">Contract value</dt><dd className="mt-0.5">{formatCurrency(project.contractValue ?? null)}</dd></div>
                <div><dt className="os-label">Amount paid</dt><dd className="mt-0.5">{formatCurrency(project.amountPaid ?? 0)}</dd></div>
                {project.description ? <div><dt className="os-label">Description</dt><dd className="mt-0.5">{project.description}</dd></div> : null}
              </dl>
            </Card>
            {data.payments.length > 0 ? (
              <Card title="Payments">
                <div className="flex flex-col divide-y divide-[var(--os-border-soft)]">
                  {data.payments.map((payment) => (
                    <div key={payment.id} className="py-2 text-sm">
                      <p className="font-medium">{formatCurrency(payment.amount)}</p>
                      <p className="text-xs text-[var(--os-faint)]">{formatDate(payment.receivedAt)} · {payment.method.replace(/_/g, ' ')}</p>
                    </div>
                  ))}
                </div>
              </Card>
            ) : null}
            <Card title="Team">
              {data.team.length === 0 ? (
                <EmptyState>No team members assigned.</EmptyState>
              ) : (
                <div className="flex flex-col gap-2 text-sm">
                  {data.team.map((member) => (
                    <div key={member.id} className="flex items-center justify-between">
                      <span>{member.name}</span>
                      <span className="text-xs text-[var(--os-faint)]">{member.roleLabel ?? member.role}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {taskModalOpen ? (
        <AddTaskModal projectId={id} onClose={() => setTaskModalOpen(false)} onCreated={() => { setTaskModalOpen(false); reload(); }} />
      ) : null}
    </div>
  );
}

function TaskListItem({ task, onChanged }: { task: TaskRow; onChanged: () => void }) {
  const [status, setStatus] = useState(task.status);

  const update = async (value: string) => {
    setStatus(value);
    await api.patch(`/tasks/${task.id}`, { status: value });
    onChanged();
  };

  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{task.title}</p>
        <p className="text-xs text-[var(--os-faint)]">
          {task.assigneeName ?? 'Unassigned'} {task.deadline ? `· due ${formatDate(task.deadline)}` : ''}
        </p>
      </div>
      <Select value={status} onChange={(e) => update(e.target.value)} className="w-auto shrink-0">
        {TASK_STATUSES.map((s) => (
          <option key={s} value={s}>{humanize(s)}</option>
        ))}
      </Select>
    </div>
  );
}

function AddTaskModal({ projectId, onClose, onCreated }: { projectId: number; onClose: () => void; onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [deadline, setDeadline] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.post('/tasks', { projectId, title, description, deadline: deadline || undefined });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title="Add a task" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label="Title">
          <TextInput required value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Description">
          <TextArea value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Deadline">
          <TextInput type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </Field>
        {error ? <p className="os-error">{error}</p> : null}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Adding…' : 'Add task'}</Button>
        </div>
      </form>
    </Modal>
  );
}
