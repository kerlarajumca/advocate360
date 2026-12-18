import { useEffect, useRef, useState } from 'react';
import { MenuIcon } from './Companies';
import { CreatedAt } from './CreatedAt';
import { apiRequest } from '../api/client';
import { importBrowserRecords } from '../api/legacy-import';
import { CaseTimeline, type CaseStatusEvent } from './CaseTimeline';
import { CaseDocuments } from './CaseDocuments';
import { DocumentRequest } from './DocumentRequest';
import { CaseResearch } from './CaseResearch';
import { CaseCommunication } from './CaseCommunication';
import { CaseTabs } from './CaseTabs';
import { HearingReminder } from './HearingReminder';

const fields = [
  { key: 'title', label: 'Case title', required: true },
  { key: 'reference', label: 'Internal reference' },
  { key: 'practiceArea', label: 'Practice area' },
  { key: 'type', label: 'Case type' },
  { key: 'nature', label: 'Nature of dispute' },
  { key: 'state', label: 'State' },
  { key: 'district', label: 'Judicial district' },
  { key: 'courtType', label: 'Court type', required: true },
  { key: 'court', label: 'Court name / establishment', required: true },
  { key: 'client', label: 'Client / plaintiff', required: true },
  { key: 'clientPhone', label: 'Client contact number' },
  { key: 'clientEmail', label: 'Client email' },
  { key: 'opposingParty', label: 'Opposing party / defendant' },
  { key: 'opposingAdvocatePhone', label: 'Opposing advocate contact number' },
  { key: 'advocate', label: 'Lead advocate' },
  { key: 'claimAmount', label: 'Claim amount (₹)' },
  { key: 'status', label: 'Case status' },
  { key: 'number', label: 'Court case number / CNR' },
  { key: 'nextHearing', label: 'Next hearing' },
] as const;

type FieldKey = typeof fields[number]['key'];
type CaseRecord = Partial<Record<FieldKey, string>> & { id: string; courtId?: string; advocateId?: string | null; companyId?: string | null; company?: string | null; clerkId?: string | null; clerk?: string | null; createdAt?: string; nextHearingTime?: string };
type Court = { id: string; name: string; type: string; jurisdiction?: string };
type Advocate = { id: string; name: string; enrollment: string };

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

const caseHighlight = { advocate: 'case-lead-advocate', nextHearing: 'case-next-hearing' } as const;
const contactFields = new Set<FieldKey>(['clientPhone', 'opposingAdvocatePhone']);

function AdvocateOptions({ advocates }: { advocates: Advocate[] }) {
  return <><option value="">Unassigned</option>{advocates.map(({ id, name, enrollment }) =>
    <option key={id} value={id}>{name}{enrollment ? ` — ${enrollment}` : ''}</option>)}</>;
}

