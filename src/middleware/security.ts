import type { Context, MiddlewareHandler } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { config } from '../config';
import { auth } from '../auth/provider';
import { can, type Permission, type Role } from '../auth/rbac';
import { getProfile, audit, type Profile } from '../db/repo';
import { metric } from '../lib/metrics';
import { CSS_VERSION } from '../views/theme';

export interface SessionUser { sub: string; email: string; role: Role; profile: Profile }
export type AppEnv = { Variables: { user: SessionUser | null } };

export const SESSION_COOKIE = 'clinic_session';
const FLASH_COOKIE = 'clinic_flash';

export const headers = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'"],
    imgSrc: ["'self'", 'data:'],
    fontSrc: ["'self'", 'data:'],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
    objectSrc: ["'none'"],
  },
  strictTransportSecurity: 'max-age=31536000; includeSubDomains',
  referrerPolicy: 'no-referrer',
  xFrameOptions: 'DENY',
  permissionsPolicy: { camera: [], microphone: [], geolocation: [] },
});

export const noStore: MiddlewareHandler = async (c, next) => {
  await next();
  if (!c.req.path.startsWith('/static/')) c.header('Cache-Control', 'no-store');
};

export function setSession(c: Context, token: string, maxAge: number) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true, secure: config.secureCookies, sameSite: 'Strict', path: '/', maxAge,
  });
}

export function clearSession(c: Context) {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: config.secureCookies });
}

/** Loads the signed-in user (if any). Profile is re-read every request so that
 * disabling a user or changing their role takes effect immediately. */
export const session: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('user', null);
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const id = await auth().verify(token);
    if (id) {
      const profile = await getProfile(id.sub);
      if (profile && !profile.disabled && profile.role === id.role) {
        c.set('user', { ...id, profile });
      }
    }
    if (!c.get('user')) clearSession(c);
  }
  await next();
};

export function requireLogin(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!c.get('user')) return c.redirect('/login');
    await next();
  };
}

export function requirePermission(perm: Permission): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) return c.redirect('/login');
    if (!can(user.role, perm)) return forbidden(c, perm);
    await next();
  };
}

export async function forbidden(c: Context<AppEnv>, what: string) {
  const user = c.get('user');
  metric('Forbidden403');
  await audit(user?.sub ?? 'anonymous', 'access.denied', c.req.path, what);
  return c.html(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>403</title>` +
      `<link rel="stylesheet" href="/static/app.css?v=${CSS_VERSION}"></head><body class="container py-5">` +
      '<h1>403 - Not allowed</h1><p>You do not have permission to do that.</p><a href="/">Back</a></body></html>',
    403,
  );
}

// ---- one-shot flash messages ----
export function flash(c: Context, type: 'success' | 'danger' | 'info', message: string) {
  setCookie(c, FLASH_COOKIE, encodeURIComponent(JSON.stringify({ type, message })), {
    httpOnly: true, secure: config.secureCookies, sameSite: 'Strict', path: '/', maxAge: 30,
  });
}

export function takeFlash(c: Context): { type: string; message: string } | null {
  const v = getCookie(c, FLASH_COOKIE);
  if (!v) return null;
  deleteCookie(c, FLASH_COOKIE, { path: '/', secure: config.secureCookies });
  try { return JSON.parse(decodeURIComponent(v)); } catch { return null; }
}
