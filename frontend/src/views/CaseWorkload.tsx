import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';

type Workload = { id: string; name: string; role: 'junior' | 'clerk'; enabled: boolean; total: number; active: number; closed: number };

export function CaseWorkload() {
  const [entries, setEntries] = useState<Workload[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    apiRequest<{ entries: Workload[] }>('/case-workload', { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setEntries(result.entries); })
      .catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);

  return <section className="dashboard-panel case-workload" aria-labelledby="workload-register-title">
    <div className="dashboard-section-header">
      <h2 id="workload-register-title">Assignments by team member</h2>
      <button type="button" className="company-button" disabled={loading} onClick={() => setRefresh((value) => value + 1)}>Refresh</button>
    </div>
    {error && <p role="status">Case workload could not be refreshed.</p>}
    <div className="dashboard-table-wrap"><table aria-describedby="workload-status-rules">
      <thead><tr><th scope="col">Team member</th><th scope="col">Role</th><th scope="col">Total assigned</th><th scope="col">Active</th><th scope="col">Closed</th></tr></thead>
      <tbody>{entries?.map((entry) => <tr key={entry.id}>
        <th scope="row">{entry.name}{!entry.enabled && <small>Login disabled</small>}</th>
        <td>{entry.role === 'junior' ? 'Junior Advocate' : 'Clerk'}</td>
        <td>{entry.total}</td><td>{entry.active}</td><td>{entry.closed}</td>
      </tr>)}
      {!entries?.length && <tr><td colSpan={5}>{loading ? 'Loading case workload…' : error ? 'Use Refresh to try again.' : 'No junior advocate or clerk accounts are registered.'}</td></tr>}</tbody>
    </table></div>
    <p id="workload-status-rules">Closed includes cases marked Closed, Disposed, Dismissed, Settled, or Withdrawn. All other statuses count as active.</p>
  </section>;
}
