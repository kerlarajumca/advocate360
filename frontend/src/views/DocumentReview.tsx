import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { JSONContent } from '@tiptap/react';
import { apiBlob, apiRequest, nativeClient } from '../api/client';
import { ReviewMarks, markColor, penColors, type PenColor, type MarkKind, type ReviewMark } from './ReviewMarks';
import { DocumentTranslation } from './DocumentTranslation';
import './document-review.css';

const PdfBook = lazy(() => import('./PdfBook'));
const ReviewText = lazy(() => import('./ReviewText'));
type Preview = { kind: 'pdf'; source: Blob } | { kind: 'image' | 'audio' | 'video'; url: string } | { kind: 'text'; text: string };
type SavedReview = { revision: number; updatedAt: string | null; review: { text: JSONContent; marks: ReviewMark[] } | null };
const viewerZoomLevels = [50, 75, 100, 125, 150, 200, 250, 300];

export function DocumentReview({ path, title, name, description, analysisStatus, onClose, showAnalysis = true, reviewPath, onReviewSaved, token, inline = false, onDirtyChange }: {
  path: string;
  title: string;
  name: string;
  description: string | null;
  analysisStatus: string;
  onClose: () => void;
  showAnalysis?: boolean;
  reviewPath?: string;
  onReviewSaved?: (pending: boolean) => void;
  token?: string;
  inline?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<SavedReview | null>(null);
  const [marks, setMarks] = useState<ReviewMark[]>([]);
  const [tool, setTool] = useState<MarkKind | null>(null);
  const [pen, setPen] = useState<PenColor>('red');
  const [commentId, setCommentId] = useState<string | null>(null);
  const [redraw, setRedraw] = useState<ReviewMark | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const text = useRef<JSONContent | null>(null);
  const edits = useRef(0);
  const [dirty, setDirty] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [zoomIndex, setZoomIndex] = useState(2);
  const [expanded, setExpanded] = useState(false);
  const [translationOpen, setTranslationOpen] = useState(false);
  const [pageText, setPageText] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ text: string } | null>(null);
  const selectPdfText = useCallback((text: string) => {
    setSelection(text ? { text } : null);
    if (text) setTranslationOpen(true);
  }, []);
  const [imageAspect, setImageAspect] = useState(1);
  const visual = preview?.kind === 'pdf' || preview?.kind === 'image';
  const viewerStyle = { '--document-zoom': viewerZoomLevels[zoomIndex] / 100 } as CSSProperties;

  useEffect(() => {
    if (!expanded || !inline) return;
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) setExpanded(false);
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [expanded, inline]);

  function changed() {
    edits.current += 1;
    setDirty(true);
    onDirtyChange?.(true);
  }

  useEffect(() => {
    if (!editing || !reviewPath) return;
    const controller = new AbortController();
    apiRequest<SavedReview>(reviewPath, { signal: controller.signal }).then((record) => {
      setMarks(record.review?.marks ?? []);
      setSaved(record);
    }).catch((failure: Error) => {
      if (!controller.signal.aborted) setMessage(failure.message);
    });
    return () => controller.abort();
  }, [editing, reviewPath]);

  async function saveReview() {
    if (!reviewPath || !saved || !text.current || saving) return;
    const version = edits.current;
    setSaving(true);
    setMessage('');
    try {
      const record = await apiRequest<SavedReview>(reviewPath, {
        method: 'PUT', body: { revision: saved.revision, text: text.current, marks },
      });
      setSaved(record);
      onReviewSaved?.(record.review?.marks.some((mark) => !mark.resolved) ?? false);
      if (version === edits.current) { setDirty(false); onDirtyChange?.(false); }
      setMessage('Review saved.');
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : 'The review could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    const popup = dialog.current;
    if (popup && !popup.open) popup.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let imageUrl: string | undefined;
    async function load() {
      try {
        const source = await apiBlob(path, controller.signal, token);
        if (controller.signal.aborted) return;
        if (source.type === 'application/pdf') {
          setPreview({ kind: 'pdf', source });
        } else if (/^(image|audio|video)\//.test(source.type)) {
          imageUrl = URL.createObjectURL(source);
          const kind = source.type.startsWith('audio/') ? 'audio' : source.type.startsWith('video/') ? 'video' : 'image';
          setPreview({ kind, url: imageUrl });
        } else {
          let text;
          if (source.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
            const { default: mammoth } = await import('mammoth');
            ({ value: text } = await mammoth.extractRawText({ arrayBuffer: await source.arrayBuffer() }));
          } else if (source.type.startsWith('text/plain')) {
            text = await source.text();
          } else {
            throw new Error('Unsupported preview format');
          }
          if (!controller.signal.aborted) setPreview({ kind: 'text', text });
        }
      } catch {
        if (!controller.signal.aborted) setError('This file could not be previewed. Download it to view the original.');
      }
    }
    void load();
    return () => {
      controller.abort();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [path, token]);

  function close() {
    if (saving || (dirty && !window.confirm('Close and discard unsaved review changes?'))) return;
    dialog.current?.close();
    onClose();
  }

  async function exportMarked(print: boolean) {
    if (!reviewPath || exporting || !preview || (preview.kind !== 'pdf' && preview.kind !== 'image')) return;
    const popup = print ? window.open('', '_blank') : null;
    if (print && !popup) {
      setExportError('Allow pop-ups to print the marked document.');
      return;
    }
    if (popup) {
      popup.opener = null;
      popup.document.title = title;
      popup.document.body.textContent = 'Preparing the marked document…';
    }
    setExporting(true);
    setExportError('');
    try {
      const { markedDocument, printMarkedDocument } = await import('./marked-document');
      const exportMarks = saved ? marks : (await apiRequest<SavedReview>(reviewPath)).review?.marks ?? [];
      const blob = await markedDocument(preview.kind === 'pdf' ? preview : { kind: 'image', url: preview.url }, exportMarks);
      if (popup) {
        await printMarkedDocument(popup, blob);
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = name.replace(/\.[^.]+$/, '') + '-marked.pdf';
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch (failure) {
      popup?.close();
      setExportError(failure instanceof Error ? failure.message : 'The marked document could not be exported.');
    } finally {
      setExporting(false);
    }
  }

  function overlay(page: number) {
    const selected = marks.find((mark) => mark.id === commentId && mark.page === page);
    return <><ReviewMarks key={page} page={page} marks={marks} color={pen} onSelect={setCommentId}
      tool={redraw && redraw.page !== page ? null : tool}
      onDraw={(mark) => {
        if (redraw) {
          setMarks((items) => items.map((item) => item.id === redraw.id
            ? { ...mark, id: item.id, note: item.note, resolved: item.resolved } : item));
          setRedraw(null);
        } else {
          setMarks((items) => [...items, mark]);
        }
        setCommentId(redraw?.id ?? mark.id);
        setTool(null);
        changed();
      }} />
      {!tool && marks.map((mark, index) => mark.page === page && <button key={mark.id}
        type="button" className="review-comment-pin"
        style={{ left: `${Math.min(97, (mark.x + mark.width) * 100)}%`, top: `${Math.max(3, mark.y * 100)}%`, borderColor: markColor(mark) }}
        aria-label={`Comment on point ${index + 1}`} aria-pressed={commentId === mark.id}
        title={mark.note || 'Add instructions'} onClick={() => setCommentId(mark.id)}>{index + 1}</button>)}
      {!tool && selected && <div key={selected.id} className="review-comment-card" aria-label="Instructions for marked area"
        style={{ top: `clamp(4px, ${(selected.y + selected.height) * 100}%, max(4px, 100% - 150px))` }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') setCommentId(null);
        }}>
        <label htmlFor="review-inline-comment">What should change here?</label>
        <textarea autoFocus id="review-inline-comment" rows={2} maxLength={2000} value={selected.note} onChange={(event) => {
          const note = event.target.value;
          setMarks((items) => items.map((item) => item.id === selected.id ? { ...item, note } : item));
          changed();
        }} />
        <div className="review-toolbar">
          <label>Color <select value={selected.color ?? (selected.kind === 'circle' ? 'red' : 'yellow')} onChange={(event) => {
            const color = event.target.value as PenColor;
            setMarks((items) => items.map((item) => item.id === selected.id ? { ...item, color } : item));
            changed();
          }}>{Object.keys(penColors).map((color) => <option key={color}>{color}</option>)}</select></label>
          <button type="button" className="company-button" onClick={() => setCommentId(null)}>Done</button>
        </div>
      </div>}
    </>;
  }

  const content = <>
      <header className="document-review-header">
        <div><h2 id="document-review-title">{title}</h2>{title !== name && <small>{name}</small>}</div>
        <div className="company-actions">
          {visual && <div className="document-zoom-controls" role="group" aria-label="Document zoom">
            <button type="button" className="company-button" aria-label="Zoom out document" title="Zoom out"
              disabled={zoomIndex === 0} onClick={() => setZoomIndex(zoomIndex - 1)}>−</button>
            <button type="button" className="company-button" aria-label={`Reset zoom to fit. Current zoom ${viewerZoomLevels[zoomIndex]} percent`}
              title="Reset zoom to fit" onClick={() => setZoomIndex(2)}>{viewerZoomLevels[zoomIndex]}%</button>
            <button type="button" className="company-button" aria-label="Zoom in document" title="Zoom in"
              disabled={zoomIndex === viewerZoomLevels.length - 1} onClick={() => setZoomIndex(zoomIndex + 1)}>+</button>
          </div>}
          <button type="button" className="company-button" aria-pressed={expanded}
            onClick={() => setExpanded((current) => !current)}>{expanded ? 'Exit full screen' : 'Full screen'}</button>
          {reviewPath && (visual || preview?.kind === 'text') && <button type="button" className="company-button"
            aria-pressed={translationOpen} onClick={() => setTranslationOpen((current) => !current)}>Translate &amp; read</button>}
          {reviewPath && !editing && <button className="company-button" type="button" onClick={() => setEditing(true)}>Edit &amp; mark up</button>}
          {reviewPath && visual ? <>
            <button className="company-button" type="button" disabled={exporting} onClick={() => void exportMarked(true)}>Print marked</button>
            <button className="company-button" type="button" disabled={exporting} onClick={() => void exportMarked(false)}>Download marked</button>
          </> : !nativeClient && !token && <a className="company-button" href={`/api${path}`} download>Download</a>}
          <button className="company-button" type="button" onClick={close}>Close</button>
        </div>
      </header>
      {exportError && <p role="alert" className="document-review-note">{exportError}</p>}
      <div className={showAnalysis || editing || translationOpen ? 'document-review-layout' : 'document-review-single'}>
        <section className="document-original" aria-label="Original document">
          <h3>Original document</h3>
          {error && <p role="status">{error}</p>}
          {!preview && !error && <p role="status">Loading document…</p>}
          {editing && saved && visual && <div className="review-toolbar" role="group" aria-label="Drawing tools">
            {(['circle', 'highlight'] as const).map((kind) => <button key={kind} className="company-button"
              type="button" aria-pressed={tool === kind && !redraw} onClick={() => {
                setTool(tool === kind && !redraw ? null : kind);
                setRedraw(null);
                if (tool === null) setPen(kind === 'circle' ? 'red' : 'yellow');
              }}>{kind === 'circle' ? 'Draw circle' : 'Highlight area'}</button>)}
            {tool && <span>{redraw ? `Redrawing mark on page ${redraw.page}` : 'Drag over the area to mark.'}</span>}
            {tool && Object.entries(penColors).map(([color, swatch]) => <button key={color} type="button"
              className="review-pen-swatch" style={{ backgroundColor: swatch }} aria-label={`${color} pen`}
              title={color} aria-pressed={pen === color} onClick={() => setPen(color as PenColor)} />)}
          </div>}
          {preview?.kind === 'pdf' && <Suspense fallback={<p role="status">Loading PDF viewer…</p>}><PdfBook source={preview.source}
            renderOverlay={saved ? overlay : undefined} onPageText={reviewPath ? setPageText : undefined}
            onTextSelected={reviewPath ? selectPdfText : undefined} /></Suspense>}
          {preview?.kind === 'image' && <div className="document-image"><div className="review-surface" style={{ '--page-ratio': imageAspect } as CSSProperties}>
            <img src={preview.url} alt={name} onLoad={(event) => {
              const image = event.currentTarget;
              if (image.naturalHeight) setImageAspect(image.naturalWidth / image.naturalHeight);
            }} onError={() => {
            setPreview(null);
            setError('This image could not be previewed. Download it to view the original.');
          }} />{saved && overlay(1)}</div></div>}
          {preview?.kind === 'text' && <pre className="document-source-text">{preview.text || 'No text was found in this file.'}</pre>}
          {preview?.kind === 'audio' && <audio controls src={preview.url} aria-label={name} />}
          {preview?.kind === 'video' && <video controls src={preview.url} aria-label={name} style={{ maxWidth: '100%' }} />}
        </section>
        {translationOpen && reviewPath && <DocumentTranslation path={reviewPath.replace(/\/review$/, '/translate')}
          pageText={preview?.kind === 'pdf' ? pageText : undefined} selection={selection}
          original={preview?.kind === 'text' ? preview.text : undefined} />}
        {editing ? <section className="document-ai-review" aria-label="Shared review" hidden={translationOpen}>
          <div className="review-save">
            <h3>Shared review</h3>
            {saved && <button className="company-button" type="button" disabled={!dirty || saving}
              onClick={() => void saveReview()}>{saving ? 'Saving…' : 'Save review'}</button>}
          </div>
          {!saved && !message && <p role="status">Loading shared review…</p>}
          {message && <p role="status">{message}</p>}
          {saved && (preview || error) && <>
            <p className="document-review-note">{preview?.kind === 'text' ? 'Edit the review copy and highlight selected text.' : 'Add review notes and highlight selected text.'} The original file is preserved.</p>
            <Suspense fallback={<p role="status">Loading text editor…</p>}>
              <ReviewText initial={saved.review?.text ?? (preview?.kind === 'text' ? preview.text : '')}
                onChange={(value, edited) => { text.current = value; if (edited) changed(); }} />
            </Suspense>
            {marks.length > 0 && <section className="review-point-list" aria-label="Marked points">
              <h3>Marked points</h3>
              {marks.map((mark, index) => <div className="review-point" key={mark.id}>
                <label htmlFor={`review-note-${mark.id}`}>Point {index + 1} · Page {mark.page} · {mark.kind === 'circle' ? 'Circle' : 'Highlight'}</label>
                <textarea id={`review-note-${mark.id}`} rows={2} maxLength={2000} placeholder="What needs to change?"
                  value={mark.note} onChange={(event) => {
                    const note = event.target.value;
                    setMarks((items) => items.map((item) => item.id === mark.id ? { ...item, note } : item));
                    changed();
                  }} />
                <div className="review-toolbar">
                  <label><input type="checkbox" checked={mark.resolved} onChange={(event) => {
                    const resolved = event.target.checked;
                    setMarks((items) => items.map((item) => item.id === mark.id ? { ...item, resolved } : item));
                    changed();
                  }} /> Resolved</label>
                  {visual && <button className="company-button" type="button" onClick={() => {
                    setRedraw(mark);
                    setTool(mark.kind);
                    setPen(mark.color ?? (mark.kind === 'circle' ? 'red' : 'yellow'));
                  }}>Redraw</button>}
                  <button className="company-button" type="button" onClick={() => {
                    setMarks((items) => items.filter((item) => item.id !== mark.id));
                    if (redraw?.id === mark.id) { setRedraw(null); setTool(null); }
                    changed();
                  }}>Remove</button>
                </div>
              </div>)}
            </section>}
          </>}
        </section> : showAnalysis && !translationOpen && <section className="document-ai-review" aria-labelledby="document-ai-title">
          <h3 id="document-ai-title">AI review</h3>
          {description ? (
            <><p className="document-review-note">Verify the extracted details against the original.</p><div className="document-ai-text">{description}</div></>
          ) : <p role="status">{analysisStatus === 'processing' ? 'Analysis is still running…' : analysisStatus === 'failed' ? 'Analysis failed. You can retry from the document list.' : 'No AI review has been generated for this document.'}</p>}
        </section>}
      </div>
  </>;
  const className = `document-review${expanded ? ' document-review-expanded' : ''}`;
  return inline
    ? <section className={className + ' document-review-inline'} style={viewerStyle} aria-labelledby="document-review-title">{content}</section>
    : <dialog ref={dialog} className={'dashboard-panel ' + className} style={viewerStyle} aria-labelledby="document-review-title"
        onCancel={(event) => { event.preventDefault(); if (expanded) setExpanded(false); else close(); }}>{content}</dialog>;
}
