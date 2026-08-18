import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { humanize } from '../../shared/types';

export function StatCard({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="os-stat">
      <p className="os-stat-label">{label}</p>
      <p className="os-stat-value">{value}</p>
      {sub ? <p className="mt-1 text-xs text-[var(--os-muted)]">{sub}</p> : null}
    </div>
  );
}

export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`os-card os-card-pad ${className}`}>
      {title ? (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="os-heading text-[15px] font-semibold text-[var(--os-ink)]">{title}</h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

const BADGE_TONE: Record<string, string> = {
  NEW: 'os-badge-neutral',
  CONTACTED: 'os-badge-neutral',
  INTERESTED: 'os-badge-accent',
  QUALIFIED: 'os-badge-accent',
  MEETING: 'os-badge-accent',
  PROPOSAL: 'os-badge-warn',
  NEGOTIATION: 'os-badge-warn',
  WON: 'os-badge-good',
  LOST: 'os-badge-bad',
  ACTIVE: 'os-badge-good',
  ON_HOLD: 'os-badge-warn',
  COMPLETED: 'os-badge-good',
  CANCELLED: 'os-badge-bad',
  TODO: 'os-badge-neutral',
  IN_PROGRESS: 'os-badge-accent',
  BLOCKED: 'os-badge-bad',
  REVIEW: 'os-badge-warn',
  DONE: 'os-badge-good',
  PENDING: 'os-badge-neutral',
  SUBMITTED: 'os-badge-warn',
  ACCEPTED: 'os-badge-good',
  REJECTED: 'os-badge-bad',
  DRAFT: 'os-badge-neutral',
  SENT: 'os-badge-accent',
  HOT: 'os-badge-bad',
  WARM: 'os-badge-warn',
  COLD: 'os-badge-accent',
  UNKNOWN: 'os-badge-neutral',
  URGENT: 'os-badge-bad',
  HIGH: 'os-badge-warn',
  MEDIUM: 'os-badge-accent',
  LOW: 'os-badge-neutral',
  ONBOARDING: 'os-badge-warn',
  PAUSED: 'os-badge-warn',
  CHURNED: 'os-badge-bad',
  SCHEDULED: 'os-badge-accent',
  NO_SHOW: 'os-badge-bad',
};

export function Badge({ value, label }: { value: string | null | undefined; label?: string }) {
  if (!value) return <span className="os-badge os-badge-neutral">—</span>;
  const tone = BADGE_TONE[value] ?? 'os-badge-neutral';
  return <span className={`os-badge ${tone}`}>{label ?? humanize(value)}</span>;
}

export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  className = '',
  ...rest
}: {
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const variantClass = { primary: 'os-btn-primary', secondary: 'os-btn-secondary', ghost: 'os-btn-ghost', danger: 'os-btn-danger' }[variant];
  const sizeClass = size === 'sm' ? 'os-btn-sm' : '';
  return (
    <button className={`os-btn ${variantClass} ${sizeClass} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="os-field">
      <span className="os-label">{label}</span>
      {children}
      {error ? <span className="os-error">{error}</span> : null}
    </label>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className="os-input" {...props} />;
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className="os-textarea" {...props} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className="os-select" {...props} />;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="os-empty">{children}</div>;
}

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return <div className="os-empty">{label}</div>;
}

export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Rendered via a portal straight onto <body> — a modal opened from inside
  // any ancestor with backdrop-filter/transform (e.g. the topbar's blurred
  // header) would otherwise have its `position: fixed` backdrop contained by
  // that ancestor instead of covering the viewport.
  //
  // Every --os-* custom property lives on :root (see admin.css), not `.os`,
  // specifically so this still works: CSS custom property inheritance
  // follows the DOM tree, not the React tree, and a portaled modal sits
  // outside `.os` in the DOM even though it's nested under it in React.
  return createPortal(
    <div className="os-modal-backdrop" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div className="os-modal" style={wide ? { maxWidth: 760 } : undefined}>
        <div className="flex items-center justify-between border-b border-[var(--os-border)] px-6 py-4">
          <h3 className="os-heading text-[16px] font-semibold">{title}</h3>
          <button onClick={onClose} className="os-btn-ghost os-btn os-btn-sm" aria-label="Close">
            Close
          </button>
        </div>
        <div className="max-h-[75vh] overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function PillTabs<T extends string>({ value, onChange, options }: { value: T; onChange: (value: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div className="os-pill-tabs">
      {options.map((option) => (
        <button
          key={option.value}
          className={`os-pill-tab ${value === option.value ? 'is-active' : ''}`}
          onClick={() => onChange(option.value)}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function formatDate(value: string | null | undefined, withTime = false): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const opts: Intl.DateTimeFormatOptions = withTime
    ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', year: 'numeric' };
  return date.toLocaleString('en-GB', opts);
}

export function formatCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
}

export function relativeDay(value: string): string {
  const date = new Date(value);
  const today = new Date();
  const diffMs = new Date(date.toDateString()).getTime() - new Date(today.toDateString()).getTime();
  const diffDays = Math.round(diffMs / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  if (diffDays > 1 && diffDays <= 6) return `In ${diffDays} days`;
  if (diffDays < -1 && diffDays >= -6) return `${Math.abs(diffDays)} days ago`;
  return formatDate(value);
}

export { humanize };
