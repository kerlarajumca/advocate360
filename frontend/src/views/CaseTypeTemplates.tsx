import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { CreatedAt } from './CreatedAt';

type Template = {
  id: string;
  title: string;
  body: string;
  sourceName: string;
  failure?: string | null;
  status: 'generating' | 'draft' | 'saved' | 'failed';
  createdAt: string;
};
type TemplatesResponse = { entries: Template[]; analysisAvailable: boolean };
const statusText = { generating: 'Generating…', draft: 'Review draft', saved: 'Saved', failed: 'Generation failed' };

export function CaseTypeTemplates({ caseType, onClose }: { caseType: { id: string; name: string }; onClose: () => void }) {
  const endpoint = `/case-types/${encodeURIComponent(caseType.id)}/templates`;
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<TemplatesResponse | null>(null);
  const [editing, setEditing] = useState<Template | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const loaded = result !== null;
  const generating = result?.entries.some(({ status }) => status === 'generating') ?? false;

  useEffect(() => {
    const popup = dialog.current;
    if (popup && !popup.open) popup.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const next = await apiRequest<TemplatesResponse>(endpoint, { signal: controller.signal });
        if (!controller.signal.aborted) setResult(next);
      } catch {
        if (!controller.signal.aborted) setMessage('Templates could not be loaded. Reopen the popup to retry.');
      }
    }
    if (!loaded) void load();
    const timer = generating ? window.setInterval(() => void load(), 2500) : undefined;
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [endpoint, loaded, generating]);

  function close() {
    if (busy) return;
    dialog.current?.close();
    onClose();
  }

  function updateEntry(entry: Template) {
    setResult((current) => current && ({ ...current, entries: current.entries.some(({ id }) => id === entry.id)
      ? current.entries.map((item) => item.id === entry.id ? entry : item)
      : [entry, ...current.entries] }));
  }

  async function retry(entry: Template) {
    setBusy(true);
    setMessage('');
    try {
      await apiRequest(`${endpoint}/${entry.id}/retry`, { method: 'POST' });
      updateEntry({ ...entry, status: 'generating', failure: null });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Template generation could not be started.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="dashboard-panel company-editor case-type-template-dialog" aria-labelledby="case-type-template-title" onCancel={(event) => {
      event.preventDefault();
      close();
    }}>
      <div className="case-details-header">
        <h2 id="case-type-template-title">{caseType.name} templates</h2>
        <button className="company-button" type="button" disabled={busy} onClick={close}>Close</button>
      </div>
      {editing ? (
        <form key={editing.id} onSubmit={async (event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          setBusy(true);
          setMessage('');
          try {
            const saved = await apiRequest<Template>(`${endpoint}/${editing.id}`, {
              method: 'PUT', body: { title: fields.get('title'), body: fields.get('body') },
            });
            updateEntry(saved);
            setEditing(null);
            setMessage('Template saved to this case type.');
          } catch (error) {
            setMessage(error instanceof Error ? error.message : 'Template could not be saved.');
          } finally {
            setBusy(false);
          }
        }}>
          <small>Check the extracted wording and placeholders against the source before saving.</small>
          <label>Template title<input name="title" defaultValue={editing.title} maxLength={160} required /></label>
          <label>Template body<textarea name="body" defaultValue={editing.body} rows={14} maxLength={50000} required /></label>
          <div className="company-actions">
            <button className="company-button company-primary" type="submit" disabled={busy}>Save template</button>
            <button className="company-button" type="button" disabled={busy} onClick={() => { setEditing(null); setMessage(''); }}>Cancel edit</button>
          </div>
        </form>
      ) : (
        <>
          {result?.analysisAvailable && <form onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const fields = new FormData(form);
            const file = fields.get('source');
            if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024) {
              setMessage('Choose a source file up to 10 MB.');
              return;
            }
            setBusy(true);
            setMessage('');
            try {
              const query = new URLSearchParams({ name: file.name, analyze: String(fields.has('analyze')) });
              updateEntry(await apiRequest<Template>(`${endpoint}?${query}`, { method: 'POST', body: file }));
              form.reset();
            } catch (error) {
              setMessage(error instanceof Error ? error.message : 'The template source could not be uploaded.');
            } finally {
              setBusy(false);
            }
          }}>
            <label>Upload template source<input name="source" type="file" accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp" required disabled={busy} /></label>
            <small>PDF, DOCX, TXT, PNG, JPEG, or WebP. Up to 10 MB.</small>
            <label className="document-analysis-option">
              <input type="checkbox" name="analyze" required disabled={busy} /> Send this source to OpenAI to generate a template
            </label>
            <div className="company-actions"><button className="company-button company-primary" type="submit" disabled={busy}>Upload and generate</button></div>
          </form>}
          {result && !result.analysisAvailable && <p>OpenAI template generation is unavailable.</p>}
          {!result && !message && <p role="status">Loading templates…</p>}
          {result?.entries.length === 0 && <p>No templates added for this case type.</p>}
          <ul className="case-document-list">
            {result?.entries.map((entry) => (
              <li key={entry.id} className="case-document-heading">
                <div><strong>{entry.title}</strong><small>{entry.sourceName} · <CreatedAt value={entry.createdAt} /> · {statusText[entry.status]}</small>
                  {entry.status === 'failed' && entry.failure && <small>{entry.failure}</small>}
                </div>
                {(entry.status === 'draft' || entry.status === 'saved') && <button className="company-button" type="button" disabled={busy} onClick={() => {
                  setMessage('');
                  setEditing(entry);
                }}>{entry.status === 'draft' ? 'Review draft' : 'Edit template'}</button>}
                {entry.status === 'failed' && result.analysisAvailable && <button className="company-button" type="button" disabled={busy} onClick={() => void retry(entry)}>Retry with OpenAI</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {message && <p className="status" role="status">{message}</p>}
    </dialog>
  );
}
