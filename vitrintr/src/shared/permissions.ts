// Yetki tablosu. Varsayılan: kapalı. Sunucu her işlemde bunu kontrol eder; istemci yalnızca menü gizler.

export const ROLES = ['guest', 'member', 'editor', 'moderator', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  'catalog.read': ['guest', 'member', 'editor', 'moderator', 'admin'],
  'deal.feedback': ['guest', 'member', 'editor', 'moderator', 'admin'],
  'submission.create': ['guest', 'member', 'editor', 'moderator', 'admin'],
  'favorites.own': ['member', 'editor', 'moderator', 'admin'],
  'review.write_own': ['member', 'editor', 'moderator', 'admin'],
  'admin.access': ['editor', 'moderator', 'admin'],
  'store.edit': ['editor', 'admin'],
  'store.publish': ['editor', 'admin'],
  'fact.verify': ['editor', 'admin'],
  'category.edit': ['editor', 'admin'],
  'deal.edit': ['editor', 'admin'],
  'deal.publish': ['editor', 'admin'],
  'review.moderate': ['moderator', 'admin'],
  'submission.handle': ['editor', 'moderator', 'admin'],
  'catalog.import': ['admin'],
  'catalog.export': ['editor', 'admin'],
  'user.manage': ['admin'],
  'audit.read': ['admin'],
  'settings.edit': ['admin'],
  'analytics.read': ['editor', 'moderator', 'admin'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | null | undefined, perm: Permission): boolean {
  const r: Role = role ?? 'guest';
  return (PERMISSIONS[perm] as readonly Role[]).includes(r);
}

/** Yönetici ve editör/moderatör hesaplarında çok faktörlü doğrulama zorunludur (üretimde). */
export function requiresMfa(role: Role): boolean {
  return role === 'admin' || role === 'editor' || role === 'moderator';
}
