import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlarmClock, ArrowRight } from 'lucide-react';
import { api } from '../lib/api';

/** Shown to employees after 12:00 PM (their timezone) until today's report is in. */
export function NoonBanner() {
  const [due, setDue] = useState(false);
  useEffect(() => {
    const check = () => api<{ pastDue: boolean }>('/reports/today').then((r) => setDue(r.pastDue)).catch(() => {});
    void check();
    const id = setInterval(check, 60_000);
    return () => clearInterval(id);
  }, []);
  if (!due) return null;
  return (
    <Link to="/crm/reports" className="mb-6 flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900 transition hover:bg-amber-100">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white"><AlarmClock className="h-5 w-5" /></div>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Your 12:00 PM progress report is due</p>
        <p className="text-sm text-amber-800/80">Submit today's update so your team lead can see where things stand.</p>
      </div>
      <ArrowRight className="h-5 w-5 shrink-0" />
    </Link>
  );
}
