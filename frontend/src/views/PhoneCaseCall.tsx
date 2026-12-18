import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { MenuIcon } from './Companies';

const messages: Record<string, string> = {
  queued: 'Exotel will ring the staff member first, then your mobile.',
  'in-progress': 'Exotel is connecting or handling your call. Continue on your phone.',
  recording: 'Call completed. The recording is being retrieved.',
  completed: 'Call completed. The recording is saved to the case.',
  busy: 'One of the phones was busy.',
  'no-answer': 'One of the phones did not answer.',
  failed: 'The call could not be completed.',
  canceled: 'The call was canceled.',
  unconfirmed: 'Exotel has not confirmed the call request. Wait for a ring before trying again.',
  'unconfirmed-ended': 'Exotel did not confirm the outcome.',
  'recording-unavailable': 'The call ended. Exotel did not return a recording.',
};
const pending = new Set(['queued', 'in-progress', 'recording', 'unconfirmed']);

export function PhoneCaseCall({ caseId, recipient, onDismiss }: {
  caseId: string; recipient: { id: string; name: string }; onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [cloudConsent, setCloudConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [call, setCall] = useState<{ id: string; status: string } | null>(null);
  const [message, setMessage] = useState('');
  const callId = call?.id;
  const checking = Boolean(call && pending.has(call.status));

  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!callId || !checking) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      apiRequest<{ status: string }>(`/exotel/calls/${callId}`, { signal: controller.signal })
        .then(({ status }) => { if (!controller.signal.aborted) { setCall({ id: callId, status }); setMessage(''); } })
        .catch(() => { if (!controller.signal.aborted) setMessage('Could not refresh the status. The phone call may still be in progress.'); });
    }, 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [callId, checking]);

  async function start() {
    if (busy || call) return;
    setBusy(true);
    setMessage('');
    try {
      setCall(await apiRequest<{ id: string; status: string }>(`/exotel/cases/${caseId}`, {
        method: 'POST', body: { recipientId: recipient.id, consent: true, cloudConsent },
      }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The call could not be started.');
    } finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="dashboard-panel company-editor case-call-dialog" aria-labelledby="exotel-call-title"
    onClose={onDismiss} onCancel={(event) => { if (busy) event.preventDefault(); }}>
    <h2 id="exotel-call-title">Call {recipient.name} by phone</h2>
    {!call && <>
      <p>Exotel will connect this call on your registered mobile and record it for your case. Do you agree?</p>
      <label className="exotel-cloud-consent"><input type="checkbox" checked={cloudConsent} disabled={busy}
        onChange={(event) => setCloudConsent(event.target.checked)} /> Allow OpenAI to transcribe and summarize this recording.</label>
    </>}
    {call && <p role="status">{messages[call.status] ?? call.status}</p>}
    {message && <p role="status">{message}</p>}
    <div className="company-actions">
      {!call && <button className="company-button company-primary" type="button" disabled={busy} onClick={() => void start()}><MenuIcon name="phone" />
        {busy ? 'Requesting call…' : 'Agree and call'}</button>}
      <button className="company-button" type="button" disabled={busy} onClick={() => dialog.current?.close()}>{call ? 'Close' : 'Cancel'}</button>
    </div>
  </dialog>;
}
