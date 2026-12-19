import { useEffect, useRef, useState, type ReactNode } from 'react';
import { apiRequest } from '../api/client';
import { AdvocateCalls, ClientCall } from './BrowserCalls';
import { IncomingBrowserCalls } from './OutgoingBrowserCall';
import { VoiceCallsPage } from './VoiceCallsPage';
import { CaseCallHistory } from './CaseCallHistory';
import { PageZoom } from './PageZoom';
import { SidebarToggle, useSidebar } from './SidebarToggle';
import { MenuIcon } from './Companies';
import { Cases } from './Cases';
import { CreatedAt } from './CreatedAt';
import { CaseTimeline, type CaseStatusEvent } from './CaseTimeline';
import { CaseTabs } from './CaseTabs';
import { CaseDocuments } from './CaseDocuments';
import { PhoneCaseCall } from './PhoneCaseCall';
import { TextSizeSettings } from './TextSizeSettings';
import '../dashboard.css';

type PortalCase = { id: string; title: string; reference?: string; court?: string; advocate?: string; status?: string;
  nextHearing?: string; matter?: string; nature?: string; client?: string; opposingParty?: string; courtNumber?: string;
  caseType?: string; state?: string; district?: string; courtType?: string; claimAmount?: string; createdAt?: string };
type CaseContact = { caseId: string; id: string; name: string; role: 'junior' | 'clerk'; status: 'online' | 'offline' | 'busy' };

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function ClientCaseDetails({ record, contacts, uploadLink }: { record: PortalCase; contacts: ReactNode; uploadLink: boolean }) {
  const [activeTab, setActiveTab] = useState(uploadLink ? 'documents' : 'details');
  const [events, setEvents] = useState<CaseStatusEvent[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ entries: CaseStatusEvent[] }>(`/client-portal/cases/${record.id}/history`, { signal: controller.signal })
      .then(({ entries }) => { if (!controller.signal.aborted) setEvents(entries); })
      .catch(() => { if (!controller.signal.aborted) setHistoryError(true); });
    return () => controller.abort();
  }, [record.id]);
  const fields = [
    ['Internal reference', record.reference], ['Court case number / CNR', record.courtNumber],
    ['Case status', record.status], ['Next hearing', record.nextHearing], ['Lead advocate', record.advocate],
    ['Practice area', record.matter], ['Case type', record.caseType], ['Nature of dispute', record.nature],
    ['Client / plaintiff', record.client], ['Opposing party / defendant', record.opposingParty],
    ['Court', record.court], ['Court type', record.courtType], ['Judicial district', record.district],
    ['State', record.state], ['Claim amount', record.claimAmount && Number.isFinite(Number(record.claimAmount))
      ? rupees.format(Number(record.claimAmount)) : record.claimAmount],
  ];
  return <CaseTabs active={activeTab} onChange={setActiveTab} tabs={[
    { id: 'details', label: 'Case details', content: <>
    <h2 className="case-details-name">{record.title}</h2>
    <dl className="case-details-grid">
      {fields.map(([label, value]) => <div key={label}>
        <dt>{label}</dt><dd className={value && label === 'Next hearing' ? 'case-next-hearing'
          : value && label === 'Lead advocate' ? 'case-lead-advocate' : undefined}>{value || '—'}</dd>
      </div>)}
      <div><dt>Created at</dt><dd><CreatedAt value={record.createdAt} /></dd></div>
    </dl>
    <section className="case-progress"><h3>Call your case team</h3>{contacts}</section>
    </> },
    { id: 'history', label: 'Case history', content: <CaseTimeline events={events ?? []}
      loading={!events && !historyError} error={historyError}
      court={record.court} nextHearing={record.nextHearing} scrollable /> },
    { id: 'documents', label: 'Documents', content: <CaseDocuments caseId={record.id} access="client" /> },
  ]} />;
}

