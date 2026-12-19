import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { apiRequest } from '../api/client';

const languages = [
  ['en', 'English'], ['te', 'Telugu'], ['hi', 'Hindi'], ['ta', 'Tamil'], ['kn', 'Kannada'],
  ['ml', 'Malayalam'], ['mr', 'Marathi'], ['bn', 'Bengali'], ['gu', 'Gujarati'], ['pa', 'Punjabi'],
  ['ur', 'Urdu'], ['or', 'Odia'], ['as', 'Assamese'], ['ar', 'Arabic'], ['fr', 'French'],
  ['de', 'German'], ['es', 'Spanish'], ['zh', 'Chinese'], ['ja', 'Japanese'],
] as const;

export function DocumentTranslation({ path, original, pageText, selection }: { path: string; original?: string; pageText?: string | null; selection: { text: string } | null }) {
  const [code, setCode] = useState('en');
  const [sourceCode, setSourceCode] = useState('en');
  const [extracted, setExtracted] = useState('');
  const followPage = useRef(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const request = useRef<AbortController | null>(null);
  const playback = useRef(0);
  const language = languages.find(([value]) => value === code)?.[1] ?? 'English';

  useEffect(() => {
    const speech = window.speechSynthesis;
    const refresh = () => setVoices(speech?.getVoices() ?? []);
    refresh();
    speech?.addEventListener('voiceschanged', refresh);
    return () => {
      request.current?.abort();
      if (playback.current) {
        playback.current = 0;
        speech?.cancel();
      }
      speech?.removeEventListener('voiceschanged', refresh);
    };
  }, []);

  function stop() {
    if (playback.current) {
      playback.current = 0;
      window.speechSynthesis?.cancel();
    }
    setReading(false);
  }

  function read(text: string, voiceCode: string) {
    stop();
    setError('');
    const speech = window.speechSynthesis;
    const voice = (speech?.getVoices() ?? voices).filter(({ lang }) => lang.toLowerCase().split(/[-_]/)[0] === voiceCode)
      .sort((first, second) => Number(second.localService) - Number(first.localService))[0];
    if (!speech || !voice) { setError(`No ${languages.find(([value]) => value === voiceCode)?.[1]} voice is available on this device.`); return; }
    const chunks = text.match(/[\s\S]{1,240}(?=\s|$)|[\s\S]{1,240}/gu) ?? [];
    const run = Date.now();
    playback.current = run;
    setReading(true);
    function next(index: number) {
      if (playback.current !== run) return;
      if (index === chunks.length) { playback.current = 0; setReading(false); return; }
      const utterance = new SpeechSynthesisUtterance(chunks[index].trim());
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onend = () => next(index + 1);
      utterance.onerror = () => {
        if (playback.current === run) { stop(); setError('The selected voice could not finish reading.'); }
      };
      speech.speak(utterance);
    }
    next(0);
  }

  const readCurrentPage = useEffectEvent(() => {
    if (!followPage.current) return;
    if (pageText) read(pageText, sourceCode);
    else stop();
  });
  const readSelection = useEffectEvent(() => {
    if (!selection?.text) return;
    followPage.current = true;
    read(selection.text, sourceCode);
  });
  useEffect(() => { readCurrentPage(); }, [pageText]);
  useEffect(() => { readSelection(); }, [selection]);

  async function prepareOriginal() {
    if (request.current || !window.confirm('Send this document to OpenAI to extract its original text for reading?')) return;
    const controller = new AbortController();
    request.current = controller;
    stop();
    setBusy(true);
    setError('');
    try {
      const text = (await apiRequest<{ translation: string }>(path, {
        method: 'POST', body: { original: true, consent: true }, signal: controller.signal,
      })).translation;
      if (!controller.signal.aborted) {
        if (text.trim()) setExtracted(text);
      }
    } catch {
      if (!controller.signal.aborted) {
        setError('Original text could not be extracted.');
      }
    } finally {
      if (!controller.signal.aborted) { setBusy(false); request.current = null; }
    }
  }

  async function translate() {
    if (request.current || !window.confirm(`Send this document to OpenAI to translate it into ${language}?`)) return;
    const controller = new AbortController();
    request.current = controller;
    stop();
    setBusy(true);
    setError('');
    try {
      const data = await apiRequest<{ translation: string }>(path, {
        method: 'POST', body: { language, consent: true }, signal: controller.signal,
      });
      if (!controller.signal.aborted) setResult(data.translation);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Translation failed.');
    } finally {
      if (!controller.signal.aborted) { setBusy(false); request.current = null; }
    }
  }

  return <section className="document-ai-review" aria-label="Document translation">
    <h3>Translation and read aloud</h3>
    <label>Original reading voice <select value={sourceCode} disabled={busy} onChange={(event) => {
      followPage.current = false; stop(); setSourceCode(event.target.value); setError('');
    }}>{languages.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <div className="review-toolbar">
      {pageText !== undefined ? <>
        <button className="company-button" type="button" disabled={busy || !pageText}
          onClick={() => { followPage.current = true; if (pageText) read(pageText, sourceCode); }}>Read current page</button>
        {selection?.text && <button className="company-button" type="button" disabled={busy}
          onClick={() => { followPage.current = true; read(selection.text, sourceCode); }}>Read selection</button>}
      </> : (original?.trim() || extracted) ? <button className="company-button" type="button" disabled={busy || reading}
        onClick={() => read(original?.trim() || extracted, sourceCode)}>Read original</button>
        : <button className="company-button" type="button" disabled={busy} onClick={() => void prepareOriginal()}>
          {busy ? 'Preparing original…' : 'Extract original with AI'}</button>}
      {(reading || followPage.current) && <button className="company-button" type="button" onClick={() => {
        followPage.current = false; stop();
      }}>Stop reading</button>}
    </div>
    {pageText === '' && <p>This PDF page has no selectable text.</p>}
    <label>Translation language <select value={code} disabled={busy} onChange={(event) => {
      stop(); setCode(event.target.value); setResult(''); setError('');
    }}>{languages.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <div className="review-toolbar">
      <button className="company-button" type="button" disabled={busy} onClick={() => void translate()}>{busy ? 'Translating…' : 'Translate document'}</button>
      {result && <button className="company-button" type="button" disabled={busy || reading} onClick={() => {
        followPage.current = false; read(result, code);
      }}>Read translation</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {result && <div className="document-ai-text" lang={code}>{result}</div>}
  </section>;
}
