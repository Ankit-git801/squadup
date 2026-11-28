import type { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/theme';
import { isNative } from '../lib/native';
import { useLoad } from '../lib/useLoad';
import type { Notification, WorkspaceSummary } from '../types';
import { Avatar } from './ui';
import { Icon } from './icons';

const NAV = [
  { to: '/', label: 'Projects', icon: 'feed' },
  { to: '/concierge', label: 'Concierge', icon: 'spark' },
  { to: '/teams', label: 'My teams', icon: 'team' },
  { to: '/space', label: 'SquadSpace', icon: 'hash' },
  { to: '/inbox', label: 'Inbox', icon: 'inbox' },
  { to: '/dashboard', label: 'Dashboard', icon: 'chart' },
];

export function Layout({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const { mode, toggle } = useTheme();
  const location = useLocation();
  const { data } = useLoad<{ items: Notification[]; unread: number }>('/notifications');
  const { data: spaces } = useLoad<{ items: WorkspaceSummary[] }>('/workspaces');
  const unread = data?.unread ?? 0;
  const spaceUnread = (spaces?.items ?? []).reduce((sum, w) => sum + (w.unreadCount || 0), 0);

  // Inside the app the native shell draws the tab bar, so the web layer shows content only.
  if (isNative) return <main className={location.pathname.startsWith('/space') ? 'space-native' : 'content content-native'}>{children}</main>;

  // SquadSpace uses a full-bleed 4-panel Discord-style desktop workspace layout.
  if (location.pathname.startsWith('/space')) return <div className="space-viewport">{children}</div>;

  return (
    <div className="shell">
      <aside className="sidebar">
        <NavLink to="/" className="brand">
          <img src="/favicon.svg" alt="" width={34} height={34} />
          <span>SquadUp</span>
        </NavLink>
        <nav className="nav">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === '/'} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {item.to === '/inbox' && unread > 0 && <span className="badge">{unread}</span>}
              {item.to === '/space' && spaceUnread > 0 && <span className="badge">{spaceUnread}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <button className="nav-link" onClick={toggle}>
            <Icon name={mode === 'dark' ? 'sun' : 'moon'} />
            <span>{mode === 'dark' ? 'Light mode' : 'Dark mode'}</span>
          </button>
          {user && (
            <NavLink to="/profile" className={({ isActive }) => `nav-link me${isActive ? ' active' : ''}`}>
              <Avatar name={user.name} size={28} />
              <span>{user.name}</span>
            </NavLink>
          )}
          <button className="nav-link" onClick={signOut}>
            <Icon name="out" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>
      <div className="main-col">
        <header className="topbar">
          <NavLink to="/" className="brand">
            <img src="/favicon.svg" alt="" width={28} height={28} />
            <span>SquadUp</span>
          </NavLink>
          <div className="row">
            <button className="btn btn-ghost btn-small" onClick={toggle} aria-label="Toggle theme">
              <Icon name={mode === 'dark' ? 'sun' : 'moon'} />
            </button>
            {user && <NavLink to="/profile" aria-label="Profile"><Avatar name={user.name} size={30} /></NavLink>}
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
