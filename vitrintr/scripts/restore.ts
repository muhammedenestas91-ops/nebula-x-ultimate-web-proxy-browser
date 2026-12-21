// Kullanım: npm run restore -- yedek.vtbk var/geri-yuklenen.sqlite   (var olan dosyanın üzerine yazmaz)
import path from 'node:path';
import { restore } from '../src/server/backup.ts';
const [file, target] = process.argv.slice(2);
if (!file || !target) { console.error('Kullanım: npm run restore -- <yedek.vtbk> <yeni.sqlite>'); process.exit(1); }
console.log(`Geri yüklendi: ${target} (${restore(path.resolve(file), path.resolve(target), process.env.BACKUP_KEY || '')} mağaza)`);