export function Cases({ assignedOnly = false, canResearch = !assignedOnly }: { assignedOnly?: boolean; canResearch?: boolean }) {
  const [records, setRecords] = useState<CaseRecord[]>([]);
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
  const [companyError, setCompanyError] = useState(false);
  useEffect(() => {
    if (assignedOnly) return;
    const controller = new AbortController();
    apiRequest<{ entries: { id: string; name: string }[] }>('/companies', { signal: controller.signal })
      .then(({ entries }) => { if (!controller.signal.aborted) setCompanies(entries); })
      .catch(() => { if (!controller.signal.aborted) setCompanyError(true); });
    return () => controller.abort();
  }, [assignedOnly]);
  const [detailCase, setDetailCase] = useState<CaseRecord | null>(null);
  const [hearingReminderOpen, setHearingReminderOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('details');
  const [voiceShortcut, setVoiceShortcut] = useState(0);
  const [editing, setEditing] = useState<CaseRecord | null>(null);
  const [assigning, setAssigning] = useState<'advocate' | 'clerk' | null>(null);
  const [clerks, setClerks] = useState<{ id: string; name: string }[]>([]);
  const [clerkStatus, setClerkStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    if (assigning !== 'clerk') return;
    const controller = new AbortController();
    setClerkStatus('loading');
    apiRequest<{ entries: { id: string; name: string; role: string; enabled: boolean }[] }>('/users', { signal: controller.signal })
      .then(({ entries }) => {
        if (controller.signal.aborted) return;
        setClerks(entries.filter((entry) => entry.role === 'clerk' && entry.enabled));
        setClerkStatus('ready');
      })
      .catch(() => { if (!controller.signal.aborted) setClerkStatus('error'); });
    return () => controller.abort();
  }, [assigning]);
  const [advocates, setAdvocates] = useState<Advocate[]>([]);
  const [advocateStatus, setAdvocateStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [events, setEvents] = useState<CaseStatusEvent[]>([]);
  const [historyStatus, setHistoryStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const returnButton = useRef<HTMLButtonElement | null>(null);
  const detailId = detailCase?.id;
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [importFailed, setImportFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [message, setMessage] = useState('');
  const [courts, setCourts] = useState<Court[]>([]);
  const [courtStatus, setCourtStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [courtType, setCourtType] = useState('');
  const [courtId, setCourtId] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const retainedCourt = editing ? { id: editing.courtId || 'previous', name: editing.court || 'Unassigned court', type: editing.courtType || 'Previous court' } : null;
  const courtOptions: Court[] = retainedCourt && !courts.some(({ id }) => id === retainedCourt.id)
    ? [...courts, retainedCourt]
    : courts;
  const courtTypes = [...new Set(courtOptions.map(({ type }) => type))].sort();
  const matchingCourts = courtOptions.filter(({ type }) => type === courtType);

  useEffect(() => {
    if (detailId) {
      detailsHeading.current?.focus({ preventScroll: true });
      detailsHeading.current?.closest('.case-details-page')?.scrollIntoView({ block: 'start' });
    } else {
      returnButton.current?.focus();
      returnButton.current = null;
    }
  }, [detailId]);

  useEffect(() => {
    if (!detailCase) return;
    const controller = new AbortController();
    async function loadHistory(id: string) {
      try {
        const { entries } = await apiRequest<{ entries: CaseStatusEvent[] }>(`/cases/${id}/history`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setEvents(entries);
        setHistoryStatus('ready');
      } catch {
        if (!controller.signal.aborted) setHistoryStatus('error');
      }
    }
    void loadHistory(detailCase.id);
    return () => controller.abort();
  }, [detailCase]);

  function openDetails(record: CaseRecord) {
    setActiveTab('details');
    setEvents([]);
    setHistoryStatus('loading');
    setUpdatingStatus(false);
    setAssigning(null);
    setStatusMessage('');
    setDetailCase(record);
  }

  function closeDetails() {
    setDetailCase(null);
  }

  useEffect(() => {
    const controller = new AbortController();
    async function loadCases() {
      try {
        const failed = !assignedOnly && await importBrowserRecords('cases', controller.signal);
        const { entries } = await apiRequest<{ entries: CaseRecord[] }>('/cases', { signal: controller.signal });
        if (controller.signal.aborted) return;
        setImportFailed(failed);
        setRecords(entries);
        setListStatus('ready');
      } catch {
        if (!controller.signal.aborted) setListStatus('error');
      }
    }
    void loadCases();
    return () => controller.abort();
  }, [assignedOnly]);

  useEffect(() => {
    if (assignedOnly) return;
    const controller = new AbortController();
    apiRequest<{ entries: Advocate[] }>('/advocates', { signal: controller.signal })
      .then(({ entries }) => {
        if (controller.signal.aborted) return;
        setAdvocates(entries);
        setAdvocateStatus('ready');
      })
      .catch(() => {
        if (!controller.signal.aborted) setAdvocateStatus('error');
      });
    return () => controller.abort();
  }, [assignedOnly]);

  useEffect(() => {
    if (!registering) return;
    const popup = dialog.current;
    if (popup && !popup.open) popup.showModal();
    titleInput.current?.focus();
    const controller = new AbortController();

    async function loadCourts() {
      try {
        const { entries } = await apiRequest<{ entries: Court[] }>('/courts', { signal: controller.signal });
        if (controller.signal.aborted) return;
        setCourts(entries);
        const activeCourt = entries.find(({ id }) => id === editing?.courtId);
        if (activeCourt) setCourtType((current) => current === (editing?.courtType || 'Previous court') ? activeCourt.type : current);
        setCourtStatus('ready');
      } catch {
        if (!controller.signal.aborted) setCourtStatus('error');
      }
    }

    void loadCourts();
    return () => controller.abort();
  }, [registering, editing]);

  function closeRegistration(message = '') {
    dialog.current?.close();
    setRegistering(false);
    setEditing(null);
    setMessage(message);
  }

  function openEditor(record: CaseRecord | null) {
    setMessage('');
    setEditing(record);
    setCourts([]);
    setCourtType(record ? record.courtType || 'Previous court' : '');
    setCourtId(record ? record.courtId || 'previous' : '');
    setCourtStatus('loading');
    setRegistering(true);
  }

  function replaceRecord(record: CaseRecord) {
    setRecords((current) => current.map((entry) => entry.id === record.id ? record : entry));
  }

  return (
    <>
      {importFailed && <p className="status" role="status">Some older cases could not be imported. The original browser records are preserved.</p>}
      {registering && (
        <dialog ref={dialog} className="dashboard-panel company-editor case-dialog" aria-labelledby="register-case-title" onCancel={(event) => {
          event.preventDefault();
          if (!saving) {
            closeRegistration();
          }
        }}>
          <h2 id="register-case-title">{editing ? 'Edit case' : 'Register a case'}</h2>
          <form onSubmit={async (event) => {
            event.preventDefault();
            if (saving) return;
            const formData = new FormData(event.currentTarget);
            const values = Object.fromEntries(fields.map(({ key }) => [key, String(formData.get(key) ?? '').trim()]));
            const court = courtOptions.find(({ id }) => id === courtId);
            if (!court || !values.title || !values.client) {
              setMessage('Enter a case title and client and select a court.');
              return;
            }
            const claimAmount = values.claimAmount.replace(/[,₹\s]/g, '');
            if (values.claimAmount && (!/^\d+(\.\d{1,2})?$/.test(claimAmount) || !Number.isFinite(Number(claimAmount)))) {
              setMessage('Enter a valid claim amount in rupees.');
              return;
            }

            setSaving(true);
            try {
              const record = await apiRequest<CaseRecord>(editing ? `/cases/${editing.id}` : '/cases', {
                method: editing ? 'PUT' : 'POST',
                body: {
                  ...values, courtId: court.id === 'previous' ? null : court.id, claimAmount,
                  ...(!assignedOnly && {
                    companyId: formData.get('companyId') === 'individual' ? null : formData.get('companyId'),
                    advocateId: formData.get('advocateId') || null,
                  }),
                },
              });
              if (editing) {
                replaceRecord(record);
                closeRegistration('Case updated.');
                openDetails(record);
              } else {
                setRecords((current) => [record, ...current]);
                closeRegistration('Case registered.');
                openDetails(record);
              }
            } catch (error) {
              setMessage(error instanceof Error ? error.message : 'The case could not be saved.');
            } finally {
              setSaving(false);
            }
          }}>
            <div className="case-fields">
              {!assignedOnly && <label>Client type or company (required)
                <select name="companyId" defaultValue={editing ? editing.companyId ?? 'individual' : ''} required>
                  <option value="" disabled>Select individual or company</option>
                  <option value="individual">Individual client</option>
                  {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
                </select>
                {companyError ? <small>Companies could not be loaded. Refresh to try again.</small>
                  : !companies.length && <small><a href="#company">Open Company Master</a> to add a company.</small>}
              </label>}
              {fields.filter(({ key }) => !editing || (key !== 'status' && key !== 'advocate')).map((field) => (
                <label key={field.key}>{field.label}{'required' in field && ' (required)'}
                  {field.key === 'courtType' ? (
                    <select name="courtType" value={courtType} required disabled={!courtTypes.length} onChange={(event) => {
                      setCourtType(event.target.value);
                      setCourtId('');
                    }}>
                      <option value="" disabled>{courtStatus === 'loading' ? 'Loading courts…' : 'Select a court type'}</option>
                      {courtTypes.map((type) => <option key={type}>{type}</option>)}
                    </select>
                  ) : field.key === 'court' ? (
                    <select name="court" value={courtId} required disabled={!matchingCourts.length} onChange={(event) => setCourtId(event.target.value)}>
                      <option value="" disabled>Select a court establishment</option>
                      {matchingCourts.map((court) => <option key={court.id} value={court.id}>{court.name}{court.jurisdiction ? ` — ${court.jurisdiction}` : ''}</option>)}
                    </select>
                  ) : field.key === 'advocate' ? (
                    <select name="advocateId" defaultValue="" disabled={advocateStatus !== 'ready'}>
                      <AdvocateOptions advocates={advocates} />
                    </select>
                  ) : (
                    <input name={field.key} ref={field.key === 'title' ? titleInput : undefined}
                      defaultValue={editing?.[field.key] ?? ''}
                      required={'required' in field}
                      type={field.key === 'nextHearing' ? 'date' : field.key === 'clientEmail' ? 'email' : contactFields.has(field.key) ? 'tel' : 'text'}
                      inputMode={field.key === 'claimAmount' ? 'decimal' : undefined}
                      placeholder={contactFields.has(field.key) ? '+91…' : undefined}
                      maxLength={contactFields.has(field.key) ? 32 : field.key === 'claimAmount' ? 30 : 180} />
                  )}
                </label>
              ))}
            </div>
            {courtStatus === 'error' && <p role="status">Could not load courts. Close and reopen the form to retry.</p>}
            {courtStatus === 'ready' && !courts.length && <p><a href="#court">Add a court in Masters</a> to continue.</p>}
            {message && <p className="status" role="status">{message}</p>}
            <div className="company-actions">
              <button className="company-button company-primary" type="submit" disabled={saving || !courtOptions.length || !courtId}>Save case</button>
              <button className="company-button" type="button" disabled={saving} onClick={() => {
                closeRegistration();
              }}>Cancel</button>
            </div>
          </form>
        </dialog>
      )}
      {detailCase && (
        <section key={detailCase.id} className="dashboard-panel company-editor case-details-page" aria-labelledby="case-details-title">
          <div className="case-details-header">
            <div>
              <button className="company-button" type="button" disabled={saving} onClick={closeDetails}><MenuIcon name="back" /> Back to cases</button>
              <h2 id="case-details-title" ref={detailsHeading} tabIndex={-1}>Case details</h2>
              <p className="case-details-name">{detailCase.title}{detailCase.reference && <small>{detailCase.reference}</small>}</p>
            </div>
            <div className="company-actions">
              <button className="company-button" type="button" disabled={saving} onClick={() => openEditor(detailCase)}><MenuIcon name="edit" /> Edit case</button>
              <button className="company-button" type="button" onClick={() => {
                setVoiceShortcut((current) => current + 1);
                setActiveTab('communication');
              }}><MenuIcon name="phone" /> Call client</button>
              <button className="company-button" type="button" onClick={() => setHearingReminderOpen(true)}><MenuIcon name="calendar" /> Hearing reminder</button>
              {!assignedOnly && <><button className="company-button" type="button" disabled={saving} onClick={() => {
                setActiveTab('details');
                setUpdatingStatus(false);
                setStatusMessage('');
                setAssigning((current) => current === 'advocate' ? null : 'advocate');
              }} aria-expanded={assigning === 'advocate'}><MenuIcon name="advocate" /> {detailCase.advocateId ? 'Change advocate' : 'Assign advocate'}</button>
              <button className="company-button" type="button" disabled={saving} onClick={() => {
                setActiveTab('details');
                setUpdatingStatus(false);
                setStatusMessage('');
                setAssigning((current) => current === 'clerk' ? null : 'clerk');
              }} aria-expanded={assigning === 'clerk'}><MenuIcon name="advocate" /> {detailCase.clerkId ? 'Change clerk' : 'Assign clerk'}</button></>}
              <button className="company-button company-primary" type="button" disabled={saving} onClick={() => {
                setActiveTab('details');
                setAssigning(null);
                setStatusMessage('');
                setUpdatingStatus((current) => !current);
              }} aria-expanded={updatingStatus}>Update status</button>
            </div>
          </div>
          {hearingReminderOpen && <HearingReminder matter={detailCase} onClose={() => setHearingReminderOpen(false)}
            onSave={(hearing) => {
              const updated = { ...detailCase, ...hearing };
              setDetailCase(updated);
              setRecords((current) => current.map((entry) => entry.id === updated.id ? updated : entry));
              setHearingReminderOpen(false);
            }} />}
          <CaseTabs active={activeTab} onChange={setActiveTab} tabs={[
          { id: 'details', label: 'Case details', content: <>
          <dl className="case-details-grid">
            <div><dt>Company</dt><dd>{detailCase.company || 'Unassigned'}</dd></div>
            <div><dt>Follow-up clerk</dt><dd>{detailCase.clerk || 'Unassigned'}</dd></div>
            {fields.map(({ key, label }) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd className={detailCase[key] && (key === 'advocate' || key === 'nextHearing') ? caseHighlight[key] : undefined}>
                  {key === 'claimAmount' && detailCase.claimAmount ? rupees.format(Number(detailCase.claimAmount)) : detailCase[key] || '—'}
                </dd>
              </div>
            ))}
            <div><dt>Created at</dt><dd><CreatedAt value={detailCase.createdAt} /></dd></div>
          </dl>
          {assigning && (
            <form key={assigning} className="case-status-form" onSubmit={async (event) => {
              event.preventDefault();
              if (saving || (assigning === 'clerk' ? clerkStatus : advocateStatus) !== 'ready') return;
              const assigneeId = new FormData(event.currentTarget).get('assigneeId') || null;
              const label = assigning === 'clerk' ? 'Clerk' : 'Lead advocate';
              setSaving(true);
              setStatusMessage('');
              try {
                const record = await apiRequest<CaseRecord>(`/cases/${detailCase.id}/${assigning}`, {
                  method: 'PUT', body: { [assigning + 'Id']: assigneeId },
                });
                replaceRecord(record);
                setDetailCase(record);
                setAssigning(null);
                setStatusMessage(label + (assigneeId ? ' assigned.' : ' unassigned.'));
              } catch (error) {
                setStatusMessage(error instanceof Error ? error.message : 'Assignment could not be saved.');
              } finally {
                setSaving(false);
              }
            }}>
              {assigning === 'clerk' ? <><label>Follow-up clerk<select name="assigneeId" key={clerkStatus} defaultValue={detailCase.clerkId ?? ''} disabled={clerkStatus !== 'ready'}>
                <option value="">Unassigned</option>
                {detailCase.clerkId && !clerks.some(({ id }) => id === detailCase.clerkId) && <option value={detailCase.clerkId} disabled>{detailCase.clerk}</option>}
                {clerks.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select></label>
              {clerkStatus === 'loading' && <p role="status">Loading clerks…</p>}
              {clerkStatus === 'error' && <p role="status">Clerks could not be loaded. Reopen this assignment to retry.</p>}
              {clerkStatus === 'ready' && !clerks.length && <p>No enabled clerk accounts. Add or enable a clerk under Users.</p>}</>
              : <><label>Lead advocate<select name="assigneeId" defaultValue={detailCase.advocateId ?? ''} disabled={advocateStatus !== 'ready'}>
                <AdvocateOptions advocates={advocates} />
              </select></label>
              {advocateStatus === 'loading' && <p role="status">Loading advocates…</p>}
              {advocateStatus === 'error' && <p role="status">Advocates could not be loaded. Refresh to try again.</p>}</>}
              <div className="company-actions"><button className="company-button company-primary" type="submit" disabled={saving || (assigning === 'clerk' ? clerkStatus : advocateStatus) !== 'ready'}>Save assignment</button></div>
            </form>
          )}
          {updatingStatus && (
            <form className="case-status-form" onSubmit={async (event) => {
              event.preventDefault();
              if (saving) return;
              const fields = new FormData(event.currentTarget);
              setSaving(true);
              setStatusMessage('');
              try {
                const record = await apiRequest<CaseRecord>(`/cases/${detailCase.id}/status`, {
                  method: 'POST',
                  body: { status: fields.get('status'), notes: fields.get('notes') },
                });
                replaceRecord(record);
                setHistoryStatus('loading');
                setDetailCase(record);
                setUpdatingStatus(false);
                setStatusMessage('Status updated.');
              } catch (error) {
                setStatusMessage(error instanceof Error ? error.message : 'The status could not be saved.');
              } finally {
                setSaving(false);
              }
            }}>
              <label>Case status<input name="status" defaultValue={detailCase.status ?? ''} maxLength={180} required /></label>
              <label>What happened?<textarea name="notes" rows={3} maxLength={2000} required /></label>
              <div className="company-actions">
                <button className="company-button company-primary" type="submit" disabled={saving}>Save status</button>
                <button className="company-button" type="button" disabled={saving} onClick={() => {
                  setUpdatingStatus(false);
                  setStatusMessage('');
                }}>Cancel update</button>
              </div>
            </form>
          )}
          {statusMessage && <p className="status" role="status">{statusMessage}</p>}
          </> },
          { id: 'history', label: 'Case history', content: <CaseTimeline events={events}
            loading={historyStatus === 'loading'} error={historyStatus === 'error'}
            court={detailCase.court} nextHearing={detailCase.nextHearing} scrollable /> },
          ...(canResearch ? [{ id: 'research', label: 'Related cases', content: <CaseResearch caseId={detailCase.id} issue={detailCase.nature} /> }] : []),
          { id: 'communication', label: 'Communication', content: <CaseCommunication key={detailCase.id} caseId={detailCase.id} voiceShortcut={voiceShortcut} /> },
          { id: 'documents', label: 'Documents', content: <>
            <DocumentRequest key={detailCase.id + (detailCase.clientEmail ?? '')} caseId={detailCase.id} reference={detailCase.reference} />
            <CaseDocuments caseId={detailCase.id} access={assignedOnly ? 'staff' : 'manage'} />
          </> },
          ]} />
        </section>
      )}
      {!registering && <p className="status case-status" role="status">{message}</p>}
      <section className="dashboard-panel" aria-labelledby="cases-list-title" hidden={Boolean(detailCase)}>
        <div className="dashboard-section-header">
          <h2 id="cases-list-title">Registered cases</h2>
          {!assignedOnly && <button className="company-button company-primary" type="button" disabled={listStatus !== 'ready'} onClick={() => openEditor(null)}><MenuIcon name="add" /> Register case</button>}
        </div>
        <div className="dashboard-table-wrap" tabIndex={0} role="region" aria-label="Registered cases table">
          <table>
            <thead><tr><th scope="col">Case</th><th scope="col">Company</th><th scope="col">Client / plaintiff</th><th scope="col">Client email</th><th scope="col">Court</th><th scope="col">Lead advocate</th><th scope="col">Follow-up clerk</th><th scope="col">Status</th><th scope="col">Next hearing</th><th scope="col">Created at</th><th scope="col">Details</th></tr></thead>
            <tbody>
              {records.map((record) => (
                <tr key={record.id}>
                  <th scope="row">{record.title}{(record.reference || record.number) && <small>{record.reference || record.number}</small>}</th>
                  <td>{record.company || 'Unassigned'}</td><td>{record.client}</td><td>{record.clientEmail || '—'}</td><td>{record.court || '—'}</td>
                  <td className={record.advocate ? caseHighlight.advocate : undefined}>{record.advocate || '—'}</td>
                  <td>{record.clerk || '—'}</td>
                  <td>{record.status || '—'}</td>
                  <td className={record.nextHearing ? caseHighlight.nextHearing : undefined}>{record.nextHearing || '—'}</td>
                  <td><CreatedAt value={record.createdAt} /></td>
                  <td><button className="company-button" type="button" onClick={(event) => {
                    returnButton.current = event.currentTarget;
                    openDetails(record);
                  }}><MenuIcon name="view" /> View details</button></td>
                </tr>
              ))}
              {records.length === 0 && <tr><td colSpan={11}>{listStatus === 'loading' ? 'Loading cases…' : listStatus === 'error' ? 'Cases could not be loaded. Refresh to try again.' : 'No cases registered yet.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
