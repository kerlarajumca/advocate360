import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { MenuIcon } from './Companies';

type Message = { role: 'user' | 'assistant'; content: string };
const prompts = [
  'What information should I gather before drafting a notice?',
  'Help me prepare a checklist for a first client consultation.',
  'Explain the difference between an appeal and a review.',
];

export function LegalAssistant() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const tail = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (open) (pending ? panel.current : input.current)?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (open && messages.length) {
      const conversation = tail.current?.parentElement;
      if (conversation) conversation.scrollTop = conversation.scrollHeight;
    }
  }, [open, messages, pending]);

  function close() {
    setOpen(false);
    launcher.current?.focus({ preventScroll: true });
  }

  async function ask() {
    const content = question.trim();
    if (!content || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const next: Message[] = [...messages, { role: 'user', content }];
    setPending(true);
    setError('');
    try {
      const result = await apiRequest<{ answer: string; incomplete: boolean }>('/legal-assistant', {
        method: 'POST', body: { messages: next.slice(-11) }, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setMessages([...next, { role: 'assistant', content: result.answer }]);
      setQuestion('');
      if (result.incomplete) setError('The answer ended early. Ask a follow-up to continue.');
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'The question could not be sent.');
    } finally {
      if (!controller.signal.aborted) { request.current = null; setPending(false); }
    }
  }

  function clear() {
    request.current?.abort();
    request.current = null;
    setPending(false);
    setMessages([]);
    setQuestion('');
    setError('');
    input.current?.focus();
  }

  return <div className="lexi-widget">
    <section ref={panel} id="lexi-panel" className="dashboard-panel lexi-chat" role="dialog"
      aria-labelledby="lexi-title" tabIndex={-1} hidden={!open} onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); close(); }
      }}>
    <header className="dashboard-section-header">
      <div className="lexi-intro"><MenuIcon name="analysis" /><div>
        <h2 id="lexi-title">Lexi AI Assistant</h2>
      </div></div>
      <div className="company-actions">
        <button type="button" className="company-button" disabled={!messages.length && !pending && !question} onClick={clear}>New chat</button>
        <button type="button" className="company-button" aria-label="Minimize Lexi" onClick={close}>−</button>
      </div>
    </header>
    <div className="lexi-messages" role="log" aria-label="Conversation" aria-busy={pending}>
      {!messages.length && <div className="lexi-prompts">
        {prompts.map((prompt) => <button type="button" className="company-button" key={prompt} disabled={pending} onClick={() => {
          setQuestion(prompt);
          input.current?.focus();
        }}>{prompt}</button>)}
      </div>}
      {messages.map((message, index) => <article key={index} data-role={message.role}>
        <strong>{message.role === 'user' ? 'You' : 'Lexi'}</strong>
        <p>{message.content}</p>
      </article>)}
      {pending && <p role="status">Lexi is preparing an answer…</p>}
      <div ref={tail} />
    </div>
    <form onSubmit={(event) => { event.preventDefault(); void ask(); }}>
      <label htmlFor="lexi-question">Ask Lexi</label>
      <textarea id="lexi-question" ref={input} value={question} rows={3} maxLength={4000}
        disabled={pending} placeholder="Include the jurisdiction when it matters."
        onChange={(event) => setQuestion(event.target.value)} required />
      <div className="dashboard-section-header">
        <small>Questions are sent to OpenAI. Omit confidential identifiers and verify authorities before relying on an answer.</small>
        <button type="submit" className="company-button company-primary" disabled={pending || !question.trim()}>Send question</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
    </section>
    <button ref={launcher} type="button" className="lexi-launcher" aria-expanded={open} aria-controls="lexi-panel"
      aria-label={open ? 'Minimize Lexi' : 'Open Lexi AI Assistant'} onClick={() => open ? close() : setOpen(true)}>
      <MenuIcon name="analysis" /> Lexi
    </button>
  </div>;
}
