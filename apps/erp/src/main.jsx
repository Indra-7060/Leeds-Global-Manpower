import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { AppShell, AuthProvider, ChangePasswordPage, LoginPage, RequireAuth, ResetPasswordPage, ToastProvider, UsersPage } from '@lgm/shared';
import { api } from './api';
import './index.css';
import Dashboard from './pages/Dashboard';
import ClientVisits from './pages/ClientVisits';
import Leads from './pages/Leads';
import LeadDetail from './pages/LeadDetail';
import Companies from './pages/Companies';
import CompanyDetail from './pages/CompanyDetail';
import Orders from './pages/Orders';
import OrderDetail from './pages/OrderDetail';
import CvIntake from './pages/CvIntake';
import Submissions from './pages/Submissions';
import Interviews from './pages/Interviews';
import InterviewDetail from './pages/InterviewDetail';
import AgencyOrders from './pages/AgencyOrders';
import AgencyOrderDetail from './pages/AgencyOrderDetail';
import Monthly from './pages/Monthly';
import Candidates from './pages/Candidates';
import CandidateDetail from './pages/CandidateDetail';
import Expiring from './pages/Expiring';
import Agencies from './pages/Agencies';

// Navigation follows the client's workflow order (V4): visits → leads → companies & orders → CVs → interviews → payments → candidates.
const nav = [
  { to: '/', label: 'Dashboard', short: 'Home', icon: '◧', mobile: true },
  { section: '1 · Demand' },
  { to: '/client-visits', label: 'Client visits', icon: '📍' },
  { to: '/leads', label: 'Marketing leads', short: 'Leads', icon: '➜', mobile: true },
  { to: '/companies', label: 'Companies', icon: '🏢' },
  { to: '/orders', label: 'Orders', icon: '📋', mobile: true },
  { section: '2 · Sourcing' },
  { to: '/cv', label: 'CV intake', icon: '✉' },
  { to: '/submissions', label: 'CV submissions', icon: '📤' },
  { to: '/interviews', label: 'Interviews', icon: '🎙' },
  { section: '3 · Money', perm: 'erp.finance' },
  { to: '/agency-orders', label: 'Agency orders & payments', icon: '💳', perm: 'erp.finance' },
  { to: '/monthly', label: 'Monthly cost tracker', icon: '📊', perm: 'erp.finance' },
  { section: '4 · Processing' },
  { to: '/candidates', label: 'Candidates', icon: '👤', mobile: true },
  { to: '/expiring', label: 'Expiring documents', icon: '⏳' },
  { to: '/agencies', label: 'Overseas agencies', icon: '🌐' },
  { to: '/team', label: 'Team', icon: '👥', perm: 'erp.users.manage' },
];

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ToastProvider>
      <AuthProvider api={api}>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage accent="Recruitment ERP" title="From client requirement to deployed worker." subtitle="Marketing leads become orders, CVs become candidates, and every candidate moves through the nine-step process: Interview, Offer Letter, Medical, QVC, Visa, Residence Permit, Ticket, Arrival, Deployed." />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route element={<RequireAuth><AppShell nav={nav} appName="Recruitment ERP" /></RequireAuth>}>
              <Route index element={<Dashboard />} />
              <Route path="change-password" element={<ChangePasswordPage />} />
              <Route path="client-visits" element={<ClientVisits />} />
              <Route path="leads" element={<Leads />} />
              <Route path="leads/:id" element={<LeadDetail />} />
              <Route path="companies" element={<Companies />} />
              <Route path="companies/:id" element={<CompanyDetail />} />
              <Route path="orders" element={<Orders />} />
              <Route path="orders/:id" element={<OrderDetail />} />
              <Route path="cv" element={<CvIntake />} />
              <Route path="submissions" element={<Submissions />} />
              <Route path="interviews" element={<Interviews />} />
              <Route path="interviews/:id" element={<InterviewDetail />} />
              <Route path="agency-orders" element={<AgencyOrders />} />
              <Route path="agency-orders/:id" element={<AgencyOrderDetail />} />
              <Route path="monthly" element={<Monthly />} />
              <Route path="candidates" element={<Candidates />} />
              <Route path="candidates/:id" element={<CandidateDetail />} />
              <Route path="expiring" element={<Expiring />} />
              <Route path="agencies" element={<Agencies />} />
              <Route path="team" element={<UsersPage title="Recruitment team" />} />
              <Route path="*" element={<div className="py-20 text-center text-muted">Page not found</div>} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  </StrictMode>,
);
