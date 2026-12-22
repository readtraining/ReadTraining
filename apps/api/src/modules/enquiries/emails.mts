import { createHash } from 'node:crypto'

import { sql } from '@readtraining/db'

import { isWiped } from './list.mjs'

import { renderEmail, wordsFor } from '../../emails/templates.mjs'
import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { sendEmail } from '../../lib/email.mjs'
import { notifyAdmins } from '../../lib/notify.mjs'
import { allowed } from '../../lib/rateLimit.mjs'
import { siteUrl } from '../../lib/supabase.mjs'
import { GENERAL_ENQUIRY } from './send.mjs'

// The enquiry emails (M5-31). ONE function, afterEnquiry, reads an enquiry as it stands and sends what that calls for, each email
// once (logged with the enquiry's reference and what it was for, checked under a lock first), after the commit of whatever changed
// it: sending it (M5-28) and passing it to a provider (M5-32). It never throws and never undoes anything. Called again it sends only
// what is missing, so the daily job's catch-up can use it as it is.
//
//   a provider holds it → the provider's order address (or its owner's): new-enquiry
//   it is Read Training's → every admin who books for customers: admin-new-enquiry
//   to the person who asked → enquiry-received, or enquiry-passed once our team passed it to a provider
//
// The person's name, contact details and message are in no email: they are read on the enquiry's page, behind signing in. The email
// to the person carries nothing they typed (anyone can type any address into the form), and one address gets only a few a day.
// Only while it is still new: once someone has followed it up, the news is old.

type Conn = typeof Db
type Fact = { id: string; ref: string; status: string; kind: string; about: string; people: number | null; email: string; passed: boolean; provider_id: string | null; provider: string | null; order_email: string | null; owner_email: string | null; owner_first: string | null }

const KIND: Record<string, string> = { onsite: 'Training at their workplace', group: 'Places on dates already running' }
/** what it is about, inside a sentence */
export const aboutWords = (about: string) => (about === GENERAL_ENQUIRY ? 'team training' : about)
/** who replies, and how soon: only Read Training can promise a day */
export const replyWords = (provider: string | null) => (provider ? `${provider} will reply to you by email or phone.` : 'ReadTraining will reply to you by email or phone within one working day.')

/** Runs `send` once for this enquiry, email and `what` (who it was for): under a lock, skipped when already logged. */
async function once(db: Conn, f: Fact, template: string, what: string, send: () => Promise<boolean>) {
  const action = `email.${template.replace(/-/g, '_')}_sent`
  try {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${action}:${f.ref}:${what}`}))`)
      const [had] = await tx.execute(sql`select 1 from public.activity_log where target_type = 'enquiry' and target_id = ${f.ref} and action = ${action} and metadata->>'what' = ${what} limit 1`)
      if (had) return
      if (!(await send())) return console.error(`enquiry emails: ${template} for ${f.ref} could not be sent`)
      await logActivity(tx, { actorUserId: null, actorIdentity: 'system', organisationId: f.provider_id, action, targetType: 'enquiry', targetId: f.ref, metadata: { what }, ip: null })
    })
  } catch (e) {
    console.error(`enquiry emails: ${template} for ${f.ref}: ${(e as Error)?.message ?? 'error'}`)
  }
}

export async function afterEnquiry(db: Conn, enquiryId: string): Promise<void> {
  try {
    const [f] = await db.execute<Fact>(sql`
      select e.id, e.ref, e.status, e.kind, e.about, e.people, e.email, e.provider_id, g.name provider, g.order_email,
        exists (select 1 from public.activity_log l where l.target_type = 'enquiry' and l.target_id = e.ref and l.action = 'admin.enquiry_passed') passed,
        (select u.email from public.organisation_members m join auth.users u on u.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_email,
        (select p.first_name from public.organisation_members m join public.profiles p on p.id = m.user_id where m.organisation_id = g.id and m.role = 'owner' and m.status = 'active' limit 1) owner_first
      from public.enquiries e left join public.organisations g on g.id = e.provider_id where e.id = ${enquiryId}::uuid`)
    // wiped after 24 months (review of M5-44, #2): nobody to email
    if (f && isWiped(f.email)) return
    if (!f || f.status !== 'new') return
    const mail = (template: string, vars: Record<string, string>, to: string) => async () => sendEmail(renderEmail(template, await wordsFor(db, template), vars, siteUrl, to))
    const asked = { reference: f.ref, course: f.about, kind: KIND[f.kind] ?? f.kind, people: String(f.people ?? '') }

    if (f.provider_id) {
      const to = f.order_email || f.owner_email
      // its own notice address: nobody's name to greet; the owner's: their first name
      if (to) await once(db, f, 'new-enquiry', f.provider_id, mail('new-enquiry', { ...asked, firstName: f.order_email ? '' : f.owner_first ?? '', provider: f.provider ?? '' }, to))
      else console.error(`enquiry emails: ${f.ref}: the provider has no address to send to`)
    } else {
      const action = 'email.admin_new_enquiry_sent'
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${action}:${f.ref}`}))`)
        const [had] = await tx.execute(sql`select 1 from public.activity_log where target_type = 'enquiry' and target_id = ${f.ref} and action = ${action} limit 1`)
        if (!had) await notifyAdmins(db, 'orders.book', 'admin-new-enquiry', asked, { action, targetType: 'enquiry', targetId: f.ref }, null)
      })
    }

    const template = f.passed && f.provider ? 'enquiry-passed' : 'enquiry-received'
    const what = f.passed ? f.provider_id ?? 'us' : 'sender'
    const [had] = await db.execute(sql`select 1 from public.activity_log where target_type = 'enquiry' and target_id = ${f.ref} and action = ${`email.${template.replace(/-/g, '_')}_sent`} and metadata->>'what' = ${what} limit 1`)
    // the address is counted by a fingerprint, never kept as it is
    if (had || !(await allowed('enquiryEmail', createHash('sha256').update(f.email).digest('hex').slice(0, 32)))) return
    await once(db, f, template, what, mail(template, { reference: f.ref, about: aboutWords(f.about), provider: f.provider ?? 'ReadTraining', reply: replyWords(f.provider) }, f.email))
  } catch (e) {
    console.error(`enquiry emails for ${enquiryId}: ${(e as Error)?.message ?? 'error'}`)
  }
}
