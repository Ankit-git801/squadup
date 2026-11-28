import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { validateGitHubUrl, validateLinkedInUrl } from '../lib/socialUrls';
import type { Profile } from '../types';
import { Icon } from '../components/icons';
import { ErrorNote } from '../components/ui';

type AuthResponse = { token: string; user: Profile };

export function LoginPage() {
  const { signIn } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ githubUrl?: string; linkedinUrl?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  async function submit(body: Record<string, string>, path: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<AuthResponse>(path, { body });
      signIn(res.token, res.user);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function switchMode(next: 'login' | 'register') {
    setMode(next);
    setError(null);
    setFieldErrors({});
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mode === 'login') {
      submit({ email, password }, '/auth/login');
      return;
    }
    const ghError = validateGitHubUrl(githubUrl);
    const liError = validateLinkedInUrl(linkedinUrl);
    if (ghError || liError) {
      setFieldErrors({ githubUrl: ghError ?? undefined, linkedinUrl: liError ?? undefined });
      setError(ghError || liError);
      return;
    }
    setFieldErrors({});
    const payload: Record<string, string> = { name, email, password };
    if (githubUrl.trim()) payload.githubUrl = githubUrl.trim();
    if (linkedinUrl.trim()) payload.linkedinUrl = linkedinUrl.trim();
    submit(payload, '/auth/register');
  }

  return (
    <div className="login">
      <section className="login-hero">
        <img src="/favicon.svg" alt="" width={56} height={56} />
        <h1>Find your hackathon team in <mark>minutes</mark></h1>
        <p>SquadUp matches students by skills, availability and interests, and an AI concierge drafts the intros for you.</p>
        <ul>
          <li>Browse projects and join with a QR code</li>
          <li>Tell the concierge who you need, by voice or text</li>
          <li>See exactly why each person was matched</li>
          <li>Nothing is sent until you approve it</li>
        </ul>
      </section>
      <section className="login-form">
        <form className="card" onSubmit={onSubmit}>
          <div className="tabs" role="tablist">
            <button type="button" className={`tab${mode === 'login' ? ' active' : ''}`} onClick={() => switchMode('login')}>Sign in</button>
            <button type="button" className={`tab${mode === 'register' ? ' active' : ''}`} onClick={() => switchMode('register')}>Create account</button>
          </div>
          {mode === 'register' && (
            <label className="field">
              <span>Full name</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoComplete="name" />
            </label>
          )}
          <label className="field">
            <span>Email</span>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </label>
          <label className="field">
            <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              Password
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 12, fontWeight: 'bold' }}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </span>
            <input className="input" type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'register' ? 8 : 1}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </label>
          {mode === 'register' && (
            <>
              <label className="field">
                <span><Icon name="github" size={14} /> GitHub Profile URL</span>
                <input
                  className="input"
                  type="url"
                  value={githubUrl}
                  onChange={(e) => {
                    setGithubUrl(e.target.value);
                    if (fieldErrors.githubUrl) setFieldErrors((f) => ({ ...f, githubUrl: undefined }));
                  }}
                  placeholder="https://github.com/username"
                  maxLength={200}
                  autoComplete="url"
                />
                {fieldErrors.githubUrl && <span className="field-error" role="alert">{fieldErrors.githubUrl}</span>}
              </label>
              <label className="field">
                <span><Icon name="linkedin" size={14} /> LinkedIn Profile URL</span>
                <input
                  className="input"
                  type="url"
                  value={linkedinUrl}
                  onChange={(e) => {
                    setLinkedinUrl(e.target.value);
                    if (fieldErrors.linkedinUrl) setFieldErrors((f) => ({ ...f, linkedinUrl: undefined }));
                  }}
                  placeholder="https://www.linkedin.com/in/username/"
                  maxLength={250}
                  autoComplete="url"
                />
                {fieldErrors.linkedinUrl && <span className="field-error" role="alert">{fieldErrors.linkedinUrl}</span>}
              </label>
            </>
          )}
          {error && <ErrorNote message={error} />}
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Please wait' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
        </form>
      </section>
    </div>
  );
}
