import { sql } from '@readtraining/db'
import { adminPermissions, can } from '@readtraining/permissions'
import type { Actor, AdminAction, AdminAccess } from '@readtraining/permissions'

import type { db as Db } from './db.mjs'

type Reader = Pick<typeof Db, 'execute'> // the database or a transaction

/**
 * The exception to "nobody decides on their own request" for a course or a change to one, and (decided 10 Dec 2026, the same rule) a
 * refund. A Full admin may decide on a request they made themselves only when no other admin can: no other active admin (invite
 * accepted) has the approve switch (for a refund: the refunds switch and a limit that covers its amount). The decision then needs a
 * written reason and is recorded in the activity log as their own request. Once a second admin can decide, the exception switches
 * itself off. (A provider account has no such rule since 11 Dec 2026: any admin with the approve switch decides it. A payout needs
 * the approve-payouts switch and never its maker, except the super admin: packages/permissions `superMayOwn`.)
 */
export async function soleApprover(db: Reader, actor: Actor, userId: string, action: AdminAction): Promise<boolean> {
  if (actor.admin?.preset !== 'full' || !can(actor, action)) return false
  return !(await otherAdmins(db, userId)).some((a) => a.permissions.includes('approve'))
}

/** The same for a refund of `amountPence`: no other admin has the refunds switch with a limit that covers it (Full: no limit). */
export async function soleRefundApprover(db: Reader, actor: Actor, userId: string, amountPence: number): Promise<boolean> {
  if (actor.admin?.preset !== 'full' || !can(actor, 'admin.refunds.decide', { amountPence })) return false
  return !(await otherAdmins(db, userId)).some((a) => a.permissions.includes('refunds') && (a.preset === 'full' || a.limitPence >= amountPence))
}

// the other admins who could decide: active, invite accepted, and their login neither blocked nor deleted (as the admins emailed
// about waiting approvals, lib/notify.mts)
async function otherAdmins(db: Reader, userId: string) {
  const rows = await db.execute<{ active: boolean; preset: AdminAccess['preset']; permissions: string[]; roles: string[]; refund_limit_pence: number }>(sql`
    select a.active, a.preset, a.permissions, a.roles, a.refund_limit_pence from public.admin_users a join auth.users u on u.id = a.user_id
    where a.user_id <> ${userId}::uuid and a.active and (a.invited_at is null or a.accepted_at is not null)
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())`)
  return rows.map((a) => ({ preset: a.preset, limitPence: a.refund_limit_pence, permissions: adminPermissions({ active: a.active, preset: a.preset, permissions: a.permissions, roles: a.roles, refundLimitPence: a.refund_limit_pence }) }))
}

// Why an admin can't decide on their own request: a Full admin who could a moment ago has lost the exception because another
// admin can approve now; anyone else never had it.
export const ownRequestRefused = (actor: Actor) =>
  actor.admin?.preset === 'full' ? 'You sent this yourself, and another admin can now approve it, so ask them to decide on it.' : 'You sent this yourself, so another admin must decide on it.'

// why an admin can't approve or decline a refund they started themselves
export const ownRefundRefused = (actor: Actor) =>
  actor.admin?.preset === 'full' ? 'You started this refund, and another admin can now approve it, so ask them to.' : 'You started this refund, so another admin approves it.'

// the reason a sole approver gives for deciding on their own request
export const OWN_REASON_ERROR = 'Say why you are deciding on your own request (at least 10 characters).'
export const ownReasonOk = (reason: string | undefined) => (reason?.trim().length ?? 0) >= 10
