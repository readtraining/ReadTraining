import { createHash } from 'node:crypto'

import { providerTerms, sql } from '@readtraining/db'

import type { db as Db } from './db.mjs'

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]

// ---- the seller as it stood: its terms kept once per wording (provider_terms, never changed) ----------------------------------------
export async function termsVersion(tx: Writer, organisationId: string, cancellation: string | null, booking: string | null): Promise<string | null> {
  const c = cancellation?.trim() || null
  const b = booking?.trim() || null
  if (!c && !b) return null // none of its own: ReadTraining's terms applied
  const hash = createHash('sha256').update(`${c ?? ''}\u0000${b ?? ''}`).digest('hex')
  const [added] = await tx.insert(providerTerms).values({ organisationId, hash, cancellationPolicy: c, bookingTerms: b }).onConflictDoNothing().returning({ id: providerTerms.id })
  if (added) return added.id
  const [had] = await tx.execute<{ id: string }>(sql`select id from public.provider_terms where organisation_id = ${organisationId}::uuid and hash = ${hash}`)
  return had.id
}
