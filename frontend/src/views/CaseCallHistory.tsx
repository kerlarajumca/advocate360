import { useEffect, useState } from 'react';
import { apiBlob, apiRequest, nativeClient } from '../api/client';
import { CreatedAt } from './CreatedAt';

type RecordedCall = {
  id: string; name: string; recipient?: string; createdAt: string; hasAudio: boolean;
  transcript?: string; transcriptState?: string; language?: string; summary?: string;
  phoneStatus?: string;
  direction?: 'incoming' | 'outgoing';
  translations?: Record<string, string>;
};
type Page = { entries: RecordedCall[]; hasMore: boolean };

export function CaseCallHistory({ caseId, direction, clientView = false }: { caseId: string; direction?: string; clientView?: boolean }) {
  const path = `${clientView ? '/client-portal' : ''}/cases/${caseId}/calls`;
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setError('');
    const query = new URLSearchParams({ offset: String(offset) });
    if (direction) query.set('direction', direction);
    apiRequest<Page>(`${path}?${query}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setPage(data); })
      .catch(() => { if (!controller.signal.aborted) setError('Call history could not be loaded.'); });
    return () => controller.abort();
  }, [path, offset, refresh, direction]);

  return <section className="case-research" aria-label="Call recordings, transcripts and summaries">
      <button className="company-button" type="button" onClick={() => setRefresh((value) => value + 1)}>Refresh call history</button>
      {error ? <p role="status">{error}</p> : !page ? <p role="status">Loading call history…</p>
        : !page.entries.length ? <p>No completed calls are linked to this case.</p> : <div className="case-research-results">
          {page.entries.map((call) => <article key={call.id}>
            <h3>{call.name}{call.recipient && ` · ${call.recipient}`}</h3>
            <p><CreatedAt value={call.createdAt} /></p>
            {call.direction && <p>{(call.direction === 'incoming') !== clientView ? 'Incoming' : 'Outgoing'}</p>}
            {call.phoneStatus && <p>Phone call · {call.phoneStatus.replaceAll('-', ' ')}</p>}
            {call.hasAudio && <CallRecording path={`${path}/${call.id}/audio`} name={call.name} />}
            {call.transcript ? <details><summary>Transcript{call.language && ` · ${call.language}`}</summary>
              <p className="call-transcript-text">{call.transcript}</p>
            </details> : <p>{call.transcriptState === 'processing' ? 'Transcription in progress.' : call.transcriptState === 'failed' ? 'Transcription failed.' : 'No transcript saved.'}</p>}
            {call.summary ? <details><summary>AI summary</summary><p className="call-transcript-text">{call.summary}</p></details> : <p>No AI summary saved.</p>}
            {Object.entries(call.translations ?? {}).map(([language, translation]) =>
              <details key={language}><summary>Translation · {language}</summary><p className="call-transcript-text">{translation}</p></details>)}
          </article>)}
        </div>}
      {(offset > 0 || page?.hasMore) && <div className="company-actions">
        <button type="button" className="company-button" disabled={offset === 0 || !page} onClick={() => setOffset(offset - 25)}>Previous</button>
        <button type="button" className="company-button" disabled={!page?.hasMore} onClick={() => setOffset(offset + 25)}>Next</button>
      </div>}
  </section>;
}

function CallRecording({ path, name }: { path: string; name: string }) {
  const [source, setSource] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => () => { if (source) URL.revokeObjectURL(source); }, [source]);
  if (nativeClient && !source) return <button className="company-button" type="button" onClick={() => {
    setError(false);
    void apiBlob(path, AbortSignal.timeout(20000)).then((blob) => setSource(URL.createObjectURL(blob)), () => setError(true));
  }}>{error ? 'Retry loading recording' : 'Load recording'}</button>;
  return <audio controls preload="none" aria-label={`Recording for call with ${name}`} src={source || '/api' + path} />;
}
