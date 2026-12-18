import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../api/client';
import { DocumentReview } from './DocumentReview';
import { MenuIcon } from './Companies';

type SharedFile = { id: string; name: string; caseId?: string; mimeType?: string; title?: string;
  description?: string | null; analysisStatus?: 'not_requested' | 'processing' | 'complete' | 'failed' };
const formats = '.pdf,.docx,.txt,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.ogg,.mp4,.webm';
const maxBytes = 20 * 1024 * 1024;

export function CallFiles({ callId, uploadToken, outgoing = false }: { callId: string; uploadToken?: string; outgoing?: boolean }) {
  const [files, setFiles] = useState<SharedFile[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = files.find(({ id }) => id === previewId);
  const [analysisAvailable, setAnalysisAvailable] = useState(false);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const queuePath = `/browser-calls/${uploadToken ? 'client' : outgoing ? 'outgoing' : 'queue'}/${callId}/files`;

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading || controller.signal.aborted) return;
      loading = true;
      try {
        const result = await apiRequest<{ entries: SharedFile[]; analysisAvailable: boolean }>(queuePath, { signal: controller.signal, token: uploadToken });
        if (!controller.signal.aborted) { setFiles(result.entries); setAnalysisAvailable(result.analysisAvailable); }
      } catch {
        if (!controller.signal.aborted) setMessage('Shared files could not be loaded. Retrying…');
      } finally {
        loading = false;
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [queuePath, uploadToken]);

  async function summarize(file: SharedFile) {
    if (!file.caseId || submitting || !window.confirm('Send this file to OpenAI for a case summary?')) return;
    setSubmitting(file.id);
    setAnalysisError('');
    try {
      await apiRequest(`${queuePath}/${file.id}/analyze`, { method: 'POST' });
      setFiles((current) => current.map((item) => item.id === file.id ? { ...item, analysisStatus: 'processing' } : item));
      setPreviewId(file.id);
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'The summary could not be started.');
    } finally {
      setSubmitting(null);
    }
  }

  async function share(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const file = new FormData(form).get('file');
    if (!(file instanceof File) || !file.size) return;
    if (file.size > maxBytes) { setMessage('Choose a file up to 20 MB.'); return; }
    setBusy(true);
    setMessage('Uploading…');
    try {
      const saved = await apiRequest<SharedFile>(`${queuePath}?name=${encodeURIComponent(file.name)}`,
        { method: 'POST', token: uploadToken, body: file });
      setFiles((current) => [saved, ...current.filter(({ id }) => id !== saved.id)]);
      setMessage('File shared and saved to the case.');
      form.reset();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The file could not be shared.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="call-shared-files">
    <h3><MenuIcon name="masters" /> Files shared during this call</h3>
    <form onSubmit={share}>
      <label>Choose a file (up to 20 MB)<input name="file" type="file" accept={formats} required disabled={busy} /></label>
      <button type="submit" className="company-button company-primary" disabled={busy}>Share file</button>
    </form>
    {message && <p role="status">{message}</p>}
    {analysisError && <p role="status">{analysisError}</p>}
    <ul aria-live={uploadToken ? undefined : 'polite'}>
      {files.map((file) => <li key={file.id}>
        <span>{file.name}</span>
        <div className="company-actions">
          <button type="button" className="company-button" onClick={() => setPreviewId(file.id)}><MenuIcon name="view" /> {file.description ? 'View summary' : 'View'}</button>
          {analysisAvailable && file.caseId && !file.mimeType?.startsWith('video/') && file.mimeType !== 'audio/ogg' &&
            !file.description && <button type="button" className="company-button" disabled={Boolean(submitting) || file.analysisStatus === 'processing'}
              onClick={() => void summarize(file)}><MenuIcon name="analysis" />
              {file.analysisStatus === 'processing' ? 'Summarizing…' : file.analysisStatus === 'failed' ? 'Retry summary' : 'Summarize with AI'}
            </button>}
        </div>
      </li>)}
    </ul>
    {!files.length && !message && <p>No files shared yet.</p>}
    {preview && <DocumentReview path={`${queuePath}/${preview.id}`} token={uploadToken} title={preview.title || preview.name} name={preview.name}
      description={preview.description ?? null} analysisStatus={preview.analysisStatus ?? 'not_requested'}
      showAnalysis={Boolean(preview.description || preview.analysisStatus === 'processing' || preview.analysisStatus === 'failed')}
      onClose={() => setPreviewId(null)} />}
  </section>;
}
