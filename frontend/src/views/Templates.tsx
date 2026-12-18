import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import TextAlign from '@tiptap/extension-text-align';
import { apiRequest } from '../api/client';
import '../templates.css';

const starters = [
  { id: 'plaint', title: 'Civil plaint', sections: ['Parties', 'Facts and chronology', 'Jurisdiction', 'Relief requested', 'Documents relied on'] },
  { id: 'written-statement', title: 'Written statement', sections: ['Preliminary response', 'Replies to the allegations', 'Additional facts', 'Relief requested'] },
  { id: 'interim', title: 'Interim application', sections: ['Order requested', 'Relevant facts', 'Grounds for the request', 'Supporting materials'] },
  { id: 'affidavit', title: 'Supporting affidavit', sections: ['Deponent details', 'Statements of fact', 'Exhibits', 'Verification and signature'] },
  { id: 'appeal', title: 'Memorandum of appeal', sections: ['Order or judgment under appeal', 'Background', 'Grounds of appeal', 'Relief requested', 'Attachments'] },
  { id: 'execution', title: 'Execution petition', sections: ['Decree or order details', 'Parties', 'Outstanding relief', 'Execution requested', 'Supporting documents'] },
  { id: 'index', title: 'List of documents', sections: ['Documents'] },
] as const;

type Starter = typeof starters[number];

const paperSizes = {
  a4: { label: 'A4 · 210 × 297 mm', width: 210, height: 297 },
  letter: { label: 'Letter · 8.5 × 11 in', width: 215.9, height: 279.4 },
  legal: { label: 'Legal · 8.5 × 14 in', width: 215.9, height: 355.6 },
  a5: { label: 'A5 · 148 × 210 mm', width: 148, height: 210 },
} as const;

type PaperSize = keyof typeof paperSizes;
type TemplateRecord = { document: JSONContent; paperSize: PaperSize; revision: number };

function loadPaperSize(key: string): PaperSize {
  try {
    const saved = localStorage.getItem(key);
    if (saved && Object.hasOwn(paperSizes, saved)) return saved as PaperSize;
  } catch {
    return 'a4';
  }
  return 'a4';
}

function defaultDocument(template: Starter) {
  return `
    <p style="text-align:center">In the [Court name] at [Place]</p>
    <p style="text-align:center">[Case number or reference]</p>
    <p style="text-align:center">[Party A] and [Party B]</p>
    <h1 style="text-align:center">${template.title}</h1>
    ${template.sections.map((section) => `<h2>${section}</h2><p>[Add ${section.toLowerCase()}]</p>`).join('')}
    <p>Place: [Place] &nbsp; Date: [Date]</p>
    <p>[Name and signature]</p>
  `;
}

function loadBrowserDocument(key: string): JSONContent | null {
  try {
    const saved = localStorage.getItem(key);
    const document = saved ? JSON.parse(saved) as JSONContent : null;
    if (document?.type === 'doc') return document;
  } catch {
    // The starter remains available if this browser cannot read a saved version.
  }
  return null;
}

function TemplateDocument({ template }: { template: Starter }) {
  const [record, setRecord] = useState<TemplateRecord | null>();
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const saved = await apiRequest<TemplateRecord | null>(`/templates/${template.id}`, { signal: controller.signal });
        if (!controller.signal.aborted) setRecord(saved);
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [template.id]);

  if (loadError) return <p role="status">Templates could not be loaded from PostgreSQL. Reopen this page to retry.</p>;
  if (record === undefined) return <p role="status">Loading template…</p>;
  return <TemplateEditor template={template} record={record} />;
}

