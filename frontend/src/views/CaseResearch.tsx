import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';

type Match = { cnr: string; title: string; court: string; status: string; decisionDate: string; provisions: string; source: string };
type Judgment = { date: string; label: string; source: string };
type Search = { query: string; courtLevel: string; page: number };
type Results = { entries: Match[]; hasNextPage: boolean };
type SavedSearch = Search & { id: string; fetchedAt: string };
type Progress = { title: string; detail: string; outcome?: string };
const researchError = (error: unknown, fallback: string) => error instanceof Error
  ? error.name === 'TimeoutError' ? 'The research request timed out. Try again.' : error.message
  : fallback;

export function CaseResearch({ caseId, issue }: { caseId: string; issue?: string }) {
  const path = '/cases/' + caseId + '/research';
  const [query, setQuery] = useState(issue?.slice(0, 240) ?? '');
  const [courtLevel, setCourtLevel] = useState('');
  const [available, setAvailable] = useState<boolean | null>(null);
  const [result, setResult] = useState<{ search: Search; data: Results } | null>(null);
  const [saved, setSaved] = useState<SavedSearch[]>([]);
  const [savedId, setSavedId] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState('');
  const [judgments, setJudgments] = useState<Record<string, Judgment[]>>({});
  const [loadingJudgments, setLoadingJudgments] = useState(false);
  const [judgmentError, setJudgmentError] = useState('');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [seconds, setSeconds] = useState(0);
  const progressDialog = useRef<HTMLDialogElement>(null);
  const active = useRef(false);
  const processing = Boolean(progress && progress.outcome === undefined);

  useEffect(() => {
    if (progress && !progressDialog.current?.open) progressDialog.current?.showModal();
  }, [progress]);
  useEffect(() => {
    if (!processing) return;
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [processing]);

  function startProgress(title: string, detail: string) {
    active.current = true;
    setSeconds(0);
    setProgress({ title, detail });
  }

  function finishProgress(outcome: string) {
    active.current = false;
    setProgress((current) => current && { ...current, outcome });
  }

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ available: boolean; saved: SavedSearch[] }>(path, { signal: controller.signal })
      .then(async (status) => {
        if (controller.signal.aborted) return;
        setSaved(status.saved);
        const latest = status.saved[0];
        try {
          if (latest) await restore(latest.id, controller.signal);
        } finally {
          if (!controller.signal.aborted) setAvailable(status.available);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setMessage('Court research service could not be reached.'); });
    return () => controller.abort();
  }, [path]);

  async function restore(id: string, signal?: AbortSignal) {
    const { result: data, ...search } = await apiRequest<SavedSearch & { result: Results }>(path + '/saved/' + id, { signal });
    if (signal?.aborted) return;
    setSavedId(id);
    setQuery(search.query);
    setCourtLevel(search.courtLevel);
    setResult({ search, data });
    setSelected('');
    setJudgmentError('');
  }

  async function search(input: Search) {
    if (active.current || !available) return;
    setBusy(true);
    setMessage('');
    setResult(null);
    startProgress('Searching eCourtsIndia', `Looking for “${input.query}” · Page ${input.page}`);
    try {
      const params = new URLSearchParams({ query: input.query, page: String(input.page) });
      if (input.courtLevel) params.set('courtLevel', input.courtLevel);
      const { saved: record, ...data } = await apiRequest<Results & { saved: SavedSearch }>(path + '/search?' + params, { signal: AbortSignal.timeout(30_000) });
      setSaved((current) => [record, ...current.filter((item) => item.id !== record.id)].slice(0, 50));
      setSavedId(record.id);
      setResult({ search: input, data });
      setSelected('');
      setJudgmentError('');
      finishProgress(data.entries.length
        ? `${data.entries.length} case records returned and saved to this case.`
        : 'No matching cases. This search was saved. Try fewer keywords or choose All courts.');
    } catch (error) {
      const reason = researchError(error, 'Court search failed.');
      setMessage(reason);
      finishProgress(reason);
    } finally { setBusy(false); }
  }

  async function openJudgments(cnr: string) {
    if (active.current) return;
    setSelected(cnr);
    setJudgmentError('');
    if (judgments[cnr]) return;
    setLoadingJudgments(true);
    startProgress('Looking up judgment PDFs', `Checking case ${cnr}`);
    try {
      const { entries } = await apiRequest<{ entries: Judgment[] }>(path + '/' + cnr + '/judgments', { signal: AbortSignal.timeout(30_000) });
      setJudgments((current) => ({ ...current, [cnr]: entries }));
      finishProgress(entries.length ? `${entries.length} judgment PDFs listed for this case.` : 'No judgment PDFs were listed for this case.');
    } catch (error) {
      const reason = researchError(error, 'Judgments could not be loaded.');
      setJudgmentError(reason);
      finishProgress(reason);
    } finally { setLoadingJudgments(false); }
  }

  return <section className="case-research" aria-label="Related cases and judgments">
    {progress && <dialog ref={progressDialog} className="dashboard-panel company-editor research-progress"
      aria-labelledby="research-progress-title" onClose={() => setProgress(null)}
      onCancel={(event) => { if (processing) event.preventDefault(); }}>
      <h2 id="research-progress-title">{progress.title}</h2>
      <p>{progress.detail}</p>
      <p role="status">{processing ? 'Waiting for the backend and eCourtsIndia to respond…' : progress.outcome}</p>
      {processing ? <><progress aria-label="Research request in progress" /><small>Elapsed time: {seconds} seconds</small></>
        : <button type="button" className="company-button" onClick={() => progressDialog.current?.close()}>Close</button>}
    </dialog>}
    {saved.length > 0 && <label>Saved searches <select value={savedId} disabled={busy || loadingJudgments || restoring || available === null} onChange={(event) => {
      setMessage('');
      setRestoring(true);
      void restore(event.target.value, AbortSignal.timeout(15_000))
        .catch((error) => setMessage(researchError(error, 'Saved results could not be loaded.')))
        .finally(() => setRestoring(false));
    }}>
      <option value="" disabled>Select saved results</option>
      {saved.map((item) => <option key={item.id} value={item.id}>{item.query} · {item.courtLevel || 'All courts'} · Page {item.page}</option>)}
    </select></label>}
    {available === false && <p role="status">Set <code>ECOURTS_API_KEY</code> in the backend environment and restart the server to enable research.</p>}
    {available && <form onSubmit={(event) => { event.preventDefault(); void search({ query: query.trim(), courtLevel, page: 1 }); }}>
      <div className="case-fields">
        <label>Legal keywords <input value={query} onChange={(event) => setQuery(event.target.value)} maxLength={240} required /></label>
        <label>Court level <select value={courtLevel} onChange={(event) => setCourtLevel(event.target.value)}>
          <option value="">All courts</option><option value="SC">Supreme Court</option><option value="HC">High Courts</option>
          <option value="DC">District and subordinate courts</option><option value="TRIBUNAL">Tribunals</option>
        </select></label>
      </div>
      <small>Search terms are sent to eCourtsIndia. Use legal issues or provisions and omit private case details.</small>
      <div><button type="submit" className="company-button company-primary" disabled={busy || loadingJudgments || restoring || query.trim().length < 3}>{busy ? 'Searching…' : 'Search eCourtsIndia'}</button></div>
    </form>}
    {message && <p role="status">{message}</p>}
    {result && <div className="case-research-results">
      <p>Results for <strong>{result.search.query}</strong> · Page {result.search.page}</p>
      {!result.data.entries.length && <p>No matching cases on this page. Try fewer keywords or choose All courts.</p>}
      {result.data.entries.map((entry) => <article key={entry.cnr}>
        <h3>{entry.title}</h3>
        <p>{[entry.cnr, entry.court, entry.status, entry.decisionDate && 'Decision ' + entry.decisionDate].filter(Boolean).join(' · ')}</p>
        {entry.provisions && <p>{entry.provisions}</p>}
        <div className="company-actions">
          <a className="company-button" href={entry.source} target="_blank" rel="noreferrer">Open case record</a>
          <button type="button" className="company-button" disabled={loadingJudgments || busy || restoring} onClick={() => void openJudgments(entry.cnr)}>View judgments</button>
        </div>
        {selected === entry.cnr && <div aria-live="polite">
          {loadingJudgments && <p>Loading judgments…</p>}
          {judgmentError && <p>{judgmentError}</p>}
          {judgments[entry.cnr]?.length === 0 && <p>No judgment PDFs were listed for this case.</p>}
          {judgments[entry.cnr]?.map((order) => <p key={order.source}><a href={order.source} target="_blank" rel="noreferrer">{order.label}{order.date ? ' · ' + order.date : ''} (PDF)</a></p>)}
        </div>}
      </article>)}
      <div className="company-actions">
        <button type="button" className="company-button" disabled={!available || busy || loadingJudgments || restoring || result.search.page === 1} onClick={() => void search({ ...result.search, page: result.search.page - 1 })}>Previous</button>
        <button type="button" className="company-button" disabled={!available || busy || loadingJudgments || restoring || !result.data.hasNextPage} onClick={() => void search({ ...result.search, page: result.search.page + 1 })}>Next</button>
      </div>
    </div>}
  </section>;
}
