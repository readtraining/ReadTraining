import { TRPCError } from '@trpc/server'

import { sql } from '@readtraining/db'

import { logActivity } from '../../lib/activity.mjs'
import type { db as Db } from '../../lib/db.mjs'
import { renderEmail, wordsFor } from '../../emails/templates.mjs'
import { sendEmail } from '../../lib/email.mjs'
import { INVITE_HOURS } from '../../lib/adminInvite.mjs'
import { siteUrl, supabase } from '../../lib/supabase.mjs'

// Booking without signing in (M4-55, plan B2). Anyone can book with just an email, as big shops do; the booking belongs to that
// email's account, and shows in it only for whoever proves they own the email (signs in to it), never because an email was typed:
//   - an email that already has an account: the booking goes into that account when Pay is pressed (start.mts, existingAccount);
//     its owner sees it once they sign in;
//   - a new email: once the booking is paid (never for an abandoned checkout or a bot), an account is made for it (Supabase's admin invite, its link unused), with
//     no password and its email not yet confirmed (accountForBooking, after the payment's commit: Stripe's webhook, a £0 booking,
//     the daily tidy-up); the booking goes into it;
//   - "Set your password" on the booking's page (passwordLink) emails a one-use sign-in link (a magic link: it sets no password) to that email only (the page shows the
//     booking to whoever holds its link; the account is only ever opened from the email). The link signs them in (confirming the
//     email) and opens Account settings › Password, where a first password is set within 15 minutes of signing in (me.setPassword).

type Writer = typeof Db | Parameters<Parameters<typeof Db.transaction>[0]>[0]
// where the emailed link lands: Account settings, at its password section (components/account/AccountProfile.jsx)
export const SET_PASSWORD_PATH = '/account/settings#rt-pw-h'

/** The account an email already has (not deleted), or null: the booking goes into it (shown to its owner once signed in). */
export async function existingAccount(db: Writer, email: string): Promise<string | null> {
  const [u] = await db.execute<{ id: string }>(sql`select id from auth.users where lower(email) = lower(${email}) and deleted_at is null order by created_at limit 1`)
  return u?.id ?? null
}

// The account for a new email, with no password and its email not confirmed, made without emailing anything: through Supabase's
// admin invite, whose own link is never used. (createUser stores a password value even when given none; and opening an invite LINK
// gives the account a random password, so Account settings would then ask for a "current password" the booker never had: QA 55-1.
// The booker signs in with signInLink's magic link instead.) Someone else making one for the same email at the same moment: theirs.
async function makeAccount(db: Writer, email: string, first: string, last: string): Promise<string> {
  if (!supabase) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set, so accounts can’t be made.')
  const { data, error } = await supabase.auth.admin.generateLink({ type: 'invite', email, options: { data: { first_name: first, last_name: last, from_booking: true } } })
  if (data?.user) return data.user.id
  const had = error && /already|registered|exists/i.test(error.message) ? await existingAccount(db, email) : null
  if (had) return had
  throw new Error(error?.message ?? 'The account couldn’t be made.')
}

// A one-use sign-in link (Supabase's magic link, which sets no password and confirms the email when opened), as a link to our own
// site's /auth/confirm, landing on Account settings › Password. Valid as long as the project's "Email OTP Expiration" (INVITE_HOURS).
async function signInLink(email: string): Promise<string> {
  if (!supabase) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set, so sign-in links can’t be made.')
  const { data, error } = await supabase.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: `${siteUrl}/auth/confirm?next=${encodeURIComponent(SET_PASSWORD_PATH)}` } })
  if (error || !data?.properties) throw new Error(error?.message ?? 'The sign-in link couldn’t be made.')
  const { hashed_token: tokenHash, verification_type: type } = data.properties
  return `${siteUrl}/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=${encodeURIComponent(type)}&next=${encodeURIComponent(SET_PASSWORD_PATH)}`
}

/** A paid booking with no account yet: into the email's account, made for it (no password) when there is none. After the commit. */
export async function accountForBooking(db: typeof Db, paymentId: string): Promise<void> {
  const [p] = await db.execute<{ ref: string; email: string | null; name: string | null }>(sql`
    select p.ref, p.buyer_email email, (select o.buyer_name from public.orders o where o.payment_id = p.id order by o.created_at limit 1) name
    from public.payments p where p.id = ${paymentId}::uuid and p.status = 'paid' and p.buyer_user_id is null`)
  if (!p?.email) return
  let userId = await existingAccount(db, p.email)
  let made = false
  if (!userId) {
    const [first, ...rest] = (p.name ?? '').trim().split(/\s+/)
    userId = await makeAccount(db, p.email, first ?? '', rest.join(' ')) // nothing is emailed by making it
    made = true
  }
  await db.transaction(async (tx) => {
    const [linked] = await tx.execute(sql`update public.payments set buyer_user_id = ${userId}::uuid, updated_at = now() where id = ${paymentId}::uuid and buyer_user_id is null returning id`)
    if (!linked) return
    await tx.execute(sql`update public.orders set buyer_user_id = ${userId}::uuid, updated_at = now() where payment_id = ${paymentId}::uuid and buyer_user_id is null`)
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: made ? 'account.created_from_booking' : 'checkout.booking_linked', targetType: 'payment', targetId: p.ref, metadata: {} })
  })
}
/** A staff booking (decided 15 Dec 2026, the same as an online guest's): into its email's account, made for it (no password) when there
 *  is none. After the commit; true when an account was made or linked by this call (the caller then rings the bell). */
