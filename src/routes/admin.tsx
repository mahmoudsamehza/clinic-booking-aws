import { Hono } from 'hono';
import { z } from 'zod';
import { auth, AuthError } from '../auth/provider';
import {
  listByRole, getProfile, putProfile, updateProfileFields, auditForDay, audit, listDataSubjectRequests, eraseUserData,
} from '../db/repo';
import { notify } from '../lib/notify';
import { requirePermission, flash, type AppEnv } from '../middleware/security';
import { ROLES, type Role } from '../auth/rbac';
import { formatLocal } from '../lib/time';
import { Field, PageHead, initials } from '../views/layout';
import { render, form } from './render';

export const adminRoutes = new Hono<AppEnv>();
// Cognito subs look like UUIDs but do not always follow RFC 4122 variant bits, so accept any GUID shape.
const uuid = z.guid();

export async function adminDashboard(c: any) {
  const [p, d, a] = await Promise.all(ROLES.map((r) => listByRole(r)));
  const today = new Date().toISOString().slice(0, 10);
  const events = await auditForDay(today);
  const denied = events.filter((e) => e.action === 'access.denied').length;
  const failed = events.filter((e) => e.action === 'auth.login_failed').length;
  const openDeletes = (await listDataSubjectRequests()).filter((r) => r.kind === 'delete' && r.status === 'open').length;
  const stats: [string, number, string?][] = [
    ['Patients', p.length], ['Doctors', d.length], ['Admins', a.length],
    ['Failed logins today', failed], ['Access denied today', denied],
    ['Deletion requests waiting', openDeletes, '/admin/privacy'],
  ];
  return render(c, 'Overview', (
    <>
      <PageHead title="Clinic overview" sub="Accounts, security events and privacy requests. Medical records are not visible to admins.">
        <a class="btn btn-primary" href="/admin/users">Manage users</a>
      </PageHead>
      <div class="stats">
        {stats.map(([k, v, href]) => {
          const inner = <><b>{v}</b><span>{k}</span></>;
          const cls = `stat ${href && v ? 'is-alert' : ''}`;
          return href ? <a class={`${cls} text-decoration-reset`} href={href}>{inner}</a> : <div class={cls}>{inner}</div>;
        })}
      </div>
      {openDeletes ? <div class="alert alert-warning"><a href="/admin/privacy">{openDeletes} account deletion request{openDeletes > 1 ? 's' : ''} waiting</a></div> : null}
      <section class="panel">
        <h2>Today's activity</h2>
        <p class="mb-0 muted">{events.length} audit event{events.length === 1 ? '' : 's'} so far today. <a href="/admin/audit">Open the audit log</a>.</p>
      </section>
    </>
  ));
}

