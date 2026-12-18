import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';

const builtIns = [
  { id: 'classic', name: 'Classic chime' },
  { id: 'soft-bell', name: 'Soft bell' },
  { id: 'bright', name: 'Bright ring' },
];

export function ringtoneUrl(id: string) {
  return builtIns.some((item) => item.id === id)
    ? `/ringtones/${id}.wav` : `/api/ringtones/${encodeURIComponent(id)}/audio`;
}

export function RingtoneSettings() {
  const [uploads, setUploads] = useState<{ id: string; name: string }[]>([]);
  const [selected, setSelected] = useState('classic');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const audio = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ selection: string; uploads: { id: string; name: string }[] }>('/ringtones', { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        setUploads(result.uploads);
        setSelected(result.selection);
        setReady(true);
      })
      .catch(() => { if (!controller.signal.aborted) setMessage('Ringtone settings could not be loaded.'); });
    return () => controller.abort();
  }, []);

  return <section className="dashboard-panel company-editor ringtone-settings">
    <h2>Incoming call ringtone</h2>
    {ready && <>
      <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setMessage('');
        try {
          await apiRequest('/ringtones/selection', { method: 'PUT', body: { selection: selected } });
          setMessage('Incoming call ringtone saved.');
        } catch (error) {
          setMessage(error instanceof Error ? error.message : 'The ringtone could not be saved.');
        } finally { setBusy(false); }
      }}>
        <label>Ringtone<select value={selected} disabled={busy} onChange={(event) => setSelected(event.target.value)}>
          <optgroup label="Built-in ringtones">{builtIns.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</optgroup>
          {uploads.length > 0 && <optgroup label="Uploaded ringtones">{uploads.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</optgroup>}
        </select></label>
        <audio key={selected} ref={audio} preload="none" src={ringtoneUrl(selected)} onTimeUpdate={(event) => {
          if (event.currentTarget.currentTime >= 10) event.currentTarget.pause();
        }} />
        <div className="company-actions">
          <button type="button" className="company-button" onClick={() => {
            if (!audio.current) return;
            audio.current.currentTime = 0;
            void audio.current.play().catch(() => setMessage('This ringtone could not be played.'));
          }}>Preview</button>
          <button type="submit" className="company-button company-primary" disabled={busy}>Save ringtone</button>
        </div>
      </form>
      <form onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const file = new FormData(form).get('ringtone');
        if (!(file instanceof File) || !file.size || file.size > 3 * 1024 * 1024) {
          setMessage('Choose an audio file up to 3 MB.');
          return;
        }
        setBusy(true);
        setMessage('');
        try {
          const entry = await apiRequest<{ id: string; name: string }>(`/ringtones?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
          setUploads((current) => [entry, ...current]);
          setSelected(entry.id);
          form.reset();
          setMessage('Ringtone uploaded. Preview it or select Save ringtone.');
        } catch (error) {
          setMessage(error instanceof Error ? error.message : 'Upload failed.');
        } finally { setBusy(false); }
      }}>
        <label>Upload custom ringtone<input type="file" name="ringtone" accept=".mp3,.wav,.ogg" required disabled={busy} /></label>
        <small>MP3, WAV, or Ogg up to 3 MB. Incoming alerts play up to 10 seconds.</small>
        <div className="company-actions"><button type="submit" className="company-button" disabled={busy}>Upload ringtone</button></div>
      </form>
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
