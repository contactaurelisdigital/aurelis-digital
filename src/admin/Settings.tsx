import { useState } from 'react';
import { useApi } from './hooks';
import { api } from './api';
import { Button, Card, Field, LoadingState, Select } from './ui';

type SettingsPayload = {
  settings: { key: string; value: string; updatedAt: string }[];
  strategies: { code: string; name: string }[];
};

export function SettingsPage() {
  const { data, loading, reload } = useApi<SettingsPayload>('/settings');
  const [saving, setSaving] = useState(false);

  if (loading || !data) return <LoadingState />;

  const current = data.settings.find((s) => s.key === 'default_call_strategy')?.value ?? 'STANDARD';

  const save = async (value: string) => {
    setSaving(true);
    try {
      await api.put('/settings', { key: 'default_call_strategy', value });
      reload();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="os-heading text-2xl font-semibold">Settings</h1>
        <p className="mt-1 text-sm text-[var(--os-muted)]">System-wide configuration for Aurelis OS.</p>
      </div>

      <Card title="Default call strategy">
        <p className="mb-4 text-sm text-[var(--os-muted)]">
          Applied to every new lead unless a salesperson picks a different cadence when creating it.
        </p>
        <div className="flex items-end gap-3">
          <Field label="Strategy">
            <Select defaultValue={current} onChange={(e) => save(e.target.value)} disabled={saving}>
              {data.strategies.map((strategy) => (
                <option key={strategy.code} value={strategy.code}>{strategy.name}</option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      <Card title="Account security">
        <p className="text-sm text-[var(--os-muted)]">
          Change your own password from your name in the top-right corner. Password resets for other team members are managed from the Team page.
        </p>
      </Card>

      <Button variant="secondary" className="w-fit" disabled>
        More configuration coming soon
      </Button>
    </div>
  );
}