export function CompanyPortal({ email, role, onSignOut, signingOut, message }: {
  email: string; role: 'company' | 'individual' | 'junior' | 'clerk'; onSignOut: () => Promise<void>; signingOut: boolean; message: string;
}) {
  const company = role === 'company';
  const sidebar = useSidebar();
  const staff = role === 'clerk' || role === 'junior';
  const caseTitle = company ? 'Company cases' : staff ? 'Assigned cases' : 'My cases';
  const accountLabel = { company: 'Company account', individual: 'Individual client', clerk: 'Clerk', junior: 'Junior Advocate' }[role];
  const [cases, setCases] = useState<PortalCase[] | null>(null);
  const [error, setError] = useState(false);
  const [location, setLocation] = useState(() => window.location.hash);
  const showCalls = location === '#calls';
  const showSettings = location === '#settings';
  const caseRoute = !staff ? /^#company-cases\/([0-9a-f-]{36})(\/documents)?$/i.exec(location) : null;
  const viewedId = caseRoute?.[1] ?? '';
  const uploadLink = Boolean(caseRoute?.[2]);
  const viewedCase = cases?.find(({ id }) => id === viewedId);
  const heading = useRef<HTMLHeadingElement>(null);
  const [selectedCall, setSelectedCall] = useState<{ matter: PortalCase; recipient: CaseContact } | null>(null);
  const [phoneCall, setPhoneCall] = useState<{ caseId: string; recipient: CaseContact } | null>(null);
  const [phoneEnabled, setPhoneEnabled] = useState(false);
  const [consulting, setConsulting] = useState(false);
  const [ringtone, setRingtone] = useState('classic');
  const [contacts, setContacts] = useState<CaseContact[] | null>(null);
  const [voiceCaseId, setVoiceCaseId] = useState('');
  const [receivingVoiceCall, setReceivingVoiceCall] = useState(false);
  const voiceCase = cases?.find(({ id }) => id === voiceCaseId);
  useEffect(() => {
    if (!staff) return;
    const controller = new AbortController();
    apiRequest<{ selection: string }>('/ringtones', { signal: controller.signal })
      .then(({ selection }) => { if (!controller.signal.aborted) setRingtone(selection); }).catch(() => {});
    return () => controller.abort();
  }, [staff]);
  useEffect(() => {
    if (staff) return;
    const controller = new AbortController();
    apiRequest<{ enabled: boolean }>('/exotel/availability', { signal: controller.signal })
      .then(({ enabled }) => { if (!controller.signal.aborted) setPhoneEnabled(enabled); }).catch(() => {});
    async function refresh() {
      try {
        const { entries } = await apiRequest<{ entries: CaseContact[] }>('/browser-calls/client/contacts', { signal: controller.signal });
        if (!controller.signal.aborted) setContacts(entries);
      } catch {
        if (!controller.signal.aborted) setContacts(null);
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [staff]);
  useEffect(() => {
    const update = () => setLocation(window.location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    if (viewedId) heading.current?.focus();
  }, [viewedId]);
  useEffect(() => {
    if (staff) return;
    const controller = new AbortController();
    apiRequest<{ entries: PortalCase[] }>(company ? '/company-portal/cases' : '/individual-portal/cases', { signal: controller.signal })
      .then(({ entries }) => { if (!controller.signal.aborted) setCases(entries); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [company, staff]);

  function caseContacts(matter: PortalCase) {
    if (!contacts) return <small>Availability unavailable</small>;
    const assigned = contacts.filter((item) => item.caseId === matter.id);
    return <div className="case-call-contacts">{(['junior', 'clerk'] as const).map((role) => {
      const label = role === 'junior' ? 'Junior advocate' : 'Clerk';
      const recipients = assigned.filter((item) => item.role === role);
      return recipients.length ? recipients.map((person) => <div key={person.id} className="company-actions">
        <button className="company-button" type="button" disabled={Boolean(selectedCall || phoneCall) || receivingVoiceCall || person.status !== 'online'}
          aria-label={`Call ${person.name}, ${label}, about ${matter.title}`} onClick={() => setSelectedCall({ matter, recipient: person })}>
          <MenuIcon name="phone" />
        </button>
        <span>{person.name}<small>{label}</small></span>
        <span className="dashboard-status" data-status={person.status === 'online' ? 'Hearing set' : person.status === 'busy' ? 'Review' : undefined}>
          {{ online: 'Online', offline: 'Offline', busy: 'Busy' }[person.status]}
        </span>
        {phoneEnabled && <button className="company-button" type="button" disabled={Boolean(selectedCall || phoneCall) || receivingVoiceCall}
          aria-label={`Call ${person.name} by phone about ${matter.title}`}
          onClick={() => setPhoneCall({ caseId: matter.id, recipient: person })}>Call by phone</button>}
      </div>) : <small key={role}>{label} · Not assigned</small>;
    })}</div>;
  }

  return <div className="dashboard company-portal" data-sidebar-open={sidebar.open}>
    <aside id="workspace-sidebar" className="dashboard-sidebar" hidden={!sidebar.open}>
      <a className="dashboard-brand" href="#company-cases"><span aria-hidden="true">⚖︎</span> Advocate 360</a>
      <nav aria-label={staff ? 'Staff workspace' : 'Client workspace'}>
        <a className="dashboard-menu-link" href="#company-cases" aria-current={!showCalls && !showSettings ? 'page' : undefined}><MenuIcon name="cases" /> {caseTitle}</a>
        <a className="dashboard-menu-link" href="#calls" aria-current={showCalls ? 'page' : undefined}><MenuIcon name="phone" /> Voice Calls</a>
        <a className="dashboard-menu-link" href="#settings" aria-current={showSettings ? 'page' : undefined}>Settings</a>
      </nav>
      <div className="dashboard-account">
        <span className="dashboard-avatar" aria-hidden="true">{accountLabel[0]}</span>
        <div><strong>{accountLabel}</strong><small>{email}</small></div>
      </div>
    </aside>
    <main className="dashboard-main">
      <div className="advocate-topbar"><SidebarToggle {...sidebar} /><PageZoom /></div>
      {!staff && <IncomingBrowserCalls busyWithAnotherCall={Boolean(selectedCall || phoneCall)} onActiveChange={setReceivingVoiceCall} />}
      <header className="dashboard-header">
        <div>
          <span className="dashboard-label">{staff ? 'Legal workspace' : 'Client workspace'}</span>
          <h1 ref={heading} tabIndex={-1}>{consulting ? 'Client consultation' : showSettings ? 'Settings' : showCalls ? 'Voice Calls' : uploadLink ? 'Upload case documents' : viewedId ? 'Case details' : caseTitle}</h1>
          <p>{consulting ? 'Review the case during the call.' : showSettings ? 'Adjust text size for this browser.' : showCalls ? 'Place calls and review case call history.' : uploadLink && viewedCase ? viewedCase.title : viewedId ? 'Read-only case information.' : 'Review your cases and upcoming hearings.'}</p>
        </div>
        <div className="dashboard-sign-out">
          <button type="button" disabled={signingOut} onClick={() => void onSignOut()}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
          {message && <p role="status">{message}</p>}
        </div>
      </header>
      {showSettings && !consulting && <TextSizeSettings />}
      {staff && showCalls && !consulting && <VoiceCallsPage />}
      {!staff && showCalls && !consulting && <section className="dashboard-panel company-editor">
        <label>Case <select value={voiceCaseId} onChange={(event) => setVoiceCaseId(event.target.value)}>
          <option value="">Choose a case</option>
          {cases?.map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
        </select></label>
        {error && <p role="alert">Cases could not be loaded.</p>}
        {voiceCase && <div key={voiceCase.id}>{caseContacts(voiceCase)}<CaseCallHistory caseId={voiceCase.id} clientView /></div>}
      </section>}
      {staff && !showCalls && !showSettings && <div className="company-portal-content"><Cases assignedOnly canResearch={role === 'junior'} /></div>}
      {staff && <AdvocateCalls showHistory={showCalls} ringtone={ringtone} onConsultationChange={(open) => {
        setConsulting(open);
        if (open) window.location.hash = '#calls';
      }} />}
      {selectedCall && <div className="company-portal-content"><ClientCall
        caseCall={{ ...selectedCall.matter, hearing: selectedCall.matter.nextHearing }} recipient={selectedCall.recipient}
        onDismiss={() => setSelectedCall(null)} onConsultationChange={setConsulting} /></div>}
      {phoneCall && <PhoneCaseCall {...phoneCall} onDismiss={() => setPhoneCall(null)} />}
      {viewedId && !consulting && <section className="dashboard-panel company-editor company-portal-content" aria-label="Case information">
        <a href="#company-cases" className="company-button"><MenuIcon name="back" /> Back to cases</a>
        {viewedCase ? <ClientCaseDetails key={location} record={viewedCase} contacts={caseContacts(viewedCase)} uploadLink={uploadLink} /> : <p role="status">
          {error ? 'Case details could not be loaded.' : cases ? 'This case is unavailable for your account.' : 'Loading case details…'}
        </p>}
      </section>}
      {!staff && <section className="dashboard-panel company-portal-content" aria-label={caseTitle} hidden={showCalls || showSettings || consulting || Boolean(viewedId)}>
        <div className="dashboard-section-header">
          <h2>Cases on record</h2>
        </div>
        <div className="dashboard-table-wrap" tabIndex={0} role="region" aria-label="Company cases table">
        <table aria-label={caseTitle}>
          <thead><tr><th scope="col">Case</th><th scope="col">Court</th><th scope="col">Lead advocate</th><th scope="col">Status</th><th scope="col">Next hearing</th><th scope="col">Details</th><th scope="col">Case team calls</th></tr></thead>
          <tbody>{cases?.map((item) => <tr key={item.id}>
            <th scope="row">{item.title}{item.reference && <small>{item.reference}</small>}</th>
            <td>{item.court || '—'}</td>
            <td className={item.advocate ? 'case-lead-advocate' : undefined}>{item.advocate || '—'}</td>
            <td>{item.status ? <span className="dashboard-status" data-status={item.status}>{item.status}</span> : '—'}</td>
            <td className={item.nextHearing ? 'case-next-hearing' : undefined}>{item.nextHearing || '—'}</td>
            <td><a href={'#company-cases/' + item.id} className="company-button" aria-label={`View details for ${item.title}`}><MenuIcon name="view" /> View details</a></td>
            <td>{caseContacts(item)}</td>
          </tr>)}
          {!cases?.length && <tr><td colSpan={7}>{error ? 'Cases could not be loaded.' : cases ? 'No cases are assigned to this account.' : 'Loading cases…'}</td></tr>}</tbody>
        </table>
        </div>
      </section>}
    </main>
  </div>;
}
