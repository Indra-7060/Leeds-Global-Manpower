import { useState } from 'react';
import { useAuth } from './auth';
import { Badge, Button, DataTable, ErrorBox, Input, Loading, Modal, PageHeader, Select, Textarea, useForm, useLoad, useToast, Checkbox } from './ui';
import { fmtDateTime } from './format';

/** Team / user administration (same page in both websites; the API limits which roles each admin may manage). */
export function UsersPage({ title = 'Team', showExecutiveNo }) {
  const { api } = useAuth();
  const toast = useToast();
  const users = useLoad(() => api.get('/users'), []);
  const roles = useLoad(() => api.get('/users/roles').catch(() => []), []);
  const [edit, setEdit] = useState(null);
  const [secret, setSecret] = useState(null);
  const canManage = (roles.data || []).length > 0;
  return (
    <>
      <PageHeader title={title} subtitle={canManage ? 'Add people, fill reserved executive slots, reset passwords.' : 'People using this website.'} actions={canManage && <Button onClick={() => setEdit({})}>+ Add user</Button>} />
      {users.loading && !users.data ? <Loading /> : (
        <DataTable rows={users.data || []} onRowClick={(u) => u.manageable && setEdit(u)} columns={[
          { key: 'name', label: 'Name', render: (u) => <span className="font-semibold">{showExecutiveNo && u.executiveNo ? `#${u.executiveNo} · ` : ''}{u.name}</span> },
          { key: 'username', label: 'Username', render: (u) => u.username || u.email },
          { key: 'role', label: 'Role', render: (u) => u.roleLabel },
          { key: 'status', label: 'Status', render: (u) => u.placeholder ? <Badge tone="gold">Placeholder slot</Badge> : u.active ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge> },
          { key: 'phone', label: 'Phone', hideMobile: true },
          { key: 'lastLoginAt', label: 'Last sign-in', hideMobile: true, render: (u) => fmtDateTime(u.lastLoginAt) },
        ]} />
      )}
      {edit && <UserForm user={edit} roles={roles.data || []} onClose={() => setEdit(null)} onSaved={(r) => { setEdit(null); users.reload(); if (r?.temporaryPassword) setSecret({ title: 'Temporary password', value: r.temporaryPassword, note: 'Give it to the user personally. It is shown only once and must be changed at first sign-in.' }); else toast('Saved'); }} onReset={async (u) => {
        try { const r = await api.post(`/users/${u.id}/reset-token`); setEdit(null); setSecret({ title: 'Password reset link', value: `${window.location.origin}/reset-password?token=${r.token}`, note: 'Valid for 24 hours, one use. Send it to the user through a private channel – this system does not send e-mails.' }); } catch (e) { toast.error(e); }
      }} />}
      <Modal open={!!secret} onClose={() => setSecret(null)} title={secret?.title} footer={<Button onClick={() => { navigator.clipboard?.writeText(secret.value); toast('Copied'); }}>Copy</Button>}>
        <p className="mb-3 text-sm text-muted">{secret?.note}</p>
        <code className="block break-all rounded-xl bg-surface-2 p-3 text-sm">{secret?.value}</code>
      </Modal>
    </>
  );
}
function UserForm({ user, roles, onClose, onSaved, onReset }) {
  const { api } = useAuth();
  const isNew = !user.id;
  const f = useForm({ name: user.placeholder ? '' : user.name || '', email: user.email || '', username: user.username || '', phone: user.phone || '', territory: user.territory || '', notes: user.notes || '', role: user.role || roles[0]?.id || '', active: user.placeholder ? true : user.active ?? true, placeholder: user.placeholder ?? false });
  const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const body = { ...f.values, ...(user.placeholder && f.values.name ? { placeholder: false } : {}) };
      onSaved(isNew ? await api.post('/users', body) : await api.put(`/users/${user.id}`, body));
    } catch (err) { setError(err); f.setErrors(err.fields || {}); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={isNew ? 'Add user' : user.placeholder ? `Fill executive slot #${user.executiveNo}` : `Edit ${user.name}`}
      footer={<>{!isNew && !user.placeholder && <Button variant="ghost" onClick={() => onReset(user)}>Create reset link</Button>}<Button variant="secondary" onClick={onClose}>Cancel</Button><Button form="userform" type="submit" loading={busy}>Save</Button></>}>
      {user.placeholder && <p className="mb-4 rounded-xl bg-gold-l px-3 py-2 text-sm text-warn">This is a reserved slot. Enter the real executive’s details provided by the client; a temporary password will be generated.</p>}
      <form id="userform" noValidate onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <Input label="Full name" required className="sm:col-span-2" {...f.bind('name')} />
        <Input label="E-mail" type="email" required {...f.bind('email')} />
        <Input label="Username" hint="Optional, for sign-in" {...f.bind('username')} />
        <Input label="Mobile" {...f.bind('phone')} />
        <Select label="Role" required options={roles.map((r) => [r.id, r.label])} {...f.bind('role')} />
        <Input label="Territory / area" {...f.bind('territory')} />
        <div className="flex items-end"><Checkbox label="Active (can sign in)" checked={!!f.values.active} onChange={f.set('active')} /></div>
        <Textarea label="Notes" className="sm:col-span-2" {...f.bind('notes')} />
      </form>
      <div className="mt-3"><ErrorBox error={error} /></div>
    </Modal>
  );
}
