import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { twoFactor } from 'better-auth/plugins/two-factor';
import { APIError } from 'better-auth/api';
import type { DatabaseSync } from 'node:sqlite';
import type { Config } from './config.ts';
import { mailEnabled } from './config.ts';
import type { SendMail } from './mail.ts';
import type { Role } from '../shared/types.ts';

export interface SessionUser { id: string; name: string; email: string; role: Role; twoFactorEnabled: boolean; suspended: boolean }

function options(c: Config, database: DatabaseSync, send: SendMail) {
  return {
    appName: 'VitrinTR', baseURL: c.baseUrl, basePath: '/api/auth', secret: c.secret, database, telemetry: { enabled: false },
    trustedOrigins: [c.baseUrl],
    emailAndPassword: {
      enabled: true, disableSignUp: !mailEnabled(c), requireEmailVerification: true, minPasswordLength: 10, maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true, resetPasswordTokenExpiresIn: 3600,
      sendResetPassword: async ({ user, url }: { user: { email: string }; url: string }) =>
        send({ to: user.email, subject: 'VitrinTR parola yenileme', text: `Parolanızı yenilemek için (1 saat geçerli):\n${url}\n\nBu isteği siz yapmadıysanız iletiyi yok sayın.` }),
    },
    emailVerification: {
      sendOnSignUp: true, sendOnSignIn: true, autoSignInAfterVerification: true, expiresIn: 86_400,
      sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) =>
        send({ to: user.email, subject: 'VitrinTR e-posta doğrulama', text: `Hesabınızı doğrulamak için (24 saat geçerli):\n${url}` }),
    },
    user: {
      additionalFields: {
        role: { type: 'string' as const, required: true, defaultValue: 'member', input: false },
        suspended: { type: 'boolean' as const, required: true, defaultValue: false, input: false },
      },
      deleteUser: { enabled: true },
    },
    session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24, freshAge: 60 * 60 * 24 },
    databaseHooks: {
      session: { create: { before: async (s: { userId: string }) => {
        const u = database.prepare('SELECT suspended FROM "user" WHERE id = ?').get(s.userId) as { suspended: number } | undefined;
        if (u?.suspended) throw new APIError('FORBIDDEN', { code: 'ACCOUNT_SUSPENDED', message: 'Hesap askıya alınmış.' });
      } } },
    },
    rateLimit: { enabled: c.rateLimits, window: 60, max: 60, customRules: {
      '/sign-in/email': { window: 300, max: 10 }, '/sign-up/email': { window: 3600, max: 10 },
      '/request-password-reset': { window: 3600, max: 5 }, '/two-factor/*': { window: 300, max: 10 }, '/send-verification-email': { window: 3600, max: 5 } } },
    advanced: {
      useSecureCookies: c.baseUrl.startsWith('https://'), cookiePrefix: 'vitrintr',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' as const, path: '/' },
      ipAddress: { ipAddressHeaders: ['x-vitrintr-ip'] }, // Yalnızca app.ts tarafından, istemciden geleni ezerek yazılır.
    },
    plugins: [twoFactor({ issuer: 'VitrinTR' })],
  };
}

export function makeAuth(c: Config, database: DatabaseSync, send: SendMail) {
  const auth = betterAuth(options(c, database, send));
  return {
    handler: (r: Request) => auth.handler(r),
    async migrate() { await (await getMigrations(options(c, database, send))).runMigrations(); },
    async user(headers: Headers): Promise<SessionUser | null> {
      const s = await auth.api.getSession({ headers });
      const u = s?.user as unknown as SessionUser | undefined;
      return u && !u.suspended ? { id: u.id, name: u.name, email: u.email, role: u.role, twoFactorEnabled: Boolean(u.twoFactorEnabled), suspended: false } : null;
    },
    async hash(password: string) { return (await auth.$context).password.hash(password); },
  };
}
export type Auth = ReturnType<typeof makeAuth>;
