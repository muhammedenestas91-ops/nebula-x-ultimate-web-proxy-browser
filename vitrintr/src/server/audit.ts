import { type DB, run } from './db.ts';

export interface Actor { id: string | null; role: string }

/** Hassas işlemler: zaman, yetkili, hedef, sonuç. Kişisel veri (e-posta, metin) detay alanına yazılmaz. */
export function audit(db: DB, nowIso: string, actor: Actor, action: string, target: { type?: string; id?: string }, result: 'ok' | 'denied' | 'error', detail?: Record<string, unknown>) {
  run(db, 'INSERT INTO audit_log (at, actor_id, actor_role, action, target_type, target_id, result, detail) VALUES (?,?,?,?,?,?,?,?)',
    nowIso, actor.id, actor.role, action, target.type ?? null, target.id ?? null, result, detail ? JSON.stringify(detail) : null);
}
