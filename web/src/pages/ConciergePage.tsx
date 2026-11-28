import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { DOMAIN_LABELS, percent } from '../lib/format';
import { isNative, onNativeMessage, sendToNative } from '../lib/native';
import { useLoad } from '../lib/useLoad';
import type { Match, Proposal, TeamSummary, TraceStep, Weights } from '../types';
import { Avatar, Bar, Chip, ErrorNote, PageHeader, SocialLinks } from '../components/ui';
import { Icon } from '../components/icons';

const EXAMPLES = [
  'Build my team for a fintech hack (need React + backend + pitch)',
  'I need a designer and a mobile developer for a healthtech app',
  'Looking for an ML engineer and someone to pitch an edtech idea',
];

// Shown while the request is in flight; replaced by the real trace (with timings) when it returns.
const PLANNED_STEPS = ['Understanding your goal', 'Searching student profiles', 'Scoring and ranking matches', 'Drafting intro messages', 'Suggesting role split and next steps'];

const FACTORS: { key: keyof Weights; label: string }[] = [
  { key: 'skill', label: 'Skills' },
  { key: 'availability', label: 'Availability' },
  { key: 'interest', label: 'Interest' },
  { key: 'experience', label: 'Experience' },
];

const MODE_LABEL: Record<TraceStep['mode'], string> = { code: 'Code', llm: 'AI', fallback: 'Rules' };

interface Choice { userId: string; message: string; included: boolean }

// Browser speech recognition (Chrome, Safari). Inside the app the native microphone is used instead.
type SpeechCtor = new () => { lang: string; interimResults: boolean; start: () => void; stop: () => void; onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };
const BrowserSpeech: SpeechCtor | undefined = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

function weighted(match: Match, weights: Weights): number {
  const total = FACTORS.reduce((sum, f) => sum + weights[f.key], 0) || 1;
  return FACTORS.reduce((sum, f) => sum + (weights[f.key] / total) * match.breakdown[f.key], 0);
}

