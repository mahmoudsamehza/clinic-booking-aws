import type { Child } from 'hono/jsx';
import type { SessionUser } from '../middleware/security';
import { config } from '../config';
import { CSS_VERSION } from './theme';

export interface PageProps {
  title: string;
  user: SessionUser | null;
  path?: string;
  flash?: { type: string; message: string } | null;
  unread?: number;
  bare?: boolean; // auth pages: no page container chrome
  children?: Child;
}

const NAV: Record<string, [string, string][]> = {
  patient: [['/', 'My appointments'], ['/book', 'Book'], ['/records', 'Records'], ['/privacy', 'Privacy']],
  doctor: [['/', 'Schedule'], ['/availability', 'Hours'], ['/patients', 'Patients']],
  admin: [['/', 'Overview'], ['/admin/users', 'Users'], ['/admin/privacy', 'Privacy requests'], ['/admin/audit', 'Audit log'], ['/admin/monitoring', 'Monitoring']],
};

function Mark() {
  // a simple cross-in-square mark, drawn inline (no image request)
  return (
    <span class="brand-mark" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 16 16"><path d="M6 1h4v5h5v4h-5v5H6v-5H1V6h5z" fill="#fff" /></svg>
    </span>
  );
}

export function Layout({ title, user, path = '/', flash, unread, bare, children }: PageProps) {
  const links = user ? NAV[user.role] : [];
  const current = (href: string) => (href === '/' ? path === '/' : path.startsWith(href));
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} | Clinic Booking</title>
        <link rel="stylesheet" href={`/static/app.css?v=${CSS_VERSION}`} />
      </head>
      <body>
        <header class="site-header">
          <div class="container d-flex flex-wrap align-items-center gap-3 py-3">
            <a class="brand me-3" href="/"><Mark />Clinic Booking</a>
            {user ? (
              <>
                <nav class="site-nav me-auto" aria-label="Main">
                  {links.map(([href, label]) => <a href={href} aria-current={current(href) ? 'page' : undefined}>{label}</a>)}
                  <a href="/notifications" aria-current={current('/notifications') ? 'page' : undefined}>
                    Notifications{unread ? <span class="count">{unread}</span> : null}
                  </a>
                </nav>
                <span class="who"><b>{user.profile.name}</b> ({user.role})</span>
                <form method="post" action="/logout" class="d-inline">
                  <button class="btn btn-sm btn-ghost" type="submit">Log out</button>
                </form>
              </>
            ) : (
              <nav class="site-nav ms-auto" aria-label="Account">
                <a href="/login" aria-current={current('/login') ? 'page' : undefined}>Log in</a>
                <a href="/register" aria-current={current('/register') ? 'page' : undefined}>Create account</a>
              </nav>
            )}
          </div>
        </header>
        <div class="demo-strip">Student project demo. Use made-up data only, never real patient information.</div>
        <main class="container">
          {flash ? <div class={`alert alert-${flash.type} mt-4 mb-0`} role="alert">{flash.message}</div> : null}
          {bare ? children : <div class="pb-4">{children}</div>}
        </main>
        <footer class="site-foot container">SET 472 Cloud Computing team project, running on AWS Lambda, DynamoDB and Cognito in {config.region}.</footer>
      </body>
    </html>
  );
}

export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: Child }) {
  return (
    <div class="page-head">
      <div><h1 class="h3">{title}</h1>{sub ? <p>{sub}</p> : null}</div>
      {children ? <div class="d-flex gap-2">{children}</div> : null}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <span class={`status status-${status}`}>{status}</span>;
}

export function initials(name: string) {
  return name.replace(/^Dr\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
}

const tz = () => config.clinicTimeZone;
export function dateParts(iso: string) {
  const d = new Date(iso);
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: tz(), ...o }).format(d);
  return { day: f({ day: 'numeric' }), month: f({ month: 'short' }), weekday: f({ weekday: 'long' }), time: f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) };
}

/** Appointment shown as a clinic ticket: big day number on the left. */
export function Ticket({ start, end, title, who, status, past, children }: { start: string; end?: string; title: string; who?: Child; status: string; past?: boolean; children?: Child }) {
  const p = dateParts(start);
  const endTime = end ? dateParts(end).time : '';
  const cls = `ticket ${past || status === 'cancelled' || status === 'completed' ? 'is-past' : status === 'pending' ? 'is-pending' : ''}`;
  return (
    <article class={cls}>
      <div class="ticket-date"><span class="ticket-day">{p.day}</span><span class="ticket-month">{p.month}</span></div>
      <div class="ticket-body">
        <div class="ticket-time">{p.weekday}, {p.time}{endTime ? `–${endTime}` : ''}</div>
        <div>{title}</div>
        {who ? <div class="ticket-who">{who}</div> : null}
        <div class="mt-2"><StatusBadge status={status} /></div>
      </div>
      {children ? <div class="ticket-actions">{children}</div> : <div />}
    </article>
  );
}

export function Field(props: { label: string; name: string; type?: string; value?: string; required?: boolean; autocomplete?: string; maxlength?: number; min?: string; max?: string; placeholder?: string }) {
  const { label, name, type = 'text', ...rest } = props;
  return (
    <div class="mb-3">
      <label class="form-label" for={name}>{label}</label>
      <input class="form-control" id={name} name={name} type={type} {...rest} />
    </div>
  );
}