export async function accountForOrder(db: typeof Db, orderId: string): Promise<string | null> {
  const [o] = await db.execute<{ ref: string; email: string; name: string }>(sql`
    select ref, buyer_email email, buyer_name name from public.orders
    where id = ${orderId}::uuid and channel = 'staff' and payment_id is null and buyer_user_id is null and status = 'paid'`)
  if (!o?.email) return null
  let userId = await existingAccount(db, o.email)
  let made = false
  if (!userId) {
    const [first, ...rest] = (o.name ?? '').trim().split(/\s+/)
    userId = await makeAccount(db, o.email, first ?? '', rest.join(' ')) // nothing is emailed by making it
    made = true
  }
  return db.transaction(async (tx) => {
    const [linked] = await tx.execute(sql`update public.orders set buyer_user_id = ${userId}::uuid, updated_at = now() where id = ${orderId}::uuid and buyer_user_id is null returning id`)
    if (!linked) return null
    await logActivity(tx, { actorUserId: null, actorIdentity: 'system', action: made ? 'account.created_from_booking' : 'checkout.booking_linked', targetType: 'order', targetId: o.ref, metadata: {} })
    return userId
  })
}

/** Whether a staff booking's receipt offers setting a password: its account was made for a booking and has none yet. */
export async function offersPasswordOrder(db: Writer, orderId: string): Promise<boolean> {
  const [r] = await db.execute<{ offer: boolean }>(sql`
    select coalesce(u.encrypted_password, '') = '' and coalesce(u.raw_user_meta_data->>'from_booking', '') = 'true' offer
    from public.orders o join auth.users u on u.id = o.buyer_user_id where o.id = ${orderId}::uuid and o.status = 'paid'`)
  return r?.offer ?? false
}

/** accountForBooking, never stopping what called it (the webhook's answer, the booking): a failure is logged and retried by
 *  "Set your password", which makes the account the same way. */
export const accountForBookingSoon = (db: typeof Db, paymentId: string) =>
  accountForBooking(db, paymentId).catch((e) => console.error(`booking account for ${paymentId}: ${(e as Error)?.message ?? 'error'}`))

/** Whether the booking page offers "Set your password": a guest's paid booking whose account was made for it and has no password yet. */
export async function offersPassword(db: Writer, paymentId: string): Promise<boolean> {
  const [r] = await db.execute<{ offer: boolean }>(sql`
    select coalesce(u.encrypted_password, '') = '' and coalesce(u.raw_user_meta_data->>'from_booking', '') = 'true' offer
    from public.payments p join auth.users u on u.id = p.buyer_user_id where p.id = ${paymentId}::uuid and p.status = 'paid'`)
  return r?.offer ?? false
}

/**
 * "Set your password" on a guest's booking page: a one-use sign-in link (INVITE_HOURS) emailed to the booking's own email, never
 * shown on the page. The caller has already proved it may see the booking (its view code). Makes the account first if the step
 * after payment didn't. Refused for a booking not paid, or an account with a password already (it signs in as usual).
 */
export async function passwordLink(db: typeof Db, paymentId: string): Promise<{ sentTo: string }> {
  await accountForBooking(db, paymentId)
  const [p] = await db.execute<{ ref: string; email: string; first: string | null; offer: boolean }>(sql`
    select p.ref, u.email, pr.first_name first,
           coalesce(u.encrypted_password, '') = '' and coalesce(u.raw_user_meta_data->>'from_booking', '') = 'true' offer
    from public.payments p join auth.users u on u.id = p.buyer_user_id left join public.profiles pr on pr.id = u.id
    where p.id = ${paymentId}::uuid and p.status = 'paid'`)
  if (!p?.offer) throw new TRPCError({ code: 'BAD_REQUEST', message: 'This booking’s account already has a password: sign in to see the booking.' })
  let link: string
  try {
    link = await signInLink(p.email)
  } catch (e) {
    console.error(`password link for ${p.ref}: ${(e as Error)?.message ?? 'error'}`)
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'We couldn’t send the email just now. Please try again in a few minutes.' })
  }
  const sent = await sendEmail(renderEmail('booking-set-password', await wordsFor(db, 'booking-set-password'), { firstName: p.first ?? '', reference: p.ref, hours: String(INVITE_HOURS), link }, siteUrl, p.email))
  if (!sent) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'We couldn’t send the email just now. Please try again in a few minutes.' })
  await logActivity(db, { actorUserId: null, actorIdentity: 'system', action: 'email.booking_set_password_sent', targetType: 'payment', targetId: p.ref, metadata: {} })
  return { sentTo: maskEmail(p.email) }
}

/** An email shown on a page anyone with the link may open: enough to recognise it, not to read it ("ja***@example.com"). */
export const maskEmail = (email: string) => email.replace(/^(.{1,2})[^@]*@/, (_, keep: string) => `${keep}***@`)
