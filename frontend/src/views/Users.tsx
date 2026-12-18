import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiRequest } from '../api/client';
import { MenuIcon } from './Companies';

const roles = { admin: 'Main Advocate', junior: 'Junior Advocate', clerk: 'Clerk', individual: 'Client · Individual', company: 'Client · Company' };
type Role = keyof typeof roles;
type User = { id: string; name: string; email?: string; phone?: string; role: Role; enabled: boolean; passwordIssued: boolean; advocateId?: string; caseIds: string[] };
type CaseOption = { id: string; title: string; reference?: string; companyId?: string };
type Credentials = { login: string; password: string };

export function Users({ onMainEmailChange }: { onMainEmailChange: (email: string) => void }) {
  const [users, setUsers] = useState<User[] | null>(null);
  const [cases, setCases] = useState<CaseOption[]>([]);
  const [advocates, setAdvocates] = useState<{ id: string; name: string }[]>([]);
  const [editor, setEditor] = useState<User | 'new' | null>(null);
  const [role, setRole] = useState<Role>('junior');
  const [credentials, setCredentials] = useState<Credentials | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const formDialog = useRef<HTMLDialogElement>(null);
  const credentialsDialog = useRef<HTMLDialogElement>(null);

  async function load(signal?: AbortSignal) {
    const [accounts, matters, people] = await Promise.all([
      apiRequest<{ entries: User[] }>('/users', { signal }),
      apiRequest<{ entries: CaseOption[] }>('/cases', { signal }),
      apiRequest<{ entries: { id: string; name: string }[] }>('/advocates', { signal }),
    ]);
    if (signal?.aborted) return;
    setUsers(accounts.entries);
    setCases(matters.entries);
    setAdvocates(people.entries);
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch(() => { if (!controller.signal.aborted) setMessage('Users could not be loaded.'); });
    return () => controller.abort();
  }, []);
  useEffect(() => { if (editor && !formDialog.current?.open) formDialog.current?.showModal(); }, [editor]);
  useEffect(() => { if (credentials && !credentialsDialog.current?.open) credentialsDialog.current?.showModal(); }, [credentials]);

  async function act(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try { await action(); await load(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'The request failed.'); }
    finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const existing = editor && editor !== 'new' ? editor : null;
    void act(async () => {
      if (existing?.role === 'admin' || existing?.role === 'company') {
        const path = existing.role === 'admin' ? '/users/main/email' : '/users/company/' + existing.id + '/email';
        const result = await apiRequest<Credentials | { email: string }>(path, { method: 'PUT', body: { email: form.get('email') } });
        setEditor(null);
        if ('password' in result) setCredentials(result);
        else if (existing.role === 'admin') onMainEmailChange(result.email);
        setMessage('Sign-in email updated.');
        return;
      }
      const result = await apiRequest<Credentials | { id: string }>(existing ? '/users/' + existing.id : '/users', {
        method: existing ? 'PUT' : 'POST',
        body: { name: form.get('name'), email: form.get('email'), phone: form.get('phone'), role, advocateId: form.get('advocateId'), caseIds: form.getAll('caseIds') },
      });
      setEditor(null);
      if ('password' in result) setCredentials(result);
      else setMessage('User updated.');
    });
  }

  const current = editor === 'new' ? null : editor;
  const emailOnly = current?.role === 'admin' || current?.role === 'company';
  return <section className="dashboard-panel user-register">
    <div className="dashboard-section-header">
      <h2>Registered users</h2>
      <div className="company-actions">
        <a className="company-button" href="#company"><MenuIcon name="company" /> Company clients</a>
        <button type="button" className="company-button company-primary" disabled={busy || !users} onClick={() => { setRole('junior'); setEditor('new'); }}><MenuIcon name="add" /> Add user</button>
      </div>
    </div>
    {message && !editor && <p role="status">{message}</p>}
    <div className="dashboard-table-wrap"><table aria-label="Registered users">
      <thead><tr><th>Name</th><th>Sign-in email</th><th>Role</th><th>Access</th><th>Actions</th></tr></thead>
      <tbody>{users?.map((user) => <tr key={user.role + user.id}>
        <th scope="row">{user.name}</th><td>{user.email || '—'}</td><td>{roles[user.role]}</td>
        <td>{!user.passwordIssued ? 'Login not issued' : user.enabled ? 'Enabled' : 'Disabled'}</td>
        <td><div className="company-actions">
          <button type="button" className="company-button" disabled={busy} onClick={() => { setRole(user.role); setEditor(user); }}><MenuIcon name="edit" /> {['admin','company'].includes(user.role) ? 'Change email' : 'Edit'}</button>
          {user.role !== 'admin' && <button type="button" className="company-button" disabled={busy} onClick={() => {
            if (user.passwordIssued && !window.confirm('Reset this password and sign out the user?')) return;
            void act(async () => setCredentials(await apiRequest<Credentials>((user.role === 'company' ? '/companies/' : '/users/') + user.id + '/reset-password', { method: 'POST' })));
          }}><MenuIcon name="key" /> {user.passwordIssued ? 'Reset password' : 'Issue login'}</button>}
          {user.role !== 'company' && user.role !== 'admin' && <button type="button" className="company-button" disabled={busy} onClick={() => {
            if (user.enabled && !window.confirm('Disable this login and sign out the user?')) return;
            void act(async () => { await apiRequest('/users/' + user.id + '/access', { method: 'PUT', body: { enabled: !user.enabled } }); });
          }}>{user.enabled ? 'Disable' : 'Enable'}</button>}
        </div></td>
      </tr>)}
      {!users?.length && <tr><td colSpan={5}>{users ? 'No user accounts yet.' : message || 'Loading users…'}</td></tr>}</tbody>
    </table></div>
    {editor && <dialog ref={formDialog} className="dashboard-panel company-editor" aria-labelledby="user-editor-title"
      onClose={() => setEditor(null)} onCancel={(event) => { if (busy) event.preventDefault(); }}>
      <h2 id="user-editor-title">{emailOnly ? 'Change sign-in email' : current ? 'Edit user' : 'Add user'}</h2>
      <form onSubmit={save}>
        {emailOnly ? <p>{current?.name}</p> : <label>Name <input name="name" defaultValue={current?.name} maxLength={120} required /></label>}
        <label>Sign-in email <input name="email" type="email" defaultValue={current?.email} maxLength={254} required /></label>
        {!emailOnly && <label>Role <select value={role} disabled={Boolean(current)} onChange={(event) => setRole(event.target.value as Role)}>
          {Object.entries(roles).filter(([key]) => key !== 'company' && key !== 'admin').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>}
        {(role === 'junior' || role === 'clerk') && <label>Mobile for case calls
          <input name="phone" type="tel" defaultValue={current?.phone} maxLength={32} placeholder="+91…" />
        </label>}
        {role === 'junior' && <label>Junior advocate record <select name="advocateId" defaultValue={current?.advocateId ?? ''} required>
          <option value="" disabled>Select a junior advocate record</option>
          {advocates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>}
        {role === 'clerk' && <p>Assign this clerk from Case details.</p>}
        {role === 'individual' && <fieldset><legend>Assigned cases</legend>
          <div className="user-case-options">{cases.filter((item) => !item.companyId).map((item) =>
            <label key={item.id}><input type="checkbox" name="caseIds" value={item.id} defaultChecked={current?.caseIds.includes(item.id)} />
              {item.reference ? item.reference + ' · ' : ''}{item.title}</label>)}
          {!cases.some((item) => !item.companyId) && <p>No eligible cases on record.</p>}</div>
        </fieldset>}
        {message && <p role="status">{message}</p>}
        <div className="company-actions">
          <button type="submit" className="company-button company-primary" disabled={busy}>Save user</button>
          <button type="button" className="company-button" disabled={busy} onClick={() => setEditor(null)}>Cancel</button>
        </div>
      </form>
    </dialog>}
    {credentials && <dialog ref={credentialsDialog} className="dashboard-panel company-editor" aria-labelledby="user-credentials-title" onClose={() => setCredentials(null)}>
      <h2 id="user-credentials-title">Sign-in credentials</h2>
      <p>Share these credentials securely. The password is shown once.</p>
      <dl><dt>Email</dt><dd>{credentials.login}</dd><dt>Password</dt><dd>{credentials.password}</dd></dl>
      <button className="company-button company-primary" type="button" onClick={() => credentialsDialog.current?.close()}>Done</button>
    </dialog>}
  </section>;
}
