import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { connection, gather, release, type Connection } from './BrowserCalls';
import { CallFiles } from './CallFiles';

type Invite = { id: string; caller: string; title: string; offer: RTCSessionDescriptionInit; recordingRequested: boolean; transcriptionRequested: boolean };
type Ticket = { id: string; token?: string };
type CallStatus = { status: string; answer?: RTCSessionDescriptionInit; recordingConsent?: boolean };
const root = '/browser-calls';

function useCall(incoming: boolean) {
  const audio = useRef<HTMLAudioElement>(null);
  const media = useRef<Connection | null>(null);
  const active = useRef<Ticket | null>(null);
  const mounted = useRef(true);
  const recording = useRef<{ recorder: MediaRecorder; finished: Promise<Blob>; format: string } | null>(null);
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [connected, setConnected] = useState(false);
  const prefix = root + (incoming ? '/incoming' : '/outgoing');

  function finish(notify: boolean) {
    const current = active.current;
    const stream = media.current;
    const capture = recording.current;
    active.current = null;
    media.current = null;
    recording.current = null;
    if (mounted.current) { setTicket(null); setMuted(false); setConnected(false); }
    if (capture?.recorder.state === 'recording') capture.recorder.stop();
    release(stream);
    if (audio.current) audio.current.srcObject = null;
    if (!current) return;
    if (notify) void apiRequest(`${prefix}/${current.id}/end`, { method: 'POST', token: current.token }).catch(() => {});
    if (capture) void capture.finished.then((body) => {
      if (body.size < 16 || body.size > 32 * 1024 * 1024) throw Error('The recording is empty or exceeds 32 MB.');
      return apiRequest(`${prefix}/${current.id}/audio?format=${capture.format}`, { method: 'PUT', body });
    }).catch(() => { if (mounted.current) setStatus('Call ended. The recording could not be saved.'); });
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; finish(true); };
  }, []);

  function startRecording(stream: Connection) {
    if (recording.current || typeof MediaRecorder === 'undefined') return;
    const remote = stream.peer.getReceivers().map(({ track }) => track).filter((track) => track.kind === 'audio');
    if (!remote.length) return;
    const mime = ['audio/webm;codecs=opus','audio/ogg;codecs=opus'].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mime) return;
    const context = new AudioContext();
    stream.context = context;
    void context.resume().catch(() => {});
    const mixed = context.createMediaStreamDestination();
    context.createMediaStreamSource(stream.mic).connect(mixed);
    context.createMediaStreamSource(new MediaStream(remote)).connect(mixed);
    const recorder = new MediaRecorder(mixed.stream, { mimeType: mime });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const finished = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: 'application/octet-stream' }));
      recorder.onerror = () => resolve(new Blob());
    });
    recorder.start(1000);
    recording.current = { recorder, finished, format: mime.includes('webm') ? 'webm' : 'ogg' };
  }

  useEffect(() => {
    if (!ticket) return;
    const controller = new AbortController();
    let polling = false;
    async function poll() {
      const stream = media.current;
      if (!ticket || !stream || polling) return;
      polling = true;
      try {
        const result = await apiRequest<CallStatus>(`${prefix}/${ticket.id}`, { signal: controller.signal, token: ticket.token });
        if (controller.signal.aborted || active.current !== ticket) return;
        if (!['waiting','accepted'].includes(result.status)) {
          setStatus(result.status === 'declined' ? 'The client declined the call.' : 'Call ended.');
          finish(false);
          return;
        }
        if (!incoming && result.answer && !stream.peer.remoteDescription) await stream.peer.setRemoteDescription(result.answer);
        if (controller.signal.aborted || active.current !== ticket) return;
        const connected = stream.peer.connectionState === 'connected';
        setConnected(result.status === 'accepted' && connected);
        if (result.status === 'accepted') setStatus(connected ? 'Connected' : 'Connecting…');
        if (connected && !incoming && result.recordingConsent) {
          try { startRecording(stream); } catch { setStatus('Connected. Recording could not be started.'); }
        }
        if (stream.peer.connectionState === 'failed') { setStatus('The audio connection failed.'); finish(true); }
      } catch {
        if (!controller.signal.aborted && active.current === ticket) { setStatus('The call connection closed.'); finish(true); }
      } finally { polling = false; }
    }
    void poll();
    const timer = window.setInterval(() => void poll(), 1500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [ticket, prefix, incoming]);

  async function start(target: string | Invite, record: boolean, cloudConsent: boolean) {
    if (busy || active.current || !audio.current) return;
    setBusy(true);
    setStatus('Opening microphone…');
    try {
      const stream = await connection(audio.current);
      if (!mounted.current) { release(stream); return; }
      media.current = stream;
      const receiving = typeof target !== 'string';
      if (receiving) await stream.peer.setRemoteDescription(target.offer);
      const description = receiving ? await stream.peer.createAnswer() : await stream.peer.createOffer();
      await stream.peer.setLocalDescription(description);
      await gather(stream.peer);
      if (!mounted.current) return;
      const result = receiving
        ? await apiRequest<{ token: string }>(`${prefix}/${target.id}/decision`, { method: 'POST',
          body: { action: 'accepted', answer: stream.peer.localDescription, recording: record, cloudConsent } }).then(({ token }) => ({ id: target.id, token }))
        : await apiRequest<Ticket>(`${prefix}/cases/${target}`, { method: 'POST', body: { offer: stream.peer.localDescription, recording: record, cloudConsent } });
      active.current = result;
      if (!mounted.current) { finish(true); return; }
      setTicket(result);
      setStatus(receiving ? 'Connecting…' : 'Calling the client in Advocate 360…');
    } catch (error) {
      finish(false);
      if (mounted.current) setStatus(error instanceof Error ? error.message : 'The call could not be started.');
    } finally { if (mounted.current) setBusy(false); }
  }

  function controls() {
    return <>
      <audio ref={audio} autoPlay />
      {status && <p role="status">{status}</p>}
      {ticket && <div className="company-actions">
        <button type="button" className="company-button" aria-pressed={muted} onClick={() => {
          media.current?.mic.getAudioTracks().forEach((track) => { track.enabled = muted; });
          setMuted(!muted);
        }}>{muted ? 'Unmute' : 'Mute'}</button>
        <button type="button" className="company-button company-delete" onClick={() => { finish(true); setStatus('Call ended.'); }}>End call</button>
      </div>}
    </>;
  }

  return { start, controls, ticket, busy, connected, setStatus };
}

export function OutgoingBrowserCall({ caseId }: { caseId: string }) {
  const call = useCall(false);
  const [record, setRecord] = useState(false);
  const [transcribe, setTranscribe] = useState(false);
  return <section className="case-communication-form" aria-label="Outgoing in-app call">
    {!call.ticket && <>
      <p>The client can answer from their signed-in Advocate 360 browser.</p>
      <label><input type="checkbox" checked={record} disabled={call.busy} onChange={(event) => setRecord(event.target.checked)} /> Request call recording</label>
      {record && <label><input type="checkbox" checked={transcribe} disabled={call.busy} onChange={(event) => setTranscribe(event.target.checked)} /> Request OpenAI transcription</label>}
      <button type="button" className="company-button company-primary" disabled={call.busy} onClick={() => void call.start(caseId, record, record && transcribe)}>Call client in app</button>
    </>}
    {call.controls()}
    {call.connected && call.ticket && <CallFiles callId={call.ticket.id} outgoing />}
  </section>;
}

export function IncomingBrowserCalls({ busyWithAnotherCall, onActiveChange }: {
  busyWithAnotherCall: boolean; onActiveChange: (active: boolean) => void;
}) {
  const call = useCall(true);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [recordingId, setRecordingId] = useState('');
  const [transcriptionId, setTranscriptionId] = useState('');
  const [declining, setDeclining] = useState(false);
  useEffect(() => { onActiveChange(Boolean(call.ticket || call.busy)); }, [call.ticket, call.busy, onActiveChange]);
  useEffect(() => {
    const controller = new AbortController();
    let polling = false;
    async function load() {
      if (polling) return;
      polling = true;
      try {
        const { entries } = await apiRequest<{ entries: Invite[] }>(root + '/incoming', { signal: controller.signal });
        if (!controller.signal.aborted) setInvites(entries);
      } catch {} finally { polling = false; }
    }
    void load();
    const timer = window.setInterval(() => void load(), 1500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);
  return <div className={invites.length || call.ticket || call.busy ? 'dashboard-panel case-communication-form client-incoming-call' : undefined}>
    {!call.ticket && invites.map((invite) => <section key={invite.id} aria-label="Incoming in-app call">
      <h2>Incoming call from {invite.caller}</h2>
      <p>{invite.title}</p>
      {invite.recordingRequested && <label><input type="checkbox" checked={recordingId === invite.id} onChange={(event) =>
        setRecordingId(event.target.checked ? invite.id : '')} /> Allow recording</label>}
      {invite.transcriptionRequested && recordingId === invite.id && <label><input type="checkbox" checked={transcriptionId === invite.id}
        onChange={(event) => setTranscriptionId(event.target.checked ? invite.id : '')} /> Allow sending the recording to OpenAI for transcription</label>}
      <div className="company-actions">
        <button className="company-button company-primary" type="button" disabled={busyWithAnotherCall || call.busy || declining}
          onClick={() => void call.start(invite, recordingId === invite.id, transcriptionId === invite.id)}>Answer</button>
        <button className="company-button" type="button" disabled={call.busy || declining} onClick={async () => {
          setDeclining(true);
          try {
            await apiRequest(`${root}/incoming/${invite.id}/decision`, { method: 'POST', body: { action: 'declined' } });
            setInvites((current) => current.filter(({ id }) => id !== invite.id));
          } catch { call.setStatus('This call is no longer available.'); }
          finally { setDeclining(false); }
        }}>Decline</button>
      </div>
    </section>)}
    {call.controls()}
    {call.connected && call.ticket?.token && <CallFiles callId={call.ticket.id} uploadToken={call.ticket.token} />}
  </div>;
}
