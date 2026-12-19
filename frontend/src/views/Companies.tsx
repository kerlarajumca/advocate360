import { useEffect, useRef, useState } from 'react';
import { CreatedAt } from './CreatedAt';
import { CaseTypeTemplates } from './CaseTypeTemplates';
import { apiRequest } from '../api/client';
import { importBrowserRecords } from '../api/legacy-import';

const iconPaths = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  task: 'M5 4h14v16H5zM8 12l3 3 5-6',
  report: 'M4 4v16h16M8 16v-4m4 4V8m4 8V5',
  settings: 'M10 3h4l.6 3 2 .9 2.7-1 2 3.5-2.1 2v2.2l2.1 2-2 3.5-2.7-1-2 .9-.6 3h-4l-.6-3-2-.9-2.7 1-2-3.5 2.1-2v-2.2l-2.1-2 2-3.5 2.7 1 2-.9z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  masters: 'M3 7h7l2 2h9v11H3z M3 7V4h7l2 3h7',
  transactions: 'M3 7h18l-4-4M21 17H3l4 4',
  cases: 'M3 8h18v12H3z M8 8V5h8v3 M3 12h18 M10 12v2h4v-2',
  caseTypes: 'M5 4h14v16H5z M8 8h1m3 0h4m-8 4h1m3 0h4m-8 4h1m3 0h4',
  advocate: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21v-2a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v2',
  calendar: 'M4 6h16v15H4zM8 3v6m8-6v6M4 11h16',
  clock: 'M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0m-7 7v4m-3 0h6',
  headphones: 'M3 14v-2a9 9 0 0 1 18 0v2M3 14h4v6H3zm14 0h4v6h-4z',
  download: 'M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4',
  analysis: 'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3Z',
  company: 'M4 21h16 M6 21V3h12v18 M9 7h1m4 0h1m-6 4h1m4 0h1m-6 4h1m4 0h1 M11 21v-3h2v3',
  court: 'M3 9h18L12 3 3 9ZM3 21h18M5 18h14M7 10v8m5-8v8m5-8v8',
  chevron: 'm6 9 6 6 6-6',
  back: 'M20 12H4m7-7-7 7 7 7',
  add: 'M12 5v14M5 12h14',
  view: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
  edit: 'm14 6 4 4M4 20l4-.7L20 7l-4-4L4 16z',
  delete: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7',
  key: 'M14 10a5 5 0 1 0-4 4l-6 6v-4l6-6m6-2h.01',
  phone: 'M6 3h4l2 5-3 2a14 14 0 0 0 5 5l2-3 5 2v4a3 3 0 0 1-3 3C10 20 4 14 3 6a3 3 0 0 1 3-3z',
};

export function MenuIcon({ name }: { name: keyof typeof iconPaths }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name]} /></svg>;
}

type RegisterEntry = Record<string, string> & { id: string; name: string };
type CourtType = { name: string; category: string; typicalMatters: string; createdAt: string };
type Selection = { mode: 'add' | 'edit' | 'view' | 'delete' | 'reset'; company: RegisterEntry };
type RegisterField = { key: string; label: string; maxLength: number; type?: 'email' | 'tel' | 'textarea'; required?: boolean };
type RegisterConfig = {
  name: string;
  plural: string;
  fields: RegisterField[];
  columns: { label: string; keys: string[] }[];
  endpoint: string;
  editInPopup?: boolean;
};

const companyConfig: RegisterConfig = {
  name: 'Company',
  plural: 'companies',
  endpoint: '/companies',
  fields: [
    { key: 'name', label: 'Company name', maxLength: 160 },
    { key: 'address', label: 'Company address', type: 'textarea', maxLength: 500 },
    { key: 'email', label: 'Company email', type: 'email', maxLength: 254 },
    { key: 'phone', label: 'Company phone', type: 'tel', maxLength: 40 },
    { key: 'contactName', label: 'Contact person name', maxLength: 160 },
    { key: 'contactMobile', label: 'Contact mobile number', type: 'tel', maxLength: 40 },
    { key: 'contactEmail', label: 'Contact email', type: 'email', maxLength: 254 },
  ],
  columns: [
    { label: 'Company', keys: ['name', 'email', 'phone'] },
    { label: 'Address', keys: ['address'] },
    { label: 'Contact person', keys: ['contactName', 'contactMobile', 'contactEmail'] },
  ],
};

