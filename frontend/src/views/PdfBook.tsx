import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfBook({ source, renderOverlay, onPageText, onTextSelected }: {
  source: Blob;
  renderOverlay?: (page: number) => ReactNode;
  onPageText?: (text: string | null) => void;
  onTextSelected?: (text: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const textOverlay = useRef<HTMLDivElement>(null);
  const turningSheet = useRef<HTMLCanvasElement>(null);
  const lastPage = useRef(0);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState('');
  const [aspect, setAspect] = useState(1);

  useEffect(() => {
    let canceled = false;
    let loading: ReturnType<typeof getDocument> | undefined;
    async function open() {
      try {
        const data = await source.arrayBuffer();
        if (canceled) return;
        loading = getDocument({ data, enableXfa: false });
        const document = await loading.promise;
        if (!canceled) setPdf(document);
      } catch {
        if (!canceled) {
          setError('This PDF could not be opened. Download it to view the original.');
          setRendering(false);
        }
      }
    }
    void open();
    return () => {
      canceled = true;
      void loading?.destroy().catch(() => {});
    };
  }, [source]);

  useEffect(() => {
    if (!pdf) return;
    let canceled = false;
    let task: RenderTask | undefined;
    let textLayer: TextLayer | undefined;
    let resize: ResizeObserver | undefined;
    async function draw(document: PDFDocumentProxy) {
      try {
        const sheet = await document.getPage(page);
        if (canceled) return;
        const target = canvas.current;
        if (!target) return;
        const original = sheet.getViewport({ scale: 1 });
        const viewport = sheet.getViewport({ scale: Math.min(2.5, 2100 / Math.max(original.width, original.height)) });
        const buffer = window.document.createElement('canvas');
        buffer.width = Math.ceil(viewport.width);
        buffer.height = Math.ceil(viewport.height);
        task = sheet.render({ canvas: buffer, viewport });
        await task.promise;
        if (canceled) return;

        const previous = turningSheet.current;
        if (previous && lastPage.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const forward = page > lastPage.current;
          previous.getAnimations().forEach((animation) => animation.cancel());
          previous.width = target.width;
          previous.height = target.height;
          previous.getContext('2d')?.drawImage(target, 0, 0);
          previous.animate([
            { visibility: 'visible', transformOrigin: forward ? 'left center' : 'right center',
              transform: 'perspective(900px) rotateY(0deg)', filter: 'brightness(1)' },
            { visibility: 'visible', transformOrigin: forward ? 'left center' : 'right center',
              transform: `perspective(900px) rotateY(${forward ? -145 : 145}deg)`, filter: 'brightness(.72)' },
          ], { duration: 520, easing: 'cubic-bezier(.35,.08,.3,1)' });
        }
        target.width = buffer.width;
        target.height = buffer.height;
        target.getContext('2d')?.drawImage(buffer, 0, 0);
        setAspect(buffer.width / buffer.height);
        lastPage.current = page;
        setRendering(false);
        const layer = textOverlay.current;
        if (!layer || !onPageText) return;
        let contents;
        try {
          contents = await sheet.getTextContent();
        } catch {
          if (!canceled) onPageText('');
          return;
        }
        if (canceled) return;
        onPageText(contents.items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim());
        layer.style.setProperty('--total-scale-factor', String(viewport.scale * viewport.userUnit));
        textLayer = new TextLayer({ textContentSource: contents, container: layer, viewport });
        function alignText() {
          layer!.style.transform = `scale(${target!.clientWidth / viewport.width}, ${target!.clientHeight / viewport.height})`;
        }
        alignText();
        resize = new ResizeObserver(alignText);
        resize.observe(target);
        await textLayer.render().catch(() => {});
      } catch {
        if (!canceled) {
          setError('This page could not be rendered. Try another page or download the PDF.');
          setRendering(false);
        }
      }
    }
    void draw(pdf);
    return () => { canceled = true; task?.cancel(); textLayer?.cancel(); resize?.disconnect(); textOverlay.current?.replaceChildren(); };
  }, [pdf, page, onPageText]);

  function turn(amount: number) {
    if (!pdf || rendering) return;
    const next = page + amount;
    if (next < 1 || next > pdf.numPages) return;
    setError('');
    onPageText?.(null);
    onTextSelected?.('');
    setRendering(true);
    setPage(next);
  }

  function readSelection() {
    const selection = window.getSelection();
    const layer = textOverlay.current;
    if (layer && selection?.anchorNode && selection.focusNode
      && layer.contains(selection.anchorNode) && layer.contains(selection.focusNode)) {
      onTextSelected?.(selection.toString().trim());
    }
  }

  return (
    <section className="pdf-book" tabIndex={0} aria-label="PDF page viewer" onKeyDown={(event) => {
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]')) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        turn(event.key === 'ArrowLeft' ? -1 : 1);
      }
    }}>
      <div className="pdf-book-stage" aria-busy={rendering}>
        {error && <p role="status">{error}</p>}
        {!error && rendering && !lastPage.current && <p role="status">Opening PDF…</p>}
        <div className={renderOverlay ? 'review-surface' : 'pdf-page'} style={{ '--page-ratio': aspect } as CSSProperties}>
          <canvas ref={canvas} role="img" aria-label={`PDF page ${page}`} hidden={Boolean(error) || (rendering && !lastPage.current)} />
          {onPageText && <div ref={textOverlay} className="pdf-selectable-text" aria-hidden="true"
            hidden={rendering || Boolean(error)} onPointerUp={readSelection} onKeyUp={readSelection} />}
          {!error && !rendering && renderOverlay?.(page)}
          <canvas ref={turningSheet} className="pdf-turning-sheet" aria-hidden="true" />
        </div>
      </div>
      {pdf && <nav className="pdf-book-controls" aria-label="PDF pages">
        <button className="company-button" type="button" onClick={() => turn(-1)} disabled={rendering || page === 1}>‹ Previous</button>
        <span aria-live="polite">Page {page} of {pdf.numPages}</span>
        <button className="company-button" type="button" onClick={() => turn(1)} disabled={rendering || page === pdf.numPages}>Next ›</button>
      </nav>}
    </section>
  );
}
