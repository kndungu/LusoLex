import { useEffect, useState, type FormEvent } from 'react';
import { cloudAuth, registrationOpen, signIn } from './cloud';

type Mode = 'signin' | 'signup' | 'recover';
const labels = { signin: 'Sign in', signup: 'Create account', recover: 'Send reset link' };

function emailUrl(mode: Mode) {
  const url = new URL(import.meta.env.BASE_URL, location.origin);
  url.searchParams.set('account', mode);
  return url.href;
}

export function LoginForm() {
  const [mode, setMode] = useState<Mode>('signin');
  const [open, setOpen] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void registrationOpen(controller.signal).then(setOpen).catch(() => {});
    return () => controller.abort();
  }, []);
  function switchTo(next: Mode) {
    setMode(next);
    setError('');
    setMessage('');
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email')).trim();
    const password = String(data.get('password'));
    setBusy(true);
    setMessage('');
    setError('');
    try {
      if (mode === 'signin') return await signIn(email, password);
      if (mode === 'signup' && !open) return;
      const result = mode === 'recover'
        ? await (await cloudAuth!()).resetPasswordForEmail(email, { redirectTo: emailUrl(mode) })
        : await (await cloudAuth!()).signUp({ email, password, options: { emailRedirectTo: emailUrl(mode) } });
      if (result.error) {
        setError(result.error.status === 429 ? 'Too many requests. Try again later.'
          : 'Unable to send the email. Check your details and try again later.');
        return;
      }
      switchTo('signin');
      setMessage(mode === 'recover'
        ? 'If that account exists, open the reset email in this browser to choose a password.'
        : 'Check your email for a confirmation link. Open it in this browser to finish signing up.');
    } catch (problem) {
      setError(mode === 'signin' && problem instanceof Error ? problem.message : 'Check your connection and try again.');
    } finally { setBusy(false); }
  }
  return <>
    <p className="muted">Keep learning on this device or sign in to sync across devices. You choose whether to merge guest progress.</p>
    {open === false && <p className="muted small">New accounts are currently closed. Guest study remains available.</p>}
    <form className="preferences-form" method="post" onSubmit={submit}>
      <label className="input-label">Email
        <input type="email" name="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required/>
      </label>
      {mode !== 'recover' && <label className="input-label">Password
        <input key={mode} type="password" name="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
          minLength={mode === 'signup' ? 8 : undefined} required/>
      </label>}
      {mode === 'signup' && <p className="muted small">Use at least eight characters.</p>}
      {error && <p role="alert" className="message error">{error}</p>}
      {message && <p role="status">{message}</p>}
      <button className="button primary" disabled={busy}>{busy ? 'Please wait…' : labels[mode]}</button>
    </form>
    <div className="button-group">
      {mode === 'signin' ? <>
        <button className="button subtle" disabled={busy} onClick={() => switchTo('recover')}>Forgot password?</button>
        {open && <button className="button secondary" disabled={busy} onClick={() => switchTo('signup')}>Create account</button>}
      </> : <button className="button subtle" disabled={busy} onClick={() => switchTo('signin')}>Back to sign in</button>}
    </div>
  </>;
}

export function PasswordForm({userId}: {userId:string}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = String(data.get('password'));
    if (password !== data.get('repeat')) return setMessage('Passwords do not match.');
    setBusy(true);
    try {
      const current = await (await cloudAuth!()).getSession();
      if (current.data.session?.user.id !== userId) return setMessage('Session changed. Sign in again.');
      const {error} = await (await cloudAuth!()).updateUser({password});
      if (error) return setMessage('Choose a different password or request a fresh reset link.');
      form.reset();
      setMessage('Password updated.');
    } catch { setMessage('Check your connection and try again.'); }
    finally { setBusy(false); }
  }
  return <form className="preferences-form" method="post" onSubmit={save}>
    <label className="input-label">New password (8+ characters)
      <input type="password" name="password" autoComplete="new-password" minLength={8} required/>
    </label>
    <label className="input-label">Confirm new password
      <input type="password" name="repeat" autoComplete="new-password" minLength={8} required/>
    </label>
    {message && <p role="status">{message}</p>}
    <button className="button primary" disabled={busy}>Update password</button>
  </form>;
}

// Consume a one-use code once, even when StrictMode remounts the callback screen.
export function emailReturn() {
  const params = new URLSearchParams(location.search);
  const mode = params.get('account');
  if (!cloudAuth || (mode !== 'recover' && mode !== 'signup')) return;
  const code = params.get('code');
  history.replaceState(null, '', location.pathname + '#settings');
  const load = cloudAuth;
  return (async () => {
    const auth = await load();
    if (!code || params.has('error') || (await auth.getSession()).data.session) return;
    const {data, error} = await auth.exchangeCodeForSession(code);
    if (error || !data.session) return;
    return {user: data.session.user, recovery: 'redirectType' in data && data.redirectType === 'recovery'};
  })().catch(() => undefined);
}

export function EmailReturn({result}: {result:NonNullable<ReturnType<typeof emailReturn>>}) {
  const [state, setState] = useState<Awaited<typeof result> | null>(null);
  useEffect(() => { void result.then(setState); }, [result]);
  return <main className="panel section-panel" style={{maxWidth:480, margin:'8vh auto'}}>
    <h1>LusoLex</h1>
    {state === null ? <p role="status">Checking your link…</p> : <>
      {!state ? <p role="alert">This link could not be used. Open the latest email in the browser where you requested it, signed out of other accounts.</p>
        : state.recovery ? <><p>Choose a password for {state.user.email}.</p><PasswordForm userId={state.user.id}/></>
        : <p>Email confirmed. You’re signed in.</p>}
      <button className="button secondary" onClick={() => location.reload()}>Continue to Settings</button>
    </>}
  </main>;
}
