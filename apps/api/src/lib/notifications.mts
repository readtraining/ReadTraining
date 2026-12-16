import { sql } from '@readtraining/db'
import { can, PROVIDER_ROLES, type ProviderAction } from '@readtraining/permissions'

import type { db as Db } from './db.mjs'

// The notifications bell (M4-45, plan A8): one row per person in `notifications`, shown by the bell in the site header (a
// learner's notices) and in the provider workspace (provider notices). Not emails (those are lib/email.mts and lib/notify.mts).
//
// Where a notice shows is its kind's first word: `learner.…` in the account's bell (/account/notifications), `provider.…` in the
// provider workspace's (/provider/notifications). A provider notice names the provider in its title: one login can be on two.
// Its link is a page of our own site (the database refuses anything else: notifications_link_own_site).
//
// addNotice is called inside the caller's own transaction, so a notice is kept with the change it is about, or not at all
// (stream 1 calls it when a booking is paid). Adding one is never logged: it is the result of something that is. Each notice is
// stamped with the clock's time, not the transaction's, so several added in one transaction still list newest first.

type Writer = Pick<typeof Db, 'execute'>

export type NoticeSpace = 'learner' | 'provider'
export type Notice = { kind: `${NoticeSpace}.${string}`; title: string; link?: string | null }

const KIND = /^(learner|provider)\.[a-z][a-z_.]{0,58}$/
// one "/", never "//" or a backslash (lib/safeNext.js's rule, and the database's check)
const OWN_PAGE = /^\/(?!\/)[^\\\s]*$/
const TITLE_MAX = 200

/** Adds the same notice for each person named (each once). Throws on a kind, title or link it would never show. */
export async function addNotice(db: Writer, userIds: string | string[], notice: Notice): Promise<number> {
  const people = [...new Set([userIds].flat().filter(Boolean))]
  if (!people.length) return 0
  if (!KIND.test(notice.kind)) throw new Error(`addNotice: kind must be learner.… or provider.…, got ${notice.kind}`)
  const title = notice.title.trim().replace(/\s+/g, ' ')
  if (!title) throw new Error('addNotice: a notice needs a title')
  const link = notice.link ?? null
  if (link !== null && !OWN_PAGE.test(link)) throw new Error(`addNotice: a link must be a page of our own site, got ${link}`)
  const short = title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title
  await db.execute(sql`
    insert into public.notifications (user_id, kind, title, link, created_at)
    values ${sql.join(people.map((id) => sql`(${id}::uuid, ${notice.kind}, ${short}, ${link}, clock_timestamp())`), sql`, `)}`)
  return people.length
}

/** A provider's joined team members whose role may do `action` (the shared permission table): who a provider notice goes to. */
export async function providerRecipients(db: Writer, organisationId: string, action: ProviderAction): Promise<string[]> {
  const roles = PROVIDER_ROLES.filter((role) =>
    can({ userId: '', aal: 'aal1', admin: null, memberships: [{ organisationId, type: 'provider', role, status: 'active', organisationStatus: 'active' }] }, action, { organisationId }),
  )
  if (!roles.length) return []
  const rows = await db.execute<{ user_id: string }>(sql`
    select m.user_id from public.organisation_members m
    where m.organisation_id = ${organisationId}::uuid and m.status = 'active' and m.role::text in (${sql.join(roles.map((r) => sql`${r}`), sql`, `)})`)
  return rows.map((r) => r.user_id)
}
