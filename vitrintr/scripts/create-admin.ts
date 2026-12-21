// Tek seferlik güvenli ilk yönetici. Parola komut satırına veya koda yazılmaz; terminalden gizli okunur
// ya da ADMIN_PASSWORD_FILE ile verilir (CI/otomasyon). Zaten yönetici varsa --force olmadan çalışmaz.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { loadConfig, loadDotEnv } from '../src/server/config.ts';
import { openDb, migrate, get, run } from '../src/server/db.ts';
import { hashPassword, passwordProblem } from '../src/server/auth.ts';

const args = new Map(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=') || 'true']; }));
const email = String(args.get('email') ?? '').trim().toLowerCase();
const name = String(args.get('name') ?? 'Yönetici');
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error('Kullanım: npm run admin:create -- --email=ad@alanadi.com [--name="Ad Soyad"]'); process.exit(2); }

async function readSecret(prompt: string): Promise<string> {
  if (process.env.ADMIN_PASSWORD_FILE) return readFileSync(process.env.ADMIN_PASSWORD_FILE, 'utf8').trim();
  if (!process.stdin.isTTY) { console.error('Parola için etkileşimli terminal veya ADMIN_PASSWORD_FILE gerekli.'); process.exit(2); }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  (rl as any)._writeToOutput = (s: string) => { if (s.includes(prompt)) process.stdout.write(s); };
  const pw = await new Promise<string>((res) => rl.question(prompt, res));
  rl.close(); process.stdout.write('\n');
  return pw;
}

loadDotEnv();
const cfg = loadConfig();
const db = openDb(cfg.databasePath);
migrate(db);
if (get(db, "SELECT 1 FROM users WHERE role = 'admin'") && args.get('force') !== 'true') {
  console.error('Zaten bir yönetici var. Ek yöneticiyi panelden rol atayarak verin (veya bilinçli olarak --force kullanın).'); process.exit(1);
}
const pw = await readSecret('Yeni yönetici parolası (en az 10 karakter): ');
const prob = passwordProblem(pw, email);
if (prob) { console.error(`Parola reddedildi: ${prob}`); process.exit(1); }
const now = new Date().toISOString();
const existing = get<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', email);
if (existing) run(db, "UPDATE users SET role = 'admin', status = 'active', password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?", await hashPassword(pw), now, now, existing.id);
else run(db, "INSERT INTO users (id, email, email_verified_at, password_hash, display_name, role, created_at, updated_at) VALUES (?,?,?,?,?, 'admin', ?, ?)", randomUUID(), email, now, await hashPassword(pw), name, now, now);
run(db, "INSERT INTO audit_log (at, actor_id, actor_role, action, target_type, target_id, result) VALUES (?, NULL, 'cli', 'admin.create', 'user', ?, 'ok')", now, email.replace(/(.).*(@.*)/, '$1***$2'));
console.log(`Yönetici hazır: ${email}. İlk girişte panel, çok faktörlü doğrulamayı (TOTP) kurmanızı isteyecek${cfg.requireStaffMfa ? '' : ' (bu ortamda REQUIRE_STAFF_MFA kapalı)'}.`);
db.close();
