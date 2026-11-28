import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/theme';
import { isNative } from '../lib/native';
import { useLoad } from '../lib/useLoad';
import type { Notification } from '../types';
import { Avatar } from './ui';
import { Icon } from './icons';

const NAV = [
  { to: '/', label: 'Projects', icon: 'feed' },
  { to: '/concierge', label: 'Concierge', icon: 'spark' },
  { to: '/teams', label: 'My teams', icon: 'team' },
  { to: '/inbox', label: 'Inbox', icon: 'inbox' },
  { to: '/dashboard', label: 'Dashboard', icon: 'chart' },
];

export function Layout({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const { mode, toggle } = useTheme();
  const { data } = useLoad<{ items: Notification[]; unread: number }>('/notifications');
  const unread = data?.unread ?? 0;

  // Inside the app the native shell draws the tab bar, so the web layer shows content only.
  if (isNative) return <main className="content content-native">{children}</main>;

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
