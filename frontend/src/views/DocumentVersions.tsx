import { useEffect, useRef, useState } from 'react';
import { apiBlob, apiRequest, nativeClient } from '../api/client';
import { CreatedAt } from './CreatedAt';

export type DocumentVersion = {
  id: string; name: string; version: number; createdAt: string;
  title?: string | null; description?: string | null; analysisStatus?: string;
};
type Page = { index: number; rotation: number; text: string };

export function DocumentVersions({ endpoint, document, onClose, onSaved, onView }: {
  endpoint: string;
  document: { id: string; documentId?: string; name: string; mimeType: string };
  onClose: () => void;
  onSaved: () => void;
  onView: (version: DocumentVersion) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const path = `${endpoint}/${document.documentId ?? document.id}/versions`;
  const [history, setHistory] = useState<DocumentVersion[] | null>(null);
  const [pages, setPages] = useState<Page[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const original = useRef<Uint8Array | null>(null);
  const originalPageCount = useRef(0);
  const current = history?.[0];

  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    apiRequest<{ entries: DocumentVersion[] }>(path, { signal: controller.signal })
      .then(({ entries }) => { if (!controller.signal.aborted) setHistory(entries); })
      .catch(() => { if (!controller.signal.aborted) setError('Version history could not be loaded.'); });
    return () => controller.abort();
  }, [path]);

  async function save(file: Blob, name: string) {
    if (!current) return;
    if (file.size > 10 * 1024 * 1024) throw Error('The revised file exceeds 10 MB.');
    const params = new URLSearchParams({ name, base: current.id });
    await apiRequest(`${path}?${params}`, { method: 'POST', body: file.slice(0, file.size, 'application/octet-stream') });
    onSaved();
  }

  async function editPdf() {
    if (!current) return;
    setBusy(true);
    setError('');
    try {
      const { PDFDocument } = await import('pdf-lib');
      const blob = await apiBlob(`${endpoint}/${current.id}/download`, new AbortController().signal);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const pdf = await PDFDocument.load(bytes);
      original.current = bytes;
      originalPageCount.current = pdf.getPageCount();
      setPages(pdf.getPages().map((_, index) => ({ index, rotation: 0, text: '' })));
    } catch {
      setError('This PDF could not be edited. Check whether it is encrypted or damaged.');
    } finally { setBusy(false); }
  }

  async function savePdf() {
    if (!current || !pages || !original.current) return;
    setBusy(true);
    setError('');
    try {
      const { PDFDocument, degrees, StandardFonts } = await import('pdf-lib');
      const pdf = await PDFDocument.load(original.current);
      const edited = await PDFDocument.create();
      const font = await edited.embedFont(StandardFonts.Helvetica);
      const copies = await edited.copyPages(pdf, pages.map((page) => page.index));
      copies.forEach((copy, index) => {
        const setting = pages[index];
        copy.setRotation(degrees((copy.getRotation().angle + setting.rotation) % 360));
        if (setting.text.trim()) copy.drawText(setting.text.trim(), { font, size: 11, x: 24,
          y: copy.getHeight() - 28, maxWidth: Math.max(1, copy.getWidth() - 48), lineHeight: 14 });
        edited.addPage(copy);
      });
      await save(new Blob([Uint8Array.from(await edited.save())]), current.name);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The revised PDF could not be saved.');
    } finally { setBusy(false); }
  }

  function move(index: number, by: number) {
    setPages((items) => {
      if (!items) return items;
      const updated = [...items];
      [updated[index], updated[index + by]] = [updated[index + by], updated[index]];
      return updated;
    });
  }

  return <dialog ref={dialog} className="dashboard-panel company-editor hearing-reminder-dialog"
    aria-label="Document versions" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="dashboard-section-header"><h2>Document versions</h2>
      <button className="company-button" type="button" disabled={busy} onClick={onClose}>Close</button></header>
    <p>{document.name}</p>
    {error && <p role="alert">{error}</p>}
    {!history && !error && <p role="status">Loading versions…</p>}
    {history && <ul>{history.map((version, index) => <li key={version.id}>
      <strong>Version {version.version}{index === 0 ? ' · Current' : ''}</strong> · <CreatedAt value={version.createdAt} />{' '}
      <button className="company-button" type="button" disabled={busy} onClick={() => onView(version)}
        aria-label={`View version ${version.version}`}>View</button>{' '}
      {!nativeClient && <a href={`/api${endpoint}/${version.id}/download`} download>Download</a>}
    </li>)}</ul>}
    {current && !pages && <>
      {document.mimeType === 'application/pdf' && <button className="company-button" type="button" disabled={busy} onClick={() => void editPdf()}>Edit PDF pages</button>}
      <form onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const file = new FormData(event.currentTarget).get('revision');
        if (!(file instanceof File) || !file.size) return;
        setBusy(true);
        setError('');
        try { await save(file, file.name); }
        catch (failure) { setError(failure instanceof Error ? failure.message : 'Upload failed.'); }
        finally { setBusy(false); }
      }}>
        <label>Upload revised file <input type="file" name="revision" accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp" required disabled={busy} /></label>
        <button className="company-button company-primary" type="submit" disabled={busy}>Upload new version</button>
      </form>
    </>}
    {pages && <>
      <p>Reorder, rotate, or remove pages. Optional text is added at the top of the original page. Existing page text stays embedded.</p>
      <ol>{pages.map((page, index) => <li key={page.index}>
        <strong>Original page {page.index + 1} · Rotation {page.rotation}°</strong>
        <div className="company-actions">
          <button className="company-button" type="button" disabled={busy || index === 0} onClick={() => move(index, -1)}>Move up</button>
          <button className="company-button" type="button" disabled={busy || index === pages.length - 1} onClick={() => move(index, 1)}>Move down</button>
          <button className="company-button" type="button" disabled={busy} onClick={() => setPages((items) => items?.map((item) =>
            item.index === page.index ? { ...item, rotation: (item.rotation + 90) % 360 } : item) ?? null)}>Rotate</button>
          <button className="company-button" type="button" disabled={busy || pages.length === 1} onClick={() =>
            setPages((items) => items?.filter((item) => item.index !== page.index) ?? null)}>Remove page</button>
        </div>
        <label>Add text <input maxLength={160} value={page.text} disabled={busy} onChange={(event) => {
          const text = event.target.value;
          setPages((items) => items?.map((item) => item.index === page.index ? { ...item, text } : item) ?? null);
        }} /></label>
      </li>)}</ol>
      <button className="company-button company-primary" type="button" disabled={busy ||
        (pages.length === originalPageCount.current && !pages.some((page, index) => page.index !== index || page.rotation || page.text.trim()))}
        onClick={() => void savePdf()}>
        {busy ? 'Saving…' : 'Save as new PDF version'}
      </button>
    </>}
  </dialog>;
}
