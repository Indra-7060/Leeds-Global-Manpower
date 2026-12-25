import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { AppShell, AuthProvider, ChangePasswordPage, LoginPage, RequireAuth, ResetPasswordPage, ToastProvider, UsersPage } from '@lgm/shared';
import { api } from './api';
import './index.css';
import Dashboard from './pages/Dashboard';
import Attendance from './pages/Attendance';
import Visits from './pages/Visits';
import VisitDetail from './pages/VisitDetail';
import CheckIn from './pages/CheckIn';
import CheckOut from './pages/CheckOut';
import RecordVisit from './pages/RecordVisit';
import Companies from './pages/Companies';
import CompanyDetail from './pages/CompanyDetail';
import FollowUps from './pages/FollowUps';
import Leads from './pages/Leads';
import LeadDetail from './pages/LeadDetail';
import Performance from './pages/Performance';
import { FollowUpPopup } from './components/FollowUpPopup';

/** /crm/login → the one common sign-in page (ERP website), which opens the V6.14 interface after sign-in. */
function CommonLogin() {
  window.location.replace('/erp/login');
  return null;
}

const nav = [
  { to: '/', label: 'Dashboard', short: 'Home', icon: '◧', mobile: true },
  { to: '/attendance', label: 'Office attendance', short: 'Office', icon: '⏱', mobile: true },
  { to: '/visits', label: 'Company visits', short: 'Visits', icon: '📍', mobile: true, module: 'visits' },
  { to: '/follow-ups', label: 'Follow-ups', short: 'Follow-ups', icon: '☎', mobile: true, module: 'visits' },
  { to: '/companies', label: 'Companies', icon: '🏢', module: 'clients' },
  { to: '/leads', label: 'Leads → Recruitment', icon: '➜' },
  { to: '/performance', label: 'Performance reports', icon: '📊' },
  { to: '/team', label: 'Team', icon: '👥', perm: 'crm.users.manage' },
];

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ToastProvider>
      <AuthProvider api={api}>
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}>
          <Routes>
            {/* One common sign-in for everyone (ERP website), which opens the V6.14 interface */}
            <Route path="/login" element={<CommonLogin />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route element={<RequireAuth><AppShell nav={nav} appName="Marketing CRM" /><FollowUpPopup /></RequireAuth>}>
              <Route index element={<Dashboard />} />
              <Route path="change-password" element={<ChangePasswordPage />} />
              <Route path="attendance" element={<Attendance />} />
              <Route path="visits" element={<Visits />} />
              <Route path="visits/check-in" element={<CheckIn />} />
              <Route path="visits/record" element={<RecordVisit />} />
              <Route path="visits/:id" element={<VisitDetail />} />
              <Route path="visits/:id/check-out" element={<CheckOut />} />
              <Route path="visits/:id/edit" element={<CheckOut edit />} />
              <Route path="companies" element={<Companies />} />
              <Route path="companies/:id" element={<CompanyDetail />} />
              <Route path="follow-ups" element={<FollowUps />} />
              <Route path="leads" element={<Leads />} />
              <Route path="leads/:id" element={<LeadDetail />} />
              <Route path="performance" element={<Performance />} />
              <Route path="team" element={<UsersPage title="Marketing team" showExecutiveNo />} />
              <Route path="*" element={<div className="py-20 text-center text-muted">Page not found</div>} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  </StrictMode>,
);
