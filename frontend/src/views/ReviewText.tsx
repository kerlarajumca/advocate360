import { EditorContent, Mark, useEditor, useEditorState, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';

const Highlight = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: () => ['mark', 0],
});
const extensions = [StarterKit.configure({ link: false }), Highlight];

export default function ReviewText({ initial, onChange }: {
  initial: JSONContent | string;
  onChange: (value: JSONContent, edited: boolean) => void;
}) {
  const editor = useEditor({
    extensions,
    content: typeof initial === 'string' ? {
      type: 'doc',
      content: initial.split(/\r?\n/).map((line) => ({
        type: 'paragraph',
        ...(line ? { content: [{ type: 'text', text: line }] } : {}),
      })),
    } : initial,
    editorProps: { attributes: { 'aria-label': 'Editable review text', role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: ({ editor }) => onChange(editor.getJSON(), true),
    onCreate: ({ editor }) => onChange(editor.getJSON(), false),
  });
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive('bold'), italic: editor.isActive('italic'), underline: editor.isActive('underline'),
      highlight: editor.isActive('highlight'), bulletList: editor.isActive('bulletList'), orderedList: editor.isActive('orderedList'),
    }),
  });
  const tools = [
    { name: 'Bold', pressed: active.bold, run: () => editor.chain().focus().toggleBold().run() },
    { name: 'Italic', pressed: active.italic, run: () => editor.chain().focus().toggleItalic().run() },
    { name: 'Underline', pressed: active.underline, run: () => editor.chain().focus().toggleUnderline().run() },
    { name: 'Highlight text', pressed: active.highlight, run: () => editor.chain().focus().toggleMark('highlight').run() },
    { name: 'Bullets', pressed: active.bulletList, run: () => editor.chain().focus().toggleBulletList().run() },
    { name: 'Numbering', pressed: active.orderedList, run: () => editor.chain().focus().toggleOrderedList().run() },
    { name: 'Undo', run: () => editor.chain().focus().undo().run() },
    { name: 'Redo', run: () => editor.chain().focus().redo().run() },
  ];

  return <>
    <div className="review-toolbar" role="group" aria-label="Text formatting">
      {tools.map(({ name, pressed, run }) => <button className="company-button" key={name} type="button"
        aria-pressed={pressed} onMouseDown={(event) => event.preventDefault()} onClick={run}>{name}</button>)}
    </div>
    <EditorContent className="review-editor" editor={editor} />
  </>;
}
