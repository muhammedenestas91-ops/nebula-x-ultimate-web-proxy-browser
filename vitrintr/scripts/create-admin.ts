// Tek seferlik ilk yönetici kurulumu. Sistemde yönetici varsa çalışmaz.
// Kullanım: npm run admin:create -- eposta@alan.com "Ad Soyad"
import { randomBytes, randomUUID } from 'node:crypto';
import { loadConfig } from '../src/server/config.ts';
import { createUser } from '../src/server/demo.ts';
import { openDb } from './lib.ts';
const [email, name] = process.argv.slice(2);
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !name) { console.error('Kullanım: npm run admin:create -- eposta@alan.com "Ad Soyad"'); process.exit(1); }
const { db, auth, close } = await openDb(loadConfig());
if (db.get(`SELECT 1 FROM "user" WHERE role = 'admin'`)) { console.error('Zaten bir yönetici var. Yeni yetkiyi /yonetim/uyeler sayfasından verin.'); process.exit(1); }
if (db.get('SELECT 1 FROM "user" WHERE email = ?', email.toLowerCase())) { console.error('Bu e-posta kayıtlı. Farklı bir adres kullanın.'); process.exit(1); }
const password = randomBytes(15).toString('base64url');
await createUser(db, auth, { id: randomUUID(), name, email, role: 'admin', password }, Date.now());
console.log(`Yönetici oluşturuldu: ${email}\nGeçici parola (yalnızca bir kez gösterilir): ${password}\nGiriş yapıp Profil sayfasından iki adımlı doğrulamayı açın; yönetim sayfaları ondan sonra açılır.`);
close();
