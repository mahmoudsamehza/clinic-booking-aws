import { createHmac, randomBytes, scryptSync, timingSafeEqual, randomUUID } from 'node:crypto';
import {
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
  SignUpCommand,
  AdminConfirmSignUpCommand,
  AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminUserGlobalSignOutCommand,
  AdminDeleteUserCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { config } from '../config';
import { ROLES, type Role } from './rbac';

export interface Identity { sub: string; email: string; role: Role }
export interface SignInResult extends Identity { token: string; expiresIn: number }

export class AuthError extends Error {
  constructor(public readonly code: 'invalid' | 'exists' | 'weak_password' | 'locked' | 'unknown', msg: string) {
    super(msg);
  }
}

export interface AuthProvider {
  signIn(email: string, password: string): Promise<SignInResult>;
  signUp(email: string, password: string, name: string): Promise<string>; // returns sub, role = patient
  createUser(email: string, password: string, name: string, role: Role): Promise<string>;
  setRole(email: string, from: Role, to: Role): Promise<void>;
  setEnabled(email: string, enabled: boolean): Promise<void>;
  deleteUser(email: string): Promise<void>;
  verify(token: string): Promise<Identity | null>;
}

function roleFromGroups(groups: unknown): Role | null {
  const list = Array.isArray(groups) ? groups.map(String) : [];
  // highest privilege wins if a user is (wrongly) in several groups
  for (const r of ['admin', 'doctor', 'patient'] as Role[]) if (list.includes(r)) return r;
  return null;
}

// ---------------- Cognito (used in AWS) ----------------

class CognitoProvider implements AuthProvider {
  private client = new CognitoIdentityProviderClient({ region: config.region });
  private verifier = CognitoJwtVerifier.create({
    userPoolId: config.userPoolId,
    tokenUse: 'id',
    clientId: config.userPoolClientId,
  });

  async signIn(email: string, password: string): Promise<SignInResult> {
    try {
      const r = await this.client.send(new InitiateAuthCommand({
        AuthFlow: 'USER_PASSWORD_AUTH',
        ClientId: config.userPoolClientId,
        AuthParameters: { USERNAME: email, PASSWORD: password },
      }));
      const token = r.AuthenticationResult?.IdToken;
      if (!token) throw new AuthError('invalid', 'Additional sign-in step required.');
      const id = await this.verify(token);
      if (!id) throw new AuthError('invalid', 'Your account has no role yet. Contact the clinic.');
      return { ...id, token, expiresIn: r.AuthenticationResult?.ExpiresIn ?? 3600 };
    } catch (err: any) {
      if (err instanceof AuthError) throw err;
      if (err?.name === 'NotAuthorizedException' && /attempts exceeded/i.test(err.message ?? '')) {
        throw new AuthError('locked', 'Too many failed attempts. Try again later.');
      }
      if (['NotAuthorizedException', 'UserNotFoundException', 'UserNotConfirmedException'].includes(err?.name)) {
        throw new AuthError('invalid', 'Wrong email or password.');
      }
      throw err;
    }
  }

  async signUp(email: string, password: string, name: string) {
    try {
      const r = await this.client.send(new SignUpCommand({
        ClientId: config.userPoolClientId,
        Username: email,
        Password: password,
        UserAttributes: [{ Name: 'email', Value: email }, { Name: 'name', Value: name }],
      }));
      // Demo project with synthetic users: confirm directly instead of emailing a code.
      await this.client.send(new AdminConfirmSignUpCommand({ UserPoolId: config.userPoolId, Username: email }));
      await this.client.send(new AdminAddUserToGroupCommand({ UserPoolId: config.userPoolId, Username: email, GroupName: 'patient' }));
      return r.UserSub!;
    } catch (err: any) {
      throw this.mapError(err);
    }
  }

  async createUser(email: string, password: string, name: string, role: Role) {
    try {
      const r = await this.client.send(new AdminCreateUserCommand({
        UserPoolId: config.userPoolId,
        Username: email,
        MessageAction: 'SUPPRESS',
        UserAttributes: [
          { Name: 'email', Value: email },
          { Name: 'email_verified', Value: 'true' },
          { Name: 'name', Value: name },
        ],
      }));
      await this.client.send(new AdminSetUserPasswordCommand({
        UserPoolId: config.userPoolId, Username: email, Password: password, Permanent: true,
      }));
      await this.client.send(new AdminAddUserToGroupCommand({ UserPoolId: config.userPoolId, Username: email, GroupName: role }));
      const sub = r.User?.Attributes?.find((a) => a.Name === 'sub')?.Value;
      if (!sub) throw new Error('Cognito did not return a sub');
      return sub;
    } catch (err: any) {
      throw this.mapError(err);
    }
  }

  async setRole(email: string, from: Role, to: Role) {
    await this.client.send(new AdminAddUserToGroupCommand({ UserPoolId: config.userPoolId, Username: email, GroupName: to }));
    if (from !== to) {
      await this.client.send(new AdminRemoveUserFromGroupCommand({ UserPoolId: config.userPoolId, Username: email, GroupName: from }));
    }
    // force re-login so the new role takes effect everywhere
    await this.client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: config.userPoolId, Username: email }));
  }

  async setEnabled(email: string, enabled: boolean) {
    const Cmd = enabled ? AdminEnableUserCommand : AdminDisableUserCommand;
    await this.client.send(new Cmd({ UserPoolId: config.userPoolId, Username: email }));
    if (!enabled) {
      await this.client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: config.userPoolId, Username: email }));
    }
  }

  async deleteUser(email: string) {
    try {
      await this.client.send(new AdminDeleteUserCommand({ UserPoolId: config.userPoolId, Username: email }));
    } catch (err: any) {
      if (err?.name !== 'UserNotFoundException') throw err; // already gone: fine
    }
  }

  async verify(token: string): Promise<Identity | null> {
    try {
      const p = await this.verifier.verify(token);
      const role = roleFromGroups(p['cognito:groups']);
      if (!role) return null;
      return { sub: p.sub, email: String(p.email ?? ''), role };
    } catch {
      return null;
    }
  }

  private mapError(err: any) {
    if (err?.name === 'UsernameExistsException') return new AuthError('exists', 'An account with this email already exists.');
    if (err?.name === 'InvalidPasswordException') return new AuthError('weak_password', err.message ?? 'Password too weak.');
    return err;
  }
}

