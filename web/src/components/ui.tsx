import type { ReactNode } from 'react';
import { DOMAIN_LABELS, initials } from '../lib/format';
import { Icon } from './icons';

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="spinner-wrap" role="status">
      <span className="spinner" />
      {label && <span className="muted">{label}</span>}
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="note note-error" role="alert">
      <span>{message}</span>
      {onRetry && <button className="btn btn-small" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p className="muted">{children}</p>}
    </div>
  );
}

const AVATAR_COLOURS = ['var(--yellow)', 'var(--pink)', 'var(--cyan)', 'var(--lime)', 'var(--violet)', 'var(--orange)'];

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  // A stable colour per person, derived from their name.
  const colour = AVATAR_COLOURS[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % AVATAR_COLOURS.length];
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.36, background: colour }} aria-hidden>
      {initials(name)}
    </span>
  );
}

export function Chip({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'accent' | 'good' | 'warn' | 'muted' }) {
  return <span className={`chip chip-${tone}`}>{children}</span>;
}

export const DomainChip = ({ domain }: { domain: string }) => <Chip tone="accent">{DOMAIN_LABELS[domain] ?? domain}</Chip>;

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {action}
    </header>
  );
}

export function Bar({ value, tone = 'accent' }: { value: number; tone?: 'accent' | 'good' | 'warn' }) {
  return (
    <span className="bar" aria-hidden>
      <span className={`bar-fill bar-${tone}`} style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }} />
    </span>
  );
}

export function SocialLinks({ githubUrl, linkedinUrl, compact }: { githubUrl?: string; linkedinUrl?: string; compact?: boolean }) {
  const gh = githubUrl?.trim();
  const li = linkedinUrl?.trim();
  if (!gh && !li) return null;
  return (
    <div className="row-wrap" style={{ gap: 6 }}>
      {gh && (
        <a className={`social-link${compact ? ' social-link-sm' : ''}`} href={gh} target="_blank" rel="noopener noreferrer" aria-label="GitHub profile">
          <Icon name="github" size={compact ? 14 : 16} />
          <span>GitHub</span>
        </a>
      )}
      {li && (
        <a className={`social-link${compact ? ' social-link-sm' : ''}`} href={li} target="_blank" rel="noopener noreferrer" aria-label="LinkedIn profile">
          <Icon name="linkedin" size={compact ? 14 : 16} />
          <span>LinkedIn</span>
        </a>
      )}
    </div>
  );
}
