import { useState, type FormEvent } from 'react';
import { useApi } from './hooks';
import { api, ApiError } from './api';
import { Badge, Button, Card, EmptyState, Field, LoadingState, Modal, Select, TextInput } from './ui';
import { ROLES, type Role } from '../../shared/types';

type UserRow = {
  id: number;
  name: string;
  email: string;
  role: Role;
  active: number;
  openLeads: number;
  openTasks: number;
};

export function TeamPage() {
  const { data, loading, reload } = useApi<{ users: UserRow[] }>('/users');
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="os-heading text-2xl font-semibold">Team</h1>
          <p className="mt-1 text-sm text-[var(--os-muted)]">Everyone with access to Aurelis OS, and what they can see.</p>
        </div>
        <Button variant="primary" onClick={() => setCreateOpen(true)}>+ Add team member</Button>
      </div>

      <Card>
        {loading || !data ? (
          <LoadingState />
        ) : data.users.length === 0 ? (
          <EmptyState>No users yet.</EmptyState>
        ) : (
          <div className="overflow-x-auto os-scrollbar">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Login</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Open leads</th>
                  <th>Open tasks</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.users.map((user) => (
                  <tr key={user.id}>
                    <td className="font-medium">{user.name}</td>
                    <td className="text-[var(--os-muted)]">{user.email}</td>
                    <td><Badge value={user.role} label={user.role} /></td>
                    <td>{user.active ? <Badge value="ACTIVE" /> : <Badge value="CANCELLED" label="Inactive" />}</td>
                    <td>{user.openLeads}</td>
                    <td>{user.openTasks}</td>
                    <td>
                      <Button size="sm" variant="secondary" onClick={() => setEditing(user)}>Manage</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {createOpen ? (
        <CreateUserModal onClose={() => setCreateOpen(false)} onCreated={() => { setCreateOpen(false); reload(); }} />
      ) : null}
      {editing ? (
        <EditUserModal user={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      ) : null}
    </div>
  );
}

function CreateUserModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [login, setLogin] = useState('');
  const [role, setRole] = useState<Role>('SALES');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await api.post('/users', { name, login, role, password });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title="Add a team member" onClose={onClose}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <Field label="Name"><TextInput required value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Login"><TextInput required value={login} onChange={(e) => setLogin(e.target.value)} placeholder="Email or a name-style login" /></Field>
        <Field label="Role">
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </Select>
        </Field>
        <Field label="Initial password">
          <TextInput type="text" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 10 characters, mixed case, a number" />
        </Field>
        {error ? <p className="os-error">{error}</p> : null}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Creating…' : 'Create account'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function EditUserModal({ user, onClose, onSaved }: { user: UserRow; onClose: () => void; onSaved: () => void }) {
  const [role, setRole] = useState<Role>(user.role);
  const [active, setActive] = useState(Boolean(user.active));
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await api.patch(`/users/${user.id}`, { role, active, password: password || undefined });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title={user.name} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <Field label="Role">
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </Select>
        </Field>
        <label className="flex items-center gap-2 text-sm text-[var(--os-muted)]">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Account active
        </label>
        <Field label="Reset password (optional)">
          <TextInput value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Leave blank to keep current password" />
        </Field>
        {error ? <p className="os-error">{error}</p> : null}
        <div className="flex justify-end gap-3 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={submitting} onClick={save}>{submitting ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </div>
    </Modal>
  );
}
