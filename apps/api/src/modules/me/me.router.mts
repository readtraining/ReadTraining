import { randomUUID } from 'node:crypto'

import { TRPCError } from '@trpc/server'
import { z } from 'zod'

import { accountClosureRequests, adminUsers, and, eq, inArray, isNull, organisations, profiles, savedBaskets, sql } from '@readtraining/db'
import { adminPermissions, identitiesOf } from '@readtraining/permissions'

import { logActivity } from '../../lib/activity.mjs'
import { renderEmail, wordsFor } from '../../emails/templates.mjs'
import { closureBlockers, closureWarnings } from '../../lib/closureBlockers.mjs'
import { inviteExpired } from '../../lib/adminInvite.mjs'
import { checkCurrentPassword } from '../../lib/credentials.mjs'
import { learnerSkillSaver, loadSkillSaver } from '../../lib/skillSaver.mjs'
import { ukToday } from '../provider/courses.mjs'
import { sendEmail } from '../../lib/email.mjs'
import { notify, notifyAdmins, personOf } from '../../lib/notify.mjs'
import { newPassword, personName } from '../../lib/rules.mjs'
import { AVATARS, requestEmailChange, setFirstPasswordAsUser, signedPhotoUrl, siteUrl, supabase, updatePasswordAsUser } from '../../lib/supabase.mjs'
import { createTRPCRouter, limit, protectedProcedure } from '../../trpc/trpc.mjs'
import { bookingsRouter } from './bookings.mjs'
import { cardsRouter } from './cards.mjs'
import { notificationsRouter } from './notifications.mjs'
import { walletRouter } from './wallet.mjs'

// Account settings, in four parts: basic information, address, email (needs the current password) and password
// (current, new, repeat). Every change is checked here, saved, and written to the activity log.

const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const

const name = personName

// The youngest a learner can be: 16, the age the work courses here start from (a CSCS card; an SIA licence needs 18). The
// account settings form checks the same (AccountProfile.jsx MIN_AGE).
export const MIN_AGE = 16
const latestBirthday = () => {
  const now = new Date()
  return `${now.getUTCFullYear() - MIN_AGE}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`
}
const dateOfBirth = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth.')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`)
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= '1900-01-01' && d.getTime() < Date.now()
  }, 'Enter a real date of birth in the past.')
  .refine((v) => v > latestBirthday() === false, `You need to be at least ${MIN_AGE} to have a ReadTraining account.`)

const phone = z
  .string()
  .trim()
  .refine((v) => /^\+?[\d\s()-]+$/.test(v) && v.replace(/\D/g, '').length >= 10 && v.replace(/\D/g, '').length <= 15, 'Enter a phone number, like 07700 900 982.')

const postcode = z
  .string()
  .trim()
  .regex(/^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i, 'Enter a real postcode, like SW1A 1AA.')
  .transform((v) => v.toUpperCase().replace(/\s+/g, '').replace(/^(.+)(\d[A-Z]{2})$/, '$1 $2'))

// A wrong current password, as a field error the form can show under the right field.
const fieldError = (field: string, message: string, code: 'BAD_REQUEST' | 'TOO_MANY_REQUESTS' = 'BAD_REQUEST') =>
  new TRPCError({ code, message, cause: Object.assign(new Error(message), { field }) })
const passwordProblem = (result: 'wrong' | 'no_password' | 'locked') =>
  result === 'locked'
    ? fieldError('currentPassword', 'Too many wrong passwords. Wait 15 minutes, then try again.', 'TOO_MANY_REQUESTS')
    : result === 'no_password'
      ? fieldError('currentPassword', 'Your account has no password yet. Use "Forgot password" on the log in page to set one.')
      : fieldError('currentPassword', 'Your current password is not right. Check it and try again.')

// The basket kept for a signed-in learner (M4-20): the lines as the browser keeps them (lib/basket.js), at most 100, each at most
// 16 KB (a line sold in packages carries their features) and 90 KB in all. They are the learner's own and only ever read back by them; the browser checks each line as it checks its
// own copy, and every price is the server's anyway (checkout.quote). Not logged: saving a basket is everyday.
const BASKET_LINES = 100
const BASKET_LINE_BYTES = 16384
const BASKET_BYTES = 90000 // under the API's 100 KB request limit
const basketLine = z.record(z.string(), z.unknown()).refine((l) => JSON.stringify(l).length <= BASKET_LINE_BYTES, 'A basket line is too big.')
const basketItems = z.array(basketLine).max(BASKET_LINES).refine((l) => JSON.stringify(l).length <= BASKET_BYTES, 'The basket is too big.')

