import { useEffect, useRef } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Download } from 'lucide-react';

export function UpdateNotice({ safe }: { safe: boolean }) {
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW: (_url, worker) => { registration.current = worker; if(navigator.onLine) void worker?.update().catch(()=>{}); },
  });
  useEffect(() => {
    function refresh() {
      if (document.visibilityState === 'visible' && navigator.onLine) void registration.current?.update().catch(() => {});
    }
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (!needRefresh || !safe) return;
    let timer: number | undefined;
    function applyWhenVisible() {
      window.clearTimeout(timer);
      if (document.visibilityState === 'visible') timer = window.setTimeout(() => { void updateServiceWorker(true); }, 1200);
    }
    applyWhenVisible();
    document.addEventListener('visibilitychange', applyWhenVisible);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', applyWhenVisible); };
  }, [needRefresh, safe, updateServiceWorker]);
  if (!needRefresh) return null;
  return <aside className="app-update" role="status">
    <div><strong>New LusoLex version available</strong><small>{safe ? 'Applying updated cards automatically.' : 'Update when you are ready to resume.'}</small></div>
    <button className="button primary compact" type="button" onClick={() => void updateServiceWorker(true)}>
      <Download size={16} aria-hidden="true" /> Update now
    </button>
  </aside>;
}
