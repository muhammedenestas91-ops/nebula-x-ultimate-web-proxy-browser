// Kimlik doğrulama: parola özeti Node'un yerleşik scrypt'i ile, oturumlar sunucuda (SQLite),
// çerez HttpOnly + SameSite=Lax (+ Secure, __Host- öneki üretimde). TOTP için bakımı süren "otpauth" kütüphanesi.
import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import * as OTPAuth from 'otpauth';
import { type DB, get, run, all } from './db.ts';
import type { Role } from '../shared/permissions.ts';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw.normalize('NFKC'), salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, N, r, p, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(keyB64, 'base64url');
  const key = await scrypt(pw.normalize('NFKC'), Buffer.from(saltB64, 'base64url'), expected.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(key, expected);
}

/** Zamanlama farkıyla kullanıcı varlığını sızdırmamak için sahte doğrulama. */
let dummyHash: Promise<string> | null = null;
export async function burnPasswordCheck(pw: string): Promise<void> {
  dummyHash ??= hashPassword('dummy-password-for-timing');
  await verifyPassword(pw, await dummyHash);
}

export function passwordProblem(pw: string, email: string): string | null {
  if (typeof pw !== 'string' || pw.length < 10) return 'password_too_short';
  if (pw.length > 200) return 'password_too_long';
  if (email && pw.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length >= 4) return 'password_contains_email';
  const common = ['1234567890', 'password12', 'qwertyuiop', 'admin12345', 'sifre12345', 'parola1234'];
  if (common.includes(pw.toLowerCase())) return 'password_too_common';
  return null;
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const newId = () => randomUUID();
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export interface SessionUser {
  id: string; email: string; displayName: string; role: Exclude<Role, 'guest'>; emailVerified: boolean;
  mfaEnabled: boolean; mfaPassed: boolean; csrf: string; sessionHash: string; historyEnabled: boolean;
}

export function createSession(db: DB, userId: string, nowIso: string, ttlDays: number, mfaPassed: boolean): { token: string; csrf: string } {
  const token = randomToken();
  const csrf = randomToken(24);
  const exp = new Date(new Date(nowIso).getTime() + ttlDays * 86400000).toISOString();
  run(db, 'INSERT INTO sessions (id_hash, user_id, csrf_token, mfa_passed, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?,?,?)',
    sha256(token), userId, csrf, mfaPassed ? 1 : 0, nowIso, nowIso, exp);
  return { token, csrf };
}

export function readSession(db: DB, token: string | undefined, nowIso: string): SessionUser | null {
  if (!token || token.length > 100) return null;
  const h = sha256(token);
  const r = get<any>(db, `SELECT s.id_hash, s.csrf_token, s.mfa_passed, s.expires_at, s.revoked_at, s.last_seen_at,
      u.id, u.email, u.display_name, u.role, u.status, u.email_verified_at, u.mfa_enabled, u.history_enabled
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`, h);
  if (!r || r.revoked_at || r.expires_at <= nowIso || r.status !== 'active') return null;
  // Son görülme zamanını seyrek güncelle (yazma yükünü azaltır)
  if (new Date(nowIso).getTime() - new Date(r.last_seen_at).getTime() > 5 * 60000) run(db, 'UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?', nowIso, h);
  return {
    id: r.id, email: r.email, displayName: r.display_name, role: r.role, emailVerified: !!r.email_verified_at,
    mfaEnabled: !!r.mfa_enabled, mfaPassed: !!r.mfa_passed, csrf: r.csrf_token, sessionHash: h, historyEnabled: !!r.history_enabled,
  };
}

export function revokeSession(db: DB, sessionHash: string, nowIso: string) {
  run(db, 'UPDATE sessions SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL', nowIso, sessionHash);
}

export function revokeAllSessions(db: DB, userId: string, nowIso: string, exceptHash?: string) {
  run(db, 'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id_hash <> ?', nowIso, userId, exceptHash ?? '');
}

export function listSessions(db: DB, userId: string, nowIso: string) {
  return all<{ id_hash: string; created_at: string; last_seen_at: string }>(db,
    'SELECT id_hash, created_at, last_seen_at FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_seen_at DESC', userId, nowIso)
    .map((s) => ({ id: s.id_hash.slice(0, 16), createdAt: s.created_at, lastSeenAt: s.last_seen_at }));
}

export function issueEmailToken(db: DB, userId: string, purpose: 'verify_email' | 'password_reset', nowIso: string, ttlMinutes: number): string {
  const token = randomToken();
  run(db, 'INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at, created_at) VALUES (?,?,?,?,?)',
    sha256(token), userId, purpose, new Date(new Date(nowIso).getTime() + ttlMinutes * 60000).toISOString(), nowIso);
  return token;
}

export function consumeEmailToken(db: DB, token: string, purpose: 'verify_email' | 'password_reset', nowIso: string): string | null {
  const r = get<{ user_id: string; expires_at: string; used_at: string | null }>(db, 'SELECT user_id, expires_at, used_at FROM email_tokens WHERE token_hash = ? AND purpose = ?', sha256(String(token)), purpose);
  if (!r || r.used_at || r.expires_at <= nowIso) return null;
  run(db, 'UPDATE email_tokens SET used_at = ? WHERE token_hash = ?', nowIso, sha256(String(token)));
  return r.user_id;
}

// ---- TOTP (RFC 6238) ----
export function newTotpSecret(): string {
  return new OTPAuth.Secret({ size: 20 }).base32;
}
export function totpUri(secret: string, email: string, issuer = 'VitrinTR'): string {
  return new OTPAuth.TOTP({ issuer, label: email, secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' }).toString();
}
export function verifyTotp(secret: string, code: string, nowMs: number): boolean {
  if (!/^\d{6}$/.test(String(code))) return false;
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' });
  return totp.validate({ token: String(code), timestamp: nowMs, window: 1 }) !== null;
}
export function totpNow(secret: string, nowMs: number): string {
  return new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' }).generate({ timestamp: nowMs });
}