export const meRouter = createTRPCRouter({
  // the learner's bookings: My Learning, Purchase history and one booking with its receipt (M4-41, M4-42)
  bookings: bookingsRouter,
  // the notifications bell: the learner's and the provider workspace's (M4-45)
  notifications: notificationsRouter,
  // the learner's saved cards, kept by Stripe (M4-43, cards.mts)
  cards: cardsRouter,
  // the learner's wallet credit (M4-44, wallet.mts)
  wallet: walletRouter,
  basket: createTRPCRouter({
    // the account's basket ([] when none has been saved)
    get: protectedProcedure.query(async ({ ctx }) => {
      const [row] = await ctx.db.select({ items: savedBaskets.items }).from(savedBaskets).where(eq(savedBaskets.userId, ctx.user.id))
      return { items: Array.isArray(row?.items) ? (row.items as Record<string, unknown>[]) : [] }
    }),
    // the whole basket as it is now, after every change (one row per account)
    save: protectedProcedure.input(z.object({ items: basketItems })).mutation(async ({ ctx, input }) => {
      await ctx.db
        .insert(savedBaskets)
        .values({ userId: ctx.user.id, items: input.items })
        .onConflictDoUpdate({ target: savedBaskets.userId, set: { items: input.items, updatedAt: new Date() } })
      return { saved: input.items.length }
    }),
  }),

  // The signed-in learner's Skill Saver level, its discount and their progress to the next one, from their real completed
  // courses (lib/skillSaver.mts); `on` false while an admin has the programme turned off.
  skillSaver: protectedProcedure.query(async ({ ctx }) => {
    const settings = await loadSkillSaver(ctx.db)
    return { on: settings.on, status: await learnerSkillSaver(ctx.db, ctx.user.id, settings, ukToday()) }
  }),

  // The signed-in person: profile, sign-in details, the identities they can switch between, and admin switches (if any).
  get: protectedProcedure.query(async ({ ctx }) => {
    const profile = await ctx.db.query.profiles.findFirst({ where: eq(profiles.id, ctx.user.id) })
    if (!profile) throw new TRPCError({ code: 'NOT_FOUND', message: 'Profile not found' })
    // an email change is waiting while one of its two links still works; Supabase clears both links when the password is changed
    // (and they run out) but keeps the address, so a change with no link left is reported as lapsed, not as waiting
    const [auth] = await ctx.db.execute<{ email: string; email_confirmed_at: string | null; email_change: string | null; email_change_live: boolean; has_password: boolean; methods: string[] | null }>(sql`
      select email, email_confirmed_at, nullif(email_change, '') as email_change,
             coalesce(email_change_token_current, '') <> '' or coalesce(email_change_token_new, '') <> '' as email_change_live,
             coalesce(encrypted_password, '') <> '' as has_password,
             array(select jsonb_array_elements_text(coalesce(raw_app_meta_data->'providers', '[]'::jsonb))) methods
      from auth.users where id = ${ctx.user.id}::uuid`)
    const [closure] = await ctx.db
      .select({ requestedAt: accountClosureRequests.requestedAt })
      .from(accountClosureRequests)
      .where(and(eq(accountClosureRequests.userId, ctx.user.id), eq(accountClosureRequests.status, 'open')))
    const ids = ctx.actor.memberships.map((m) => m.organisationId)
    const orgs = ids.length
      ? await ctx.db.select({ id: organisations.id, name: organisations.name, slug: organisations.slug }).from(organisations).where(inArray(organisations.id, ids))
      : []
    const byId = new Map(orgs.map((o) => [o.id, o]))
    // a provider's team invitations waiting for this login (not joined yet, so not one of their identities): the menus and the
    // For providers page offer "Accept your invitation" (/provider/join) instead of signing up as a new provider. An expired one
    // is included: the join page says so and how to get a new one.
    const invited = await ctx.db.execute<{ organisation_id: string; name: string; invited_at: string | null }>(sql`
      select m.organisation_id, o.name, m.invited_at
      from public.organisation_members m join public.organisations o on o.id = m.organisation_id
      where m.user_id = ${ctx.user.id}::uuid and m.status = 'invited' and o.status in ('active', 'suspended')
      order by m.invited_at desc nulls last`)
    return {
      id: ctx.user.id,
      email: auth?.email ?? ctx.user.email,
      emailVerified: Boolean(auth?.email_confirmed_at),
      pendingEmail: auth?.email_change_live ? auth.email_change : null,
      lapsedEmail: auth?.email_change && !auth.email_change_live ? auth.email_change : null,
      hasPassword: auth?.has_password ?? false,
      // how they can sign in besides a password: "google", "facebook" (Account settings names them)
      socialSignIn: (auth?.methods ?? []).filter((m) => m === 'google' || m === 'facebook'),
      // an open request to close the account (it shows on Account settings, with Withdraw)
      closure: closure ? { requestedAt: closure.requestedAt.toISOString() } : null,
      // what has to happen before the account can be closed (Account settings says what to do instead of offering the request)
      closureBlockers: closure ? [] : await closureBlockers(ctx.db, ctx.user.id),
      // a warning in the Close pop-up (J3): wallet credit a refund still being decided would put back, which closes with the account
      closureWarnings: await closureWarnings(ctx.db, ctx.user.id),
      profile: {
        firstName: profile.firstName,
        lastName: profile.lastName,
        photoUrl: await signedPhotoUrl(profile.avatarUrl),
        dateOfBirth: profile.dateOfBirth,
        phone: profile.phone,
        street: profile.addressLine1,
        city: profile.city,
        postcode: profile.postcode,
        marketingOptIn: profile.marketingOptIn,
      },
      // each provider or business account with its name, address and status (pending, changes_requested, active, suspended: the
      // For providers page offers the next step for it instead of signing up again)
      identities: identitiesOf(ctx.actor).map((i) => ('organisationId' in i ? { ...i, name: byId.get(i.organisationId)?.name ?? '', slug: byId.get(i.organisationId)?.slug ?? '', status: ctx.actor.memberships.find((m) => m.organisationId === i.organisationId && !m.staff)?.organisationStatus ?? null } : i)),
      invites: invited.map((r) => ({ organisationId: r.organisation_id, provider: r.name, expired: Boolean(r.invited_at) && inviteExpired(r.invited_at!) })),
      admin: ctx.actor.admin ? { preset: ctx.actor.admin.preset, permissions: adminPermissions(ctx.actor.admin), twoStep: ctx.user.aal === 'aal2' } : null,
    }
  }),

  // Basic information. The name is also copied to the sign-in record, so the header and Supabase's emails use it.
  updateBasic: protectedProcedure
    .input(z.object({ firstName: name('first name'), lastName: name('last name'), dateOfBirth, phone }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.transaction(async (tx) => {
        await tx.update(profiles).set({ firstName: input.firstName, lastName: input.lastName, dateOfBirth: input.dateOfBirth, phone: input.phone }).where(eq(profiles.id, ctx.user.id))
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'profile.basic_updated', targetType: 'profile', targetId: ctx.user.id, ip: ctx.ip })
      })
      if (supabase) {
        const { data } = await supabase.auth.admin.getUserById(ctx.user.id)
        await supabase.auth.admin.updateUserById(ctx.user.id, { user_metadata: { ...(data.user?.user_metadata ?? {}), first_name: input.firstName, last_name: input.lastName } })
      }
      return { ok: true }
    }),

  updateAddress: protectedProcedure
    .input(z.object({ street: z.string().trim().min(1, 'Enter your street address.').max(100, 'Use 100 characters or fewer.'), city: z.string().trim().min(1, 'Enter your town or city.').max(60, 'Use 60 characters or fewer.'), postcode }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.transaction(async (tx) => {
        await tx.update(profiles).set({ addressLine1: input.street, city: input.city, postcode: input.postcode }).where(eq(profiles.id, ctx.user.id))
        await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'profile.address_updated', targetType: 'profile', targetId: ctx.user.id, ip: ctx.ip })
      })
      return { postcode: input.postcode }
    }),

  // Close my account: a request our team handles within one month (UK GDPR). It is saved (account_closure_requests: the record
  // outlives the account), logged, the person is sent a confirmation and every admin who can suspend accounts is told. The
  // current password is asked for, as for an email or password change (someone who signs in with Google has none: signed in is
  // enough). One open request at a time; it can be withdrawn until the account is closed.
  requestClosure: protectedProcedure
    .input(z.object({ reason: z.string().trim().max(1000, 'Keep your reason to 1,000 characters or fewer.').optional(), currentPassword: z.string().max(200).optional() }))
    .mutation(async ({ ctx, input }) => {
      await limit(ctx, 'closure')
      // an admin, or the owner of a provider or business account, sorts that out first (Account settings says how)
      if ((await closureBlockers(ctx.db, ctx.user.id)).length)
        throw new TRPCError({ code: 'CONFLICT', message: 'Something needs doing before your account can be closed. Reload the page to see what.' })
      const [auth] = await ctx.db.execute<{ email: string; has_password: boolean }>(sql`select email, coalesce(encrypted_password, '') <> '' has_password from auth.users where id = ${ctx.user.id}::uuid`)
      if (auth?.has_password) {
        if (!input.currentPassword) throw fieldError('currentPassword', 'Enter your current password.')
        const check = await checkCurrentPassword(ctx.db, ctx.user.id, input.currentPassword, ctx.ip)
        if (check !== 'ok') throw passwordProblem(check)
      }
      const reason = input.reason || null
      let requestedAt: Date
      try {
        requestedAt = await ctx.db.transaction(async (tx) => {
          const [row] = await tx.insert(accountClosureRequests).values({ userId: ctx.user.id, email: auth?.email ?? ctx.user.email ?? '', reason }).returning({ requestedAt: accountClosureRequests.requestedAt })
          await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'account.closure_requested', targetType: 'account', targetId: ctx.user.id, metadata: { reasonGiven: Boolean(reason) }, ip: ctx.ip })
          return row.requestedAt
        })
      } catch (error) {
        // the one-open-request index: asked already (a double click, or another tab)
        const code = (error as { code?: string; cause?: { code?: string } })?.code ?? (error as { cause?: { code?: string } })?.cause?.code
        if (code === '23505') throw new TRPCError({ code: 'CONFLICT', message: 'You have already asked to close your account. We’ll email you when it’s done.' })
        throw error
      }
      // the emails go after the request is saved, and never undo it
      const person = await personOf(ctx.db, ctx.user.id)
      const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' }).format(requestedAt)
      const target = { targetType: 'account', targetId: ctx.user.id }
      await notify(ctx.db, 'closure-received', person, { date }, { ...target, action: 'email.closure_received_sent' })
      await notifyAdmins(ctx.db, 'suspend', 'admin-closure-request', { person: person?.label ?? auth?.email ?? '', date, reason: reason ? `Their reason: ${reason}` : 'They didn’t give a reason.', userId: ctx.user.id }, { ...target, action: 'email.admins_told' }, ctx.user.id)
      return { requestedAt: requestedAt.toISOString() }
    }),

  withdrawClosure: protectedProcedure.mutation(async ({ ctx }) => {
    return ctx.db.transaction(async (tx) => {
      const [row] = await tx
        .update(accountClosureRequests)
        .set({ status: 'withdrawn', closedAt: new Date() })
        .where(and(eq(accountClosureRequests.userId, ctx.user.id), eq(accountClosureRequests.status, 'open')))
        .returning({ id: accountClosureRequests.id })
      if (!row) throw new TRPCError({ code: 'CONFLICT', message: 'There is no request to withdraw. Reload the page.' })
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'account.closure_withdrawn', targetType: 'account', targetId: ctx.user.id, ip: ctx.ip })
      return { ok: true }
    })
  }),

  // Marketing emails: the consent given at sign-up, changeable at any time (UK GDPR / PECR). The time is kept as evidence.
  setMarketing: protectedProcedure.input(z.object({ optIn: z.boolean() })).mutation(async ({ ctx, input }) => {
    await ctx.db.transaction(async (tx) => {
      await tx.update(profiles).set({ marketingOptIn: input.optIn, marketingOptInAt: input.optIn ? new Date() : null }).where(eq(profiles.id, ctx.user.id))
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', action: input.optIn ? 'consent.marketing_given' : 'consent.marketing_withdrawn', targetType: 'profile', targetId: ctx.user.id, ip: ctx.ip })
    })
    return { ok: true }
  }),

  // Email settings: the new address plus the current password. Supabase then emails both addresses ("Secure email change");
  // the change happens when both links are opened (the database logs it).
  changeEmail: protectedProcedure
    .input(z.object({ email: z.string().trim().toLowerCase().email('Enter an email address in the correct format, like name@example.com.').max(254), currentPassword: z.string().min(1, 'Enter your current password.') }))
    .mutation(async ({ ctx, input }) => {
      if (input.email === ctx.user.email?.toLowerCase()) throw fieldError('email', 'This is already your email address.')
      const check = await checkCurrentPassword(ctx.db, ctx.user.id, input.currentPassword, ctx.ip)
      if (check !== 'ok') throw passwordProblem(check)
      const problem = await requestEmailChange(ctx.accessToken!, input.email, '/account/settings?email=confirmed')
      if (problem === 'email_exists') throw fieldError('email', "That email address can't be used. If it's yours on another account, contact us.")
      if (problem === 'over_email_send_rate_limit') throw fieldError('email', 'Too many emails sent. Wait a few minutes, then try again.', 'TOO_MANY_REQUESTS')
      // Supabase refuses addresses it won't email (for example reserved test domains like example.com)
      if (problem === 'email_address_invalid') throw fieldError('email', "We can't send email to that address. Check it, or use a different one.")
      // the email service refused or isn't set up (Supabase's built-in mailer only sends to the project's team)
      if (problem === 'email_address_not_authorized' || problem === 'unexpected_failure' || problem === '500')
        throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: "We can't send emails right now, so your email can't be changed yet. Please try again later." })
      if (problem) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: "We couldn't start the email change. Please try again." })
      return { pendingEmail: input.email }
    }),

  // Password settings: current, new and repeat. Changed as the person (their own token), so this device stays signed in
  // and Supabase signs out their other devices. (The service-role update would sign out every device, this one included.)
  changePassword: protectedProcedure
    .input(z.object({ currentPassword: z.string().min(1, 'Enter your current password.'), newPassword }))
    .mutation(async ({ ctx, input }) => {
      if (input.newPassword === input.currentPassword) throw fieldError('newPassword', 'Choose a new password that is different from your current one.')
      const check = await checkCurrentPassword(ctx.db, ctx.user.id, input.currentPassword, ctx.ip)
      if (check !== 'ok') throw passwordProblem(check)
      const problem = await updatePasswordAsUser(ctx.accessToken!, input.newPassword, input.currentPassword)
      if (problem === 'weak_password') throw fieldError('newPassword', 'Choose a stronger password: at least 8 characters, with letters and numbers.')
      if (problem === 'same_password') throw fieldError('newPassword', 'Choose a new password that is different from your current one.')
      if (problem) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: "We couldn't change your password. Please try again." })
      return { ok: true }
    }),

  // A first password for someone who signs in with Google or Facebook, so they can also log in with their email address. Only
  // within 15 minutes of signing in (as GitHub's "sudo mode"): a computer left signed in can't be used to add one; the page then
  // asks them to sign in with Google again. Logged, and they are emailed in case it wasn't them.
  setPassword: protectedProcedure.input(z.object({ newPassword })).mutation(async ({ ctx, input }) => {
    await limit(ctx, 'setPassword')
    const [row] = await ctx.db.execute<{ has_password: boolean; recent: boolean }>(sql`
      select coalesce(u.encrypted_password, '') <> '' has_password,
             coalesce((select s.created_at > now() - interval '15 minutes' from auth.sessions s where s.id = ${ctx.user.sessionId}::uuid and s.user_id = u.id), false) recent
      from auth.users u where u.id = ${ctx.user.id}::uuid`)
    if (row?.has_password) throw new TRPCError({ code: 'CONFLICT', message: 'You already have a password. Reload the page to change it.' })
    if (!row?.recent) throw new TRPCError({ code: 'FORBIDDEN', message: 'For your security, sign in again first, then set your password.', cause: Object.assign(new Error('reauth'), { field: 'reauth' }) })
    const problem = await setFirstPasswordAsUser(ctx.accessToken!, input.newPassword)
    if (problem === 'weak_password') throw fieldError('newPassword', 'Choose a stronger password: at least 8 characters, with letters and numbers.')
    if (problem === 'reauthentication_needed') throw new TRPCError({ code: 'FORBIDDEN', message: 'For your security, sign in again first, then set your password.', cause: Object.assign(new Error('reauth'), { field: 'reauth' }) })
    if (problem) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: "We couldn't set your password. Please try again." })
    await logActivity(ctx.db, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'account.password_set', targetType: 'account', targetId: ctx.user.id, ip: ctx.ip })
    await notify(ctx.db, 'password-added', await personOf(ctx.db, ctx.user.id), {}, { targetType: 'account', targetId: ctx.user.id, action: 'email.password_added_sent' })
    return { ok: true }
  }),

  // Profile photo: a one-time upload address for the browser, then `setPhoto` with the uploaded path.
  photoUploadUrl: protectedProcedure.input(z.object({ contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']) })).mutation(async ({ ctx, input }) => {
    // the same per-person upload limits as logos and course pictures
    await limit(ctx, 'uploadHour')
    await limit(ctx, 'uploadDay')
    if (!supabase) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' })
    const path = `${ctx.user.id}/${randomUUID()}.${PHOTO_TYPES[input.contentType]}`
    const { data, error } = await supabase.storage.from(AVATARS).createSignedUploadUrl(path)
    if (error || !data) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: "We couldn't prepare the upload. Please try again." })
    return { path: data.path, token: data.token }
  }),

  setPhoto: protectedProcedure.input(z.object({ path: z.string().regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/) })).mutation(async ({ ctx, input }) => {
    if (!supabase) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR' })
    // only a file in this person's own folder that was really uploaded
    if (!input.path.startsWith(`${ctx.user.id}/`)) throw new TRPCError({ code: 'FORBIDDEN' })
    const file = input.path.split('/')[1]
    const { data: found } = await supabase.storage.from(AVATARS).list(ctx.user.id, { search: file })
    if (!found?.some((f) => f.name === file)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'The photo did not upload. Please try again.' })
    const before = await ctx.db.query.profiles.findFirst({ where: eq(profiles.id, ctx.user.id), columns: { avatarUrl: true } })
    await ctx.db.transaction(async (tx) => {
      await tx.update(profiles).set({ avatarUrl: input.path }).where(eq(profiles.id, ctx.user.id))
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'profile.photo_updated', targetType: 'profile', targetId: ctx.user.id, ip: ctx.ip })
    })
    if (before?.avatarUrl && !/^https:\/\//.test(before.avatarUrl) && before.avatarUrl !== input.path) await supabase.storage.from(AVATARS).remove([before.avatarUrl])
    return { photoUrl: await signedPhotoUrl(input.path) }
  }),

  removePhoto: protectedProcedure.mutation(async ({ ctx }) => {
    const before = await ctx.db.query.profiles.findFirst({ where: eq(profiles.id, ctx.user.id), columns: { avatarUrl: true } })
    await ctx.db.transaction(async (tx) => {
      await tx.update(profiles).set({ avatarUrl: null }).where(eq(profiles.id, ctx.user.id))
      await logActivity(tx, { actorUserId: ctx.user.id, actorIdentity: 'student', action: 'profile.photo_removed', targetType: 'profile', targetId: ctx.user.id, ip: ctx.ip })
    })
    if (supabase && before?.avatarUrl && !/^https:\/\//.test(before.avatarUrl)) await supabase.storage.from(AVATARS).remove([before.avatarUrl])
    return { ok: true }
  }),

  // The welcome email: once per account, after its first confirmed sign-in (the confirm link, Google, or a later log-in as a
  // fallback). The row is claimed first, so two sign-ins at the same moment can't send it twice; if sending fails the claim is
  // released and the next sign-in tries again.
  welcome: protectedProcedure.mutation(async ({ ctx }) => {
    const [auth] = await ctx.db.execute<{ email: string; confirmed: boolean; team_invite: boolean }>(sql`
      select email, email_confirmed_at is not null as confirmed, coalesce(raw_user_meta_data->>'team_invite', '') = 'true' as team_invite from auth.users where id = ${ctx.user.id}::uuid`)
    if (!auth?.confirmed) return { sent: false }
    // an account made by a provider's team invite got the invite email, not the learner welcome
    if (auth.team_invite) return { sent: false }
    // a staff-only login made by an admin invite gets the invite, not the learner welcome
    const [staff] = await ctx.db.select({ adminOnly: adminUsers.adminOnly }).from(adminUsers).where(eq(adminUsers.userId, ctx.user.id))
    if (staff?.adminOnly) return { sent: false }
    const [claimed] = await ctx.db
      .update(profiles)
      .set({ welcomeSentAt: new Date() })
      .where(and(eq(profiles.id, ctx.user.id), isNull(profiles.welcomeSentAt)))
      .returning({ firstName: profiles.firstName })
    if (!claimed) return { sent: false }
    const sent = await sendEmail(renderEmail('welcome', await wordsFor(ctx.db, 'welcome'), { firstName: claimed.firstName }, siteUrl, auth.email))
    if (!sent) {
      await ctx.db.update(profiles).set({ welcomeSentAt: null }).where(eq(profiles.id, ctx.user.id))
      return { sent: false }
    }
    await logActivity(ctx.db, { actorUserId: ctx.user.id, actorIdentity: 'system', action: 'email.welcome_sent', targetType: 'account', targetId: ctx.user.id, metadata: {}, ip: ctx.ip })
    return { sent: true }
  }),
})
