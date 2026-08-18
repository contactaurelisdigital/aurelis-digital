import { useState, type FormEvent } from 'react';
import { useAuth } from './auth';
import { ApiError } from './api';
import { Button, Field, TextInput } from './ui';

export function LoginPage() {
  const { login } = useAuth();
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(loginId.trim(), password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="os flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-4">
          <img src="/AurelisDark.png" alt="Aurelis Digital" className="h-10 w-auto object-contain" />
          <p className="os-mono text-[10.5px] uppercase tracking-wider text-[var(--os-faint)]">Aurelis OS · Internal Operations</p>
        </div>

        <form className="os-card os-card-pad flex flex-col gap-4" onSubmit={handleSubmit}>
          <Field label="Login">
            <TextInput
              type="text"
              autoComplete="username"
              required
              value={loginId}
              onChange={(event) => setLoginId(event.target.value)}
              placeholder="Your login"
            />
          </Field>
          <Field label="Password">
            <TextInput
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••••"
            />
          </Field>
          {error ? <p className="os-error">{error}</p> : null}
          <Button type="submit" variant="primary" disabled={submitting} className="mt-1 w-full">
            {submitting ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
        <p className="mt-6 text-center text-xs text-[var(--os-faint)]">Access is restricted to Aurelis Digital team members.</p>
      </div>
    </div>
  );
}
