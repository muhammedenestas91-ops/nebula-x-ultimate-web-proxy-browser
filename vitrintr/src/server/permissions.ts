import type { Role } from '../shared/types.ts';
export const PERMISSIONS = ['admin.view', 'content.edit', 'content.publish', 'review.moderate', 'ticket.manage', 'user.manage', 'catalog.transfer', 'audit.view', 'site.edit'] as const;
export type Permission = (typeof PERMISSIONS)[number];
/** Listede olmayan her şey yasaktır. */
const GRANTS: Record<Role, readonly Permission[]> = {
  member: [], editor: ['admin.view', 'content.edit', 'content.publish', 'ticket.manage'], moderator: ['admin.view', 'review.moderate', 'ticket.manage'], admin: PERMISSIONS,
};
export const can = (role: Role | undefined, p: Permission) => Boolean(role && GRANTS[role]?.includes(p));
export const isStaff = (role: Role | undefined) => can(role, 'admin.view');
