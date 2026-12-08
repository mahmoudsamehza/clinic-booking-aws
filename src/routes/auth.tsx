import { Hono } from 'hono';
import { z } from 'zod';
import { auth, AuthError } from '../auth/provider';
import { putProfile, audit } from '../db/repo';
import { config } from '../config';
import { setSession, clearSession, flash, type AppEnv } from '../middleware/security';
import { metric } from '../lib/metrics';
import { subscribeEmail } from '../lib/notify';
import { Field, PageHead } from '../views/layout';
import { render, form } from './render';

export const authRoutes = new Hono<AppEnv>();

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const password = z.string().min(10).max(128);

function AuthSide() {
  return (
    <aside class="auth-side">
      <div>
        <h1>See a doctor without the phone queue.</h1>
        <p class="mt-3">Pick a doctor, choose a free time, and get a confirmation and a reminder the day before.</p>
      </div>
      <ul>
        <li>Live free slots, no double bookings</li>
        <li>Your records, visible only to you and your doctors</li>
        <li>Download or delete your data any time</li>
      </ul>
    </aside>
  );
}

function LoginForm({ email = '', error }: { email?: string; error?: string }) {
  return (
    <div class="auth">
      <AuthSide />
      <div class="auth-form">
        <h2 class="h3 mb-1">Log in</h2>
        <p class="muted mb-4">Patients, doctors and clinic staff all log in here.</p>
        {error ? <div class="alert alert-danger">{error}</div> : null}
        <form method="post" action="/login">
          <Field label="Email" name="email" type="email" value={email} required autocomplete="username" />
          <Field label="Password" name="password" type="password" required autocomplete="current-password" />
          <button class="btn btn-primary w-100 mt-2" type="submit">Log in</button>
        </form>
        <p class="mt-4 mb-0">New patient? <a href="/register">Create an account</a></p>
      </div>
    </div>
  );
}

authRoutes.get('/login', (c) => (c.get('user') ? c.redirect('/') : render(c, 'Log in', <LoginForm />, 200, { bare: true })));

authRoutes.post('/login', async (c) => {
  const f = await form(c, z.object({ email, password: z.string().min(1).max(128) }));
  if (!f.ok) return render(c, 'Log in', <LoginForm error="Enter your email and password." />, 400, { bare: true });
  try {
    const r = await auth().signIn(f.data.email, f.data.password);
    setSession(c, r.token, r.expiresIn);
    await audit(r.sub, 'auth.login');
    return c.redirect('/');
  } catch (err) {
    if (!(err instanceof AuthError)) throw err;
    metric('LoginFailures');
    await audit('anonymous', 'auth.login_failed', undefined, err.code);
    return render(c, 'Log in', <LoginForm email={f.data.email} error={err.message} />, 400, { bare: true });
  }
});

authRoutes.post('/logout', async (c) => {
  const u = c.get('user');
  if (u) await audit(u.sub, 'auth.logout');
  clearSession(c);
  return c.redirect('/login');
});

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email,
  phone: z.string().trim().regex(/^\+?[0-9 ]{7,20}$/, 'Phone must be digits').optional().or(z.literal('')),
  password,
  confirm: z.string(),
  consent: z.literal('yes', { message: 'You must accept the privacy notice' }),
  emailOptIn: z.literal('yes').optional(),
}).refine((d) => d.password === d.confirm, { message: 'Passwords do not match', path: ['confirm'] });

function RegisterForm({ error }: { error?: string }) {
  return (
    <div class="auth">
      <AuthSide />
      <div class="auth-form">
        <h2 class="h3 mb-1">Create a patient account</h2>
        <p class="muted mb-4">Takes a minute. Doctors and staff get accounts from the clinic.</p>
        {error ? <div class="alert alert-danger">{error}</div> : null}
        <form method="post" action="/register">
          <Field label="Full name" name="name" required maxlength={80} autocomplete="name" />
          <Field label="Email" name="email" type="email" required autocomplete="email" />
          <Field label="Phone (optional)" name="phone" autocomplete="tel" maxlength={20} />
          <Field label="Password" name="password" type="password" required autocomplete="new-password" placeholder="10+ characters, upper, lower, number, symbol" />
          <Field label="Confirm password" name="confirm" type="password" required autocomplete="new-password" />
          <div class="form-check mb-2">
            <input class="form-check-input" type="checkbox" id="consent" name="consent" value="yes" required />
            <label class="form-check-label" for="consent">
              I agree that the clinic processes my health data to manage my appointments, as described in the <a href="/privacy-notice">privacy notice</a>.
              <span class="d-block mt-1" lang="ar" dir="rtl">أوافق على معالجة بياناتي الصحية لإدارة مواعيدي وفقاً لإشعار الخصوصية.</span>
            </label>
          </div>
          <div class="form-check mb-3">
            <input class="form-check-input" type="checkbox" id="emailOptIn" name="emailOptIn" value="yes" />
            <label class="form-check-label" for="emailOptIn">Email me booking updates and reminders (AWS sends a confirmation email first)</label>
          </div>
          <button class="btn btn-primary w-100" type="submit">Create account</button>
        </form>
        <p class="mt-4 mb-0">Already registered? <a href="/login">Log in</a></p>
      </div>
    </div>
  );
}

authRoutes.get('/register', (c) => render(c, 'Register', <RegisterForm />, 200, { bare: true }));

authRoutes.post('/register', async (c) => {
  const f = await form(c, registerSchema);
  if (!f.ok) return render(c, 'Register', <RegisterForm error={f.error} />, 400, { bare: true });
  const d = f.data;
  try {
    const sub = await auth().signUp(d.email, d.password, d.name);
    const ts = new Date().toISOString();
    await putProfile({
      sub, email: d.email, name: d.name, role: 'patient', phone: d.phone || undefined,
      emailOptIn: d.emailOptIn === 'yes', consentVersion: config.consentVersion, consentAt: ts, createdAt: ts,
    });
    await audit(sub, 'auth.register', undefined, `consent ${config.consentVersion}`);
    if (d.emailOptIn === 'yes') await subscribeEmail(sub, d.email).catch(() => false);
    flash(c, 'success', 'Account created. Please log in.');
    return c.redirect('/login');
  } catch (err) {
    if (err instanceof AuthError) return render(c, 'Register', <RegisterForm error={err.message} />, 400, { bare: true });
    throw err;
  }
});

authRoutes.get('/privacy-notice', (c) =>
  render(c, 'Privacy notice', (
    <article class="panel mt-4 narrow">
      <h1 class="h3">Privacy notice</h1>
      <p>This is a university demo system. It must only contain synthetic (made-up) data.</p>
      <ul>
        <li><b>What we keep:</b> your name, email, optional phone, appointments, and records written by your doctor.</li>
        <li><b>Why:</b> to book and manage appointments (your consent is recorded with a version and date).</li>
        <li><b>Who can see it:</b> you, and doctors you have booked with. Administrators manage accounts but cannot read medical records.</li>
        <li><b>Where:</b> AWS eu-north-1 (Stockholm), encrypted at rest and over HTTPS. Data leaves Egypt, which Egypt's Personal Data Protection Law (No. 151 of 2020) regulates; a real deployment would need the required licence/permit.</li>
        <li><b>Your rights:</b> download your data or request deletion from the Privacy page.</li>
        <li><b>Retention:</b> notifications 90 days, audit logs 1 year, then deleted automatically.</li>
      </ul>
      <p class="text-muted small">This notice describes design choices for a student project and is not a legal compliance certification.</p>
    </article>
  )),
);
