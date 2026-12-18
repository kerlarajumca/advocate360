import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { MenuIcon } from './Companies';

type Hearing = { nextHearing: string; nextHearingTime: string };
type ReminderInfo = { emailAvailable: boolean; reminders: { days: number; status: string; dueAt: string }[] };
const choices = [[0, 'When saved (immediately)'], [3, '3 days before hearing'], [1, '1 day before hearing']] as const;
const format = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export function HearingReminder({ matter, onClose, onSave }: {
  matter: { id: string; title?: string; client?: string; clientEmail?: string; clientPhone?: string; nextHearing?: string; nextHearingTime?: string };
  onClose: () => void; onSave: (hearing: Hearing) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const path = `/cases/${matter.id}/hearing-reminders`;
  const [date, setDate] = useState(matter.nextHearing ?? '');
  const [time, setTime] = useState(matter.nextHearingTime ?? '');
  const [notify, setNotify] = useState(false);
  const [offsets, setOffsets] = useState<number[]>([0, 3, 1]);
  const [info, setInfo] = useState<ReminderInfo | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    apiRequest<ReminderInfo>(path, { signal: controller.signal }).then((data) => {
      if (controller.signal.aborted) return;
      setInfo(data);
      const scheduled = data.reminders.filter(({ status }) => status === 'scheduled').map(({ days }) => days);
      if (scheduled.length) { setNotify(true); setOffsets(scheduled); }
    }).catch(() => { if (!controller.signal.aborted) setError('Could not load reminder settings. Reopen the dialog to try again.'); });
    return () => controller.abort();
  }, [path]);

  const hearing = new Date(`${date}T${time}:00+05:30`);
  const validDate = Number.isFinite(hearing.getTime());
  const future = validDate && hearing.getTime() > Date.now();
  const available = Boolean(info?.emailAvailable && matter.clientEmail);
  const validOffsets = offsets.filter((days) => !days || hearing.getTime() - days * 86400000 > Date.now());
  const preview = `Dear ${matter.client || 'Client'},\n\nYour case (${matter.title || 'Case'}) is listed for hearing on ${validDate ? format.format(hearing) + ' IST' : '[hearing date and time]'}.\n\nPlease contact our office if additional documents or information are required.\n\nRegards,\nAdvocate 360`;
  const phone = matter.clientPhone?.replace(/[\s().-]/g, '');
  const whatsapp = validDate && phone && /^\+[1-9]\d{7,14}$/.test(phone)
    ? `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(preview)}` : null;

  return <dialog ref={dialog} className="dashboard-panel company-editor hearing-reminder-dialog" aria-labelledby="hearing-reminder-title"
    onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={async (event) => {
      event.preventDefault();
      if (!info || saving || !future || (notify && (!available || !validOffsets.length))) return;
      setSaving(true);
      setError('');
      try {
        onSave(await apiRequest<Hearing>(path, { method: 'PUT', body: { date, time, offsets: notify ? validOffsets : [] } }));
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'The hearing reminder could not be saved.');
      } finally {
        setSaving(false);
      }
    }}>
      <header className="dashboard-section-header">
        <h2 id="hearing-reminder-title"><MenuIcon name="calendar" /> Hearing Reminder</h2>
        <button className="company-button" type="button" disabled={saving} onClick={onClose} aria-label="Close hearing reminder">×</button>
      </header>
      <div className="hearing-reminder-columns">
        <div className="hearing-reminder-fields">
          <label>Matter / Case <input readOnly value={matter.title || 'Case'} /></label>
          <div className="hearing-reminder-date">
            <label>Hearing date <input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label>
            <label>Time (IST) <input type="time" value={time} onChange={(event) => setTime(event.target.value)} required /></label>
          </div>
          <label className="hearing-reminder-check"><input type="checkbox" role="switch" checked={notify}
            disabled={!available || saving} onChange={(event) => setNotify(event.target.checked)} /> Notify client by email</label>
          {info && !available && <small>{matter.clientEmail ? 'Email delivery is not configured.' : 'Add a client email to schedule notifications.'}</small>}
          <fieldset disabled={!notify || saving}>
            <legend>Reminders</legend>
            {choices.map(([days, label]) => <label key={days} className="hearing-reminder-check">
              <input type="checkbox" checked={offsets.includes(days)}
                disabled={Boolean(days && validDate && hearing.getTime() - days * 86400000 <= Date.now())}
                onChange={(event) => setOffsets(event.target.checked ? [...offsets, days] : offsets.filter((day) => day !== days))} /> {label}
            </label>)}
          </fieldset>
        </div>
        <aside className="hearing-reminder-preview">
          <h3>Message preview</h3>
          <p>{preview}</p>
          {whatsapp && <a className="company-button" href={whatsapp} target="_blank" rel="noreferrer">Open WhatsApp draft</a>}
        </aside>
      </div>
      {info?.reminders.length ? <ul aria-label="Existing reminders">{info.reminders.map((item) =>
        <li key={item.days}>{format.format(new Date(item.dueAt))} IST · {item.status}</li>)}</ul> : null}
      {error && <p role="alert">{error}</p>}
      <div className="company-actions hearing-reminder-actions">
        <button className="company-button" type="button" disabled={saving} onClick={onClose}>Cancel</button>
        <button className="company-button company-primary" type="submit"
          disabled={!info || saving || !future || (notify && (!available || !validOffsets.length))}>
          {saving ? 'Saving…' : notify ? 'Save & schedule' : 'Save hearing'}
        </button>
      </div>
    </form>
  </dialog>;
}
