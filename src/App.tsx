import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { ToastProvider } from './lib/toast';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { api } from './lib/api';
import Login from './pages/Login';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Tasks = lazy(() => import('./pages/Tasks'));
const Schedule = lazy(() => import('./pages/Schedule'));
const Attendance = lazy(() => import('./pages/Attendance'));
const Reports = lazy(() => import('./pages/Reports'));
const Analytics = lazy(() => import('./pages/Analytics'));
const EmployeeAnalytics = lazy(() => import('./pages/EmployeeAnalytics'));
const Team = lazy(() => import('./pages/Team'));
const Files = lazy(() => import('./pages/Files'));
const Newsroom = lazy(() => import('./pages/Newsroom'));
const DevConsole = lazy(() => import('./pages/DevConsole'));
const Account = lazy(() => import('./pages/Account'));
const WorkReport = lazy(() => import('./pages/WorkReport'));
const UpcomingProjects = lazy(() => import('./pages/UpcomingProjects'));

function ForcePasswordChange() {
  const { user } = useAuth();
  const nav = useNavigate();
  useEffect(() => { if (user?.mustChangePassword) nav('/account?first=1', { replace: true }); }, [user?.mustChangePassword, nav]);
  return null;
}

/** Employees: check every minute for the 4:30 PM / 5 PM daily work report reminder in their own timezone. */
function WorkReportReminder() {
  const { user } = useAuth();
  useEffect(() => {
    if (user?.role !== 'employee') return;
    const tick = () => { api('/work-reports/check-reminder', { body: {} }).catch(() => {}); };
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [user?.id, user?.role]);
  return null;
}

function Shell() {
  const { user, loading } = useAuth();
  if (loading) {
    return <div className="flex min-h-screen items-center justify-center bg-gallery"><Spinner label="Loading Prosmack…" /></div>;
  }
  if (!user) return <Login />;
  const home = '/crm';
  return (
    <Layout>
      <ForcePasswordChange />
      <WorkReportReminder />
      <Suspense fallback={<Spinner />}>
        <Routes>
          <Route path="/" element={<Navigate to={home} replace />} />
          <Route path="/crm" element={<Dashboard />} />
          <Route path="/crm/tasks" element={<Tasks />} />
          <Route path="/crm/upcoming" element={user.role !== 'employee' ? <UpcomingProjects /> : <Navigate to={home} replace />} />
          <Route path="/crm/schedule" element={<Schedule />} />
          <Route path="/crm/attendance" element={<Attendance />} />
          <Route path="/crm/reports" element={<Reports />} />
          <Route path="/crm/work-report" element={<WorkReport />} />
          <Route path="/crm/analytics" element={<Analytics />} />
          <Route path="/crm/analytics/employee" element={<EmployeeAnalytics />} />
          <Route path="/crm/analytics/employee/:id" element={<EmployeeAnalytics />} />
          <Route path="/crm/team" element={<Team />} />
          <Route path="/crm/files" element={<Files />} />
          <Route path="/newsroom" element={<Newsroom />} />
          <Route path="/developer" element={user.role === 'developer' ? <DevConsole /> : <Navigate to={home} replace />} />
          <Route path="/account" element={<Account />} />
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </Suspense>
    </Layout>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Shell />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
