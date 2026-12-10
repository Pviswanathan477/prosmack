import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from './ui';

/** Appears when the server is running a newer deploy than this tab. */
export function UpdateBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => setShow(true);
    window.addEventListener('prosmack:update', on);
    return () => window.removeEventListener('prosmack:update', on);
  }, []);
  if (!show) return null;
  const reload = async () => {
    try { const r = await navigator.serviceWorker?.getRegistration(); await r?.update(); } catch { /* ignore */ }
    window.location.reload();
  };
  return (
    <div role="status" className="mb-5 flex flex-col gap-3 rounded-2xl bg-obsidian p-4 text-sm text-white sm:flex-row sm:items-center">
      <RefreshCw className="hidden h-5 w-5 shrink-0 text-crimson sm:block" />
      <p className="flex-1"><b>Prosmack has been updated.</b> <span className="text-white/70">Reload to get the latest version. Uploads may not work until you do.</span></p>
      <Button size="sm" onClick={reload} icon={<RefreshCw className="h-4 w-4" />}>Reload now</Button>
    </div>
  );
}
