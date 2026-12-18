import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../api/client';
import { CaseCallHistory } from './CaseCallHistory';
import { OutgoingBrowserCall } from './OutgoingBrowserCall';
import { CaseTabs } from './CaseTabs';
import { CreatedAt } from './CreatedAt';

const channels = [{ id: 'sms', label: 'SMS' }, { id: 'whatsapp', label: 'WhatsApp' }, { id: 'email', label: 'Email' }] as const;
type Channel = typeof channels[number]['id'];
type Message = { id: string; body: string; status: string; direction: string; recipient?: string; createdAt: string };
type Page = { entries: Message[]; template?: string; canSend: boolean; hasMore: boolean };

export function newMessageId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function CaseCommunication({ caseId, voiceShortcut = 0 }: { caseId: string; voiceShortcut?: number }) {
  const [active, setActive] = useState('voice');
  useEffect(() => { if (voiceShortcut) setActive('voice'); }, [voiceShortcut]);
  return <CaseTabs label="Communication channels" active={active} onChange={setActive} tabs={[
    { id: 'voice', label: 'Voice Call', content: <VoiceCalls caseId={caseId} /> },
    ...channels.map(({ id, label }) => ({ id, label, content: <MessageHistory caseId={caseId} channel={id} /> })),
  ]} />;
}

function VoiceCalls({ caseId }: { caseId: string }) {
  const [direction, setDirection] = useState('outgoing');
  return <>
    <label>Call direction <select value={direction} onChange={(event) => setDirection(event.target.value)}>
      <option value="outgoing">Outgoing</option><option value="incoming">Incoming</option>
    </select></label>
    <div hidden={direction !== 'outgoing'}><OutgoingBrowserCall caseId={caseId} /></div>
    <CaseCallHistory key={direction} caseId={caseId} direction={direction} />
  </>;
}
function MessageHistory({ caseId, channel }: { caseId: string; channel: Channel }) {
  const path = `/cases/${caseId}/communication/${channel}`;
  const sms = channel === 'sms';
  const [page, setPage] = useState<Page | null>(null);
  const [offset, setOffset] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [body, setBody] = useState('');
  const [direction, setDirection] = useState('outgoing');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setLoadError(false);
    apiRequest<Page>(`${path}?offset=${offset}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setPage(data); })
      .catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [path, offset, refresh]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || (sms ? !page?.canSend : !body.trim())) return;
    if (sms && !window.confirm('Send this SMS to the client number on the case?')) return;
    setStatus('');
    setBusy(true);
    try {
      const record = await apiRequest<Message>(path, { method: 'POST',
        body: { id: newMessageId(), ...(sms ? {} : { body, direction }) } });
      setBody('');
      setStatus(sms ? `SMS ${record.status}. Check the history before trying again.` : 'Communication logged.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'The entry could not be saved.');
    } finally {
      setOffset(0);
      setRefresh((value) => value + 1);
      setBusy(false);
    }
  }

  return <div className="case-communication">
    <form className="case-communication-form" onSubmit={submit}>
      {sms ? <>
        {page && !page.canSend && <p>SMS requires an approved Exotel template and a valid client mobile number.</p>}
        {page?.canSend && <><div className="call-transcript-text">{page.template}</div>
          <button className="company-button" type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Send SMS'}</button></>}
      </> : <>
        <label>Direction <select value={direction} onChange={(event) => setDirection(event.target.value)}>
          <option value="outgoing">Outgoing</option><option value="incoming">Incoming</option>
        </select></label>
        <label>Message or note <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={3} maxLength={4000} required /></label>
        <button className="company-button" type="submit" disabled={busy || !body.trim()}>{busy ? 'Saving…' : 'Log communication'}</button>
      </>}
    </form>
    {status && <p role="status">{status}</p>}
    {loadError ? <p role="status">Communication history could not be loaded.</p> : !page ? <p role="status">Loading history…</p>
      : !page.entries.length ? <p>No entries yet.</p> : <div className="case-research-results">
        {page.entries.map((entry) => <article key={entry.id}>
          <h3>{entry.direction} · {entry.status}</h3>
          <p><CreatedAt value={entry.createdAt} />{entry.recipient && ` · ${entry.recipient}`}</p>
          <p className="call-transcript-text">{entry.body}</p>
        </article>)}
      </div>}
    {(offset > 0 || page?.hasMore) && <div className="company-actions">
      <button className="company-button" type="button" disabled={!offset || !page} onClick={() => setOffset(offset - 25)}>Previous</button>
      <button className="company-button" type="button" disabled={!page?.hasMore} onClick={() => setOffset(offset + 25)}>Next</button>
    </div>}
  </div>;
}