const courtConfig: RegisterConfig = {
  name: 'Court',
  plural: 'courts',
  endpoint: '/courts',
  fields: [
    { key: 'name', label: 'Court name', maxLength: 160 },
    { key: 'type', label: 'Court type', maxLength: 100 },
    { key: 'jurisdiction', label: 'Jurisdiction', maxLength: 160 },
    { key: 'address', label: 'Court address', type: 'textarea', maxLength: 500 },
    { key: 'contactName', label: 'Registry contact name', maxLength: 160 },
    { key: 'phone', label: 'Registry phone', type: 'tel', maxLength: 40 },
    { key: 'email', label: 'Registry email', type: 'email', maxLength: 254 },
  ],
  columns: [
    { label: 'Court', keys: ['name', 'type'] },
    { label: 'Category', keys: ['category'] },
    { label: 'Typical matters', keys: ['typicalMatters'] },
    { label: 'Jurisdiction', keys: ['jurisdiction'] },
    { label: 'Address', keys: ['address'] },
    { label: 'Registry contact', keys: ['contactName', 'phone', 'email'] },
  ],
};

const caseTypeConfig: RegisterConfig = {
  name: 'Case type',
  plural: 'case types',
  endpoint: '/case-types',
  editInPopup: true,
  fields: [
    { key: 'category', label: 'Category', maxLength: 100, required: true },
    { key: 'name', label: 'Case type', maxLength: 160 },
    { key: 'code', label: 'Common code', maxLength: 30, required: true },
    { key: 'example', label: 'Example', maxLength: 500, type: 'textarea' },
  ],
  columns: [
    { label: 'Category', keys: ['category'] },
    { label: 'Case type', keys: ['name'] },
    { label: 'Common code', keys: ['code'] },
    { label: 'Example', keys: ['example'] },
  ],
};

export function Companies() {
  return <Register config={companyConfig} />;
}

export function Courts() {
  return <Register config={courtConfig} />;
}

export function CaseTypes() {
  return <Register config={caseTypeConfig} />;
}

const advocateConfig: RegisterConfig = {
  name: 'Junior Advocate',
  plural: 'junior advocates',
  endpoint: '/advocates',
  editInPopup: true,
  fields: [
    { key: 'name', label: 'Junior advocate name', maxLength: 160 },
    { key: 'enrollment', label: 'Enrollment number', maxLength: 80 },
    { key: 'practice', label: 'Practice area', maxLength: 180 },
    { key: 'email', label: 'Email', maxLength: 254, type: 'email' },
    { key: 'phone', label: 'Mobile number for inbound calls', maxLength: 40, type: 'tel' },
  ],
  columns: [
    { label: 'Junior advocate', keys: ['name'] },
    { label: 'Enrollment number', keys: ['enrollment'] },
    { label: 'Practice area', keys: ['practice'] },
    { label: 'Contact', keys: ['email', 'phone'] },
  ],
};

export function Advocates() {
  return <Register config={advocateConfig} />;
}

