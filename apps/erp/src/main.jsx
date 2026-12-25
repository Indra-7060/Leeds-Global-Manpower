import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { AppShell, AuthProvider, ChangePasswordPage, LoginPage, RequireAuth, ResetPasswordPage, ToastProvider, UsersPage, useAuth } from '@lgm/shared';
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
import Domestic from './pages/Domestic';
import DomesticDetail from './pages/DomesticDetail';
import CorporateVacancies from './pages/CorporateVacancies';
import VacancyDetail from './pages/VacancyDetail';
import CorporatePlacements from './pages/CorporatePlacements';
import PlacementDetail from './pages/PlacementDetail';
import PlacementFees from './pages/PlacementFees';
import Contracts from './pages/Contracts';
import ContractDetail from './pages/ContractDetail';
import Warranty from './pages/Warranty';
import WarrantyDetail from './pages/WarrantyDetail';
import DemandLetters from './pages/DemandLetters';
import DemandLetterDetail from './pages/DemandLetterDetail';
import Tickets from './pages/Tickets';
import Tasks from './pages/Tasks';
import ServiceFees from './pages/ServiceFees';
import ServiceFeeTermDetail from './pages/ServiceFeeTermDetail';
import Reports from './pages/Reports';
import V6App from './v6/V6App';

/** Sales, Domestic and Finance users only have the V6.14 screens here: the earlier ERP pages send them there. */
const V6_ONLY_ROLES = ['mkt_admin', 'mkt_exec', 'dom_team', 'fin_team'];
function EarlierErp({ children }) {
  const { user } = useAuth();
  return V6_ONLY_ROLES.includes(user?.role) ? <Navigate to="/v6" replace /> : children;
}

// Navigation follows the client's workflow order (V4): visits → leads → companies & orders → CVs → interviews → payments → candidates.
const nav = [
  { to: '/dashboard', label: 'Dashboard', short: 'Home', icon: '◧', mobile: true },
  { section: '1 · Demand' },
  { to: '/client-visits', label: 'Client visits', icon: '📍', module: 'visits' },
  { to: '/leads', label: 'Marketing leads', short: 'Leads', icon: '➜', mobile: true },
  { to: '/companies', module: 'clients', label: 'Companies', icon: '🏢' },
  { to: '/orders', module: 'orders', label: 'Orders', icon: '📋', mobile: true },
  { to: '/demand-letters', module: 'demands', label: 'Demand letters', icon: '📄' },
  { section: '2 · Sourcing' },
  { to: '/cv', module: 'cv_inbox', label: 'CV intake', icon: '✉' },
  { to: '/submissions', module: 'cv_inbox', label: 'CV submissions', icon: '📤' },
  { to: '/interviews', module: 'interviews', label: 'Interviews', icon: '🎙' },
  { section: '3 · Money', perm: 'erp.finance' },
  { to: '/agency-orders', module: 'finance', label: 'Agency orders & payments', icon: '💳', perm: 'erp.finance' },
  { to: '/monthly', module: 'finance', label: 'Monthly cost tracker', icon: '📊', perm: 'erp.finance' },
  { to: '/service-fees', module: 'service_fees', label: 'Service fees', icon: '🧾', perm: 'erp.finance' },
  { section: '4 · Processing' },
  { to: '/candidates', module: 'candidates', label: 'Candidates', icon: '👤', mobile: true },
  { to: '/tickets', module: 'tickets', label: 'Tickets & arrivals', icon: '✈' },
  { to: '/warranty', module: 'warranty', label: 'Warranty & replacement', icon: '🛡' },
  { to: '/expiring', module: 'candidates', label: 'Expiring documents', icon: '⏳' },
  { to: '/agencies', module: 'agencies', label: 'Overseas agencies', icon: '🌐' },
  { section: '5 · Domestic workers' },
  { to: '/domestic', module: 'domestic', label: 'Domestic cases', icon: '🏠' },
  { section: '6 · Corporate' },
  { to: '/corporate/vacancies', module: 'corporate', label: 'Vacancies', icon: '💼' },
  { to: '/corporate/placements', module: 'corporate', label: 'Placements', icon: '🤝' },
  { to: '/corporate/fees', module: 'corporate_fees', label: 'Placement fees', icon: '💰', perm: 'erp.finance' },
  { section: '7 · Control' },
  { to: '/contracts', module: 'contracts', label: 'Contracts', icon: '📑', perm: 'erp.contracts.view' },
  { to: '/reports', module: 'candidates', label: 'Reports', icon: '📈' },
  { to: '/tasks', module: 'tasks', label: 'Tasks', icon: '✓' },
  { to: '/team', label: 'Team', icon: '👥', perm: 'erp.users.manage' },
];

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ToastProvider>
      <AuthProvider api={api}>
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || undefined}>
          <Routes>
            <Route path="/login" element={<LoginPage common home="/v6" accent="Leads Global ERP" title="Sales, recruitment, visa, domestic and finance in one place." subtitle="One sign-in for every team. After signing in you see the modules of your role." />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            {/* Client's V6.14 prototype rebuilt on this ERP (own layout, same sign-in and API) */}
            <Route path="/v6" element={<RequireAuth><V6App /></RequireAuth>} />
            <Route element={<RequireAuth><EarlierErp><AppShell nav={nav} appName="Recruitment ERP" /></EarlierErp></RequireAuth>}>
              {/* The ERP opens on the V6.14 interface; the earlier dashboard stays available at /dashboard */}
              <Route index element={<Navigate to="/v6" replace />} />
              <Route path="dashboard" element={<Dashboard />} />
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
              <Route path="domestic" element={<Domestic />} />
              <Route path="domestic/:id" element={<DomesticDetail />} />
              <Route path="corporate/vacancies" element={<CorporateVacancies />} />
              <Route path="corporate/vacancies/:id" element={<VacancyDetail />} />
              <Route path="corporate/placements" element={<CorporatePlacements />} />
              <Route path="corporate/placements/:id" element={<PlacementDetail />} />
              <Route path="corporate/fees" element={<PlacementFees />} />
              <Route path="contracts" element={<Contracts />} />
              <Route path="contracts/:id" element={<ContractDetail />} />
              <Route path="warranty" element={<Warranty />} />
              <Route path="warranty/:id" element={<WarrantyDetail />} />
              <Route path="demand-letters" element={<DemandLetters />} />
              <Route path="demand-letters/:id" element={<DemandLetterDetail />} />
              <Route path="tickets" element={<Tickets />} />
              <Route path="tasks" element={<Tasks />} />
              <Route path="service-fees" element={<ServiceFees />} />
              <Route path="service-fees/terms/:id" element={<ServiceFeeTermDetail />} />
              <Route path="expiring" element={<Expiring />} />
              <Route path="agencies" element={<Agencies />} />
              <Route path="reports" element={<Reports />} />
              <Route path="team" element={<UsersPage title="Recruitment team" />} />
              <Route path="*" element={<div className="py-20 text-center text-muted">Page not found</div>} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ToastProvider>
  </StrictMode>,
);
