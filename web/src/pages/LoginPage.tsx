import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Profile } from '../types';
import { ErrorNote } from '../components/ui';

type AuthResponse = { token: string; user: Profile };

export function LoginPage() {
  const { signIn } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mode === 'login') submit({ email, password }, '/auth/login');
    else submit({ name, email, password }, '/auth/register');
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
            <button type="button" className={`tab${mode === 'login' ? ' active' : ''}`} onClick={() => setMode('login')}>Sign in</button>
            <button type="button" className={`tab${mode === 'register' ? ' active' : ''}`} onClick={() => setMode('register')}>Create account</button>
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
            <span>Password</span>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'register' ? 8 : 1}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </label>
          {error && <ErrorNote message={error} />}
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Please wait' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
          <button type="button" className="btn" disabled={busy} onClick={() => submit({ email: 'demo@squadup.app', password: 'demo1234' }, '/auth/login')}>
            Use the demo account
          </button>
        </form>
      </section>
    </div>
  );
}
