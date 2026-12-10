import { Router } from 'express';
import { requireAuth } from '../../lib/auth';
import { VISIT_OUTCOMES, VISIT_PURPOSES, INDUSTRIES, NATIONALITIES, FOLLOW_TYPES } from '../../lib/constants';
import { authRouter } from '../auth';
import { usersRouter } from '../users';
import { commonRouter } from '../common';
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
r.get('/meta', (_req, res) => res.json({ outcomes: VISIT_OUTCOMES, purposes: VISIT_PURPOSES, industries: INDUSTRIES, nationalities: NATIONALITIES, followTypes: FOLLOW_TYPES }));
r.use('/', commonRouter('CRM'));
r.use('/users', usersRouter('CRM'));
r.use('/companies', companies);
r.use('/attendance', attendance);
r.use('/visits', visits);
r.use('/follow-ups', followups);
r.use('/leads', leads);
r.use('/insights', insights);
export default r;
