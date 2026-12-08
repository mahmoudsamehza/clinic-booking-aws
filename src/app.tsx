import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { csrf } from 'hono/csrf';
import { bodyLimit } from 'hono/body-limit';
import { headers, noStore, session, requireLogin, type AppEnv } from './middleware/security';
import { authRoutes } from './routes/auth';
import { patientRoutes, patientDashboard } from './routes/patient';
import { doctorRoutes, doctorDashboard } from './routes/doctor';
import { adminRoutes, adminDashboard } from './routes/admin';
import { render } from './routes/render';
import { PageHead } from './views/layout';
import { listNotifications, markNotificationsRead } from './db/repo';
import { formatLocal } from './lib/time';
import { metric, log } from './lib/metrics';
import { THEME_CSS, CSS_VERSION } from './views/theme';

let css: string | undefined;
function appCss() {
  if (!css) {
    const dir = process.env.STATIC_DIR ?? join(process.env.LAMBDA_TASK_ROOT ?? process.cwd(), 'static');
    const fontDir = process.env.FONT_DIR ?? dir;
    const font = (weight: number) => {
      const b64 = readFileSync(join(fontDir, `atkinson-hyperlegible-latin-${weight}-normal.woff2`)).toString('base64');
      return `@font-face{font-family:"Atkinson Hyperlegible";font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
    };
    css = font(400) + font(700) + readFileSync(join(dir, 'bootstrap.min.css'), 'utf8') + THEME_CSS;
  }
  return css;
}

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use('*', headers, noStore);
  app.use('*', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.text('Request too large', 413) }));
  // rejects cross-site form posts (Origin must match); cookies are also SameSite=Strict
  app.use('*', csrf());

  app.get('/health', (c) => c.json({ ok: true, time: new Date().toISOString() }));
  app.get('/static/app.css', (c) => {
    c.header('Cache-Control', 'public, max-age=31536000, immutable'); // URL carries ?v=<hash>
    return c.body(appCss(), 200, { 'Content-Type': 'text/css; charset=utf-8' });
  });

  app.use('*', session);

  app.route('/', authRoutes);

  app.get('/', requireLogin(), (c) => {
    const role = c.get('user')!.role;
    return role === 'patient' ? patientDashboard(c) : role === 'doctor' ? doctorDashboard(c) : adminDashboard(c);
  });

  app.get('/notifications', requireLogin(), async (c) => {
    const u = c.get('user')!;
    const notes = await listNotifications(u.sub, 50);
    await markNotificationsRead(u.sub, notes.filter((n) => !n.read).map((n) => n.id));
    return render(c, 'Notifications', (
      <>
        <PageHead title="Notifications" sub="Updates about your appointments and account." />
        {notes.length ? (
          <ul class="rows panel">
            {notes.map((n) => (
              <li><span>{n.read ? n.message : <b>{n.message}</b>}</span><span class="muted small">{formatLocal(n.createdAt)}</span></li>
            ))}
          </ul>
        ) : <p class="empty">Nothing here yet. You will see booking updates and reminders here.</p>}
      </>
    ));
  });

  app.route('/', patientRoutes);
  app.route('/', doctorRoutes);
  app.route('/', adminRoutes);

  app.notFound((c) => c.html(`<!doctype html><title>404</title><link rel="stylesheet" href="/static/app.css?v=${CSS_VERSION}"><div class="container py-5"><h1>404</h1><p>Page not found.</p><a href="/">Home</a></div>`, 404));

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse(); // e.g. CSRF 403, body too large
    metric('ServerErrors');
    log('error', 'unhandled', { path: c.req.path, error: err.message });
    return c.html(`<!doctype html><title>Error</title><link rel="stylesheet" href="/static/app.css?v=${CSS_VERSION}"><div class="container py-5"><h1>Something went wrong</h1><p>The error was logged.</p><a href="/">Home</a></div>`, 500);
  });

  return app;
}

export const app = createApp();
