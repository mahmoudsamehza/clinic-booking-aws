import type { Child } from 'hono/jsx';
import type { SessionUser } from '../middleware/security';

export interface PageProps {
  title: string;
  user: SessionUser | null;
  flash?: { type: string; message: string } | null;
  unread?: number;
  children?: Child;
}

function NavLinks({ user, unread }: { user: SessionUser; unread?: number }) {
  const links: [string, string][] =
    user.role === 'patient'
      ? [['/', 'Dashboard'], ['/book', 'Book'], ['/records', 'My records'], ['/privacy', 'Privacy']]
      : user.role === 'doctor'
        ? [['/', 'Schedule'], ['/availability', 'Availability'], ['/patients', 'Patients']]
        : [['/', 'Overview'], ['/admin/users', 'Users'], ['/admin/privacy', 'Privacy requests'], ['/admin/audit', 'Audit log'], ['/admin/monitoring', 'Monitoring']];
  return (
    <>
      {links.map(([href, label]) => (
        <li class="nav-item"><a class="nav-link" href={href}>{label}</a></li>
      ))}
      <li class="nav-item">
        <a class="nav-link" href="/notifications">
          Notifications{unread ? <span class="badge bg-danger ms-1">{unread}</span> : null}
        </a>
      </li>
    </>
  );
}

export function Layout({ title, user, flash, unread, children }: PageProps) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} | Clinic Booking</title>
        <link rel="stylesheet" href="/static/app.css" />
      </head>
      <body>
        <nav class="navbar navbar-expand navbar-dark bg-primary mb-4">
          <div class="container">
            <a class="navbar-brand" href="/">Clinic Booking</a>
            {user ? (
              <>
                <ul class="navbar-nav me-auto flex-wrap"><NavLinks user={user} unread={unread} /></ul>
                <span class="navbar-text me-3 small">{user.profile.name} ({user.role})</span>
                <form method="post" action="/logout" class="d-inline">
                  <button class="btn btn-sm btn-light" type="submit">Log out</button>
                </form>
              </>
            ) : (
              <ul class="navbar-nav ms-auto">
                <li class="nav-item"><a class="nav-link" href="/login">Log in</a></li>
                <li class="nav-item"><a class="nav-link" href="/register">Register</a></li>
              </ul>
            )}
          </div>
        </nav>
        <main class="container">
          <div class="alert alert-warning py-1 small">Student project demo. Synthetic data only, do not enter real patient information.</div>
          {flash ? <div class={`alert alert-${flash.type}`} role="alert">{flash.message}</div> : null}
          {children}
        </main>
        <footer class="container text-muted small py-4">SET 472 Cloud Computing team project, hosted on AWS Lambda + DynamoDB.</footer>
      </body>
    </html>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const color = { pending: 'warning', confirmed: 'success', cancelled: 'secondary', completed: 'info' }[status] ?? 'light';
  return <span class={`badge bg-${color}`}>{status}</span>;
}

export function Field(props: { label: string; name: string; type?: string; value?: string; required?: boolean; autocomplete?: string; maxlength?: number; min?: string; max?: string }) {
  const { label, name, type = 'text', ...rest } = props;
  return (
    <div class="mb-3">
      <label class="form-label" for={name}>{label}</label>
      <input class="form-control" id={name} name={name} type={type} {...rest} />
    </div>
  );
}
