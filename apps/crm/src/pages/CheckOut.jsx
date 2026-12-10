import { Navigate, useNavigate, useParams } from 'react-router';
import { Button, ErrorBox, Loading, PageHeader, fmtTime, getPosition, since, useLoad, useToast } from '@lgm/shared';
import { api } from '../api';
import { VisitReportForm } from '../components/VisitReportForm';
import { CardsUploader } from './VisitDetail';

export default function CheckOut({ edit }) {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast();
  const v = useLoad(() => api.get(`/visits/${id}`), [id]);
  if (v.error) return <ErrorBox error={v.error} />;
  if (!v.data) return <Loading />;
  const visit = v.data;
  if (!edit && visit.status !== 'IN_PROGRESS') return <Navigate to={`/visits/${id}`} replace />;
  const cancel = async () => { if (!confirm('Cancel this visit? It will be kept as “Cancelled”.')) return; try { await api.post(`/visits/${id}/cancel`, { reason: 'Cancelled by executive' }); toast('Visit cancelled'); nav('/visits'); } catch (e) { toast.error(e); } };
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={edit ? `Edit visit report` : `Check out · ${visit.client.name}`} subtitle={edit ? visit.client.name : `Checked in at ${fmtTime(visit.checkInAt)} (${since(visit.checkInAt)}). Complete the report to check out.`}
        actions={!edit && <Button variant="ghost" onClick={cancel}>Cancel visit</Button>} />
      {!edit && <div className="mb-4"><CardsUploader visit={visit} onDone={v.reload} /></div>}
      <VisitReportForm mode={edit ? 'edit' : 'checkout'} visit={visit} submitLabel={edit ? 'Save report' : 'Check out & save report'} onCancel={() => nav(-1)}
        onSubmit={async (body) => {
          const out = edit ? await api.put(`/visits/${id}`, body) : await api.post(`/visits/${id}/check-out`, { ...body, ...(await getPosition()) });
          toast(edit ? 'Visit report saved' : 'Checked out – visit report saved');
          if (out.leads?.length && !visit.leads?.length) toast.info(`Lead ${out.leads[0].code} created`);
          nav(`/visits/${id}`, { replace: true });
        }} />
    </div>
  );
}
