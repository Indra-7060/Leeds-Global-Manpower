import { Router } from 'express';
import { requireAuth } from '../../lib/auth';
import { attachMatrix, requireModule as mod } from '../../lib/moduleAccess';
import { authRouter } from '../auth';
import { forbidden } from '../../lib/errors';
import { V6_ONLY_ROLES } from '../../lib/roles';
import { usersRouter } from '../users';
import { commonRouter } from '../common';
import leads from './leads';
import companies from './companies';
import orders, { agencies } from './orders';
import cv from './cv';
import interviews from './interviews';
import candidates, { documents } from './candidates';
import finance from './finance';
import dashboard from './dashboard';
import domestic from './domestic';
import corporate from './corporate';
import contracts from './contracts';
import warranty from './warranty';
import demandLetters from './demandLetters';
import tickets from './tickets';
import tasks from './tasks';
import serviceFees from './serviceFees';
import reports from './reports';
import v6 from './v6';

/** /api/erp — Recruitment ERP website (modules in the client's workflow order). */
const r = Router();
r.use('/auth', authRouter('ERP'));
r.use(requireAuth('ERP'));
// Sales (marketing), Domestic and Finance users sign in here only for the V6.14 screens: nothing else of the ERP is open to them.
r.use((req, _res, next) => {
  if (!V6_ONLY_ROLES.includes(req.user.role as any) || req.path.startsWith('/v6/') || req.path === '/uploads/blob-token' || req.path.startsWith('/notifications')) return next();
  next(forbidden('This page is not available for your role'));
});
r.use(attachMatrix);
r.use('/', commonRouter('ERP'));
r.use('/users', usersRouter('ERP'));
r.use('/dashboard', dashboard);
r.use('/leads/client-visits', mod('visits')); // same visit records as "Visits & Follow-ups" (read-only list)
r.use('/leads', leads);            // 1–2: client visits & marketing leads → orders
r.use('/companies', mod('clients'), companies);    // 3: companies first
r.use('/orders', mod('orders'), orders);          //    then orders
r.use('/agencies', mod('agencies'), agencies);
r.use('/cv', mod('cv_inbox'), cv);                  // 4: CV intake, e-mail extraction, submissions
r.use('/interviews', mod('interviews'), interviews);  // 5: online / direct interviews
r.use('/finance', mod('finance'), finance);        // 6: agency orders, payments, monthly cost
r.use('/candidates', mod('candidates'), candidates);  // 7: candidates, nine-step tracker, documents
r.use('/documents', mod('candidates'), documents);
// V4 modules
// money parts of the V4 modules have their own (MD + Admin Manager only) module in the matrix
for (const p of ['/domestic/payments', '/domestic/balances', '/domestic/refunds', '/domestic/:id/account', '/domestic/:id/payments']) r.use(p, mod('domestic_payments'));
r.use('/domestic', mod('domestic'), domestic);
for (const p of ['/corporate/fees', '/corporate/placements/:id/fee']) r.use(p, mod('corporate_fees'));
r.use('/corporate', mod('corporate'), corporate);
r.use('/contracts', mod('contracts'), contracts);
r.use('/warranty', mod('warranty'), warranty);
r.use('/demand-letters', mod('demands'), demandLetters);
r.use('/tickets', mod('tickets'), tickets);
r.use('/tasks', mod('tasks'), tasks);
r.use('/service-fees', mod('service_fees'), serviceFees);
// Reports: the pipeline follows the candidates module, the money reports the finance module (and need finance access).
r.use('/reports/pipeline', mod('candidates'));
for (const p of ['/reports/agency-balances', '/reports/revenue-cost']) r.use(p, mod('finance'));
r.use('/reports', reports);
r.use('/v6', v6); // client's V6.14 screens (apps/erp/src/v6)
export default r;