export function ConciergePage() {
  const [params] = useSearchParams();
  const teams = useLoad<{ items: TeamSummary[] }>('/teams/mine');
  const owned = useMemo(() => (teams.data?.items ?? []).filter((t) => t.isOwner && t.projectStatus === 'open'), [teams.data]);

  const [goal, setGoal] = useState('');
  const [projectId, setProjectId] = useState(params.get('projectId') ?? '');
  const [listening, setListening] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'running' | 'review' | 'sent'>('idle');
  const [stepsShown, setStepsShown] = useState(0);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [weights, setWeights] = useState<Weights | null>(null);
  const [projectTitle, setProjectTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ projectId: string; invitesSent: number } | null>(null);
  const recognition = useRef<InstanceType<SpeechCtor> | null>(null);

  // Voice: text recognised by the device arrives over the bridge and fills the goal box.
  useEffect(() => onNativeMessage((message) => {
    if (message.type !== 'VOICE_TEXT') return;
    // An empty result (permission denied, nothing heard) must not wipe what the user typed.
    if (message.text.trim()) setGoal(message.text);
    if (message.final) setListening(false);
  }), []);

  function toggleVoice() {
    if (isNative) {
      setListening(true);
      sendToNative({ type: 'START_VOICE' });
      return;
    }
    if (!BrowserSpeech) return;
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const rec = new BrowserSpeech();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.onresult = (event) => setGoal(Array.from(event.results as ArrayLike<any>).map((r) => r[0].transcript).join(' '));
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognition.current = rec;
    setListening(true);
    rec.start();
  }

  async function run() {
    setError(null);
    setPhase('running');
    setStepsShown(1);
    const ticker = setInterval(() => setStepsShown((n) => Math.min(n + 1, PLANNED_STEPS.length)), 500);
    try {
      const result = await api<Proposal>('/agent/run', { body: { goal: goal.trim(), ...(projectId ? { projectId } : {}) } });
      const next: Record<string, Choice> = {};
      for (const role of result.result.roles) {
        if (role.pick) next[role.role] = { userId: role.pick.user.id, message: role.pick.draft, included: true };
      }
      setProposal(result);
      setChoices(next);
      setWeights(result.result.weights);
      const domain = result.result.requirement.domain;
      setProjectTitle(domain === 'general' ? 'Hackathon team' : `${DOMAIN_LABELS[domain]} hackathon team`);
      setPhase('review');
    } catch (err) {
      setError(errorMessage(err));
      setPhase('idle');
    } finally {
      clearInterval(ticker);
    }
  }

  const setChoice = (role: string, patch: Partial<Choice>) =>
    setChoices((current) => ({ ...current, [role]: { ...current[role], ...patch } }));

  async function redraft(role: string, tone: string) {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ message: string }>(`/agent/proposals/${proposal.id}/redraft`, { body: { role, userId: choices[role].userId, tone } });
      setChoice(role, { message: res.message });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!proposal) return;
    setBusy(true);
    setError(null);
    try {
      const picks = Object.entries(choices).filter(([, c]) => c.included && c.message.trim()).map(([role, c]) => ({ role, userId: c.userId, message: c.message.trim() }));
      const res = await api<{ projectId: string; invitesSent: number }>(`/agent/proposals/${proposal.id}/approve`, {
        body: { picks, ...(proposal.projectId ? {} : { projectTitle: projectTitle.trim() || undefined }) },
      });
      setSent(res);
      setPhase('sent');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function discard() {
    if (proposal) await api(`/agent/proposals/${proposal.id}/reject`, { method: 'POST' }).catch(() => {});
    reset();
  }

  function reset() {
    setProposal(null);
    setChoices({});
    setSent(null);
    setPhase('idle');
    setError(null);
  }

  const includedCount = Object.values(choices).filter((c) => c.included && c.message.trim()).length;
  const canSpeak = isNative || Boolean(BrowserSpeech);

  return (
    <>
      <PageHeader title="AI concierge" subtitle="Say who you need. The concierge finds matches, explains why, and drafts the intros. Nothing is sent until you approve." />

      {phase !== 'sent' && (
        <section className="card goal-box">
          <div className="goal-row">
            <textarea className="textarea" rows={3} value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={500}
              placeholder="e.g. Build my team for a fintech hack (need React + backend + pitch)" aria-label="Your goal" disabled={phase === 'running'} />
            {canSpeak && (
              <button className={`mic${listening ? ' listening' : ''}`} onClick={toggleVoice} aria-label={listening ? 'Stop listening' : 'Speak your goal'} disabled={phase === 'running'}>
                <Icon name="mic" size={24} />
              </button>
            )}
          </div>
          {phase === 'idle' && (
            <div className="stack" style={{ gap: 6 }}>
              <span className="muted small">Try an example:</span>
              {EXAMPLES.map((example) => (
                <button key={example} className="btn btn-small" style={{ justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'normal', height: 'auto', padding: '8px 12px' }} onClick={() => setGoal(example)}>
                  {example}
                </button>
              ))}
            </div>
          )}
          <div className="row-wrap">
            <select className="select" style={{ width: 'auto', maxWidth: '100%' }} value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project" disabled={phase !== 'idle'}>
              <option value="">Start a new project from this goal</option>
              {owned.map((t) => <option key={t.projectId} value={t.projectId}>For: {t.title}</option>)}
            </select>
            <button className="btn btn-primary" onClick={run} disabled={goal.trim().length < 8 || phase === 'running'}>
              <Icon name="spark" /> {phase === 'review' ? 'Run again' : 'Find my team'}
            </button>
          </div>
        </section>
      )}

      {error && <div style={{ marginTop: 14 }}><ErrorNote message={error} /></div>}

      {phase === 'running' && (
        <section className="card" style={{ marginTop: 18 }}>
          <h2>Working on it</h2>
          <div className="trace">
            {PLANNED_STEPS.map((label, i) => (
              <div key={label} className={`trace-step ${i < stepsShown - 1 ? 'done' : i === stepsShown - 1 ? 'running' : 'waiting'}`}>
                <span className="trace-dot">{i < stepsShown - 1 ? <Icon name="check" size={14} /> : i === stepsShown - 1 ? <span className="spinner" /> : null}</span>
                <span>{label}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {phase === 'review' && proposal && weights && (
        <div className="stack-lg" style={{ marginTop: 18 }}>
          <section className="card stack">
            <div className="spread">
              <h2>What the concierge did</h2>
              <Chip tone={proposal.result.llmUsed ? 'accent' : 'muted'}>{proposal.result.llmUsed ? 'AI + code' : 'Rules + code (no AI key set)'}</Chip>
            </div>
            <div className="trace">
              {proposal.result.trace.map((step) => (
                <div key={step.tool} className="trace-step done">
                  <span className="trace-dot"><Icon name="check" size={14} /></span>
                  <span><strong>{step.label}</strong><br /><span className="muted small">{step.detail}</span></span>
                  <span className="row"><Chip tone={step.mode === 'llm' ? 'accent' : 'default'}>{MODE_LABEL[step.mode]}</Chip><span className="muted small">{step.ms} ms</span></span>
                </div>
              ))}
            </div>
            <div className="row-wrap">
              <span className="muted small">Understood as:</span>
              <Chip tone="accent">{DOMAIN_LABELS[proposal.result.requirement.domain]}</Chip>
              {proposal.result.requirement.roles.map((r) => <Chip key={r.role}>{r.role}: {r.skills.join(', ')}</Chip>)}
            </div>
          </section>

          <section className="card stack">
            <div>
              <h2>How matches are scored</h2>
              <p className="muted small">The ranking is plain arithmetic, not an AI decision. Move the sliders to see how the ranking would change.</p>
            </div>
            {FACTORS.map((f) => (
              <label key={f.key} className="slider-row">
                <span>{f.label}</span>
                <input type="range" min={0} max={1} step={0.05} value={weights[f.key]} onChange={(e) => setWeights({ ...weights, [f.key]: Number(e.target.value) })} />
                <span className="muted">{percent(weights[f.key] / (FACTORS.reduce((s, x) => s + weights[x.key], 0) || 1))}</span>
              </label>
            ))}
            <button className="btn btn-small btn-ghost" style={{ justifySelf: 'start' }} onClick={() => setWeights(proposal.result.weights)}>Reset to default weights</button>
          </section>

          {proposal.result.roles.map((role) => {
            const options = [role.pick, ...role.alternates].filter((m): m is Match => Boolean(m))
              .sort((a, b) => weighted(b, weights) - weighted(a, weights) || a.user.name.localeCompare(b.user.name));
            const choice = choices[role.role];
            if (!options.length || !choice) {
              return (
                <section key={role.role} className="card">
                  <h2>{role.role}</h2>
                  <p className="muted">No student currently lists {role.skills.join(', ')}. Try different skills, or post the project so people can find you.</p>
                </section>
              );
            }
            const current = options.find((m) => m.user.id === choice.userId)!;
            const others = options.filter((m) => m.user.id !== choice.userId);
            return (
              <section key={role.role} className={`card match${choice.included ? '' : ' excluded'}`}>
                <div className="spread">
                  <div className="row-wrap"><h2>{role.role}</h2>{role.skills.map((s) => <Chip key={s}>{s}</Chip>)}</div>
                  <label className="row small">
                    <input type="checkbox" checked={choice.included} onChange={(e) => setChoice(role.role, { included: e.target.checked })} /> Invite
                  </label>
                </div>
                <div className="match-head">
                  <Avatar name={current.user.name} size={48} />
                  <div className="grow">
                    <strong>{current.user.name}</strong>
                    <div className="muted small">{current.user.headline}</div>
                    <SocialLinks githubUrl={current.user.githubUrl} linkedinUrl={current.user.linkedinUrl} compact />
                  </div>
                  <div className="score"><strong>{percent(weighted(current, weights))}</strong><div className="muted small">match</div></div>
                </div>
                <div className="why">
                  <strong className="small">Why this match</strong>
                  <div className="breakdown">
                    {FACTORS.map((f) => [
                      <span key={`${f.key}-l`}>{f.label}</span>,
                      <Bar key={`${f.key}-b`} value={current.breakdown[f.key]} tone={current.breakdown[f.key] >= 0.5 ? 'good' : 'warn'} />,
                      <span key={`${f.key}-v`}>{percent(current.breakdown[f.key])}</span>,
                    ])}
                  </div>
                  <ul className="reasons">{current.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
                </div>
                <label className="field">
                  <span>Intro message (edit before sending)</span>
                  <textarea className="textarea" rows={4} maxLength={1000} value={choice.message} onChange={(e) => setChoice(role.role, { message: e.target.value })} />
                </label>
                <div className="row-wrap">
                  <span className="muted small">Rewrite as:</span>
                  {['friendly', 'formal', 'short'].map((tone) => (
                    <button key={tone} className="btn btn-small" disabled={busy} onClick={() => redraft(role.role, tone)}>{tone[0].toUpperCase() + tone.slice(1)}</button>
                  ))}
                </div>
                {others.length > 0 && (
                  <div className="stack">
                    <span className="muted small">Other good matches</span>
                    {others.map((alt) => (
                      <div key={alt.user.id} className="alt">
                        <Avatar name={alt.user.name} size={32} />
                        <div className="grow"><strong>{alt.user.name}</strong><div className="muted small">{alt.matchedSkills.join(', ')} · {percent(weighted(alt, weights))} match</div></div>
                        <button className="btn btn-small" onClick={() => setChoice(role.role, { userId: alt.user.id, message: alt.draft })}><Icon name="swap" size={16} /> Swap in</button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}

          <section className="card stack">
            <h2>Suggested role split</h2>
            {proposal.result.roleSplit.map((m) => (
              <div key={m.userId}>
                <strong>{m.name}</strong> <Chip tone="accent">{m.role}</Chip>
                <ul className="reasons" style={{ marginTop: 6 }}>{m.responsibilities.map((r) => <li key={r}>{r}</li>)}</ul>
              </div>
            ))}
            <div className="divider" />
            <h3>Next steps</h3>
            <ol className="reasons">{proposal.result.nextSteps.map((s) => <li key={s}>{s}</li>)}</ol>
          </section>

          <div className="sticky-actions">
            {proposal.projectId ? (
              <span className="muted small">Invites will be added to your project.</span>
            ) : (
              <label className="row grow" style={{ minWidth: 220 }}>
                <span className="muted small" style={{ whiteSpace: 'nowrap' }}>Project name</span>
                <input className="input" value={projectTitle} onChange={(e) => setProjectTitle(e.target.value)} maxLength={100} />
              </label>
            )}
            <div className="row">
              <button className="btn btn-ghost" onClick={discard} disabled={busy}>Discard</button>
              <button className="btn btn-primary" onClick={approve} disabled={busy || includedCount === 0}>
                <Icon name="check" /> Approve and send {includedCount} invite{includedCount === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        </div>
      )}

      {phase === 'sent' && sent && (
        <section className="card stack" style={{ maxWidth: 560 }}>
          <div className="note note-good">
            <span>{sent.invitesSent} invite{sent.invitesSent === 1 ? '' : 's'} sent. Each person got your message and a notification.</span>
          </div>
          <p className="muted">They can accept or decline from their inbox. You will be notified when they reply.</p>
          <div className="row">
            <Link className="btn btn-primary" to={`/projects/${sent.projectId}`}>Open the project</Link>
            <button className="btn" onClick={() => { setGoal(''); reset(); }}>Start another</button>
          </div>
        </section>
      )}
    </>
  );
}
