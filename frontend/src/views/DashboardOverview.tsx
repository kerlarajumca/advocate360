import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import { MenuIcon } from './Companies';

type OverviewCase = {
  id: string; title?: string; reference?: string; status?: string;
  court?: string; nextHearing?: string; advocateId?: string; clerkId?: string;
};

const closedStatuses = new Set(['closed', 'disposed', 'dismissed', 'settled', 'withdrawn']);
const hearingDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function DashboardOverview({ hearingsOnly }: { hearingsOnly: boolean }) {
  const [records, setRecords] = useState<OverviewCase[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ entries: OverviewCase[] }>('/cases', { signal: controller.signal })
      .then(({ entries }) => { if (!controller.signal.aborted) setRecords(entries); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, []);

  const today = new Date().toLocaleDateString('sv-SE');
  const active = records?.filter((record) => !closedStatuses.has(record.status?.trim().toLowerCase() ?? '')) ?? [];
  const hearings = active.filter((record) => record.nextHearing && /^\d{4}-\d{2}-\d{2}$/.test(record.nextHearing)
    && record.nextHearing >= today && Number.isFinite(Date.parse(record.nextHearing)))
    .sort((first, second) => first.nextHearing!.localeCompare(second.nextHearing!));
  const unassigned = active.filter((record) => !record.advocateId || !record.clerkId);
  const metrics = [
    { label: 'Active cases', count: active.length, icon: 'cases', tone: 'blue', href: '#cases' },
    { label: 'Upcoming hearings', count: hearings.length, icon: 'calendar', tone: 'violet', href: '#hearings' },
    { label: 'Needs assignment', count: unassigned.length, icon: 'advocate', tone: 'coral', href: '#follow-ups' },
    { label: 'Closed cases', count: (records?.length ?? 0) - active.length, icon: 'task', tone: 'green', href: '#case-workload' },
  ] as const;
  const followUps = [
    { label: 'Cases without a junior advocate', count: active.filter((item) => !item.advocateId).length, icon: 'advocate', tone: 'green' },
    { label: 'Cases without a clerk', count: active.filter((item) => !item.clerkId).length, icon: 'task', tone: 'coral' },
    { label: 'Cases without a hearing date', count: active.filter((item) => !item.nextHearing).length, icon: 'calendar', tone: 'blue' },
  ] as const;
  const status = error ? 'Case data could not be loaded.' : 'Loading case data…';

  return <>
    {!hearingsOnly && <div className="overview-metrics" aria-label="Workspace totals">
      {metrics.map(({ label, icon, tone, count, href }) => <a href={href} key={label}>
        <span className="overview-icon" data-tone={tone}><MenuIcon name={icon} /></span>
        <strong>{records ? count : '—'}</strong>
        <span>{label}</span>
      </a>)}
    </div>}
    {!records && <p role="status">{status}</p>}
    <div className={hearingsOnly ? 'overview-agenda hearings-only' : 'overview-agenda'}>
      <section className="dashboard-panel overview-panel" aria-label="Upcoming hearings">
        {!hearingsOnly && <div className="dashboard-section-header"><h2>Upcoming hearings</h2><a href="#hearings">View all</a></div>}
        {records && (hearings.length > 0 ? <ul>
          {(hearingsOnly ? hearings : hearings.slice(0, 3)).map((record) => <li className="overview-hearing" key={record.id}>
            <time dateTime={record.nextHearing}>{hearingDate.format(new Date(record.nextHearing!))}</time>
            <div><strong>{record.title || record.reference || 'Untitled case'}</strong>
              {(record.reference || record.court) && <small>{[record.reference, record.court].filter(Boolean).join(' · ')}</small>}
            </div>
          </li>)}
        </ul> : <p>No upcoming hearings scheduled.</p>)}
      </section>
      {!hearingsOnly && <section className="dashboard-panel overview-panel" id="follow-ups" aria-labelledby="overview-follow-up-title">
        <div className="dashboard-section-header"><h2 id="overview-follow-up-title">Pending Follow-ups</h2><a href="#cases">View cases</a></div>
        <ul>{followUps.map(({ label, icon, tone, count }) => <li className="overview-follow-up" key={label}>
          <span className="overview-icon" data-tone={tone}><MenuIcon name={icon} /></span>
          <strong>{records ? count : '—'}</strong><span>{label}</span>
        </li>)}</ul>
      </section>}
    </div>
  </>;
}