function Register({ config }: { config: RegisterConfig }) {
  const { name, plural, fields, columns, endpoint } = config;
  const singular = name.toLowerCase();
  const isCourt = config === courtConfig;
  const [entries, setEntries] = useState<RegisterEntry[]>([]);
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [message, setMessage] = useState('');
  const [issuedLogin, setIssuedLogin] = useState<{ login: string; password: string } | null>(null);
  const loginDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (issuedLogin && !loginDialog.current?.open) loginDialog.current?.showModal();
  }, [issuedLogin]);
  const [courtTypes, setCourtTypes] = useState<CourtType[]>([]);
  const [loading, setLoading] = useState(true);
  const [importFailed, setImportFailed] = useState(false);
  const [templateCaseType, setTemplateCaseType] = useState<RegisterEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        if (endpoint === '/companies') {
          const failed = await importBrowserRecords('companies', controller.signal);
          if (!controller.signal.aborted) setImportFailed(failed);
        }
        const result = await apiRequest<{ entries: RegisterEntry[]; types?: CourtType[] }>(endpoint, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setCourtTypes(result.types ?? []);
        setEntries(result.entries);
      } catch {
        if (!controller.signal.aborted) setLoadError(`The ${singular} register could not be loaded. Refresh to try again.`);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, singular]);
  const editor = useRef<HTMLElement>(null);
  const inPopup = selection?.mode === 'add' || selection?.mode === 'reset' || (config.editInPopup && selection?.mode === 'edit');
  const Editor = inPopup ? 'dialog' : 'section';
  useEffect(() => {
    const element = editor.current;
    if (element instanceof HTMLDialogElement) {
      if (!element.open) element.showModal();
    } else if (selection) {
      element?.focus();
    }
  }, [selection]);
  const search = query.trim().toLowerCase();
  const courtTypesByName = new Map(courtTypes.map((type) => [type.name, type]));
  const visible = entries.map((entry) => {
    const type = courtTypesByName.get(entry.type);
    return type ? { ...entry, category: type.category, typicalMatters: type.typicalMatters } : entry;
  }).filter((entry) => Object.values(entry).some((value) => typeof value === 'string' && value.toLowerCase().includes(search)));

  function select(next: Selection | null) {
    if (editor.current instanceof HTMLDialogElement) editor.current.close();
    setMessage('');
    setSelection(next);
  }

  async function save(entry: RegisterEntry, mode: 'add' | 'edit' | 'delete') {
    if (saving) return;
    setSaving(true);
    setMessage('');
    try {
      const url = mode === 'add' ? endpoint : `${endpoint}/${encodeURIComponent(entry.id)}`;
      if (mode === 'delete') await apiRequest(url, { method: 'DELETE' });
      else {
        const saved = await apiRequest<RegisterEntry & { credentials?: { login: string; password: string } }>(url, {
          method: mode === 'add' ? 'POST' : 'PUT', body: entry,
        });
        const { credentials, ...record } = saved;
        entry = record;
        if (credentials) setIssuedLogin(credentials);
      }
      const next = mode === 'add' ? [...entries, entry]
        : mode === 'edit' ? entries.map((record) => record.id === entry.id ? entry : record)
        : entries.filter(({ id }) => id !== entry.id);
      setEntries(next);
      if (editor.current instanceof HTMLDialogElement) editor.current.close();
      setSelection(null);
      setMessage(`${name} ${{ add: 'added', edit: 'updated', delete: 'deleted' }[mode]}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : `${name} changes could not be saved.`);
    } finally {
      setSaving(false);
    }
  }

  async function resetPassword(entry: RegisterEntry) {
    if (saving) return;
    setSaving(true);
    setMessage('');
    try {
      const credentials = await apiRequest<{ login: string; password: string }>(
        `/companies/${encodeURIComponent(entry.id)}/reset-password`, { method: 'POST' });
      select(null);
      setIssuedLogin(credentials);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Password reset failed.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {issuedLogin && <dialog ref={loginDialog} className="dashboard-panel company-editor" aria-labelledby="issued-company-login" onClose={() => setIssuedLogin(null)}>
        <h2 id="issued-company-login">Company sign-in credentials</h2>
        <p>Share these credentials securely with the company. The password is only shown here.</p>
        <dl><dt>Login email</dt><dd>{issuedLogin.login}</dd><dt>Password</dt><dd>{issuedLogin.password}</dd></dl>
        <button type="button" className="company-button company-primary" onClick={() => loginDialog.current?.close()}>Done</button>
      </dialog>}
      {importFailed && <p className="status" role="status">Some older company records could not be imported. The original browser records are preserved.</p>}
      <section className="dashboard-panel" aria-labelledby="company-list-title">
        <div className="dashboard-section-header">
          <h2 id="company-list-title">Registered {plural}</h2>
          <div className="company-actions">
            <input type="search" aria-label={`Search ${plural}`} placeholder={`Search ${plural}`} value={query} onChange={(event) => setQuery(event.target.value)} />
            <button className="company-button company-primary" type="button" disabled={loading || Boolean(loadError) || (isCourt && !courtTypes.length)} onClick={() => select({ mode: 'add', company: { id: '', name: '' } })}>
              <MenuIcon name="add" /> Add {singular}
            </button>
          </div>
        </div>
        <div className={`dashboard-table-wrap${isCourt ? ' court-table-wrap' : ''}`} role="region" aria-label={`Registered ${plural} table`} tabIndex={0}>
          <table>
            <thead><tr>{columns.map(({ label }) => <th key={label} scope="col">{label}</th>)}<th scope="col">Created at</th><th scope="col">Actions</th></tr></thead>
            <tbody>
              {visible.map((company) => (
                <tr key={company.id}>
                  {columns.map(({ label, keys: [first, ...rest] }, index) => {
                    const Cell = index === 0 ? 'th' : 'td';
                    return <Cell key={label} scope={index === 0 ? 'row' : undefined} className={first === 'address' ? 'company-address' : undefined}>
                      {company[first] || '—'}{rest.map((key) => company[key] && company[key] !== company[first] && <small key={key}>{company[key]}</small>)}
                    </Cell>;
                  })}
                  <td><CreatedAt value={company.createdAt} /></td>
                  <td><div className="company-actions register-row-actions">
                    {config === caseTypeConfig && <button className="company-button" type="button" aria-label={`Templates for ${company.name}`} title="Templates" onClick={() => setTemplateCaseType(company)}><MenuIcon name="caseTypes" /></button>}
                    {endpoint === '/companies' && <button className="company-button" type="button" title="Reset password" aria-label={`Reset password for ${company.name}`} onClick={() => select({ mode: 'reset', company })}><MenuIcon name="key" /></button>}
                    {(['view', 'edit', 'delete'] as const).map((mode) => {
                      const label = `${mode[0].toUpperCase()}${mode.slice(1)} ${company.name}`;
                      return <button key={mode} className={`company-button company-${mode}`} type="button" aria-label={label} title={label} onClick={() => select({ mode, company })}><MenuIcon name={mode} /></button>;
                    })}
                  </div></td>
                </tr>
              ))}
              {visible.length === 0 && <tr><td colSpan={columns.length + 2}>{loading ? `Loading ${plural}…` : loadError || (entries.length ? `No ${plural} match your search.` : `Add a ${singular} to start your register.`)}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {templateCaseType && <CaseTypeTemplates caseType={templateCaseType} onClose={() => setTemplateCaseType(null)} />}
      {selection && (
        <Editor
          ref={(element) => { editor.current = element; }}
          tabIndex={inPopup ? undefined : -1}
          className="dashboard-panel company-editor"
          aria-labelledby="company-editor-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!saving) select(null);
          }}
        >
          <h2 id="company-editor-title">{{ add: `Add ${singular}`, edit: `Edit ${singular}`, view: `${name} details`, delete: `Delete ${singular}`, reset: 'Reset company password' }[selection.mode]}</h2>
          {selection.mode === 'view' ? (
            <dl>
              {fields.map(({ key, label, type }) => <div key={key}><dt>{label}</dt><dd className={type === 'textarea' ? 'company-address' : undefined}>{selection.company[key] || '—'}</dd></div>)}
              {isCourt && <><dt>Category</dt><dd>{selection.company.category || '—'}</dd><dt>Typical matters</dt><dd>{selection.company.typicalMatters || '—'}</dd></>}
              <dt>Created at</dt><dd><CreatedAt value={selection.company.createdAt} /></dd>
            </dl>
          ) : selection.mode === 'reset' ? (
            <p>Generate a new password for <strong>{selection.company.name}</strong>? This signs the company out on all devices.</p>
          ) : selection.mode === 'delete' ? (
            <p>Delete <strong>{selection.company.name}</strong> from the {singular} register?</p>
          ) : (
            <form key={selection.company.id} id="company-form" onSubmit={(event) => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              const entryName = String(fields.get('name')).trim();
              if (!entryName) {
                setMessage(`Enter a ${singular} name.`);
                return;
              }
              const company: RegisterEntry = {
                ...Object.fromEntries(config.fields.map(({ key }) => [key, String(fields.get(key) ?? '').trim()])),
                id: selection.company.id,
                name: entryName,
              };
              void save(company, selection.mode === 'add' ? 'add' : 'edit');
            }}>
              {fields.map(({ key, label, type, maxLength, required }) => <label key={key}>{label}
                {isCourt && key === 'type' ? (
                  <select name={key} required defaultValue={selection.company[key] ?? ''}>
                    <option value="" disabled>Select a court type</option>
                    {[...new Set(courtTypes.map(({ category }) => category))].map((category) => <optgroup key={category} label={category}>
                      {courtTypes.filter((type) => type.category === category).map((type) => <option key={type.name}>{type.name}</option>)}
                    </optgroup>)}
                  </select>
                ) : type === 'textarea'
                  ? <textarea name={key} defaultValue={selection.company[key] ?? ''} rows={3} maxLength={maxLength} />
                  : <input name={key} type={type} defaultValue={selection.company[key] ?? ''} required={key === 'name' || required} maxLength={maxLength} />}
              </label>)}
            </form>
          )}
          {inPopup && message && <p className="status" role="status">{message}</p>}
          <div className="company-actions">
            <button className="company-button" type="button" disabled={saving} onClick={() => select(null)}>{selection.mode === 'view' ? 'Close' : 'Cancel'}</button>
            {(selection.mode === 'add' || selection.mode === 'edit') && <button className="company-button company-primary" type="submit" form="company-form" disabled={saving}>Save {singular}</button>}
            {selection.mode === 'delete' && <button className="company-button company-delete" type="button" disabled={saving} onClick={() => void save(selection.company, 'delete')}>Delete {singular}</button>}
            {selection.mode === 'reset' && <button className="company-button company-primary" type="button" disabled={saving} onClick={() => void resetPassword(selection.company)}>Reset password</button>}
          </div>
        </Editor>
      )}
      {!inPopup && <p className="status" role="status">{message}</p>}
    </>
  );
}
