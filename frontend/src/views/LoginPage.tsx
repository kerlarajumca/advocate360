import { useEffect, useState } from 'react';
import lawMadeEasy from '../assets/law-made-easy.png';
import rapidTechnologies from '../assets/rapid-technologies.png';
import '../login.css';
import { Dashboard } from './Dashboard';
import { CompanyPortal } from './CompanyPortal';
import { LegalAssistant } from './LegalAssistant';
import { PageZoom } from './PageZoom';
import { ApiError, apiRequest, mobileApiConfigured, nativeClient } from '../api/client';

type Admin = { email: string; role: string };

export function LoginPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [pending, setPending] = useState(false);
  const [restoringSession, setRestoringSession] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Admin>('/auth/session', { signal: controller.signal })
      .then((session) => {
        if (!controller.signal.aborted && (!nativeClient || ['company', 'individual'].includes(session.role))) setAdmin(session);
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setRestoringSession(false);
      });
    return () => controller.abort();
  }, []);

  if (admin) {
    const onSignOut = async () => {
          setPending(true);
          try {
            await apiRequest('/auth/logout', { method: 'POST' });
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
            setAdmin(null);
            setMessage('');
          } catch {
            setMessage('Sign-out failed. Please try again.');
          } finally {
            setPending(false);
          }
    };
    return <>{admin.role === 'company' || admin.role === 'individual' || admin.role === 'junior' || admin.role === 'clerk'
      ? <CompanyPortal role={admin.role} email={admin.email} signingOut={pending} message={message} onSignOut={onSignOut} />
      : <Dashboard email={admin.email} signingOut={pending} message={message} onSignOut={onSignOut}
        onEmailChange={(email) => setAdmin((current) => current && { ...current, email })} />}
      {(admin.role === 'admin' || admin.role === 'junior') && <LegalAssistant />}
    </>;
  }

  return (
    <main className="login">
      <aside className="hero" aria-label="Advocate 360">
        <div className="hero-photo" aria-hidden="true">
          <img src={lawMadeEasy} alt="" />
        </div>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">⚖︎</span>
          <span>Advocate 360</span>
        </div>
        <div className="hero-copy">
          <p>Law made easy.</p>
          <span>Cases, documents, and client communication in one workspace.</span>
        </div>
      </aside>

      <section className="sign-in" aria-labelledby="sign-in-title">
        <div className="login-topbar"><PageZoom /></div>
        <div className="sign-in-content">
          <header>
            <h1 id="sign-in-title">Sign in to Advocate 360</h1>
            <p>{nativeClient ? 'Access your client workspace' : 'Access your legal workspace'}</p>
            {!mobileApiConfigured && <p role="status">The app build is missing its HTTPS server address.</p>}
          </header>
          <form onSubmit={async (event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            setPending(true);
            setMessage('');
            try {
              const session = await apiRequest<Admin>('/auth/login', {
                method: 'POST',
                body: { email: fields.get('email'), password: fields.get('password'), remember: fields.has('remember'), clientApp: nativeClient },
              });
              setAdmin(session);
            } catch (error) {
              setMessage(error instanceof ApiError && error.status === 401
                ? 'Incorrect email or password.'
                : error instanceof ApiError && error.status === 403 && nativeClient
                  ? 'Sign in with an individual or company client account.'
                  : nativeClient ? 'The Advocate 360 server is unavailable.' : 'Sign-in is unavailable. Check the backend and try again.');
            } finally {
              setPending(false);
            }
          }}>
            <div className="field">
              <label htmlFor="email">Work email</label>
              <input id="email" name="email" type="email" placeholder="you@lawfirm.in" autoComplete="username" required />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <div className="password">
                <input id="password" name="password" type={showPassword ? 'text' : 'password'} placeholder="Enter your password" autoComplete="current-password" required />
                <button className="password-toggle" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
                    <circle cx="12" cy="12" r="2.5" />
                    {showPassword && <path d="m3 3 18 18" />}
                  </svg>
                </button>
              </div>
            </div>
            <div className="login-options">
              <label className="remember-me"><input type="checkbox" name="remember" /> Remember me</label>
              <button className="forgot" type="button" onClick={() => setMessage('Password reset is not available yet.')}>
                Forgot password?
              </button>
            </div>
            <button className="submit" type="submit" disabled={!mobileApiConfigured || pending || restoringSession}>{pending ? 'Signing in…' : restoringSession ? 'Checking session…' : 'Sign in'}</button>
            <p className="status" role="status">{message}</p>
          </form>
          <footer className="credit">
            <span>Developed by</span>
            <span className="credit-mark" aria-hidden="true"><img src={rapidTechnologies} alt="" /></span>
            <strong>Rapid Technologies</strong>
          </footer>
        </div>
      </section>
    </main>
  );
}