function TemplateEditor({ template, record }: { template: Starter; record: TemplateRecord | null }) {
  const storageKey = `advocate360.template.${template.id}`;
  const paperSizeKey = `${storageKey}.paper-size`;
  const [browserDocument] = useState(() => record ? null : loadBrowserDocument(storageKey));
  const [content] = useState(() => record?.document ?? browserDocument ?? defaultDocument(template));
  const [paperSize, setPaperSize] = useState(() => record?.paperSize ?? loadPaperSize(paperSizeKey));
  const revision = useRef(record?.revision ?? 0);
  const saving = useRef(false);
  const queued = useRef<{ document: JSONContent; paperSize: PaperSize } | null>(null);
  const didImport = useRef(false);
  const [message, setMessage] = useState('');
  const [working, setWorking] = useState(false);
  const imageInput = useRef<HTMLInputElement>(null);
  const paper = paperSizes[paperSize];

  async function save(document: JSONContent, size = paperSize) {
    queued.current = { document, paperSize: size };
    if (saving.current) return;
    saving.current = true;
    setMessage('Saving to PostgreSQL…');
    try {
      while (queued.current) {
        const draft = queued.current;
        queued.current = null;
        const result = await apiRequest<TemplateRecord>(`/templates/${template.id}`, {
          method: 'PUT',
          body: { ...draft, revision: revision.current },
        });
        revision.current = result.revision;
      }
      setMessage('Saved to PostgreSQL.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Changes could not be saved.');
    } finally {
      saving.current = false;
    }
  }

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false } }),
      Image.configure({ allowBase64: true }),
      TableKit.configure({ table: { resizable: true } }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
    ],
    content,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { class: 'template-paper', role: 'textbox', 'aria-label': 'Template document', 'aria-multiline': 'true' } },
    onUpdate: ({ editor }) => void save(editor.getJSON()),
  });

  useEffect(() => {
    if (!editor || record || didImport.current || (!browserDocument && paperSize === 'a4')) return;
    didImport.current = true;
    void save(editor.getJSON());
  }, [editor]);

  if (!editor) return <p role="status">Loading editor…</p>;
  const chain = () => editor.chain().focus();
  const onTable = editor.isActive('table');
  const buttons = [
    { label: 'Bold', text: <b>B</b>, pressed: editor.isActive('bold'), run: () => chain().toggleBold().run() },
    { label: 'Italic', text: <i>I</i>, pressed: editor.isActive('italic'), run: () => chain().toggleItalic().run() },
    { label: 'Underline', text: <u>U</u>, pressed: editor.isActive('underline'), run: () => chain().toggleUnderline().run() },
    { label: 'Align left', text: 'Left', pressed: editor.isActive({ textAlign: 'left' }), run: () => chain().setTextAlign('left').run() },
    { label: 'Align center', text: 'Center', pressed: editor.isActive({ textAlign: 'center' }), run: () => chain().setTextAlign('center').run() },
    { label: 'Align right', text: 'Right', pressed: editor.isActive({ textAlign: 'right' }), run: () => chain().setTextAlign('right').run() },
    { label: 'Bulleted list', text: '• List', pressed: editor.isActive('bulletList'), run: () => chain().toggleBulletList().run() },
    { label: 'Numbered list', text: '1. List', pressed: editor.isActive('orderedList'), run: () => chain().toggleOrderedList().run() },
  ];
  const tableActions = [
    { label: 'Add row', run: () => chain().addRowAfter().run() },
    { label: 'Add column', run: () => chain().addColumnAfter().run() },
    { label: 'Delete row', run: () => chain().deleteRow().run() },
    { label: 'Delete column', run: () => chain().deleteColumn().run() },
    { label: 'Delete table', run: () => chain().deleteTable().run() },
  ];

  return (
    <section className="dashboard-panel template-editor" aria-labelledby="template-title">
      <header className="dashboard-section-header">
        <h2 id="template-title">{template.title}</h2>
        <div className="template-header-actions">
          <label className="template-paper-control">Paper size
            <select value={paperSize} onChange={(event) => {
              const next = event.target.value as PaperSize;
              setPaperSize(next);
              void save(editor.getJSON(), next);
            }}>
              {Object.entries(paperSizes).map(([size, { label }]) => <option value={size} key={size}>{label}</option>)}
            </select>
          </label>
          <button className="company-button company-primary" type="button" onClick={() => save(editor.getJSON())}>Save template</button>
        </div>
      </header>
      <div className="template-toolbar" role="group" aria-label="Document formatting" onMouseDown={(event) => {
        if ((event.target as HTMLElement).closest('button')) event.preventDefault();
      }}>
        <select aria-label="Paragraph style" value={editor.isActive('heading', { level: 1 }) ? '1' : editor.isActive('heading', { level: 2 }) ? '2' : '0'}
          onChange={(event) => {
            const style = event.target.value;
            if (style === '0') chain().setParagraph().run();
            else chain().setHeading({ level: style === '1' ? 1 : 2 }).run();
          }}>
          <option value="0">Normal text</option>
          <option value="1">Heading 1</option>
          <option value="2">Heading 2</option>
        </select>
        {buttons.map(({ label, text, pressed, run }) => (
          <button className="company-button" key={label} type="button" title={label} aria-label={label} aria-pressed={pressed} onClick={run}>{text}</button>
        ))}
        <button className="company-button" type="button" disabled={!editor.can().undo()} onClick={() => chain().undo().run()}>Undo</button>
        <button className="company-button" type="button" disabled={!editor.can().redo()} onClick={() => chain().redo().run()}>Redo</button>
        <button className="company-button" type="button" disabled={working} onClick={() => imageInput.current?.click()}>Insert image</button>
        <input ref={imageInput} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (!file) return;
            if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 2 * 1024 * 1024) {
              setMessage('Choose a PNG, JPEG, WebP, or GIF image up to 2 MB.');
              return;
            }
            setWorking(true);
            const reader = new FileReader();
            reader.addEventListener('loadend', () => {
              if (editor.isDestroyed) return;
              if (typeof reader.result === 'string') chain().setImage({ src: reader.result, alt: file.name }).run();
              else setMessage('The image could not be opened.');
              setWorking(false);
            }, { once: true });
            reader.readAsDataURL(file);
          }} />
        <button className="company-button" type="button" disabled={onTable} onClick={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>Insert table</button>
        {onTable && tableActions.map(({ label, run }) => <button className="company-button" key={label} type="button" onClick={run}>{label}</button>)}
      </div>
      {message && <p className="template-message" role="status">{message}</p>}
      <div className="template-canvas">
        <EditorContent className="template-sheet" style={{ width: `${paper.width}mm`, aspectRatio: `${paper.width} / ${paper.height}` }} editor={editor} />
      </div>
    </section>
  );
}

export function Templates() {
  const [selected, setSelected] = useState<Starter>(starters[0]);

  return (
    <div className="template-workspace">
      <nav className="dashboard-panel template-list" aria-label="Court templates">
        <h2>Court templates</h2>
        {starters.map((template) => (
          <button key={template.id} type="button" aria-pressed={template.id === selected.id} onClick={() => setSelected(template)}>{template.title}</button>
        ))}
      </nav>
      <TemplateDocument key={selected.id} template={selected} />
    </div>
  );
}
