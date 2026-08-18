import { useState } from 'react';
import { useNavigation } from '../lib/navigation';
import { useApi } from './hooks';
import { api } from './api';
import { Badge, Card, EmptyState, LoadingState, PillTabs, Select, formatDate, humanize } from './ui';
import { TASK_STATUSES } from '../../shared/types';

type TaskRow = {
  id: number;
  title: string;
  status: string;
  priority: string;
  deadline: string | null;
  projectId: number;
  projectName: string;
  companyName: string;
  assigneeName: string | null;
};

export function TasksPage() {
  const { navigate } = useNavigation();
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const { data, loading, reload } = useApi<{ tasks: TaskRow[] }>(`/tasks${scope === 'mine' ? '?mine=true' : ''}`, [scope]);

  const update = async (taskId: number, status: string) => {
    await api.patch(`/tasks/${taskId}`, { status });
    reload();
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="os-heading text-2xl font-semibold">Tasks</h1>
          <p className="mt-1 text-sm text-[var(--os-muted)]">What needs to be delivered.</p>
        </div>
        <PillTabs<'mine' | 'all'> value={scope} onChange={setScope} options={[{ value: 'mine', label: 'Assigned to me' }, { value: 'all', label: 'All' }]} />
      </div>

      <Card>
        {loading || !data ? (
          <LoadingState />
        ) : data.tasks.length === 0 ? (
          <EmptyState>Nothing here.</EmptyState>
        ) : (
          <div className="overflow-x-auto os-scrollbar">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Project</th>
                  <th>Assignee</th>
                  <th>Priority</th>
                  <th>Deadline</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.tasks.map((task) => (
                  <tr key={task.id}>
                    <td className="font-medium">{task.title}</td>
                    <td className="cursor-pointer text-[var(--os-accent)]" onClick={() => navigate(`/admin/projects/${task.projectId}`)}>
                      {task.projectName}
                    </td>
                    <td>{task.assigneeName ?? '—'}</td>
                    <td><Badge value={task.priority} /></td>
                    <td>{formatDate(task.deadline)}</td>
                    <td>
                      <Select value={task.status} onChange={(e) => update(task.id, e.target.value)} className="w-auto">
                        {TASK_STATUSES.map((s) => (
                          <option key={s} value={s}>{humanize(s)}</option>
                        ))}
                      </Select>
                    </td>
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
