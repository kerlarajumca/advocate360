import { PDFDocument, rgb } from 'pdf-lib';
import { markColor, type ReviewMark } from './ReviewMarks';

type Source = { kind: 'pdf'; source: Blob } | { kind: 'image'; url: string };

export async function markedDocument(source: Source, marks: ReviewMark[]) {
  let pdf: PDFDocument;
  if (source.kind === 'pdf') {
    pdf = await PDFDocument.load(await source.source.arrayBuffer());
  } else {
    const image = new Image();
    image.src = source.url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw Error('The image could not be prepared.');
    context.drawImage(image, 0, 0);
    pdf = await PDFDocument.create();
    const embedded = await pdf.embedPng(canvas.toDataURL());
    const scale = 720 / Math.max(embedded.width, embedded.height);
    const width = embedded.width * scale;
    const height = embedded.height * scale;
    pdf.addPage([width, height]).drawImage(embedded, { x: 0, y: 0, width, height });
  }

  for (const mark of marks) {
    const page = pdf.getPages()[mark.page - 1];
    if (!page) continue;
    const crop = page.getCropBox();
    const rotation = ((page.getRotation().angle % 360) + 360) % 360;
    function point(x: number, y: number) {
      switch (rotation) {
        case 90: return [y, x];
        case 180: return [1 - x, y];
        case 270: return [1 - y, 1 - x];
        default: return [x, 1 - y];
      }
    }
    const [x1, y1] = point(mark.x, mark.y);
    const [x2, y2] = point(mark.x + mark.width, mark.y + mark.height);
    const x = crop.x + Math.min(x1, x2) * crop.width;
    const y = crop.y + Math.min(y1, y2) * crop.height;
    const width = Math.abs(x1 - x2) * crop.width;
    const height = Math.abs(y1 - y2) * crop.height;
    const opacity = mark.resolved ? 0.3 : 1;
    const hex = Number.parseInt(markColor(mark).slice(1), 16);
    const color = rgb((hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
    if (!width || !height) continue;
    if (mark.kind === 'circle') {
      page.drawEllipse({ x: x + width / 2, y: y + height / 2, xScale: width / 2, yScale: height / 2,
        borderColor: color, borderWidth: 2, borderOpacity: opacity });
    } else {
      page.drawRectangle({ x, y, width, height, color, opacity: 0.38 * opacity });
    }
  }
  return new Blob([Uint8Array.from(await pdf.save())], { type: 'application/pdf' });
}

export async function printMarkedDocument(popup: Window, blob: Blob) {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  GlobalWorkerOptions.workerSrc = workerUrl;
  const loading = getDocument({ data: await blob.arrayBuffer() });
  try {
    const pdf = await loading.promise;
    const style = popup.document.createElement('style');
    style.textContent = '@page{margin:8mm} body{margin:0} canvas{display:block;width:auto;height:auto;max-width:100%;max-height:270mm;margin:0 auto;object-fit:contain;break-inside:avoid;break-after:page} canvas:last-child{break-after:auto}';
    popup.document.head.append(style);
    const pages = popup.document.createDocumentFragment();
    for (let index = 1; index <= pdf.numPages; index++) {
      if (popup.closed) return;
      const page = await pdf.getPage(index);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 1900 / Math.max(size.width, size.height)) });
      const canvas = popup.document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      pages.append(canvas);
    }
    if (popup.closed) return;
    popup.document.body.replaceChildren(pages);
    popup.focus();
    popup.print();
  } finally {
    await loading.destroy().catch(() => {});
  }
}