adminRoutes.get('/admin/users', requirePermission('users.manage'), async (c) => {
  const groups = await Promise.all(ROLES.map((r) => listByRole(r)));
  const me = c.get('user')!.sub;
  return render(c, 'Users', (
    <>
      <PageHead title="Users" sub="Change roles, disable or delete accounts, and add staff." />
      <div class="row g-4">
        <div class="col-lg-8">
          {ROLES.map((role, i) => (
            <>
              <section class="panel mb-3">
              <h2 class="text-capitalize">{role}s ({groups[i].length})</h2>
              <table class="table table-sm align-middle">
                <tbody>
                  {groups[i].map((u) => (
                    <tr class={u.disabled ? 'text-muted' : ''}>
                      <td><div class="d-flex align-items-center gap-2"><span class="avatar">{initials(u.name)}</span><span>{u.name}<span class="d-block small muted">{u.email}{u.specialty ? `, ${u.specialty}` : ''}</span></span></div></td>
                      <td>{u.disabled ? <span class="badge bg-secondary">disabled</span> : null}</td>
                      <td>{u.sub === me ? <span class="small text-muted">you</span> : (
                        <div class="d-flex gap-1">
                          <form method="post" action={`/admin/users/${u.sub}/role`} class="d-flex gap-1">
                            <select class="form-select form-select-sm" name="role">{ROLES.map((r) => <option value={r} selected={r === u.role}>{r}</option>)}</select>
                            <button class="btn btn-sm btn-outline-primary">Set</button>
                          </form>
                          <form method="post" action={`/admin/users/${u.sub}/${u.disabled ? 'enable' : 'disable'}`}>
                            <button class={`btn btn-sm ${u.disabled ? 'btn-outline-success' : 'btn-outline-warning'}`}>{u.disabled ? 'Enable' : 'Disable'}</button>
                          </form>
                          <a class="btn btn-sm btn-outline-danger" href={`/admin/users/${u.sub}/delete`}>Delete</a>
                        </div>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {groups[i].length ? null : <p class="muted mb-0">None.</p>}
              </section>
            </>
          ))}
        </div>
        <div class="col-lg-4">
          <form method="post" action="/admin/users" class="panel">
            <h2>Add a staff account</h2>
            <Field label="Name" name="name" required maxlength={80} />
            <Field label="Email" name="email" type="email" required />
            <Field label="Initial password" name="password" type="password" required autocomplete="new-password" />
            <div class="mb-3"><label class="form-label" for="role">Role</label>
              <select class="form-select" name="role" id="role"><option value="doctor">doctor</option><option value="admin">admin</option></select></div>
            <Field label="Specialty (doctors)" name="specialty" maxlength={60} />
            <button class="btn btn-primary">Create</button>
          </form>
        </div>
      </div>
    </>
  ));
});

adminRoutes.post('/admin/users', requirePermission('users.manage'), async (c) => {
  const f = await form(c, z.object({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().toLowerCase().pipe(z.email()),
    password: z.string().min(10).max(128),
    role: z.enum(['doctor', 'admin']),
    specialty: z.string().trim().max(60).optional(),
  }));
  if (!f.ok) { flash(c, 'danger', f.error); return c.redirect('/admin/users'); }
  try {
    const sub = await auth().createUser(f.data.email, f.data.password, f.data.name, f.data.role);
    await putProfile({
      sub, email: f.data.email, name: f.data.name, role: f.data.role,
      specialty: f.data.role === 'doctor' ? f.data.specialty || 'General practice' : undefined,
      slotMinutes: f.data.role === 'doctor' ? 30 : undefined, createdAt: new Date().toISOString(),
    });
    await audit(c.get('user')!.sub, 'user.create', sub, f.data.role);
    flash(c, 'success', `Created ${f.data.role} ${f.data.name}.`);
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    flash(c, 'danger', err.message);
  }
  return c.redirect('/admin/users');
});

adminRoutes.post('/admin/users/:id/role', requirePermission('users.manage'), async (c) => {
  const id = uuid.safeParse(c.req.param('id'));
  const f = await form(c, z.object({ role: z.enum(ROLES as [Role, ...Role[]]) }));
  if (!id.success || !f.ok || id.data === c.get('user')!.sub) return c.notFound();
  const target = await getProfile(id.data);
  if (!target) return c.notFound();
  await auth().setRole(target.email, target.role, f.data.role);
  await updateProfileFields(target.sub, { role: f.data.role });
  await audit(c.get('user')!.sub, 'user.role', target.sub, `${target.role}->${f.data.role}`);
  flash(c, 'success', `${target.name} is now ${f.data.role}. They must log in again.`);
  return c.redirect('/admin/users');
});

adminRoutes.post('/admin/users/:id/:action{enable|disable}', requirePermission('users.manage'), async (c) => {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success || id.data === c.get('user')!.sub) return c.notFound();
  const target = await getProfile(id.data);
  if (!target) return c.notFound();
  const enable = c.req.param('action') === 'enable';
  await auth().setEnabled(target.email, enable);
  await updateProfileFields(target.sub, { disabled: !enable });
  await audit(c.get('user')!.sub, enable ? 'user.enable' : 'user.disable', target.sub);
  flash(c, 'success', `${target.name} ${enable ? 'enabled' : 'disabled'}.`);
  return c.redirect('/admin/users');
});

adminRoutes.get('/admin/audit', requirePermission('audit.view'), async (c) => {
  const q = z.object({ day: z.iso.date() }).safeParse(c.req.query());
  const day = q.success ? q.data.day : new Date().toISOString().slice(0, 10);
  const rows = await auditForDay(day);
  return render(c, 'Audit log', (
    <>
      <PageHead title="Audit log" sub="Security-relevant events, kept for one year." />
      <form method="get" class="d-flex gap-2 mb-3 col-md-4">
        <input class="form-control" type="date" name="day" value={day} /><button class="btn btn-secondary">Show</button>
      </form>
      <div class="panel"><table class="table table-sm small">
        <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead>
        <tbody>{rows.map((r) => <tr><td>{formatLocal(r.at)}</td><td class="text-truncate trunc">{r.actor}</td><td>{r.action}</td><td class="text-truncate trunc">{r.target ?? ''}</td><td>{r.detail ?? ''}</td></tr>)}</tbody>
      </table>{rows.length ? null : <p class="muted mb-0">No events on this day.</p>}</div>
      <p class="small muted mt-2">UTC day. Entries expire automatically after the retention period (DynamoDB TTL).</p>
    </>
  ));
});

adminRoutes.get('/admin/monitoring', requirePermission('monitoring.test'), (c) =>
  render(c, 'Monitoring', (
    <>
      <PageHead title="Monitoring" sub="Trigger real alarms to collect evidence for the report." />
      <p>Metrics and alarms live in CloudWatch (dashboard <code>ClinicBooking</code>). Use these to produce evidence for the report:</p>
      <ul>
        <li><b>ServerErrors alarm</b>: press the button 5 times within 5 minutes. Each press raises a real unhandled error in the app.</li>
        <li><b>Forbidden403 alarm</b>: log in as a patient and open <code>/admin/users</code> 10 times within 5 minutes.</li>
        <li><b>LoginFailures alarm</b>: 20 wrong passwords within 5 minutes.</li>
      </ul>
      <form method="post" action="/admin/monitoring/simulate-error">
        <button class="btn btn-danger">Simulate server error</button>
      </form>
    </>
  )),
);

adminRoutes.post('/admin/monitoring/simulate-error', requirePermission('monitoring.test'), async (c) => {
  await audit(c.get('user')!.sub, 'monitoring.simulate_error');
  throw new Error('Simulated failure for alarm testing');
});

// ---------- privacy requests + account erasure ----------

adminRoutes.get('/admin/privacy', requirePermission('users.manage'), async (c) => {
  const reqs = await listDataSubjectRequests();
  const people = new Map<string, Awaited<ReturnType<typeof getProfile>>>();
  for (const r of reqs) if (!people.has(r.sub)) people.set(r.sub, await getProfile(r.sub));
  return render(c, 'Privacy requests', (
    <>
      <PageHead title="Privacy requests" sub="Patients' data export and account deletion requests." />
      <p class="muted small">Data export requests are fulfilled instantly by the patient's own download. Deletion requests wait here for an admin.</p>
      {reqs.length ? (
        <div class="panel"><table class="table table-sm align-middle">
          <thead><tr><th>Date</th><th>User</th><th>Type</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {reqs.map((r) => {
              const p = people.get(r.sub);
              return (
                <tr>
                  <td>{formatLocal(r.at)}</td>
                  <td>{p ? <>{p.name}<div class="small text-muted">{p.email} ({p.role})</div></> : <span class="text-muted">account erased</span>}</td>
                  <td>{r.kind === 'delete' ? 'Delete account' : 'Data export'}</td>
                  <td><span class={`status status-${r.status === 'open' ? 'pending' : 'confirmed'}`}>{r.status}</span>{r.completedAt ? <div class="small text-muted">{formatLocal(r.completedAt)}</div> : null}</td>
                  <td>{r.status === 'open' && r.kind === 'delete' && p ? <a class="btn btn-sm btn-danger" href={`/admin/users/${r.sub}/delete`}>Review and delete</a> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      ) : <p class="empty">No privacy requests.</p>}
    </>
  ));
});

async function deletable(c: any, id: string) {
  const me = c.get('user')!.sub;
  const target = await getProfile(id);
  if (!target) return { error: 'User not found.' as const };
  if (target.sub === me) return { error: 'You cannot delete your own account.' as const };
  if (target.role === 'admin' && (await listByRole('admin')).length <= 1) return { error: 'Cannot delete the last admin.' as const };
  return { target };
}

adminRoutes.get('/admin/users/:id/delete', requirePermission('users.manage'), async (c) => {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const d = await deletable(c, id.data);
  if ('error' in d) { flash(c, 'danger', d.error!); return c.redirect('/admin/users'); }
  const t = d.target!;
  return render(c, 'Delete account', (
    <div class="narrow">
      <PageHead title={`Delete ${t.name}?`} sub={`${t.email} (${t.role})`} />
      <div class="alert alert-danger">This permanently deletes the account and cannot be undone.</div>
      <ul>
        <li>The login is removed from Cognito.</li>
        <li>Profile and notifications are deleted.</li>
        {t.role === 'patient' ? <li>Appointments and medical records are deleted; future bookings are cancelled and the doctors are notified.</li> : null}
        {t.role === 'doctor' ? <li>Availability is deleted; future appointments are cancelled and the patients are notified. Records the doctor wrote stay in the patients' files.</li> : null}
        <li>The audit log keeps an entry that the deletion happened.</li>
      </ul>
      <form method="post" action={`/admin/users/${t.sub}/delete`} class="card card-body">
        <div class="form-check mb-3">
          <input class="form-check-input" type="checkbox" id="confirm" name="confirm" value="yes" required />
          <label class="form-check-label" for="confirm">I understand this permanently deletes {t.name}'s account.</label>
        </div>
        <div class="d-flex gap-2">
          <button class="btn btn-danger" type="submit">Delete permanently</button>
          <a class="btn btn-secondary" href="/admin/users">Cancel</a>
        </div>
      </form>
    </div>
  ));
});

adminRoutes.post('/admin/users/:id/delete', requirePermission('users.manage'), async (c) => {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const f = await form(c, z.object({ confirm: z.literal('yes') }));
  if (!f.ok) { flash(c, 'danger', 'Tick the confirmation box to delete.'); return c.redirect(`/admin/users/${id.data}/delete`); }
  const d = await deletable(c, id.data);
  if ('error' in d) { flash(c, 'danger', d.error!); return c.redirect('/admin/users'); }
  const t = d.target!;
  await auth().deleteUser(t.email);
  const result = await eraseUserData(t);
  for (const a of result.cancelledAppointments) {
    const other = t.role === 'patient' ? a.doctorId : a.patientId;
    await notify(other, 'Appointment cancelled', `The appointment on ${formatLocal(a.start)} was cancelled because the ${t.role}'s account was closed.`);
  }
  await audit(c.get('user')!.sub, 'user.erase', t.sub, `${t.role}; ${result.deletedItems} items; ${result.cancelledAppointments.length} appointments cancelled`);
  flash(c, 'success', `${t.name}'s account was deleted.`);
  return c.redirect('/admin/users');
});
