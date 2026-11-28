import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { api, errorMessage } from '../lib/api';
import { joinUrl } from '../lib/bridge';
import { useLoad } from '../lib/useLoad';
import type { ProjectDetail } from '../types';
import { Avatar, Chip, DomainChip, ErrorNote, PageHeader, SocialLinks, Spinner } from '../components/ui';
import { Icon } from '../components/icons';

/** Keyed by id, so moving from one project to another starts from a clean state. */
export function ProjectPage() {
  const { id } = useParams();
  return <ProjectView key={id} id={id!} />;
}

function ProjectView({ id }: { id: string }) {
  const navigate = useNavigate();
  const { data: project, error, loading, reload } = useLoad<ProjectDetail>(`/projects/${id}`);
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function act(run: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setActionError(null);
    try {
      await run();
      if (done) setNotice(done);
      reload();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !project) return <Spinner label="Loading project" />;
  if (error || !project) return <ErrorNote message={error ?? 'Project not found'} onRetry={reload} />;

  const active = project.members.filter((m) => m.status === 'active');
  const requested = project.members.filter((m) => m.status === 'requested');
  const invited = project.members.filter((m) => m.status === 'invited');
  const openRoles = project.roles.filter((r) => !r.filled);

  return (
    <>
      <PageHeader
        title={project.title}
        subtitle={`Started by ${project.owner.name}`}
        action={(
          <div className="row-wrap">
            {project.workspaceId && (
              <Link className="btn" to={`/space/${project.workspaceId}`}><Icon name="hash" /> Open SquadSpace</Link>
            )}
            {project.isOwner && project.status === 'open' && (
              <Link className="btn btn-primary" to={`/concierge?projectId=${project.id}`}><Icon name="spark" /> Find teammates with AI</Link>
            )}
          </div>
        )}
      />
      <div className="two-col">
        <div className="stack-lg">
          <section className="card stack">
            <div className="row-wrap">
              <DomainChip domain={project.domain} />
              <Chip tone={project.status === 'open' ? 'good' : 'warn'}>{project.status === 'open' ? 'Open' : project.status === 'full' ? 'Team full' : 'Closed'}</Chip>
              <Chip>{project.memberCount}/{project.teamSize} members</Chip>
            </div>
            <p>{project.description || 'No description yet.'}</p>
          </section>

          <section className="card stack">
            <h2>Roles</h2>
            {project.roles.length === 0 && <p className="muted">No specific roles listed.</p>}
            {project.roles.map((r) => (
              <div key={r.id} className="spread">
                <div>
                  <strong>{r.role}</strong>
                  <div className="row-wrap" style={{ marginTop: 6 }}>{r.skills.map((s) => <Chip key={s}>{s}</Chip>)}</div>
                </div>
                <Chip tone={r.filled ? 'good' : 'warn'}>{r.filled ? 'Filled' : 'Open'}</Chip>
              </div>
            ))}
            {project.isOwner && openRoles.length > 0 && (
              <div className="note note-info">
                <span>Team gap: you still need {openRoles.map((r) => r.role).join(', ')}.</span>
              </div>
            )}
          </section>

          <section className="card">
            <h2 style={{ marginBottom: 6 }}>Team</h2>
            {active.map((m) => (
              <div key={m.userId} className="member">
                <Avatar name={m.name} />
                <div className="grow">
                  <strong>{m.name}</strong>
                  <div className="muted small">{m.headline}</div>
                  <SocialLinks githubUrl={m.githubUrl} linkedinUrl={m.linkedinUrl} compact />
                </div>
                <Chip tone={m.role === 'Owner' ? 'accent' : 'default'}>{m.role}</Chip>
                {project.isOwner && m.role !== 'Owner' && (
                  <button
                    className="btn btn-small btn-danger"
                    disabled={busy}
                    onClick={() => act(() => api(`/teams/${project.teamId}/members/${m.userId}`, { method: 'DELETE' }), `${m.name} was removed from the team.`)}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
            {project.isOwner && requested.map((m) => (
              <div key={m.userId} className="member">
                <Avatar name={m.name} />
                <div className="grow"><strong>{m.name}</strong><div className="muted small">Wants to join as {m.role}</div></div>
                <button className="btn btn-small btn-primary" disabled={busy}
                  onClick={() => act(() => api(`/teams/${project.teamId}/members/${m.userId}/decision`, { body: { approve: true } }))}>Approve</button>
                <button className="btn btn-small" disabled={busy}
                  onClick={() => act(() => api(`/teams/${project.teamId}/members/${m.userId}/decision`, { body: { approve: false } }))}>Decline</button>
              </div>
            ))}
            {project.isOwner && invited.map((m) => (
              <div key={m.userId} className="member">
                <Avatar name={m.name} />
                <div className="grow"><strong>{m.name}</strong><div className="muted small">Invited as {m.role}</div></div>
                <Chip tone="warn">Waiting for reply</Chip>
              </div>
            ))}
          </section>
        </div>

        <aside className="stack-lg">
          {actionError && <ErrorNote message={actionError} />}
          {notice && <div className="note note-good">{notice}</div>}

          {project.joinCode && (
            <section className="card qr-box">
              <h2>Join this team</h2>
              <QRCodeSVG value={joinUrl(window.location.origin, project.joinCode)} size={180} marginSize={0} />
              <span className="join-code">{project.joinCode}</span>
              <p className="muted small">Teammates scan this in the app, or with their phone camera, to join instantly.</p>
            </section>
          )}

          {project.isOwner && (
            <section className="card stack">
              <h2>Danger zone</h2>
              <button
                className="btn btn-danger"
                disabled={busy}
                onClick={async () => {
                  if (window.confirm('Are you sure you want to delete this project and team?')) {
                    await act(async () => {
                      await api(`/projects/${project.id}`, { method: 'DELETE' });
                      navigate('/projects');
                    });
                  }
                }}
              >
                Delete project
              </button>
            </section>
          )}

          {project.myStatus === 'active' && !project.isOwner && (
            <section className="card stack">
              <h2>Membership</h2>
              <button
                className="btn btn-danger"
                disabled={busy}
                onClick={() => act(async () => {
                  await api(`/teams/${project.teamId}/leave`, { method: 'POST' });
                  navigate('/teams');
                })}
              >
                Leave team
              </button>
            </section>
          )}

          {project.myStatus === 'invited' && (
            <section className="card stack">
              <h2>You are invited</h2>
              <p className="muted">{project.owner.name} asked you to join this team.</p>
              <div className="row">
                <button className="btn btn-primary grow" disabled={busy}
                  onClick={() => act(() => api(`/teams/${project.teamId}/invite/respond`, { body: { accept: true } }), 'You joined the team.')}>Accept</button>
                <button className="btn grow" disabled={busy}
                  onClick={() => act(() => api(`/teams/${project.teamId}/invite/respond`, { body: { accept: false } }), 'Invite declined.')}>Decline</button>
              </div>
            </section>
          )}

          {project.myStatus === 'requested' && <div className="note note-info">Your request is waiting for {project.owner.name}.</div>}

          {!project.myStatus && project.status === 'open' && (
            <section className="card stack">
              <h2>Ask to join</h2>
              <label className="field">
                <span>Role you would take</span>
                <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="">Any role</option>
                  {openRoles.map((r) => <option key={r.id} value={r.role}>{r.role}</option>)}
                </select>
              </label>
              <button className="btn btn-primary" disabled={busy}
                onClick={() => act(() => api(`/projects/${project.id}/join-requests`, { body: role ? { role } : {} }), 'Request sent to the project owner.')}>
                Request to join
              </button>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
