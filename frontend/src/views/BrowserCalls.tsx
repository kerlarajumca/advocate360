import { useEffect, useRef, useState, type RefObject } from 'react';
import { apiRequest } from '../api/client';
import { CaseDocuments } from './CaseDocuments';
import { CallFiles } from './CallFiles';
import { CaseTimeline, type CaseStatusEvent } from './CaseTimeline';
import { MenuIcon } from './Companies';
import { ringtoneUrl } from './RingtoneSettings';
import './browser-calls.css';

const api = '/browser-calls';
type Match = { id: string; title: string; reference?: string; status?: string; advocate?: string; hearing?: string;
  matter?: string; nature?: string; court?: string; client?: string; opposingParty?: string; courtNumber?: string };
type Call = { id: string; name: string; phone: string; status: string; createdAt: string;
  caseId?: string;
  offer: RTCSessionDescriptionInit; cases: Match[]; hasAudio: boolean; transcript?: string; transcriptState?: string;
  cloudConsent: boolean; transcriptLanguage?: string; transcriptRetryReady: boolean; summary?: string;
  translations: Record<string, string> };
export type Connection = { peer: RTCPeerConnection; mic: MediaStream; context?: AudioContext };

export async function connection(audio: HTMLAudioElement): Promise<Connection> {
  if (!navigator.mediaDevices?.getUserMedia) throw Error('Microphone access needs HTTPS or localhost.');
  const { iceServers, iceTransportPolicy } = await apiRequest<{
    iceServers: RTCIceServer[]; iceTransportPolicy: RTCIceTransportPolicy;
  }>(api + '/ice-servers', { signal: AbortSignal.timeout(8000) });
  const stun = import.meta.env.VITE_CALL_STUN_URL;
  const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
  let peer: RTCPeerConnection;
  try {
    peer = new RTCPeerConnection({
      iceServers: stun && iceTransportPolicy !== 'relay' ? [...iceServers, { urls: stun }] : iceServers,
      iceTransportPolicy,
    });
  } catch (error) {
    mic.getTracks().forEach((track) => track.stop());
    throw error;
  }
  mic.getAudioTracks().forEach((track) => peer.addTrack(track, mic));
  peer.ontrack = ({ track }) => {
    audio.srcObject = new MediaStream([track]);
    void audio.play().catch(() => {});
  };
  return { peer, mic };
}

export async function gather(peer: RTCPeerConnection) {
  if (peer.iceGatheringState !== 'complete') await new Promise<void>((resolve) => {
    const finish = () => { window.clearTimeout(timeout); peer.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (peer.iceGatheringState === 'complete') finish(); };
    const timeout = window.setTimeout(finish, peer.getConfiguration().iceServers?.some(({ username }) => username) ? 8000 : 5000);
    peer.addEventListener('icegatheringstatechange', check);
  });
  if (peer.getConfiguration().iceTransportPolicy === 'relay' && !/\btyp relay\b/.test(peer.localDescription?.sdp ?? '')) {
    throw Error('The TURN relay could not be reached. Check the relay server and network, then try again.');
  }
}

export function release(call: Connection | null) {
  call?.peer.close();
  call?.mic.getTracks().forEach((track) => track.stop());
  void call?.context?.close().catch(() => {});
}

