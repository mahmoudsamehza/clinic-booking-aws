import type { Context } from 'hono';
import type { Child } from 'hono/jsx';
import type { z } from 'zod';
import { Layout } from '../views/layout';
import { takeFlash, type AppEnv } from '../middleware/security';
import { listNotifications } from '../db/repo';

export async function render(c: Context<AppEnv>, title: string, body: Child, status: 200 | 400 | 404 | 409 = 200, opts: { bare?: boolean } = {}) {
  const user = c.get('user');
  const unread = user ? (await listNotifications(user.sub, 20)).filter((n) => !n.read).length : 0;
  return c.html(
    '<!doctype html>' + (<Layout title={title} user={user} path={c.req.path} flash={takeFlash(c)} unread={unread} bare={opts.bare}>{body}</Layout>),
    status,
  );
}

/** Parse a urlencoded form and validate with zod. Returns data or first error message. */
export async function form<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<{ ok: true; data: z.infer<T> } | { ok: false; error: string }> {
  const raw = await c.req.parseBody();
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, data: r.data };
  const issue = r.error.issues[0];
  return { ok: false, error: `${issue.path.join('.') || 'input'}: ${issue.message}` };
}
