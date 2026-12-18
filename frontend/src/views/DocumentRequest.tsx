import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import { newMessageId } from './CaseCommunication';

type RequestOptions = { link: string | null; canSend: boolean; recipient: string | null };

export function DocumentRequest({ caseId, reference }: { caseId: string; reference?: string }) {
  const endpoint = `/cases/${caseId}/communication/upload-request`;
  const [options, setOptions] = useState<RequestOptions | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<RequestOptions>(endpoint, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setOptions(result); })
      .catch(() => { if (!controller.signal.aborted) setMessage('Document request options could not be loaded.'); });
    return () => controller.abort();
  }, [endpoint]);

  const fallback = new URL(window.location.href);
  fallback.search = '';
  fallback.hash = `company-cases/${caseId}/documents`;
  const link = options?.link ?? fallback.href;
  const subject = (reference && !/[\[\]\r\n]/.test(reference) ? `[Case ${reference}] ` : '') + 'Document upload request from Advocate 360';
  const body = `Please sign in to Advocate 360 with your client account and upload the requested documents for your case:\n\n${link}`;

  async function send() {
    if (busy || !options?.canSend || !window.confirm(`Send the document upload request to ${options.recipient}?`)) return;
    setBusy(true);
    setMessage('');
    try {
      const { status } = await apiRequest<{ status: string }>(endpoint, { method: 'POST',
        body: { id: newMessageId(), expectedRecipient: options.recipient } });
      setMessage(status === 'submitted' ? 'Email submitted. The request is logged in Communication → Email.'
        : status === 'rejected' ? 'The email provider rejected the request.' : 'Email submission could not be confirmed. Check the email history before sending again.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The email could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="case-progress case-communication-form" aria-label="Request documents">
    <h3>Request documents</h3>
    {options && <>
      <label>Client upload link <input type="url" readOnly value={link} onFocus={(event) => event.target.select()} /></label>
      {!options.link && <small>This link uses the current app address. The client must be able to reach it.</small>}
      {!options.recipient && <small>Add the client’s email address in Edit case to email this link.</small>}
      <div className="company-actions">
        {navigator.clipboard && <button className="company-button" type="button" onClick={() => {
          void navigator.clipboard.writeText(link).then(() => setMessage('Upload link copied.'),
            () => setMessage('Select and copy the link from the field.'));
        }}>Copy upload link</button>}
        {options.canSend ? <button className="company-button company-primary" type="button" disabled={busy}
          onClick={() => void send()}>{busy ? 'Sending…' : 'Send upload request'}</button>
          : options.recipient && <a className="company-button"
            href={`mailto:${encodeURIComponent(options.recipient).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}>Open email draft</a>}
      </div>
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
