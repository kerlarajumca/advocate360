import { lazy, Suspense, useEffect, useState } from 'react';
import { Advocates, CaseTypes, Companies, Courts, MenuIcon } from './Companies';
import { Cases } from './Cases';
import { Users } from './Users';
import { CaseWorkload } from './CaseWorkload';
import { VoiceCallsPage } from './VoiceCallsPage';
import { PageZoom } from './PageZoom';
import { SidebarToggle, useSidebar } from './SidebarToggle';
import { RingtoneSettings } from './RingtoneSettings';
import { TextSizeSettings } from './TextSizeSettings';
import { DashboardOverview } from './DashboardOverview';
import '../dashboard.css';

const Templates = lazy(() => import('./Templates').then(({ Templates }) => ({ default: Templates })));

type DashboardProps = {
  email: string;
  onEmailChange: (email: string) => void;
  signingOut: boolean;
  message: string;
  onSignOut: () => Promise<void>;
};

export function Dashboard({ email, signingOut, message, onSignOut, onEmailChange }: DashboardProps) {
  const [section, setSection] = useState(window.location.hash);
  const sidebar = useSidebar();
  const isSettingsPage = section === '#settings';
  const isCompanyPage = section === '#company';
  const isCourtPage = section === '#court';
  const isCaseTypesPage = section === '#case-types';
  const isAdvocatesPage = section === '#advocates';
  const isCasesPage = section === '#cases';
  const isVoiceCallsPage = section === '#voice-calls';
  const isUsersPage = section === '#users';
  const isWorkloadPage = section === '#case-workload';
  const isTemplatesPage = section === '#templates';
  const [mastersOpen, setMastersOpen] = useState(isCompanyPage || isCourtPage || isCaseTypesPage || isAdvocatesPage);
  const [transactionsOpen, setTransactionsOpen] = useState(isCasesPage);


  useEffect(() => {
    function updateSection() {
      const hash = window.location.hash;
      setSection(hash);
      if (['#company', '#court', '#case-types', '#advocates'].includes(hash)) setMastersOpen(true);
      if (hash === '#cases') setTransactionsOpen(true);
    }
    window.addEventListener('hashchange', updateSection);
    return () => window.removeEventListener('hashchange', updateSection);
  }, []);

  useEffect(() => {
    if (section) document.getElementById(section.slice(1))?.scrollIntoView();
  }, [section]);
  const isHearingsPage = section === '#hearings';
  const page = isWorkloadPage
    ? { id: 'case-workload', group: 'Legal workspace', title: 'Case Workload', description: 'Track active and closed cases assigned to junior advocates and clerks.' }
    : isUsersPage
    ? { id: 'users', group: 'Legal workspace', title: 'User management', description: 'Manage sign-in accounts and case access.' }
    : isSettingsPage
    ? { id: 'settings', group: 'Legal workspace', title: 'Settings', description: 'Manage text size and the staff ringtone.' }
    : isTemplatesPage
    ? { id: 'templates', group: 'Legal workspace', title: 'Templates', description: 'Edit shared court templates stored in PostgreSQL.' }
    : isAdvocatesPage
      ? { id: 'advocates', group: 'Masters', title: 'Junior Advocates', description: 'Manage junior advocates available for case assignment.' }
    : isCaseTypesPage
    ? { id: 'case-types', group: 'Masters', title: 'Case Types', description: 'Manage case categories, filing codes, and examples.' }
    : isCompanyPage
    ? { id: 'company', group: 'Masters', title: 'Company', description: 'Manage the company register.' }
    : isCourtPage
      ? { id: 'court', group: 'Masters', title: 'Court', description: 'Manage registered courts by category and court type.' }
      : isVoiceCallsPage
        ? { id: 'voice-calls', group: 'Communication', title: 'Voice Calls', description: '' }
      : isCasesPage
        ? { id: 'cases', group: 'Transactions', title: 'Cases', description: 'Register and view cases.' }
        : isHearingsPage
          ? { id: 'hearings', group: 'Legal workspace', title: 'Upcoming hearings', description: '' }
          : { id: 'overview', group: 'Legal workspace', title: 'Dashboard', description: '' };

  return (
    <div className="dashboard advocate-dashboard" data-sidebar-open={sidebar.open}>
      <aside id="workspace-sidebar" className="dashboard-sidebar" hidden={!sidebar.open}>
        <a className="dashboard-brand" href="#overview"><span aria-hidden="true">⚖︎</span> Advocate 360</a>
        <nav aria-label="Workspace">
          <a className="dashboard-menu-link" href="#overview" aria-current={page.id === 'overview' ? 'page' : undefined}><MenuIcon name="home" /> Dashboard</a>
          <button className="dashboard-menu-toggle" type="button" aria-expanded={transactionsOpen} aria-controls="transactions-submenu" onClick={() => setTransactionsOpen((open) => !open)}>
            <MenuIcon name="transactions" /> Transactions <span className="dashboard-chevron"><MenuIcon name="chevron" /></span>
          </button>
          <div id="transactions-submenu" hidden={!transactionsOpen}>
            <a className="dashboard-submenu-link" href="#cases" aria-current={isCasesPage ? 'page' : undefined}><MenuIcon name="cases" /> Matters / Cases</a>
          </div>
          <a className="dashboard-menu-link" href="#hearings" aria-current={isHearingsPage ? 'page' : undefined}><MenuIcon name="calendar" /> Hearings</a>
          <a className="dashboard-menu-link" href="#voice-calls" aria-current={isVoiceCallsPage ? 'page' : undefined}><MenuIcon name="phone" /> Voice Calls</a>
          <button className="dashboard-menu-toggle" type="button" aria-expanded={mastersOpen} aria-controls="masters-submenu" onClick={() => setMastersOpen((open) => !open)}>
            <MenuIcon name="masters" /> Masters <span className="dashboard-chevron"><MenuIcon name="chevron" /></span>
          </button>
          <div id="masters-submenu" hidden={!mastersOpen}>
            <a className="dashboard-submenu-link" href="#company" aria-current={isCompanyPage ? 'page' : undefined}><MenuIcon name="company" /> Company</a>
            <a className="dashboard-submenu-link" href="#court" aria-current={isCourtPage ? 'page' : undefined}><MenuIcon name="court" /> Court</a>
            <a className="dashboard-submenu-link" href="#case-types" aria-current={isCaseTypesPage ? 'page' : undefined}><MenuIcon name="caseTypes" /> Case Types</a>
            <a className="dashboard-submenu-link" href="#advocates" aria-current={isAdvocatesPage ? 'page' : undefined}><MenuIcon name="advocate" /> Junior Advocates</a>
          </div>
          <a className="dashboard-menu-link" href="#templates" aria-current={isTemplatesPage ? 'page' : undefined}><MenuIcon name="caseTypes" /> Templates</a>
          <a className="dashboard-menu-link" href="#case-workload" aria-current={isWorkloadPage ? 'page' : undefined}><MenuIcon name="report" /> Case Workload</a>
          <a className="dashboard-menu-link" href="#users" aria-current={isUsersPage ? 'page' : undefined}><MenuIcon name="advocate" /> Users</a>
          <a className="dashboard-menu-link" href="#settings" aria-current={isSettingsPage ? 'page' : undefined}><MenuIcon name="settings" /> Settings</a>
        </nav>
      </aside>

      <main className="dashboard-main" id={page.id}>
        <div className="advocate-topbar">
          <SidebarToggle {...sidebar} />
          <PageZoom />
          <details className="advocate-profile">
            <summary><span className="dashboard-avatar" aria-hidden="true">MA</span> Main Advocate <MenuIcon name="chevron" /></summary>
            <div className="advocate-profile-menu dashboard-sign-out">
              <small>{email}</small>
              <button type="button" onClick={onSignOut} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
            </div>
          </details>
        </div>
        {message && <p role="status">{message}</p>}
        <header className="dashboard-header">
          <div>
            {page.description && <span className="dashboard-label">{page.group}</span>}
            <h1>{page.title}</h1>
            {page.description && <p>{page.description}</p>}
          </div>
        </header>
        {isVoiceCallsPage ? <VoiceCallsPage /> : isWorkloadPage ? <CaseWorkload /> : isUsersPage ? <Users onMainEmailChange={onEmailChange} /> : isSettingsPage ? <><TextSizeSettings /><RingtoneSettings /></> : isCompanyPage ? <Companies /> : isCourtPage ? <Courts /> : isCaseTypesPage ? <CaseTypes /> : isAdvocatesPage ? <Advocates /> : isCasesPage ? <Cases /> : isTemplatesPage ? (
          <Suspense fallback={<p role="status">Loading templates…</p>}><Templates /></Suspense>
        ) : <DashboardOverview hearingsOnly={isHearingsPage} />}
      </main>
    </div>
  );
}
