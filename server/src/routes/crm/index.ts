import { Router } from 'express';
import { requireAuth } from '../../lib/auth';
import { VISIT_OUTCOMES, VISIT_PURPOSES, INDUSTRIES, NATIONALITIES, FOLLOW_TYPES } from '../../lib/constants';
import { authRouter } from '../auth';
import { usersRouter } from '../users';
import { commonRouter } from '../common';
import { attachMatrix, requireModule as mod } from '../../lib/moduleAccess';
import companies from './companies';
import attendance from './attendance';
import visits from './visits';
import followups from './followups';
import leads from './leads';
import insights from './insights';

/** /api/crm — Marketing CRM website. */
const r = Router();
r.use('/auth', authRouter('CRM'));
r.use(requireAuth('CRM'));
r.use(attachMatrix);
r.get('/meta', (_req, res) => res.json({ outcomes: VISIT_OUTCOMES, purposes: VISIT_PURPOSES, industries: INDUSTRIES, nationalities: NATIONALITIES, followTypes: FOLLOW_TYPES }));
r.use('/', commonRouter('CRM'));
r.use('/users', usersRouter('CRM'));
// Companies, visits and follow-ups are the same records as the Next.js "Client CRM" and "Visits & Follow-ups" modules, so the
// Managing Director's Roles & Access matrix applies here too (md / nitija only reach the CRM; restrict-only, standard levels = full).
r.use('/companies', mod('clients'), companies);
r.use('/attendance', attendance);
r.use('/visits', mod('visits'), visits);
r.use('/follow-ups', mod('visits'), followups);
r.use('/leads', leads);
r.use('/insights', insights);
export default r;
