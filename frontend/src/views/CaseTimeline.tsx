import { useId } from 'react';
import { MenuIcon } from './Companies';

export type CaseStatusEvent = { id: string; status: string; notes?: string; recordedAt: string | null };
const dateFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

function TimelineDate({ value, scheduled = false }: { value?: string | null; scheduled?: boolean }) {
  const date = value ? new Date(scheduled && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00' : value) : null;
  if (!date || Number.isNaN(date.getTime())) return <span className="case-timeline-date">Date unavailable</span>;
  return <time className="case-timeline-date" dateTime={value ?? undefined}>
    {dateFormat.format(date)}{!scheduled && <span className="case-timeline-time"> · {timeFormat.format(date)}</span>}
  </time>;
}

export function CaseTimeline({ events, loading, error, nextHearing, court, scrollable = false }: {
  events: CaseStatusEvent[]; loading: boolean; error: boolean; nextHearing?: string; court?: string; scrollable?: boolean;
}) {
  const titleId = useId();
  return <section className={scrollable ? 'case-history case-history-panel' : 'case-progress case-history'} aria-labelledby={titleId}>
    <h3 id={titleId}><MenuIcon name="clock" /> Case History with Orders</h3>
    <div className={scrollable ? 'case-history-scroll' : undefined} tabIndex={scrollable ? 0 : undefined}
      role={scrollable ? 'region' : undefined} aria-label={scrollable ? 'Case history timeline' : undefined}>
    {loading && <p role="status">Loading case history…</p>}
    {error && <p role="status">Case history could not be loaded. Reopen case details to retry.</p>}
    {!loading && !error && !events.length && !nextHearing && <p>No hearings or status updates recorded.</p>}
    {(nextHearing || events.length > 0) && <ol className="case-timeline">
      {nextHearing && <li className="case-timeline-upcoming">
        <span className="case-timeline-marker"><MenuIcon name="calendar" /></span>
        <article className="case-timeline-card">
          <TimelineDate value={nextHearing} scheduled />
          <div className="case-timeline-heading"><MenuIcon name="calendar" /><strong>Next hearing scheduled</strong></div>
          {court && <p className="case-timeline-court"><MenuIcon name="court" /> {court}</p>}
        </article>
      </li>}
      {events.map((event, index) => <li key={event.id} className={index === 0 ? 'case-timeline-current' : undefined}>
        <span className="case-timeline-marker"><MenuIcon name="clock" /></span>
        <article className="case-timeline-card">
          <TimelineDate value={event.recordedAt} />
          <div className="case-timeline-heading">
            <MenuIcon name="caseTypes" /><strong>{event.status}</strong>
            {index === 0 && <span className="dashboard-status">Current</span>}
          </div>
          {court && <p className="case-timeline-court"><MenuIcon name="court" /> Court on record · {court}</p>}
          {event.notes && <p className="case-timeline-notes">{event.notes}</p>}
        </article>
      </li>)}
    </ol>}
    </div>
  </section>;
}
