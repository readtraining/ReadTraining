import { sql } from '@readtraining/db'

import type { db as Db } from './db.mjs'
import { walletShareOf } from './wallet.mjs'

// What has to happen before a person's account can be closed: they are on the admin team (another admin removes them), or they
// own a provider or business account that would be left without an owner (a business with nobody else on it they can delete
// themselves in Account settings; anything else goes through our team). A rejected provider application holds nothing, so it
// doesn't count. Account settings shows these with what to do (me.get), a request is refused while any is left
// (me.requestClosure), and an admin's Close account checks them again (admin.closures.close).
export type ClosureBlocker = { kind: 'admin' } | { kind: 'business' | 'provider'; name: string; others: number }

type Reader = Pick<typeof Db, 'execute'>

export async function closureBlockers(db: Reader, userId: string): Promise<ClosureBlocker[]> {
  const [admin] = await db.execute<{ yes: boolean }>(sql`select exists (select 1 from public.admin_users where user_id = ${userId}::uuid and active) yes`)
  const owned = await db.execute<{ name: string; type: 'business' | 'provider'; others: number }>(sql`
    select o.name, o.type,
           (select count(*)::int from public.organisation_members x where x.organisation_id = o.id and x.user_id <> ${userId}::uuid) others
    from public.organisation_members m join public.organisations o on o.id = m.organisation_id
    where m.user_id = ${userId}::uuid and m.role = 'owner' and o.status <> 'rejected'
    order by o.type, o.name`)
  return [...(admin?.yes ? [{ kind: 'admin' as const }] : []), ...owned.map((o) => ({ kind: o.type, name: o.name, others: o.others }))]
}

/** J3, P3F-2 (the user 21 Dec): a warning, never a blocker (UK GDPR's one-month deadline). The wallet credit a refund request still
 *  waiting for its decision (requested, or accepted by the provider) would put back, on bookings this person paid partly from their
 *  wallet: it would go back to a wallet that closes with the account (W4: never paid out instead). Approved and failed refunds aren't
 *  counted: their wallet share went back at approval, so it is in the balance the pop-up already shows. Pence, rounded as the refund
 *  would round it (walletShareOf). */
export async function closureWarnings(db: Reader, userId: string): Promise<{ refundWalletPence: number }> {
  const rows = await db.execute<{ wallet_pence: number; returned: number; paid: number; given: number; amount: number }>(sql`
    select o.wallet_pence, (o.gross_pence - o.discount_pence)::int paid, r.amount_pence amount,
      (select coalesce(sum(w.amount_pence), 0) from public.wallet_entries w where w.order_id = o.id and w.kind = 'return')::int returned,
      (select -coalesce(sum(l.gross_pence - l.discount_pence), 0) from public.ledger_entries l where l.order_id = o.id and l.type in ('refund', 'cancel', 'dispute'))::int given
    from public.refunds r join public.orders o on o.id = r.order_id
    where o.buyer_user_id = ${userId}::uuid and o.wallet_pence > 0 and r.status::text in ('requested', 'accepted')`)
  return { refundWalletPence: rows.reduce((n, r) => n + walletShareOf(r.wallet_pence, r.returned, r.paid, r.given, r.amount), 0) }
}
