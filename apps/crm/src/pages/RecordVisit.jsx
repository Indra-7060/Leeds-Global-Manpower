import { useNavigate } from 'react-router';
import { PageHeader, useAuth, useLoad, useToast } from '@lgm/shared';
import { api } from '../api';
import { VisitReportForm } from '../components/VisitReportForm';

export default function RecordVisit() {
  const nav = useNavigate(); const toast = useToast(); const { can } = useAuth();
  const users = useLoad(() => (can('crm.admin') ? api.get('/users') : Promise.resolve([])), []);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Record a past visit" subtitle="For visits where check-in was not possible. Entered times are kept as reported." />
      <VisitReportForm mode="record" users={users.data || []} submitLabel="Save visit" onCancel={() => nav(-1)}
        onSubmit={async (body) => { const v = await api.post('/visits', body); toast('Visit recorded'); nav(`/visits/${v.id}`, { replace: true }); }} />
    </div>
  );
}
