import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigation } from '../lib/navigation';
import { useAuth } from './auth';
import { api, ApiError } from './api';
import { apiUrl } from './config';
import { useDebounced } from './hooks';
import { Button, Field, Modal, TextInput } from './ui';
import { ROLE_LABELS } from '../../shared/types';
import type { NavItem } from '../../shared/permissions';

type SearchResult = { type: string; id: number; title: string; subtitle: string; href: string };
type NotificationItem = {
  id: number;
  type: string;
  title: string;
  message: string | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
};

const GROUP_ORDER = ['Overview', 'Sales', 'Delivery', 'Knowledge', 'System'] as const;

export function AdminShell({ children }: { children: React.ReactNode }) {
  const { pathname, navigate } = useNavigation();
  const { user, navigation, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => setSidebarOpen(false), [pathname]);

  const grouped = GROUP_ORDER.map((group) => ({
    group,
    items: navigation.filter((item) => item.group === group),
  })).filter((section) => section.items.length > 0);

  /*
    A role can hold several dashboard grants (the CEO holds all four), and every
    one of them links to `/admin` — the dashboard page stacks whichever sections
    the role may see. Marking each of those links active would highlight four
    rows at once, so only the first match is treated as the current page.
  */
  const activeItem = navigation.find((item) => isActive(pathname, item)) ?? null;

  return (
    <div className="os">
      <div className="os-shell">
        <aside className={`os-sidebar ${sidebarOpen ? 'is-open' : ''}`}>
          <div className="flex flex-col gap-2.5 border-b border-white/8 px-5 py-6">
            <img src="/AurelisWhite.png" alt="Aurelis Digital" className="h-8 w-auto self-start object-contain" />
            <p className="os-mono text-[9.5px] uppercase tracking-[0.16em] text-white/40">Aurelis OS · Internal Operations</p>
          </div>

          <nav className="flex-1 pb-6">
            {grouped.map((section) => (
              <div key={section.group}>
                <p className="os-sidebar-group-label">{section.group}</p>
                {section.items.map((item) => (
                  <a
                    key={`${item.href}-${item.label}`}
                    href={item.href}
                    onClick={(event) => {
                      event.preventDefault();
                      navigate(item.href);
                    }}
                    className={`os-nav-link ${item === activeItem ? 'is-active' : ''}`}
                  >
                    {item.label}
                  </a>
                ))}
              </div>
            ))}
          </nav>

          <div className="border-t border-white/10 px-5 py-4">
            <p className="truncate text-[13px] font-semibold tracking-[-0.005em] text-white">{user?.name}</p>
            <p className="os-mono mt-0.5 text-[10px] uppercase tracking-[0.12em] text-white/40">
              {user ? ROLE_LABELS[user.role] : ''}
            </p>
            <button
              className="os-mono mt-3 text-[10.5px] uppercase tracking-[0.14em] text-white/50 transition-colors hover:text-white"
              onClick={() => logout()}
            >
              Sign out →
            </button>
          </div>
        </aside>

        {sidebarOpen ? <div className="fixed inset-0 z-40 bg-black/30 md:hidden" onClick={() => setSidebarOpen(false)} /> : null}

        <div className="min-w-0">
          <header className="os-topbar">
            <button className="os-btn os-btn-ghost os-btn-sm shrink-0 md:hidden" onClick={() => setSidebarOpen(true)}>
              Menu
            </button>
            <GlobalSearch navigate={navigate} />
            <div className="flex-1" />
            <NotificationsMenu navigate={navigate} />
            <AccountMenu />
          </header>
          <main className="os-main">{children}</main>
        </div>
      </div>
    </div>
  );
}

