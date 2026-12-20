import { useEffect, useRef } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Download } from 'lucide-react';

export function UpdateNotice() {
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined);
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
    onRegisteredSW: (_url, worker) => { registration.current = worker; },
  });
  useEffect(() => {
    function refresh() {
      if (document.visibilityState === 'visible' && navigator.onLine) void registration.current?.update().catch(() => {});
    }
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, []);
  if (!needRefresh) return null;
  return <aside className="app-update" role="status">
    <div><strong>New LusoLex version available</strong><small>Refresh when you are ready to resume with the updated cards.</small></div>
    <button className="button primary compact" type="button" onClick={() => void updateServiceWorker(true)}>
      <Download size={16} aria-hidden="true" /> Update now
    </button>
  </aside>;
}
