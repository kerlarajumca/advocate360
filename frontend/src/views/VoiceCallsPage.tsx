import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import { CaseCallHistory } from './CaseCallHistory';
import { OutgoingBrowserCall } from './OutgoingBrowserCall';

export function VoiceCallsPage() {
  const [cases, setCases] = useState<{ id: string; title?: string; reference?: string }[]>([]);
  const [caseId, setCaseId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ entries: typeof cases }>('/cases', { signal: controller.signal })
      .then(({ entries }) => { if (!controller.signal.aborted) setCases(entries); })
      .catch(() => { if (!controller.signal.aborted) setError('Cases could not be loaded.'); });
    return () => controller.abort();
  }, []);
  return <section className="dashboard-panel company-editor">
    <label>Case <select value={caseId} onChange={(event) => setCaseId(event.target.value)}>
      <option value="">Choose a case</option>
      {cases.map((entry) => <option key={entry.id} value={entry.id}>{entry.title || entry.reference || 'Case'}</option>)}
    </select></label>
    {error && <p role="alert">{error}</p>}
    {caseId && <div key={caseId}>
      <OutgoingBrowserCall caseId={caseId} />
      <CaseCallHistory caseId={caseId} />
    </div>}
  </section>;
}
