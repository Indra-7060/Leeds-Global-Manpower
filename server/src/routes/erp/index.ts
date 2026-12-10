import { Router } from 'express';
import { requireAuth } from '../../lib/auth';
import { authRouter } from '../auth';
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

/** /api/erp — Recruitment ERP website (modules in the client's workflow order). */
const r = Router();
r.use('/auth', authRouter('ERP'));
r.use(requireAuth('ERP'));
r.use('/', commonRouter('ERP'));
r.use('/users', usersRouter('ERP'));
r.use('/dashboard', dashboard);
r.use('/leads', leads);            // 1–2: client visits & marketing leads → orders
r.use('/companies', companies);    // 3: companies first
r.use('/orders', orders);          //    then orders
r.use('/agencies', agencies);
r.use('/cv', cv);                  // 4: CV intake, e-mail extraction, submissions
r.use('/interviews', interviews);  // 5: online / direct interviews
r.use('/finance', finance);        // 6: agency orders, payments, monthly cost
r.use('/candidates', candidates);  // 7: candidates, nine-step tracker, documents
r.use('/documents', documents);
// V4 modules
r.use('/domestic', domestic);
r.use('/corporate', corporate);
r.use('/contracts', contracts);
r.use('/warranty', warranty);
r.use('/demand-letters', demandLetters);
r.use('/tickets', tickets);
r.use('/tasks', tasks);
r.use('/service-fees', serviceFees);
export default r;
