import { Hono } from 'hono';
import { z } from 'zod';
import { auth, AuthError } from '../auth/provider';
import { listByRole, getProfile, putProfile, updateProfileFields, auditForDay, audit } from '../db/repo';
import { requirePermission, flash, type AppEnv } from '../middleware/security';
import { ROLES, type Role } from '../auth/rbac';
import { formatLocal } from '../lib/time';
import { Field } from '../views/layout';
import { render, form } from './render';

export const adminRoutes = new Hono<AppEnv>();
const uuid = z.uuid();

export async function adminDashboard(c: any) {
  const [p, d, a] = await Promise.all(ROLES.map((r) => listByRole(r)));
  const today = new Date().toISOString().slice(0, 10);
  const events = await auditForDay(today);
  const denied = events.filter((e) => e.action === 'access.denied').length;
  const failed = events.filter((e) => e.action === 'auth.login_failed').length;
  return render(c, 'Overview', (
    <>
      <h1 class="h3">Clinic overview</h1>
      <div class="row g-3 mb-4">
        {[['Patients', p.length], ['Doctors', d.length], ['Admins', a.length], ['Audit events today', events.length], ['Failed logins today', failed], ['Access denied today', denied]].map(([k, v]) => (
          <div class="col-6 col-md-4 col-lg-2"><div class="card text-center"><div class="card-body"><div class="h4 m-0">{v}</div><div class="small text-muted">{k}</div></div></div></div>
        ))}
      </div>
      <p>Admins manage accounts and monitoring. Medical records are not visible to admins.</p>
    </>
  ));
}

adminRoutes.get('/admin/users', requirePermission('users.manage'), async (c) => {
  const groups = await Promise.all(ROLES.map((r) => listByRole(r)));
  const me = c.get('user')!.sub;
  return render(c, 'Users', (
    <>
      <h1 class="h3">Users</h1>
      <div class="row g-4">
        <div class="col-lg-8">
          {ROLES.map((role, i) => (
            <>
              <h2 class="h5 text-capitalize mt-3">{role}s ({groups[i].length})</h2>
              <table class="table table-sm align-middle">
                <tbody>
                  {groups[i].map((u) => (
                    <tr class={u.disabled ? 'text-muted' : ''}>
                      <td>{u.name}<div class="small text-muted">{u.email}{u.specialty ? `, ${u.specialty}` : ''}</div></td>
                      <td>{u.disabled ? <span class="badge bg-secondary">disabled</span> : null}</td>
                      <td>{u.sub === me ? <span class="small text-muted">you</span> : (
                        <div class="d-flex gap-1">
                          <form method="post" action={`/admin/users/${u.sub}/role`} class="d-flex gap-1">
                            <select class="form-select form-select-sm" name="role">{ROLES.map((r) => <option value={r} selected={r === u.role}>{r}</option>)}</select>
                            <button class="btn btn-sm btn-outline-primary">Set</button>
                          </form>
                          <form method="post" action={`/admin/users/${u.sub}/${u.disabled ? 'enable' : 'disable'}`}>
                            <button class={`btn btn-sm ${u.disabled ? 'btn-outline-success' : 'btn-outline-danger'}`}>{u.disabled ? 'Enable' : 'Disable'}</button>
                          </form>
                        </div>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ))}
        </div>
        <div class="col-lg-4">
          <form method="post" action="/admin/users" class="card card-body">
            <h2 class="h6">Add staff account</h2>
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
      <h1 class="h3">Audit log</h1>
      <form method="get" class="d-flex gap-2 mb-3 col-md-4">
        <input class="form-control" type="date" name="day" value={day} /><button class="btn btn-secondary">Show</button>
      </form>
      <table class="table table-sm small">
        <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead>
        <tbody>{rows.map((r) => <tr><td>{formatLocal(r.at)}</td><td class="text-truncate trunc">{r.actor}</td><td>{r.action}</td><td class="text-truncate trunc">{r.target ?? ''}</td><td>{r.detail ?? ''}</td></tr>)}</tbody>
      </table>
      <p class="small text-muted">UTC day. Entries expire automatically after the retention period (DynamoDB TTL).</p>
    </>
  ));
});

adminRoutes.get('/admin/monitoring', requirePermission('monitoring.test'), (c) =>
  render(c, 'Monitoring', (
    <>
      <h1 class="h3">Monitoring and alert tests</h1>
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