function PhoneIcon({ end = false }: { end?: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {end ? <path d="M3 15v-3a15 15 0 0 1 18 0v3h-5v-2a9 9 0 0 0-8 0v2z" /> : <path d="M6 3h4l2 5-3 2a14 14 0 0 0 5 5l2-3 5 2v4a3 3 0 0 1-3 3C10 20 4 14 3 6a3 3 0 0 1 3-3z" />}
  </svg>;
}

export function ClientCall({ caseCall, recipient, onDismiss, onConsultationChange }: {
  caseCall: Match; recipient: { id: string; name: string }; onDismiss: () => void;
  onConsultationChange?: (open: boolean) => void;
}) {
  const output = useRef<HTMLAudioElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = useRef<Connection | null>(null);
  const [ticket, setTicket] = useState<{ id: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [consulting, setConsulting] = useState(false);
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  const pending = busy || Boolean(ticket);
  useEffect(() => { onConsultationChange?.(consulting); }, [consulting, onConsultationChange]);
  useEffect(() => {
    if (!connectedAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [connectedAt]);
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  useEffect(() => () => release(current.current), []);
  useEffect(() => {
    if (!ticket) return;
    const controller = new AbortController();
    let answered = false;
    async function poll() {
      try {
        const result = await apiRequest<{ status: string; answer?: RTCSessionDescriptionInit }>(`${api}/client/${ticket!.id}`, { token: ticket!.token, signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.status === 'ended' || result.status === 'declined') {
          release(current.current);
          current.current = null;
          setTicket(null);
          setConnectedAt(null);
          setStatus(result.status === 'declined' ? 'The recipient declined the call.' : 'Call ended.');
        } else if (result.answer && !answered && current.current) {
          answered = true;
          setStatus('Call answered · connecting audio…');
          await current.current.peer.setRemoteDescription(result.answer);
        }
      } catch {
        if (!controller.signal.aborted) setStatus('Connection interrupted. You can end the call and try again.');
      }
    }
    const timer = window.setInterval(() => void poll(), 1200);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [ticket]);

  async function start() {
    if (!output.current || busy) return;
    setBusy(true);
    setStatus('Opening microphone…');
    try {
      const call = await connection(output.current);
      current.current = call;
      call.peer.onconnectionstatechange = () => {
        if (call.peer.connectionState === 'connected') {
          const connected = Date.now();
          setConnectedAt(connected);
          setNow(connected);
          setStatus('Connected · recording enabled');
        }
        if (call.peer.connectionState === 'failed') setStatus('Audio connection failed. End the call and try again.');
      };
      await call.peer.setLocalDescription(await call.peer.createOffer());
      await gather(call.peer);
      const path = `${api}/client/cases/${encodeURIComponent(caseCall.id)}`;
      const created = await apiRequest<{ id: string; token: string }>(path, {
        method: 'POST', body: { recipientId: recipient.id, consent: true,
          cloudConsent: true, offer: call.peer.localDescription },
      });
      setTicket(created);
      setConsulting(true);
      setStatus(`Waiting for ${recipient.name} to answer…`);
    } catch (error) {
      release(current.current);
      current.current = null;
      setStatus(error instanceof Error ? error.message : 'The call could not be started.');
    } finally {
      setBusy(false);
    }
  }

  async function endCall() {
    if (!ticket) return;
    const ending = ticket;
    setTicket(null);
    release(current.current);
    current.current = null;
    setConnectedAt(null);
    setStatus('Call ended.');
    await apiRequest(`${api}/client/${ending.id}/end`, { method: 'POST', token: ending.token }).catch(() => {});
  }

  const controls = <>
    {!ticket && <>
      {!busy && <div className="company-actions">
        <button className="company-button company-primary" type="button" onClick={() => void start()}><PhoneIcon /> Agree and call</button>
        <button className="company-button" type="button" onClick={() => dialog.current?.close()}>{status ? 'Close' : 'Cancel'}</button>
      </div>}
    </>}
    {status && <p role="status">{status}</p>}
  </>;
  return <><audio ref={output} autoPlay />{consulting ? <Consultation
    call={{ name: recipient.name, phone: '', cases: [caseCall] }} connectedAt={connectedAt} now={now}
    mic={current.current?.mic} output={output} endCall={ticket ? () => void endCall() : undefined}
    callFiles={ticket && connectedAt ? <CallFiles callId={ticket.id} uploadToken={ticket.token} /> : undefined}
    clientStatus={status} onDismiss={() => { onConsultationChange?.(false); onDismiss?.(); }} />
    : <dialog ref={dialog} className="dashboard-panel company-editor case-call-dialog" aria-labelledby="case-call-title"
    onClose={onDismiss} onCancel={(event) => { if (pending) event.preventDefault(); }}>
    <h2 id="case-call-title">Call {recipient.name}</h2>
    {caseCall.reference && <p>{caseCall.title}</p>}
    {!pending && !status && <p>This call may be recorded so your advocate can revalidate the case details. OpenAI may process the recording for transcription, translation, and summaries. Do you agree?</p>}
    {controls}
  </dialog>}</>;
}

function CallTranscript({ call }: { call: Call }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [language, setLanguage] = useState('');
  async function run(action: 'transcribe' | 'summary' | 'translate') {
    setBusy(true);
    setMessage('');
    try {
      const path = `${api}/queue/${call.id}`;
      if (action === 'transcribe') {
        await apiRequest(`${path}/transcribe`, { method: 'POST' });
        setMessage('Transcription started.');
      } else {
        await apiRequest(`${path}/transcript-tools`, { method: 'POST', body: { action, language: language.trim() } });
        setMessage(action === 'summary' ? 'Summary saved.' : 'Translation saved.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }

  const state = call.transcriptState;
  return <div className="call-transcript-tools">
    {call.transcript ? <details><summary>View transcript{call.transcriptLanguage && ` · ${call.transcriptLanguage}`}</summary>
      <p className="call-transcript-text">{call.transcript}</p>
      {call.cloudConsent && <>
        <button className="company-button" type="button" disabled={busy} onClick={() => void run('summary')}>{call.summary ? 'Regenerate summary' : 'Generate summary'}</button>
        <form className="call-translation-form" onSubmit={(event) => { event.preventDefault(); void run('translate'); }}>
          <label>Translate to <input value={language} onChange={(event) => setLanguage(event.target.value)} placeholder="e.g. Telugu" maxLength={60} required /></label>
          <button className="company-button" disabled={busy || !language.trim()}>Translate</button>
        </form>
      </>}
    </details>
      : call.hasAudio && <small>{!call.cloudConsent ? 'Cloud transcription requires caller consent.'
        : state === 'too_large' ? 'Recording exceeds the 25 MB OpenAI upload limit.'
        : state === 'not_configured' ? 'OpenAI is not configured.'
        : state === 'failed' ? 'Transcription failed.'
        : state === 'processing' && !call.transcriptRetryReady ? 'Transcribing…' : 'Transcript pending.'}</small>}
    {call.hasAudio && call.cloudConsent && !call.transcript && state !== 'too_large' && (state !== 'processing' || call.transcriptRetryReady)
      && <button className="company-button" type="button" disabled={busy} onClick={() => void run('transcribe')}>{state === 'failed' ? 'Retry transcription' : 'Transcribe'}</button>}
    {call.summary && <details><summary>AI summary</summary><p className="call-transcript-text">{call.summary}</p></details>}
    {Object.entries(call.translations ?? {}).map(([target, text]) =>
      <details key={target}><summary>Translation · {target}</summary><p className="call-transcript-text">{text}</p></details>)}
    {message && <small role="status">{message}</small>}
  </div>;
}

function ConsultationCase({ matter, clientView }: { matter: Match; clientView: boolean }) {
  const [tab, setTab] = useState<'Overview' | 'Documents' | 'Notes'>('Overview');
  const [notes, setNotes] = useState<CaseStatusEvent[] | null>(null);
  const [noteError, setNoteError] = useState(false);
  const [recent, setRecent] = useState<{ id: string; name: string; title?: string }[] | null>(null);
  const [documentError, setDocumentError] = useState(false);
  useEffect(() => {
    if (clientView) return;
    const controller = new AbortController();
    if (tab === 'Notes') {
      setNoteError(false);
      apiRequest<{ entries: CaseStatusEvent[] }>(`/cases/${matter.id}/history`, { signal: controller.signal })
        .then(({ entries }) => { if (!controller.signal.aborted) setNotes(entries); })
        .catch(() => { if (!controller.signal.aborted) setNoteError(true); });
    } else if (tab === 'Overview') {
      setDocumentError(false);
      apiRequest<{ entries: { id: string; name: string; title?: string }[] }>(`/cases/${matter.id}/documents`, { signal: controller.signal })
        .then(({ entries }) => { if (!controller.signal.aborted) setRecent(entries.slice(0, 3)); })
        .catch(() => { if (!controller.signal.aborted) setDocumentError(true); });
    }
    return () => controller.abort();
  }, [matter.id, tab, clientView]);

  return <>
    <dl className="consultation-facts">
      <div><dt>Case ID</dt><dd>{matter.reference || matter.courtNumber || 'Unassigned'}</dd></div>
      <div><dt>Case title</dt><dd>{matter.title}</dd></div>
      <div><dt>Matter</dt><dd>{matter.matter || '—'}</dd></div>
      <div><dt>Status</dt><dd><span className="dashboard-status" data-status={matter.status}>{matter.status || '—'}</span></dd></div>
    </dl>
    {!clientView && <nav className="consultation-tabs" aria-label="Case details sections">
      {(['Overview', 'Documents', 'Notes'] as const).map((label) => <button key={label} type="button"
        aria-pressed={tab === label} onClick={() => setTab(label)}>
        <MenuIcon name={label === 'Overview' ? 'caseTypes' : label === 'Documents' ? 'masters' : 'edit'} />{label}
      </button>)}
    </nav>}
    {tab === 'Overview' && <div className="consultation-overview">
      <section><h3><MenuIcon name="calendar" /> Next hearing</h3><p className="case-next-hearing">{matter.hearing || 'Not scheduled'}</p></section>
      <section><h3><MenuIcon name="caseTypes" /> Case summary</h3><p>{matter.nature || 'No dispute summary recorded.'}</p>
        <dl className="consultation-facts">
          {Object.entries({ Client: matter.client, 'Opposing party': matter.opposingParty, Court: matter.court, 'Lead advocate': matter.advocate })
            .filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </section>
      {!clientView && <section><h3><MenuIcon name="masters" /> Recent documents</h3>
        {documentError ? <p>Documents could not be loaded.</p> : !recent ? <p>Loading documents…</p> : !recent.length ? <p>No supporting documents.</p>
          : <ul>{recent.map((document) => <li key={document.id}>
            <a href={`/api/cases/${matter.id}/documents/${document.id}/download`} download>{document.title || document.name} <MenuIcon name="download" /></a>
          </li>)}</ul>}
      </section>}
    </div>}
    {tab === 'Documents' && <CaseDocuments caseId={matter.id} access="staff" />}
    {tab === 'Notes' && <CaseTimeline events={notes ?? []} loading={!notes && !noteError} error={noteError} court={matter.court} />}
  </>;
}

function Consultation({ call, connectedAt, now, mic, output, endCall, clientStatus, onDismiss, callFiles }: {
  call: Pick<Call, 'name' | 'phone' | 'cases'>; connectedAt: number | null; now: number; mic?: MediaStream;
  output: RefObject<HTMLAudioElement | null>; endCall?: () => void; clientStatus?: string; onDismiss?: () => void;
  callFiles?: React.ReactNode;
}) {
  const [selected, setSelected] = useState('');
  const [micMuted, setMicMuted] = useState(() => mic?.getAudioTracks().some((track) => !track.enabled) ?? false);
  const [audioSettings, setAudioSettings] = useState(false);
  const [volume, setVolume] = useState(() => output.current?.volume ?? 1);
  const matter = call.cases.find(({ id }) => id === selected) ?? call.cases[0];
  const seconds = connectedAt ? Math.max(0, Math.floor((now - connectedAt) / 1000)) : 0;
  const duration = [Math.floor(seconds / 60), seconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
  return <section className="consultation" aria-label="Client consultation">
    <div className="consultation-caller">
      <div className="consultation-person">
        <span className="caller-initials" aria-hidden="true">{call.name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('').toUpperCase()}</span>
        <h2>{call.name}</h2>{call.phone && <p>{call.phone}</p>}
        <p className="consultation-duration" role={connectedAt ? undefined : 'status'}>
          {connectedAt && (!clientStatus || clientStatus.startsWith('Connected')) ? `Connected · ${duration}` : clientStatus || 'Connecting…'}
        </p>
        {connectedAt && <p className="consultation-recording">{onDismiss ? 'Recording consent confirmed' : 'Recording on · Consent confirmed'}</p>}
      </div>
      <div className="consultation-controls">
        <button type="button" aria-pressed={micMuted} disabled={!mic} onClick={() => {
          mic?.getAudioTracks().forEach((track) => { track.enabled = micMuted; });
          setMicMuted(!micMuted);
        }}><MenuIcon name="mic" />{micMuted ? 'Unmute' : 'Mute'}</button>
        <button type="button" aria-expanded={audioSettings} onClick={() => setAudioSettings(!audioSettings)}><MenuIcon name="headphones" />Audio settings</button>
        {endCall ? <button className="consultation-end" type="button" onClick={endCall}><PhoneIcon end />End call</button>
          : <button type="button" onClick={onDismiss}>Back to cases</button>}
      </div>
      {audioSettings && <label className="consultation-volume">Call volume <input type="range" min="0" max="1" step="0.05" value={volume}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (output.current) output.current.volume = next;
          setVolume(next);
        }} /></label>}
    </div>
    <section className="dashboard-panel consultation-case">
      <h2>Case details</h2>
      {call.cases.length > 1 && <label className="consultation-picker">Client case <select value={matter?.id ?? ''} onChange={(event) => setSelected(event.target.value)}>
        {call.cases.map((item) => <option key={item.id} value={item.id}>{[item.reference, item.title].filter(Boolean).join(' · ')}</option>)}
      </select></label>}
      {matter ? <ConsultationCase key={matter.id} matter={matter} clientView={Boolean(onDismiss)} /> : <p><strong>New client</strong> · No case matches this contact number.</p>}
      {callFiles}
    </section>
  </section>;
}

export function AdvocateCalls({ showHistory, ringtone, onConsultationChange }: {
  showHistory: boolean; ringtone: string; onConsultationChange: (open: boolean) => void;
}) {
  const [calls, setCalls] = useState<Call[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [acceptedCall, setAcceptedCall] = useState<Call | null>(null);
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [muted, setMuted] = useState(() => localStorage.getItem('advocate360.call-notifications-muted') === 'true');
  const [soundReady, setSoundReady] = useState(false);
  const notificationAudio = useRef<AudioContext | null>(null);
  const soundData = useRef<ArrayBuffer | null>(null);
  const alertSource = useRef<AudioBufferSourceNode | null>(null);
  const muteState = useRef(muted);
  const output = useRef<HTMLAudioElement>(null);
  const live = useRef<{ id: string; connection: Connection; recorder?: MediaRecorder; saving?: Promise<void>; stopping?: boolean } | null>(null);

  async function finish(notify = true) {
    const current = live.current;
    if (!current || current.stopping) return;
    current.stopping = true;
    if (current.recorder?.state === 'recording') current.recorder.stop();
    release(current.connection);
    try {
      if (notify) await apiRequest(`${api}/queue/${current.id}/end`, { method: 'POST' });
      await current.saving;
    } catch {
      setMessage('The call ended, but its recording could not be saved.');
    } finally {
      live.current = null;
      setActive(null);
      setAcceptedCall(null);
      setConnectedAt(null);
      onConsultationChange(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    let polling = false;
    async function load() {
      if (polling || controller.signal.aborted) return;
      polling = true;
      try {
        const result = await apiRequest<Call[]>(`${api}/queue`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setCalls(result);
        const session = live.current;
        if (session && !result.some((item) => item.id === session.id && ['waiting', 'accepted'].includes(item.status))) void finish(false);
      } catch {
        if (!controller.signal.aborted) setMessage('Call queue could not be loaded. Retrying…');
      } finally { polling = false; }
    }
    void load();
    const timer = window.setInterval(() => void load(), 1500);
    return () => { controller.abort(); window.clearInterval(timer); void finish(); };
  }, []);

  async function answer(call: Call) {
    if (active || !output.current) return;
    setActive(call.id);
    setMessage('Opening microphone…');
    let connected: Connection | null = null;
    try {
      const format = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'webm' : 'ogg';
      const mimeType = `audio/${format};codecs=opus`;
      if (!MediaRecorder.isTypeSupported(mimeType)) throw Error('This browser does not support call recording.');
      connected = await connection(output.current);
      const session = { id: call.id, connection: connected } as NonNullable<typeof live.current>;
      live.current = session;
      const context = new AudioContext();
      connected.context = context;
      await context.resume();
      const mix = context.createMediaStreamDestination();
      context.createMediaStreamSource(connected.mic).connect(mix);
      const peer = connected.peer;
      const play = peer.ontrack;
      peer.ontrack = (event) => {
        play?.call(peer, event);
        context.createMediaStreamSource(new MediaStream([event.track])).connect(mix);
      };
      peer.onconnectionstatechange = () => {
        if (session.stopping) return;
        if (peer.connectionState === 'failed') {
          setMessage('Audio connection failed.');
          void finish();
        }
        if (peer.connectionState !== 'connected' || session.recorder) return;
        const recorder = new MediaRecorder(mix.stream, { mimeType });
        const chunks: Blob[] = [];
        session.recorder = recorder;
        session.saving = new Promise<void>((resolve, reject) => {
          recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
          recorder.onstop = () => {
            const body = new Blob(chunks, { type: mimeType });
            if (!body.size) { resolve(); return; }
            apiRequest(`${api}/queue/${call.id}/audio?format=${format}`, { method: 'PUT', body }).then(() => resolve(), reject);
          };
        });
        recorder.start();
        setConnectedAt(Date.now());
        setMessage(`Connected to ${call.name} · recording`);
      };
      await peer.setRemoteDescription(call.offer);
      await peer.setLocalDescription(await peer.createAnswer());
      await gather(peer);
      await apiRequest(`${api}/queue/${call.id}/decision`, { method: 'POST', body: {
        action: 'accepted', consent: true, answer: peer.localDescription,
      } });
      if (live.current !== session || session.stopping) return;
      setAcceptedCall(call);
      onConsultationChange(true);
    } catch (error) {
      release(connected);
      live.current = null;
      setActive(null);
      setMessage(error instanceof Error ? error.message : 'The call could not be answered.');
    }
  }

  const incoming = calls.filter((call) => call.status === 'waiting');
  const history = calls.filter((call) => ['ended', 'declined'].includes(call.status));
  const queueVisible = incoming.length > 0 || (!acceptedCall && (showHistory || Boolean(active))) || (Boolean(acceptedCall) && !showHistory);
  const hasIncoming = incoming.length > 0;

  useEffect(() => {
    const controller = new AbortController();
    soundData.current = null;
    fetch(ringtoneUrl(ringtone), { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw Error('Ringtone unavailable');
        return response.arrayBuffer();
      })
      .then((data) => { if (!controller.signal.aborted) soundData.current = data; })
      .catch(() => {});
    return () => controller.abort();
  }, [ringtone]);

  function chime(context: AudioContext) {
    const start = context.currentTime + 0.02;
    [659, 880].forEach((frequency, index) => {
      const at = start + index * 0.15;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency;
      oscillator.type = 'sine';
      gain.gain.setValueAtTime(0.001, at);
      gain.gain.exponentialRampToValueAtTime(0.13, at + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(at);
      oscillator.stop(at + 0.19);
    });
  }

  async function notify(context: AudioContext, valid: () => boolean) {
    const data = soundData.current;
    if (muteState.current || !valid() || alertSource.current) return;
    if (!data) { chime(context); return; }
    try {
      const buffer = await context.decodeAudioData(data.slice(0));
      if (muteState.current || !valid() || notificationAudio.current !== context || soundData.current !== data || alertSource.current) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      alertSource.current = source;
      source.onended = () => {
        source.disconnect();
        if (alertSource.current === source) alertSource.current = null;
      };
      source.start(0, 0, Math.min(buffer.duration, 10));
    } catch {
      if (!muteState.current && valid() && notificationAudio.current === context) chime(context);
    }
  }

  async function enableSound() {
    try {
      const context = notificationAudio.current ?? new AudioContext();
      notificationAudio.current = context;
      if (context.state !== 'running') await context.resume();
      if (notificationAudio.current !== context) return;
      const ready = context.state === 'running';
      setSoundReady(ready);
    } catch {
      setSoundReady(false);
    }
  }

  useEffect(() => {
    if (!hasIncoming || muted || !soundReady || active) return;
    let valid = true;
    const ring = () => {
      const context = notificationAudio.current;
      if (context?.state === 'running') void notify(context, () => valid);
    };
    ring();
    const timer = window.setInterval(ring, 2200);
    return () => {
      valid = false;
      window.clearInterval(timer);
      const source = alertSource.current;
      alertSource.current = null;
      source?.stop();
    };
  }, [hasIncoming, muted, soundReady, active, ringtone]);

  useEffect(() => {
    if (muted || soundReady) return;
    const unlock = () => void enableSound();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [muted, soundReady]);

  useEffect(() => () => {
    const context = notificationAudio.current;
    notificationAudio.current = null;
    void context?.close().catch(() => {});
  }, []);
  useEffect(() => {
    if (!hasIncoming && !connectedAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasIncoming, connectedAt]);

  return <div className="advocate-calls">
    <audio ref={output} autoPlay />
    {showHistory && acceptedCall && <Consultation key={acceptedCall.id}
      call={calls.find(({ id }) => id === acceptedCall.id) ?? acceptedCall} connectedAt={connectedAt} now={now}
      callFiles={acceptedCall.caseId ? <CallFiles callId={acceptedCall.id} /> : undefined}
      mic={live.current?.connection.mic} output={output} endCall={() => void finish()} />}
    {queueVisible && <section className="incoming-call-panel" aria-labelledby="incoming-calls-title">
      <header className="incoming-call-header">
        <h2 id="incoming-calls-title">Incoming calls</h2>
        <span className="incoming-count" aria-live="polite">{incoming.length} waiting</span>
        <button className="queue-toggle queue-sound" type="button" aria-label={muted ? 'Unmute call notifications' : soundReady ? 'Mute call notifications' : 'Enable call notification sound'}
          title={muted ? 'Unmute notifications' : soundReady ? 'Mute notifications' : 'Enable notification sound'}
          aria-pressed={muted} onClick={() => {
            const next = soundReady ? !muted : false;
            muteState.current = next;
            setMuted(next);
            localStorage.setItem('advocate360.call-notifications-muted', String(next));
            if (next) {
              const source = alertSource.current;
              alertSource.current = null;
              source?.stop();
            }
            else {
              void enableSound();
            }
          }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 9v6h4l5 4V5L8 9z" />
            {muted || !soundReady ? <path d="m16 9 5 6m0-6-5 6" /> : <path d="M16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12" />}
          </svg></button>
        <button className="queue-toggle" type="button" aria-label={collapsed ? 'Expand incoming calls' : 'Minimize incoming calls'}
          aria-expanded={!collapsed} aria-controls="incoming-call-body" onClick={() => setCollapsed((value) => !value)}>{collapsed ? '+' : '−'}</button>
      </header>
      <div id="incoming-call-body" hidden={collapsed}>
        {acceptedCall && !showHistory && <a className="company-button" href="#calls"><PhoneIcon /> Return to consultation</a>}
        {message && <p role="status">{message}</p>}
        <ul className="incoming-call-list" aria-label="Waiting callers">{incoming.map((call) => {
          const elapsed = Math.max(0, Math.floor((now - Date.parse(call.createdAt)) / 1000));
          const initials = call.name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
          return <li key={call.id}>
          <span className="caller-initials" aria-hidden="true">{initials}</span>
          <div className="call-contact" tabIndex={0} aria-describedby={`call-case-${call.id}`}>
            <strong>{call.name}</strong>
            {call.caseId && call.cases[0] && <small className="caller-new">
              {[call.cases[0].reference || call.cases[0].title, call.cases[0].advocate].filter(Boolean).join(' · ')}
            </small>}
            <span className="caller-wait"><span aria-hidden="true">◷</span> Waiting {elapsed >= 60 ? `${Math.floor(elapsed / 60)} min ${elapsed % 60}` : elapsed} sec</span>
            {!call.cases.length && <small className="caller-new">New client</small>}
            <div className="call-case-tip" role="tooltip" id={`call-case-${call.id}`}>
              <div>{call.phone}</div>
              {call.cases.length ? call.cases.map((item, index) => <div key={index}><strong>{item.title}</strong><div>{[item.reference, item.status, item.advocate, item.hearing && `Next hearing ${item.hearing}`].filter(Boolean).join(' · ')}</div></div>) : 'New client · no matching case'}
            </div>
          </div>
          <button type="button" className="queue-action queue-answer" title="Answer" aria-label={`Answer ${call.name}`} disabled={Boolean(active)} onClick={() => void answer(call)}><PhoneIcon /></button>
          <button type="button" className="queue-action queue-decline" title="Decline" aria-label={`Decline ${call.name}`} disabled={active === call.id} onClick={() => void apiRequest(`${api}/queue/${call.id}/decision`, { method: 'POST', body: { action: 'declined' } }).then(() => setCalls((items) => items.filter((item) => item.id !== call.id))).catch(() => setMessage('The caller could not be declined.'))}><PhoneIcon end /></button>
        </li>;
        })}</ul>
        {!incoming.length && <p>No callers waiting.</p>}
        <footer className="incoming-call-footer"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4"/></svg>Recording starts after consent.</footer>
      </div>
    </section>}
    {showHistory && !acceptedCall && <section className="dashboard-panel call-history"><div className="dashboard-section-header"><h2>Call history</h2></div>
      <div className="dashboard-table-wrap"><table aria-label="Call history"><thead><tr><th>Contact</th><th>Date</th><th>Result</th><th>Recording and transcript</th></tr></thead>
      <tbody>{history.map((call) => <tr key={call.id}><th scope="row">{call.name}<small>{call.phone}</small></th><td>{new Date(call.createdAt).toLocaleString()}</td><td>{call.status === 'declined' ? 'Declined' : 'Ended'}</td><td>
        {call.hasAudio && <audio controls preload="metadata" aria-label={`Call with ${call.name}`} src={`/api${api}/queue/${call.id}/audio`} />}
        {(call.hasAudio || call.transcript) && <CallTranscript call={call} />}
      </td></tr>)}
      {!history.length && <tr><td colSpan={4}>No completed calls.</td></tr>}</tbody></table></div>
    </section>}
  </div>;
}
