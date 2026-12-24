'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import type { SessionUser } from '@/lib/auth/server';

interface NavItem {
  href: string;
  label: string;
  hint?: string;
  match: (pathname: string) => boolean;
  badge?: number;
  icon: ReactNode;
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const icons = {
  desk: (
    <Icon>
      <path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2V3Z" />
      <path d="M9 8h6M9 12h6M9 16h3" />
    </Icon>
  ),
  dues: (
    <Icon>
      <path d="M4 19V5M4 19h16" />
      <path d="M8 16v-4M12 16V8M16 16v-6M20 16V6" />
    </Icon>
  ),
  reversals: (
    <Icon>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </Icon>
  ),
  cover: (
    <Icon>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M8 3v4M16 3v4M3 10h18M9 15l2 2 4-4" />
    </Icon>
  ),
  timetable: (
    <Icon>
      <rect x="3" y="4" width="18" height="17" rx="3" />
      <path d="M3 9h18M3 14h18M9 4v17M15 4v17" />
    </Icon>
  ),
};

function initials(name: string): string {
  return name
    .replace(/^(Dr\.|Mr\.|Mrs\.|Ms\.)\s+/i, '')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export default function AppShell({
  user,
  pendingReversals,
  children,
}: {
  user: SessionUser;
  pendingReversals: number;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  const nav: NavItem[] =
    user.role === 'CASHIER'
      ? [
          {
            href: '/desk',
            label: 'Fee desk',
            hint: 'Find a student, take a payment',
            match: (p) => p === '/desk' || p.startsWith('/desk/') || p.startsWith('/receipts/'),
            icon: icons.desk,
          },
        ]
      : [
          {
            href: '/dues',
            label: 'Dues by class',
            hint: 'Filter, review and export',
            match: (p) => p === '/dues' || p.startsWith('/students/') || p.startsWith('/receipts/'),
            icon: icons.dues,
          },
          {
            href: '/reversals',
            label: 'Reversals',
            hint: 'Approve or reject requests',
            match: (p) => p.startsWith('/reversals'),
            badge: pendingReversals,
            icon: icons.reversals,
          },
          {
            href: '/cover',
            label: 'Cover planner',
            hint: 'Daily absence cover',
            match: (p) => p === '/cover' || (p.startsWith('/cover/') && !p.startsWith('/cover/timetable')),
            icon: icons.cover,
          },
          {
            href: '/cover/timetable',
            label: 'Weekly timetable',
            hint: 'Enter or adjust periods',
            match: (p) => p.startsWith('/cover/timetable'),
            icon: icons.timetable,
          },
        ];

  async function logout() {
    setLoggingOut(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link href={user.role === 'PRINCIPAL' ? '/dues' : '/desk'} className="brand brand--light sidebar-brand">
          <span className="brand-mark" aria-hidden="true">
            A<span className="brand-dot" />
          </span>
          <span className="brand-text">
            <strong>Aryavrut</strong>
            <small>{user.role === 'PRINCIPAL' ? "Principal's office" : 'Fee counter'}</small>
          </span>
        </Link>

        <nav className="sidebar-nav" aria-label="Main navigation">
          <p className="nav-section-label">
            {user.role === 'PRINCIPAL' ? 'School office' : 'Counter'}
          </p>
          {nav.map((item) => {
            const active = item.match(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`nav-item${active ? ' nav-item--active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                <span className="nav-icon">{item.icon}</span>
                <span className="nav-text">
                  <strong>{item.label}</strong>
                  {item.hint ? <small>{item.hint}</small> : null}
                </span>
                {item.badge ? <span className="nav-badge">{item.badge}</span> : null}
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-note">
          {user.role === 'CASHIER' ? (
            <>
              <span className="sidebar-note-kicker">Today at the counter</span>
              <p>Fees first, then late fee. Every receipt is final — corrections go to the principal.</p>
            </>
          ) : (
            <>
              <span className="sidebar-note-kicker">Academic year 2026–27</span>
              <p>Q4 is invoiced from 1 January and due on 10 January.</p>
            </>
          )}
        </div>

        <div className="sidebar-user">
          <span className={`avatar ${user.role === 'PRINCIPAL' ? 'avatar--green' : 'avatar--amber'}`}>
            {initials(user.fullName)}
          </span>
          <span className="sidebar-user-copy">
            <strong>{user.fullName}</strong>
            <small>{user.role === 'PRINCIPAL' ? 'Principal' : 'Cashier'}</small>
          </span>
          <button
            type="button"
            className="icon-btn icon-btn--onDark"
            onClick={() => void logout()}
            disabled={loggingOut}
            title="Sign out"
            aria-label="Sign out"
          >
            <Icon>
              <path d="M10 17l5-5-5-5M15 12H3" />
              <path d="M15 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
            </Icon>
          </button>
        </div>
      </aside>

      <main className="app-main">{children}</main>
    </div>
  );
}