// ---------------- Local (dev + tests only, never in Lambda) ----------------

interface LocalUser { sub: string; email: string; name: string; role: Role; hash: string; salt: string; enabled: boolean; fails: number; lockedUntil: number }

export class LocalProvider implements AuthProvider {
  private users = new Map<string, LocalUser>();
  private key = randomBytes(32);

  private hash(pw: string, salt: string) { return scryptSync(pw, salt, 32).toString('hex'); }

  private checkPolicy(pw: string) {
    if (pw.length < 10 || !/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw) || !/[^A-Za-z0-9]/.test(pw)) {
      throw new AuthError('weak_password', 'Password must be 10+ characters with upper, lower, number and symbol.');
    }
  }

  async signIn(email: string, password: string): Promise<SignInResult> {
    const u = this.users.get(email.toLowerCase());
    if (u && u.lockedUntil > Date.now()) throw new AuthError('locked', 'Too many failed attempts. Try again later.');
    if (!u || !u.enabled || !timingSafeEqual(Buffer.from(this.hash(password, u.salt)), Buffer.from(u.hash))) {
      if (u) { u.fails++; if (u.fails >= 5) { u.lockedUntil = Date.now() + 15 * 60000; u.fails = 0; } }
      throw new AuthError('invalid', 'Wrong email or password.');
    }
    u.fails = 0;
    const payload = Buffer.from(JSON.stringify({ sub: u.sub, email: u.email, role: u.role, exp: Date.now() + 3600_000 })).toString('base64url');
    const sig = createHmac('sha256', this.key).update(payload).digest('base64url');
    return { sub: u.sub, email: u.email, role: u.role, token: `${payload}.${sig}`, expiresIn: 3600 };
  }

  async signUp(email: string, password: string, name: string) {
    return this.createUser(email, password, name, 'patient');
  }

  async createUser(email: string, password: string, name: string, role: Role) {
    const key = email.toLowerCase();
    if (this.users.has(key)) throw new AuthError('exists', 'An account with this email already exists.');
    this.checkPolicy(password);
    const salt = randomBytes(16).toString('hex');
    // Mimic Cognito: subs are UUID-shaped but often not RFC 4122 (variant nibble 0-7),
    // so tests catch code that validates them too strictly.
    const u = randomUUID();
    const sub = u.slice(0, 19) + '01234567'[Math.floor(Math.random() * 8)] + u.slice(20);
    this.users.set(key, { sub, email: key, name, role, salt, hash: this.hash(password, salt), enabled: true, fails: 0, lockedUntil: 0 });
    return sub;
  }

  async setRole(email: string, _from: Role, to: Role) {
    const u = this.users.get(email.toLowerCase());
    if (u && ROLES.includes(to)) u.role = to;
  }

  async setEnabled(email: string, enabled: boolean) {
    const u = this.users.get(email.toLowerCase());
    if (u) u.enabled = enabled;
  }

  async deleteUser(email: string) {
    this.users.delete(email.toLowerCase());
  }

  async verify(token: string): Promise<Identity | null> {
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const good = createHmac('sha256', this.key).update(payload).digest('base64url');
    if (good.length !== sig.length || !timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (p.exp < Date.now()) return null;
    const u = this.users.get(p.email);
    if (!u || !u.enabled || u.role !== p.role) return null; // role change / disable = instant logout
    return { sub: p.sub, email: p.email, role: p.role };
  }
}

let provider: AuthProvider | undefined;
export function auth(): AuthProvider {
  provider ??= config.authMode === 'local' ? new LocalProvider() : new CognitoProvider();
  return provider;
}
export function setAuthProvider(p: AuthProvider) { provider = p; }
