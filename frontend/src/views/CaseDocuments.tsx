import { useEffect, useRef, useState } from 'react';
import { apiRequest, nativeClient } from '../api/client';
import { CreatedAt } from './CreatedAt';
import { DocumentReview } from './DocumentReview';
import { DocumentVersions, type DocumentVersion } from './DocumentVersions';
import { MenuIcon } from './Companies';

type CaseDocument = {
  id: string;
  name: string;
  title?: string | null;
  mimeType: string;
  size: number;
  description?: string | null;
  analysisStatus?: 'not_requested' | 'processing' | 'complete' | 'failed';
  createdAt: string;
  reviewPending?: boolean;
  documentId?: string;
  version?: number;
  versions?: DocumentVersion[];
};

type DocumentList = { entries: CaseDocument[]; analysisAvailable: boolean; duplicateCheckAvailable?: boolean };
const statusLabels = { not_requested: 'Not analyzed', processing: 'Analyzing…', complete: 'Analyzed', failed: 'Analysis did not finish' };

export function CaseDocuments({ caseId, access = 'manage' }: { caseId: string; access?: 'manage' | 'staff' | 'client' }) {
  const clientView = access === 'client';
  const canManage = access === 'manage';
  const endpoint = `${clientView ? '/client-portal' : ''}/cases/${encodeURIComponent(caseId)}/documents`;
  const [result, setResult] = useState<DocumentList | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [previewVersion, setPreviewVersion] = useState<DocumentVersion | null>(null);
  const reviewDirty = useRef(false);
  const [versionsId, setVersionsId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const reviewed = previewVersion ?? result?.entries.find(({ id }) => id === reviewId);
  const versioned = result?.entries.find(({ id }) => id === versionsId);

  function viewVersion(entry: CaseDocument, version: DocumentVersion) {
    if (reviewed?.id !== version.id && reviewDirty.current
      && !window.confirm('Open another version and discard unsaved review changes?')) return false;
    if (reviewed?.id !== version.id) reviewDirty.current = false;
    setReviewId(entry.id);
    setPreviewVersion(version.id === entry.id ? null : version);
    return true;
  }
  const processing = result?.entries.some(({ analysisStatus }) => analysisStatus === 'processing') ?? false;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const documents = await apiRequest<DocumentList>(endpoint, { signal: controller.signal });
        if (!controller.signal.aborted) setResult(documents);
      } catch {
        if (!controller.signal.aborted) setMessage('Supporting documents could not be loaded. Reopen the case to retry.');
      }
    }
    if (!result) void load();
    const timer = processing && !busy ? window.setInterval(() => void load(), 3000) : undefined;
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [endpoint, Boolean(result), processing, busy]);

  async function analyze(id: string) {
    setBusy(true);
    setMessage('');
    try {
      await apiRequest(`${endpoint}/${id}/analyze`, { method: 'POST' });
      setResult((current) => current && { ...current, entries: current.entries.map((entry) =>
        entry.id === id ? { ...entry, analysisStatus: 'processing' } : entry) });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The analysis could not be started.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="case-progress case-documents" aria-labelledby="case-documents-title">
      <h3 id="case-documents-title">{clientView ? 'Your case uploads' : 'Supporting documents'}</h3>
      {result && (
        <form onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          const form = event.currentTarget;
          const fields = new FormData(form);
          const file = fields.get('document');
          if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024) {
            setMessage('Choose a document up to 10 MB.');
            return;
          }
          setBusy(true);
          setMessage('');
          try {
            const query = new URLSearchParams({ name: file.name, analyze: String(fields.has('analyze')) });
            if (fields.has('compare')) query.set('compare', 'true');
            const saved = await apiRequest<CaseDocument>(`${endpoint}?${query}`, { method: 'POST', body: file });
            setResult((current) => current && { ...current, entries: [saved, ...current.entries] });
            form.reset();
            setMessage('Document uploaded.');
          } catch (error) {
            setMessage(error instanceof Error ? error.message : 'The upload failed.');
          } finally {
            setBusy(false);
          }
        }}>
          <label>Choose supporting document
            <input name="document" type="file" accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp" required disabled={busy} />
          </label>
          <small>PDF, DOCX, TXT, PNG, JPEG, or WebP. Up to 10 MB.</small>
          {!clientView && result.duplicateCheckAvailable && <label className="document-analysis-option">
            <input type="checkbox" name="compare" disabled={busy} />
            Compare this PDF or image with up to six recent case files using OpenAI (up to 5 MB per file)
          </label>}
          {canManage && result.analysisAvailable && (
            <label className="document-analysis-option">
              <input type="checkbox" name="analyze" disabled={busy} />
              Send this document to OpenAI for analysis after upload
            </label>
          )}
          <div className="company-actions">
            <button className="company-button company-primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Upload document'}</button>
          </div>
        </form>
      )}
      {!result && !message && <p role="status">Loading supporting documents…</p>}
      {message && <p role="status">{message}</p>}
      {result && <div className="case-document-workspace">
      <div className="case-document-cards" tabIndex={0} role="region" aria-label="Uploaded documents">
        {result.entries.map((entry) => {
          const filename = entry.title || entry.name;
          const downloadVersion = reviewId === entry.id && reviewed ? reviewed : entry;
          const versions = entry.versions ?? [{ ...entry, version: entry.version ?? 1, createdAt: entry.createdAt ?? '' }];
          const analyzeLabel = entry.analysisStatus === 'failed' ? 'Retry with OpenAI'
            : entry.analysisStatus === 'complete' ? 'Generate title with OpenAI' : 'Analyze with OpenAI';
          return <article key={entry.id} className="card case-document-card" data-previewing={entry.id === reviewId}
            data-review-pending={!clientView && Boolean(entry.reviewPending)}>
              <div className="card-body">
                <h4 className="card-title"><MenuIcon name="caseTypes" /><span>{filename}</span></h4>
                {entry.title && <small className="case-document-card-filename">{entry.name}</small>}
                <div className="case-document-card-meta">
                  {!clientView && <span className="case-document-version">Version {entry.version ?? 1}</span>}
                  <span>{Math.max(1, Math.ceil(entry.size / 1024))} KB</span>
                  <span>Uploaded <CreatedAt value={entry.createdAt} /></span>
                </div>
                {!clientView && <div className="case-document-card-meta">
                  <span>AI: {statusLabels[entry.analysisStatus ?? 'not_requested']}</span>
                  {entry.reviewPending && <span className="case-document-review-badge">Review pending</span>}
                </div>}
              </div>
            {deleteId === entry.id && <div className="card-body case-status-form" role="group" aria-label="Confirm document deletion">
              <p>Delete <strong>{entry.title || entry.name}</strong> and its AI review? {entry.version && entry.version > 1 && 'The previous version will become current. '}This cannot be undone.</p>
              <div className="company-actions">
                <button className="company-button company-delete" type="button" disabled={busy} onClick={async () => {
                  setBusy(true);
                  try {
                    await apiRequest(`${endpoint}/${entry.id}`, { method: 'DELETE' });
                    setResult(null);
                    setDeleteId(null);
                    setMessage('Document deleted.');
                  } catch (error) {
                    setMessage(error instanceof Error ? error.message : 'Document could not be deleted.');
                  } finally {
                    setBusy(false);
                  }
                }}>Delete document</button>
                <button className="company-button" type="button" disabled={busy} onClick={() => setDeleteId(null)}>Cancel</button>
              </div>
            </div>}
            <div className="card-footer company-actions" role="group" aria-label={`Actions for ${filename}`}>
              {!clientView && <button className="company-button case-document-history-button" type="button" title="Version history"
                aria-label={`Version history: ${filename}`} onClick={() => setVersionsId(entry.id)}><MenuIcon name="clock" /></button>}
              {versions.map((version) => <button key={version.id} className="company-button case-version-button"
                type="button" aria-pressed={reviewed?.id === version.id} aria-label={`View version ${version.version} of ${filename}`}
                title={version.id === entry.id ? `Version ${version.version} (current)` : `Version ${version.version}`}
                onClick={() => viewVersion(entry, version)}>V{version.version}</button>)}
              {!nativeClient && <a className="company-button case-document-download-button"
                title={`Download version ${downloadVersion.version ?? 1}`}
                aria-label={`Download version ${downloadVersion.version ?? 1} of ${filename}`}
                href={`/api${endpoint}/${downloadVersion.id}/download`} download><MenuIcon name="download" /></a>}
              {canManage && result.analysisAvailable && !entry.mimeType.startsWith('video/') && entry.mimeType !== 'audio/ogg' && (entry.analysisStatus === 'not_requested' || entry.analysisStatus === 'failed' || (entry.analysisStatus === 'complete' && !entry.title)) && (
                <button className="company-button case-document-analysis-button" type="button" disabled={busy} title={analyzeLabel}
                  aria-label={`${analyzeLabel}: ${filename}`} onClick={() => void analyze(entry.id)}><MenuIcon name="analysis" /></button>
              )}
              {canManage && <button className="company-button company-delete case-document-delete-button" type="button" disabled={busy} onClick={() => {
                setMessage('');
                setDeleteId(entry.id);
              }} title="Delete" aria-label={`Delete: ${filename}`}><MenuIcon name="delete" /></button>}
            </div>
          </article>;
        })}
        {result.entries.length === 0 && <p>No supporting documents uploaded.</p>}
      </div>
      {reviewed ? <DocumentReview key={reviewed.id} inline onDirtyChange={(dirty) => { reviewDirty.current = dirty; }}
        path={`${endpoint}/${reviewed.id}/download`}
        reviewPath={clientView ? undefined : `${endpoint}/${reviewed.id}/review`}
        title={(reviewed.title || reviewed.name) + (!clientView ? ` · Version ${reviewed.version ?? 1}` : '')} name={reviewed.name}
        description={reviewed.description ?? null} analysisStatus={reviewed.analysisStatus ?? 'not_requested'} showAnalysis={!clientView}
        onReviewSaved={(reviewPending) => setResult((current) => current && {
          ...current, entries: current.entries.map((entry) => entry.id === reviewed.id ? { ...entry, reviewPending } : entry),
        })}
        onClose={() => { reviewDirty.current = false; setReviewId(null); setPreviewVersion(null); }} />
        : <section className="document-preview-empty" aria-label="Document preview"><p>Select a document to preview it here.</p></section>}
      </div>}
      {versioned && <DocumentVersions endpoint={endpoint} document={versioned}
        onView={(version) => {
          if (viewVersion(versioned, version)) setVersionsId(null);
        }}
        onClose={() => setVersionsId(null)} onSaved={() => {
          setVersionsId(null);
          setResult(null);
          setMessage('New document version saved.');
        }} />}
    </section>
  );
}
