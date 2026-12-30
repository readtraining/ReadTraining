// What an order's learners bought on top of their places (order_extras, decided 14 Dec 2026): today only first aid on an SIA
// licence course. Read by every page and email that shows an order, so they all name the same references and prices.
import { sql } from '@readtraining/db'
import type { db as Db } from './db.mjs'

type Writer = Pick<typeof Db, 'execute'>

// `learner`: the learner's name (an online order's delegate), or null for a staff booking, which has only the place number
export type Extra = { ref: string; kind: 'first_aid'; name: string; pricePence: number; learner: string | null; delegateId: string | null; place: number; refunded: boolean }

/** Each order's extras, by order id, in place order. */
export async function extrasOf(db: Writer, orderIds: string[]): Promise<Map<string, Extra[]>> {
  const out = new Map<string, Extra[]>()
  const ids = [...new Set(orderIds)]
  if (!ids.length) return out
  const rows = await db.execute<{ order_id: string; ref: string; kind: 'first_aid'; name: string; price_pence: number; first_name: string | null; last_name: string | null; delegate_id: string | null; place: number; refunded: boolean }>(sql`
    select x.order_id, x.ref, x.kind, x.name, x.price_pence, d.first_name, d.last_name, x.delegate_id, x.place, (x.refunded_at is not null) refunded
    from public.order_extras x left join public.order_delegates d on d.id = x.delegate_id
    where x.order_id in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
    order by x.order_id, x.place`)
  for (const r of rows) {
    const list = out.get(r.order_id) ?? []
    list.push({ ref: r.ref, kind: r.kind, name: r.name, pricePence: r.price_pence, learner: r.first_name ? `${r.first_name} ${r.last_name ?? ''}`.trim() : null, delegateId: r.delegate_id, place: r.place, refunded: r.refunded })
    out.set(r.order_id, list)
  }
  return out
}
