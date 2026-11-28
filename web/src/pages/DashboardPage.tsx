import { Link } from 'react-router-dom';
import { useLoad } from '../lib/useLoad';
import type { Dashboard } from '../types';
import { Chip, Empty, ErrorNote, PageHeader, Spinner } from '../components/ui';

export function DashboardPage() {
  const { data, error, loading, reload } = useLoad<Dashboard>('/dashboard');
  if (loading && !data) return <Spinner label="Loading dashboard" />;
  if (error || !data) return <ErrorNote message={error ?? 'Could not load'} onRetry={reload} />;

  const stats = [
    { label: 'Students', value: data.counts.students },
    { label: 'Open projects', value: data.counts.openProjects },
    { label: 'My teams', value: data.counts.myTeams },
    { label: 'Invites for me', value: data.counts.pendingInvites },
    { label: 'Requests to review', value: data.counts.requestsToReview },
  ];
  const max = Math.max(1, ...data.skillMarket.flatMap((s) => [s.demand, s.supply]));

  return (
    <>
      <PageHeader title="Dashboard" subtitle="Your teams at a glance, and which skills are in demand right now." />
      <div className="stack-lg">
        <div className="grid-stats">
          {stats.map((s) => <div key={s.label} className="card stat"><strong>{s.value}</strong><span className="muted small">{s.label}</span></div>)}
        </div>

        <section className="card stack">
          <div className="spread">
            <h2>Skills: demand vs supply</h2>
            <div className="legend">
              <span><i style={{ background: 'var(--accent)' }} />Open roles asking for it</span>
              <span><i style={{ background: 'var(--good)' }} />Students who have it</span>
            </div>
          </div>
          <div>
            {data.skillMarket.map((s) => (
              <div key={s.name} className="market-row">
                <strong>{s.name}</strong>
                <div className="market-bars">
                  <div><span className="bar"><span className="bar-fill bar-accent" style={{ width: `${(s.demand / max) * 100}%` }} /></span><span>{s.demand}</span></div>
                  <div><span className="bar"><span className="bar-fill bar-good" style={{ width: `${(s.supply / max) * 100}%` }} /></span><span>{s.supply}</span></div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="card stack">
          <h2>Gaps in my teams</h2>
          {data.teamGaps.length === 0 ? <Empty title="No open roles on your projects">Create a project, or let the concierge start one for you.</Empty> : data.teamGaps.map((g) => (
            <div key={`${g.projectId}-${g.role}`} className="spread">
              <div>
                <strong>{g.role}</strong> <span className="muted">for {g.title}</span>
                <div className="row-wrap" style={{ marginTop: 6 }}>{g.skills.map((s) => <Chip key={s}>{s}</Chip>)}</div>
              </div>
              <Link className="btn btn-small" to={`/concierge?projectId=${g.projectId}`}>Find someone</Link>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