function isActive(pathname: string, item: NavItem): boolean {
  if (item.href === '/admin') return pathname === '/admin';
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function GlobalSearch({ navigate }: { navigate: (href: string) => void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const debounced = useDebounced(query, 250);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (debounced.trim().length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    api.get<{ results: SearchResult[] }>(`/search?q=${encodeURIComponent(debounced.trim())}`).then((data) => {
      if (!cancelled) setResults(data.results);
    });
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <div ref={boxRef} className="relative w-full max-w-sm">
      <input
        className="os-input w-full"
        placeholder="Search companies, leads, projects…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && results.length > 0 ? (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 max-h-80 overflow-y-auto os-card">
          {results.map((result) => (
            <button
              key={`${result.type}-${result.id}`}
              className="flex w-full flex-col items-start gap-0.5 border-b border-[var(--os-border-soft)] px-4 py-2.5 text-left last:border-b-0 hover:bg-[#fafbfc]"
              onClick={() => {
                navigate(result.href);
                setOpen(false);
                setQuery('');
              }}
            >
              <span className="text-[13px] font-medium text-[var(--os-ink)]">{result.title}</span>
              <span className="os-mono text-[10px] uppercase text-[var(--os-faint)]">
                {result.type} · {result.subtitle}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function NotificationsMenu({ navigate }: { navigate: (href: string) => void }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    const data = await api.get<{ notifications: NotificationItem[]; unread: number }>('/notifications');
    setItems(data.notifications);
    setUnread(data.unread);
  };

  useEffect(() => {
    load();
    // Fallback for dropped SSE connections / buffering proxies — the stream
    // below is what makes this feel instant.
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    // withCredentials is what carries the session cookie when the API is on
    // another origin; without it the stream authenticates as anonymous and
    // closes immediately.
    const source = new EventSource(apiUrl('/notifications/stream'), { withCredentials: true });
    source.addEventListener('notification', (event) => {
      const notification = JSON.parse((event as MessageEvent).data) as NotificationItem;
      setItems((current) => [notification, ...current.filter((item) => item.id !== notification.id)].slice(0, 100));
      setUnread((count) => count + 1);
      // Lets any open dashboard/list refresh its own data without a manual
      // reload — e.g. a new website lead landing while the CEO is watching.
      window.dispatchEvent(new CustomEvent('aurelis:notification', { detail: notification }));
    });
    source.onerror = () => {
      // EventSource retries on its own; nothing to do here besides letting
      // the 60s poll cover the gap until it reconnects.
    };
    return () => source.close();
  }, []);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <div ref={boxRef} className="relative">
      <button
        className="os-btn os-btn-ghost os-btn-sm relative shrink-0"
        onClick={() => setOpen((v) => !v)}
        aria-label="Notifications"
      >
        {/* The full word needs more room than a phone topbar has; the bell
            keeps the control (and its unread badge) reachable at every width. */}
        <span className="hidden sm:inline">Notifications</span>
        <span aria-hidden="true" className="sm:hidden">🔔</span>
        {unread > 0 ? (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--os-bad)] px-1 text-[9px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="absolute right-0 top-[calc(100%+6px)] z-30 w-96 max-h-[28rem] overflow-y-auto os-card">
          <div className="flex items-center justify-between border-b border-[var(--os-border-soft)] px-4 py-3">
            <span className="os-heading text-[13px] font-semibold">Notifications</span>
            {unread > 0 ? (
              <button
                className="os-mono text-[10px] uppercase text-[var(--os-accent)]"
                onClick={async () => {
                  await api.post('/notifications/read-all');
                  load();
                }}
              >
                Mark all read
              </button>
            ) : null}
          </div>
          {items.length === 0 ? (
            <div className="os-empty">You're all caught up.</div>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                className={`flex w-full flex-col items-start gap-0.5 border-b border-[var(--os-border-soft)] px-4 py-3 text-left last:border-b-0 hover:bg-[#fafbfc] ${
                  item.readAt ? 'opacity-60' : ''
                }`}
                onClick={async () => {
                  if (!item.readAt) await api.post(`/notifications/${item.id}/read`);
                  setOpen(false);
                  if (item.href) navigate(item.href);
                  load();
                }}
              >
                <span className="text-[13px] font-medium text-[var(--os-ink)]">{item.title}</span>
                {item.message ? <span className="text-[12px] text-[var(--os-muted)]">{item.message}</span> : null}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Every role reaches Change Password and Sign Out from here — the topbar,
 * so it's always visible regardless of sidebar/viewport state (the sidebar
 * also keeps its own Sign Out link for the collapsed-on-mobile case).
 */
function AccountMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  return (
    <div ref={boxRef} className="relative">
      <button className="os-btn os-btn-ghost os-btn-sm shrink-0" onClick={() => setOpen((v) => !v)}>
        {/* Full name on desktop, first name on phones — the menu itself still
            shows the full name and role once opened. */}
        <span className="hidden sm:inline">{user?.name ?? 'Account'}</span>
        <span className="sm:hidden">{user?.name?.split(' ')[0] ?? 'Account'}</span>
      </button>
      {open ? (
        <div className="absolute right-0 top-[calc(100%+6px)] z-30 w-56 os-card">
          <div className="border-b border-[var(--os-border-soft)] px-4 py-3">
            <p className="truncate text-[13px] font-medium text-[var(--os-ink)]">{user?.name}</p>
            <p className="os-mono mt-0.5 text-[10px] uppercase text-[var(--os-faint)]">{user ? ROLE_LABELS[user.role] : ''}</p>
          </div>
          <button
            className="block w-full px-4 py-2.5 text-left text-[13px] text-[var(--os-ink)] hover:bg-[#fafbfc]"
            onClick={() => {
              setOpen(false);
              setChangePasswordOpen(true);
            }}
          >
            Change password
          </button>
          <button
            className="block w-full px-4 py-2.5 text-left text-[13px] text-[var(--os-bad)] hover:bg-[#fafbfc]"
            onClick={() => {
              setOpen(false);
              logout();
            }}
          >
            Sign out
          </button>
        </div>
      ) : null}

      {changePasswordOpen ? <ChangePasswordModal onClose={() => setChangePasswordOpen(false)} /> : null}
    </div>
  );
}

function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title="Change password" onClose={onClose}>
      {done ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-[var(--os-ink)]">Your password has been changed. You're still signed in on this device.</p>
          <div className="flex justify-end">
            <Button variant="primary" onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Field label="Current password">
            <TextInput
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </Field>
          <Field label="New password">
            <TextInput
              type="password"
              autoComplete="new-password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 10 characters, mixed case, a number"
            />
          </Field>
          <Field label="Confirm new password">
            <TextInput
              type="password"
              autoComplete="new-password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </Field>
          {error ? <p className="os-error">{error}</p> : null}
          <p className="text-xs text-[var(--os-faint)]">Changing your password signs out every other device using this account.</p>
          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={submitting}>{submitting ? 'Saving…' : 'Change password'}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
